/** 草稿提案半透明叠影控制器：在 3D 视口内同步呈现 Live 实体与着色的 Draft 虚影对照。 */
import {
  composePoseWithStance,
  evaluateClipPose,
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

const DEFAULT_GHOST_RGB: readonly [number, number, number] = [91 / 255, 155 / 255, 255 / 255]
export const DRAFT_GHOST_OPACITY = 0.42

/** 从当前主题 CSS 变量 --nw-info 解析草稿虚影色调，非 DOM 环境回退默认蓝。 */
export function resolveDraftGhostRgb(): readonly [number, number, number] {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
    return DEFAULT_GHOST_RGB
  }
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--nw-info').trim()
  if (!raw) return DEFAULT_GHOST_RGB
  const color = new THREE.Color()
  color.setStyle(raw)
  return [color.r, color.g, color.b]
}

export interface DraftGhostOverlayInput {
  readonly enabled: boolean
  readonly graph: AssembledSceneGraph | null
  readonly doc: SceneDocument | null
  readonly draftClip: AnimationClip | null
  readonly currentTime: number
  readonly poseEpoch: number
  readonly clipDataEpoch?: number
  readonly attachmentsRevision?: number
  readonly vars?: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile
  readonly stanceBasePose?: StanceBasePoseConfig
}

