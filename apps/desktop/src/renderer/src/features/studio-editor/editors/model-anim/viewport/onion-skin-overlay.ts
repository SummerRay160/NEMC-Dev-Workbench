/** 实体半透明洋葱皮叠层：前红后蓝多帧残影，复用材质池与立方体几何且零轨道重编译。 */
import {
  composePoseWithStance,
  evaluateClipPose,
  stackAnimations,
  type AnimationBlendLayer,
  type AnimationClip,
  type EvaluatedBonePose,
  type ModelFormatProfile,
  type SceneDocument,
  type SkinnedVoxelMeshData,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  resetAndApplyGroupPose,
  syncDqsUniformBlocksForRoot,
  type AssembledSceneGraph,
  type DqsMeshEntry
} from '../rendering'
import {
  createDqsPoseUniformBlock,
  uploadDqsPoseBlockToMaterial,
  type DqsPoseUniformBlock
} from '../rendering/shaders'
import { serializeTrailStance } from './motion-trail-playhead'

export const MAX_ONION_GHOSTS = 6
const MAX_ONION_SIDE_COUNT = 3

const PRE_RED_RGB: readonly [number, number, number] = [239 / 255, 68 / 255, 68 / 255]
const POST_BLUE_RGB: readonly [number, number, number] = [59 / 255, 130 / 255, 246 / 255]

export interface OnionSkinOverlayConfig {
  readonly enabled: boolean
  readonly preCount: number
  readonly postCount: number
  readonly frameStep: number
  readonly wireframe: boolean
  readonly fps?: number
}

interface OnionSkinSyncInput {
  readonly graph: AssembledSceneGraph | null
  readonly doc: SceneDocument | null
  readonly clip: AnimationClip | null
  readonly currentTime: number
  readonly poseEpoch: number
  readonly attachmentsRevision?: number
  readonly config: OnionSkinOverlayConfig
  readonly vars?: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
}

interface OnionSkinStats {
  readonly activeGhostCount: number
  readonly evalCount: number
  readonly rebuildCount: number
}

export interface OnionSkinOverlayController {
  readonly root: THREE.Group
  setAttachmentsRevision?(rev: number): void
  sync(input: OnionSkinSyncInput): void
  getStats(): OnionSkinStats
  dispose(): void
}

interface GhostDqsBinding {
  readonly skinnedData: SkinnedVoxelMeshData
  readonly boneObjs: readonly (THREE.Object3D | null)[]
  readonly boneMatricesScratch: ArrayLike<number>[]
  readonly uniformBlock: DqsPoseUniformBlock
}

interface GhostRigSlot {
  readonly root: THREE.Group
  readonly groupNodes: readonly THREE.Group[]
  readonly dqsBindings: readonly GhostDqsBinding[]
}

function clampInt(val: number, min: number, max: number): number {
  const n = Math.round(val)
  return n < min ? min : n > max ? max : n
}

function normalizeConfig(cfg: OnionSkinOverlayConfig) {
  return {
    preCount: clampInt(cfg.preCount, 0, MAX_ONION_SIDE_COUNT),
    postCount: clampInt(cfg.postCount, 0, MAX_ONION_SIDE_COUNT),
    frameStep: clampInt(cfg.frameStep, 1, 10),
    wireframe: Boolean(cfg.wireframe),
    fps: Math.max(1, cfg.fps ?? 30)
  }
}

interface CloneHierarchyCtx {
  readonly material: THREE.Material
  readonly getDqsMaterial: () => THREE.Material
  readonly groupNodes: THREE.Group[]
  readonly groupByLowerName: Map<string, THREE.Group>
  readonly pendingDqs: {
    readonly entry: DqsMeshEntry
    readonly uniformBlock: DqsPoseUniformBlock
  }[]
  readonly insideAttachment: boolean
}

function copyTransform(dst: THREE.Object3D, src: THREE.Object3D): void {
  dst.name = src.name
  dst.position.copy(src.position)
  dst.rotation.copy(src.rotation)
  dst.scale.copy(src.scale)
  dst.visible = src.visible
}

function cloneMeshNode(source: THREE.Mesh, ctx: CloneHierarchyCtx): THREE.Mesh | null {
  if (source.userData?.dqsHiddenRigid === true) return null
  const entry =
    source.userData?.isDqsMesh === true ? (source.userData?.dqsEntry as DqsMeshEntry) : undefined
  const mesh = new THREE.Mesh(source.geometry, entry ? ctx.getDqsMaterial() : ctx.material)
  copyTransform(mesh, source)
  mesh.renderOrder = -1
  if (entry) {
    const uniformBlock = createDqsPoseUniformBlock(true)
    mesh.frustumCulled = false
    mesh.onBeforeRender = (...args: Parameters<THREE.Mesh['onBeforeRender']>) =>
      uploadDqsPoseBlockToMaterial(args[4], uniformBlock)
    ctx.pendingDqs.push({ entry, uniformBlock })
  }
  return mesh
}

function cloneGroupObject(source: THREE.Group, ctx: CloneHierarchyCtx): THREE.Group {
  const isHost = source.userData?.isAttachmentHost === true
  const nextInside = ctx.insideAttachment || isHost
  const grp = new THREE.Group()
  copyTransform(grp, source)
  grp.userData = {
    nodeKind: source.userData?.nodeKind,
    fixPosition: source.userData?.fixPosition,
    fixRotation: source.userData?.fixRotation,
    ...(isHost ? { isAttachmentHost: true } : {})
  }
  if (source.userData?.nodeKind === 'group' && !nextInside) {
    ctx.groupNodes.push(grp)
    ctx.groupByLowerName.set(grp.name.toLowerCase(), grp)
  }
  const childCtx: CloneHierarchyCtx = { ...ctx, insideAttachment: nextInside }
  for (const child of source.children) {
    const cloned = cloneHierarchySharingGeometry(child, childCtx)
    if (cloned) grp.add(cloned)
  }
  return grp
}

function cloneHierarchySharingGeometry(
  source: THREE.Object3D,
  ctx: CloneHierarchyCtx
): THREE.Object3D | null {
  if (source instanceof THREE.Mesh) return cloneMeshNode(source, ctx)
  return source instanceof THREE.Group ? cloneGroupObject(source, ctx) : null
}

function createGhostSlot(ctx: {
  readonly graph: AssembledSceneGraph
  readonly kind: 'pre' | 'post'
  readonly step: 1 | 2 | 3
  readonly wireframe: boolean
}): GhostRigSlot {
  const rgb = ctx.kind === 'pre' ? PRE_RED_RGB : POST_BLUE_RGB
  const baseReq = {
    mode: ctx.wireframe ? ('wireframe' as const) : ('solid' as const),
    ghostTint: rgb,
    ghostOpacity: Number((0.28 / ctx.step).toFixed(4)),
    depthWrite: false,
    shade: true
  }
  const mat = ctx.graph.materialFactory.createMaterial(baseReq)
  let dqsMat: THREE.Material | null = null
  const getDqsMaterial = (): THREE.Material =>
    (dqsMat ??= ctx.graph.materialFactory.createMaterial({ ...baseReq, useDqsSkinning: true }))
  const groupNodes: THREE.Group[] = []
  const groupByLowerName = new Map<string, THREE.Group>()
  const pendingDqs: { readonly entry: DqsMeshEntry; readonly uniformBlock: DqsPoseUniformBlock }[] =
    []
  const cloned = cloneHierarchySharingGeometry(ctx.graph.root, {
    material: mat,
    getDqsMaterial,
    groupNodes,
    groupByLowerName,
    pendingDqs,
    insideAttachment: false
  })
  const dqsBindings: GhostDqsBinding[] = pendingDqs.map(({ entry, uniformBlock }) => ({
    skinnedData: entry.skinnedData,
    boneObjs: entry.skinnedData.boneNames.map((n) => groupByLowerName.get(n.toLowerCase()) ?? null),
    boneMatricesScratch: entry.skinnedData.boneNames.map(() => [
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1
    ]),
    uniformBlock
  }))
  const root = cloned instanceof THREE.Group ? cloned : new THREE.Group()
  root.name = `onion_${ctx.kind}_${ctx.step}`
  root.visible = false
  return { root, groupNodes, dqsBindings }
}

function resolveGhostTime(clip: AnimationClip, targetTime: number): number {
  const len = Math.max(1e-4, clip.length || 1)
  if (clip.loop === 'loop') return ((targetTime % len) + len) % len
  return Math.max(0, Math.min(len, targetTime))
}