export interface DraftGhostOverlayController {
  readonly root: THREE.Group
  setAttachmentsRevision?(rev: number): void
  sync(input: DraftGhostOverlayInput): void
  getStats(): {
    readonly active: boolean
    readonly evalCount: number
    readonly rebuildCount: number
  }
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

interface CloneCtx {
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

function cloneMeshNode(source: THREE.Mesh, ctx: CloneCtx): THREE.Mesh | null {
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

function cloneGroupNode(source: THREE.Group, ctx: CloneCtx): THREE.Group {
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
  const childCtx: CloneCtx = { ...ctx, insideAttachment: nextInside }
  for (const child of source.children) {
    const cloned = cloneObject(child, childCtx)
    if (cloned) grp.add(cloned)
  }
  return grp
}

function cloneObject(source: THREE.Object3D, ctx: CloneCtx): THREE.Object3D | null {
  if (source instanceof THREE.Mesh) return cloneMeshNode(source, ctx)
  return source instanceof THREE.Group ? cloneGroupNode(source, ctx) : null
}

function buildGhostRigSlot(
  graph: AssembledSceneGraph,
  rgb: readonly [number, number, number]
): GhostRigSlot {
  const baseReq = {
    mode: 'solid' as const,
    ghostTint: rgb,
    ghostOpacity: DRAFT_GHOST_OPACITY,
    depthWrite: false,
    shade: true
  }
  const mat = graph.materialFactory.createMaterial(baseReq)
  let dqsMat: THREE.Material | null = null
  const getDqsMaterial = (): THREE.Material =>
    (dqsMat ??= graph.materialFactory.createMaterial({ ...baseReq, useDqsSkinning: true }))
  const groupNodes: THREE.Group[] = []
  const groupByLowerName = new Map<string, THREE.Group>()
  const pendingDqs: { readonly entry: DqsMeshEntry; readonly uniformBlock: DqsPoseUniformBlock }[] =
    []
  const cloned = cloneObject(graph.root, {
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
  root.name = 'model_anim_draft_ghost_rig'
  return { root, groupNodes, dqsBindings }
}

const DRAFT_CLIP_IDS = new WeakMap<AnimationClip, number>()
let nextDraftClipId = 1
function draftClipRefId(clip: AnimationClip): number {
  let id = DRAFT_CLIP_IDS.get(clip)
  if (!id) {
    id = nextDraftClipId++
    DRAFT_CLIP_IDS.set(clip, id)
  }
  return id
}

function serializeBoneOffsets(offsets: StanceBasePoseConfig['boneOffsets']): string {
  return Object.entries(offsets)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v.position?.join(',') ?? ''}:${v.rotation?.join(',') ?? ''}`)
    .join(';')
}

function buildSyncSig(input: DraftGhostOverlayInput, attRev: number, tintKey: string): string {
  if (!input.enabled || !input.graph || !input.draftClip) return 'disabled'
  const varsKey = input.vars
    ? Object.entries(input.vars)
        .map(([k, v]) => `${k}=${v}`)
        .join('&')
    : ''
  const st = input.stanceBasePose
  const stanceKey = st?.enabled
    ? `1:${st.squatDepth}:${st.armBend ?? 0}:${serializeBoneOffsets(st.boneOffsets)}`
    : '0'
  const t = Number(input.currentTime.toFixed(4))
  const clipEpoch = input.clipDataEpoch ?? input.poseEpoch
  return `${clipEpoch}|${draftClipRefId(input.draftClip)}|${attRev}|${tintKey}|${input.draftClip.id}|${t}|${varsKey}|${stanceKey}`
}

interface InternalState {
  readonly root: THREE.Group
  readonly poseScratch: Map<string, EvaluatedBonePose>
  readonly lowerScratch: Map<string, EvaluatedBonePose>
  readonly quatScratch: THREE.Quaternion
  readonly invMatScratch: THREE.Matrix4
  slot: GhostRigSlot | null
  lastGraph: AssembledSceneGraph | null
  lastAttachmentsRevision: number
  externalAttachmentsRevision: number
  cachedRgb: readonly [number, number, number] | null
  cachedTintKey: string
  lastTintKey: string
  lastSig: string
  active: boolean
  evalCount: number
  rebuildCount: number
}

function clearSlot(st: InternalState): void {
  if (st.slot) {
    st.root.remove(st.slot.root)
    st.slot = null
  }
  st.active = false
}

function applyDraftPose(st: InternalState, input: DraftGhostOverlayInput): void {
  if (!st.slot || !input.draftClip) return
  st.poseScratch.clear()
  const poses = evaluateClipPose(input.draftClip, input.currentTime, {
    variables: input.vars,
    doc: input.doc ?? undefined,
    profile: input.profile,
    outPoses: st.poseScratch
  })
  if (input.stanceBasePose?.enabled) {
    composePoseWithStance(poses, input.stanceBasePose, {
      doc: input.doc ?? undefined,
      eulerOrder: input.profile?.eulerOrder
    })
  }
  st.lowerScratch.clear()
  for (const [name, pose] of poses.entries()) st.lowerScratch.set(name.toLowerCase(), pose)
  for (const grp of st.slot.groupNodes) {
    resetAndApplyGroupPose(
      grp,
      poses.get(grp.name) ?? st.lowerScratch.get(grp.name.toLowerCase()),
      st.quatScratch
    )
  }
  if (st.slot.dqsBindings.length > 0) {
    syncDqsUniformBlocksForRoot(st.slot.root, st.slot.dqsBindings, st.invMatScratch)
  }
}

function ensureCachedTint(st: InternalState): readonly [number, number, number] {
  if (!st.cachedRgb) {
    st.cachedRgb = resolveDraftGhostRgb()
    st.cachedTintKey = st.cachedRgb.map((v) => v.toFixed(4)).join(',')
  }
  return st.cachedRgb
}

function syncDraftGhostState(st: InternalState, input: DraftGhostOverlayInput): void {
  if (!input.enabled || !input.graph || !input.draftClip) {
    if (st.lastSig !== 'disabled') {
      st.lastSig = 'disabled'
      st.root.visible = false
      st.active = false
    }
    return
  }
  const rgb = ensureCachedTint(st)
  const tintKey = st.cachedTintKey
  const attRev = input.attachmentsRevision ?? st.externalAttachmentsRevision
  if (
    input.graph !== st.lastGraph ||
    attRev !== st.lastAttachmentsRevision ||
    tintKey !== st.lastTintKey
  ) {
    clearSlot(st)
    st.lastGraph = input.graph
    st.lastAttachmentsRevision = attRev
    st.lastTintKey = tintKey
    st.lastSig = ''
  }
  const sig = buildSyncSig(input, attRev, tintKey)
  if (sig === st.lastSig) return
  st.lastSig = sig
  if (!st.slot) {
    st.slot = buildGhostRigSlot(input.graph, rgb)
    st.root.add(st.slot.root)
    st.rebuildCount += 1
  }
  applyDraftPose(st, input)
  st.evalCount += 1
  st.active = true
  st.root.visible = true
}

function attachDraftThemeObserver(st: InternalState): MutationObserver | null {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return null
  const observer = new MutationObserver(() => {
    st.cachedRgb = null
    st.cachedTintKey = ''
  })
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class', 'data-theme']
  })
  return observer
}

/** 创建草稿半透明虚影控制器，复用几何与着色材质池并在空闲旋转时保持零重算。 */
export function createDraftGhostOverlay(): DraftGhostOverlayController {
  const root = new THREE.Group()
  root.name = 'model_anim_draft_ghost'
  root.visible = false
  const st: InternalState = {
    root,
    poseScratch: new Map(),
    lowerScratch: new Map(),
    quatScratch: new THREE.Quaternion(),
    invMatScratch: new THREE.Matrix4(),
    slot: null,
    lastGraph: null,
    lastAttachmentsRevision: 0,
    externalAttachmentsRevision: 0,
    cachedRgb: null,
    cachedTintKey: '',
    lastTintKey: '',
    lastSig: '',
    active: false,
    evalCount: 0,
    rebuildCount: 0
  }
  const themeObserver = attachDraftThemeObserver(st)
  return {
    root,
    setAttachmentsRevision: (rev: number) => {
      st.externalAttachmentsRevision = rev
    },
    sync: (input: DraftGhostOverlayInput) => syncDraftGhostState(st, input),
    getStats: () => ({
      active: st.active,
      evalCount: st.evalCount,
      rebuildCount: st.rebuildCount
    }),
    dispose(): void {
      themeObserver?.disconnect()
      clearSlot(st)
      st.poseScratch.clear()
      st.lowerScratch.clear()
      st.lastGraph = null
      st.lastSig = ''
    }
  }
}