function serializeLayers(layers: readonly AnimationBlendLayer[] | undefined): string {
  if (!layers?.length) return ''
  return layers
    .map((l) => {
      const id = 'clip' in l.clip ? l.clip.clip.id : l.clip.id
      const mask = l.maskBones ? [...l.maskBones].sort().join(',') : ''
      return `${id}:${l.timeSec}:${l.weight ?? 1}:${l.override ? 1 : 0}:${l.additive ? 1 : 0}:${mask}`
    })
    .join(';')
}

function buildSyncSig(
  input: OnionSkinSyncInput,
  norm: ReturnType<typeof normalizeConfig>,
  attRev: number
): string {
  if (!input.config.enabled || !input.graph || !input.clip) return 'disabled'
  const varsKey = input.vars
    ? Object.entries(input.vars)
        .map(([k, v]) => `${k}=${v}`)
        .join('&')
    : ''
  const layersKey = serializeLayers(input.layers)
  const stanceKey = serializeTrailStance(input.stanceBasePose)
  const { preCount, postCount, frameStep, wireframe, fps } = norm
  const t = Number(input.currentTime.toFixed(4))
  return `${input.poseEpoch}|${attRev}|${input.clip.id}|${t}|${preCount}|${postCount}|${frameStep}|${wireframe ? 1 : 0}|${fps}|${varsKey}|${layersKey}|${stanceKey}`
}

function evaluateGhostSlotPoses(
  input: OnionSkinSyncInput,
  sampleTime: number,
  outPoses: Map<string, EvaluatedBonePose>
): Map<string, EvaluatedBonePose> | null {
  if (!input.clip) return null
  const evalOpts = {
    variables: input.vars,
    doc: input.doc ?? undefined,
    profile: input.profile,
    outPoses
  }
  const poses = input.layers?.length
    ? stackAnimations(
        input.layers.map((l) => ({ ...l, timeSec: sampleTime })),
        evalOpts
      )
    : evaluateClipPose(input.clip, sampleTime, evalOpts)
  if (input.stanceBasePose?.enabled) {
    composePoseWithStance(poses, input.stanceBasePose, {
      doc: input.doc ?? undefined,
      eulerOrder: input.profile?.eulerOrder
    })
  }
  return poses
}

function applySlotPose(ctx: {
  readonly slot: GhostRigSlot
  readonly input: OnionSkinSyncInput
  readonly sampleTime: number
  readonly poseScratch: Map<string, EvaluatedBonePose>
  readonly lowerScratch: Map<string, EvaluatedBonePose>
  readonly quatScratch: THREE.Quaternion
  readonly invMatScratch: THREE.Matrix4
}): void {
  const { slot, input, sampleTime, poseScratch, lowerScratch, quatScratch } = ctx
  const poses = evaluateGhostSlotPoses(input, sampleTime, poseScratch)
  if (!poses) return
  lowerScratch.clear()
  for (const [name, pose] of poses.entries()) lowerScratch.set(name.toLowerCase(), pose)
  for (const grp of slot.groupNodes) {
    resetAndApplyGroupPose(
      grp,
      poses.get(grp.name) ?? lowerScratch.get(grp.name.toLowerCase()),
      quatScratch
    )
  }
  if (slot.dqsBindings.length > 0) {
    syncDqsUniformBlocksForRoot(slot.root, slot.dqsBindings, ctx.invMatScratch)
  }
}

function buildDesiredSlotSpecs(
  preCount: number,
  postCount: number
): readonly { readonly kind: 'pre' | 'post'; readonly step: 1 | 2 | 3 }[] {
  const list: { readonly kind: 'pre' | 'post'; readonly step: 1 | 2 | 3 }[] = []
  for (let s = 1; s <= preCount; s++) list.push({ kind: 'pre', step: s as 1 | 2 | 3 })
  for (let s = 1; s <= postCount; s++) list.push({ kind: 'post', step: s as 1 | 2 | 3 })
  return list.slice(0, MAX_ONION_GHOSTS)
}

interface OnionInternalState {
  readonly root: THREE.Group
  readonly slots: Map<string, GhostRigSlot>
  readonly poseScratch: Map<string, EvaluatedBonePose>
  readonly lowerScratch: Map<string, EvaluatedBonePose>
  readonly quatScratch: THREE.Quaternion
  readonly invMatScratch: THREE.Matrix4
  lastGraph: AssembledSceneGraph | null
  lastAttachmentsRevision: number
  externalAttachmentsRevision: number
  lastSig: string
  activeGhostCount: number
  evalCount: number
  rebuildCount: number
}

function getOrCreateGhostSlot(
  st: OnionInternalState,
  graph: AssembledSceneGraph,
  spec: { readonly kind: 'pre' | 'post'; readonly step: 1 | 2 | 3; readonly wireframe: boolean }
): GhostRigSlot {
  const key = `${spec.kind}_${spec.step}_${spec.wireframe ? 'wf' : 'solid'}`
  const existing = st.slots.get(key)
  if (existing) return existing
  const created = createGhostSlot({ graph, ...spec })
  st.slots.set(key, created)
  st.root.add(created.root)
  st.rebuildCount += 1
  return created
}

function syncOnionState(st: OnionInternalState, input: OnionSkinSyncInput): void {
  const attRev = input.attachmentsRevision ?? st.externalAttachmentsRevision
  if (input.graph !== st.lastGraph || attRev !== st.lastAttachmentsRevision) {
    clearSlotRoots(st)
    st.lastGraph = input.graph
    st.lastAttachmentsRevision = attRev
    st.lastSig = ''
  }
  const norm = normalizeConfig(input.config)
  const sig = buildSyncSig(input, norm, attRev)
  if (sig === st.lastSig) return
  st.lastSig = sig
  for (const s of st.slots.values()) s.root.visible = false
  if (sig === 'disabled' || !input.graph || !input.clip) {
    st.root.visible = false
    st.activeGhostCount = 0
    return
  }
  const specs = buildDesiredSlotSpecs(norm.preCount, norm.postCount)
  const dtStep = norm.frameStep / norm.fps
  for (const spec of specs) {
    const slot = getOrCreateGhostSlot(st, input.graph, { ...spec, wireframe: norm.wireframe })
    const rawTime =
      spec.kind === 'pre'
        ? input.currentTime - spec.step * dtStep
        : input.currentTime + spec.step * dtStep
    applySlotPose({
      slot,
      input,
      sampleTime: resolveGhostTime(input.clip, rawTime),
      poseScratch: st.poseScratch,
      lowerScratch: st.lowerScratch,
      quatScratch: st.quatScratch,
      invMatScratch: st.invMatScratch
    })
    slot.root.visible = true
    st.evalCount += 1
  }
  st.activeGhostCount = specs.length
  st.root.visible = st.activeGhostCount > 0
}

function clearSlotRoots(st: OnionInternalState): void {
  for (const slot of st.slots.values()) st.root.remove(slot.root)
  st.slots.clear()
  st.activeGhostCount = 0
}

/** 创建实体半透明洋葱皮控制器，缓存克隆骨架并在空闲旋转时保持零求值开销。 */
export function createOnionSkinOverlay(): OnionSkinOverlayController {
  const root = new THREE.Group()
  root.name = 'model_anim_onion_skin'
  root.visible = false
  const st: OnionInternalState = {
    root,
    slots: new Map(),
    poseScratch: new Map(),
    lowerScratch: new Map(),
    quatScratch: new THREE.Quaternion(),
    invMatScratch: new THREE.Matrix4(),
    lastGraph: null,
    lastAttachmentsRevision: 0,
    externalAttachmentsRevision: 0,
    lastSig: '',
    activeGhostCount: 0,
    evalCount: 0,
    rebuildCount: 0
  }
  return {
    root,
    setAttachmentsRevision: (rev: number) => {
      st.externalAttachmentsRevision = rev
    },
    sync: (input: OnionSkinSyncInput) => syncOnionState(st, input),
    getStats: () => ({
      activeGhostCount: st.activeGhostCount,
      evalCount: st.evalCount,
      rebuildCount: st.rebuildCount
    }),
    dispose(): void {
      clearSlotRoots(st)
      st.poseScratch.clear()
      st.lowerScratch.clear()
      st.lastGraph = null
      st.lastSig = ''
    }
  }
}
