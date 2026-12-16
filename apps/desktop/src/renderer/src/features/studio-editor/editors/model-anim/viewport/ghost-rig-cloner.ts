/** 统一虚影骨架克隆、DQS 双阶段绑定、stanceBasePose 合成与连续采样插值器。 */
import {
  composePoseWithStance,
  evaluateClipPose,
  lookupCaseInsensitive,
  quatNormalize,
  quatSlerp,
  stackAnimations,
  type AnimationBlendLayer,
  type AnimationClip,
  type EvaluatedBonePose,
  type ModelFormatProfile,
  type PhysicsStepSample,
  type SceneDocument,
  type SecondarySpringFrameSample,
  type SkinnedVoxelMeshData,
  type StanceBasePoseConfig,
  type Vec3,
  type Vec4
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

const IDENTITY_MAT4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const

interface GhostDqsBinding {
  readonly skinnedData: SkinnedVoxelMeshData
  readonly boneObjs: readonly (THREE.Object3D | null)[]
  readonly boneMatricesScratch: ArrayLike<number>[]
  readonly uniformBlock: DqsPoseUniformBlock
}

export interface GhostRigSlot {
  readonly root: THREE.Group
  readonly groupNodes: readonly THREE.Group[]
  readonly byLower: ReadonlyMap<string, THREE.Group>
  readonly meshes: readonly THREE.Mesh[]
  readonly dqsBindings: readonly GhostDqsBinding[]
}

export interface GhostCloneOptions {
  readonly rgb: readonly [number, number, number]
  readonly opacity: number
  readonly wireframe?: boolean
  readonly name?: string
  readonly initialVisible?: boolean
}

interface PendingDqs {
  readonly entry: DqsMeshEntry
  readonly uniformBlock: DqsPoseUniformBlock
}

interface CloneCtx {
  readonly material: THREE.Material
  readonly getDqsMaterial: () => THREE.Material
  readonly groupNodes: THREE.Group[]
  readonly byLower: Map<string, THREE.Group>
  readonly meshes: THREE.Mesh[]
  readonly pendingDqs: PendingDqs[]
  readonly insideAttachment: boolean
}

function copyTf(dst: THREE.Object3D, src: THREE.Object3D): void {
  ;[dst.name, dst.visible] = [src.name, src.visible]
  dst.position.copy(src.position)
  dst.rotation.copy(src.rotation)
  dst.scale.copy(src.scale)
}

function cloneMeshNode(src: THREE.Mesh, path: readonly string[], ctx: CloneCtx): THREE.Mesh | null {
  if (src.userData?.dqsHiddenRigid === true) return null
  const entry =
    src.userData?.isDqsMesh === true ? (src.userData?.dqsEntry as DqsMeshEntry) : undefined
  const mesh = new THREE.Mesh(src.geometry, entry ? ctx.getDqsMaterial() : ctx.material)
  copyTf(mesh, src)
  mesh.renderOrder = -1
  mesh.userData.bonePath = entry ? entry.skinnedData.boneNames.map((n) => n.toLowerCase()) : path
  if (entry) {
    const uniformBlock = createDqsPoseUniformBlock(true)
    mesh.frustumCulled = false
    mesh.onBeforeRender = (...args: Parameters<THREE.Mesh['onBeforeRender']>) =>
      uploadDqsPoseBlockToMaterial(a0Material(args[4]), uniformBlock)
    ctx.pendingDqs.push({ entry, uniformBlock })
  }
  ctx.meshes.push(mesh)
  return mesh
}

function a0Material(m: THREE.Material): THREE.Material {
  return m
}

function buildClonedGroupUserData(src: THREE.Group, isHost: boolean) {
  const ud = src.userData
  return {
    nodeKind: ud?.nodeKind,
    fixPosition: ud?.fixPosition,
    fixRotation: ud?.fixRotation,
    ...(isHost ? { isAttachmentHost: true } : {})
  }
}

function cloneGroupNode(src: THREE.Group, path: readonly string[], ctx: CloneCtx): THREE.Group {
  const isHost = src.userData?.isAttachmentHost === true
  const nextInside = ctx.insideAttachment || isHost
  const grp = new THREE.Group()
  copyTf(grp, src)
  grp.userData = buildClonedGroupUserData(src, isHost)
  const isBone = src.userData?.nodeKind === 'group' && !nextInside
  const nextPath = isBone ? [...path, grp.name.toLowerCase()] : path
  if (isBone) {
    ctx.groupNodes.push(grp)
    ctx.byLower.set(grp.name.toLowerCase(), grp)
  }
  const childCtx: CloneCtx = { ...ctx, insideAttachment: nextInside }
  for (const child of src.children) {
    const cloned = walkClone(child, nextPath, childCtx)
    if (cloned) grp.add(cloned)
  }
  return grp
}

function walkClone(
  src: THREE.Object3D,
  path: readonly string[],
  ctx: CloneCtx
): THREE.Object3D | null {
  if (src instanceof THREE.Mesh) return cloneMeshNode(src, path, ctx)
  return src instanceof THREE.Group ? cloneGroupNode(src, path, ctx) : null
}

/** 深克隆场景骨架以构造独立材质与独立 DQS 骨骼绑定的虚影槽位（共享几何）。 */
export function cloneGhostRigSlot(
  graph: AssembledSceneGraph,
  opts: GhostCloneOptions
): GhostRigSlot {
  const baseReq = {
    mode: opts.wireframe ? ('wireframe' as const) : ('solid' as const),
    ghostTint: opts.rgb,
    ghostOpacity: Number(opts.opacity.toFixed(4)),
    depthWrite: false,
    shade: true
  }
  const material = graph.materialFactory.createMaterial(baseReq)
  let dqsMat: THREE.Material | null = null
  const getDqsMaterial = (): THREE.Material =>
    (dqsMat ??= graph.materialFactory.createMaterial({ ...baseReq, useDqsSkinning: true }))
  const ctx: CloneCtx = {
    material,
    getDqsMaterial,
    groupNodes: [],
    byLower: new Map(),
    meshes: [],
    pendingDqs: [],
    insideAttachment: false
  }
  const cloned = walkClone(graph.root, [], ctx)
  const root = cloned instanceof THREE.Group ? cloned : new THREE.Group()
  if (opts.name) root.name = opts.name
  if (opts.initialVisible !== undefined) root.visible = opts.initialVisible
  const dqsBindings: GhostDqsBinding[] = ctx.pendingDqs.map(({ entry, uniformBlock }) => ({
    skinnedData: entry.skinnedData,
    boneObjs: entry.skinnedData.boneNames.map((n) => ctx.byLower.get(n.toLowerCase()) ?? null),
    boneMatricesScratch: entry.skinnedData.boneNames.map(() => [...IDENTITY_MAT4]),
    uniformBlock
  }))
  return {
    root,
    groupNodes: ctx.groupNodes,
    byLower: ctx.byLower,
    meshes: ctx.meshes,
    dqsBindings
  }
}

export interface GhostPoseApplyInput {
  readonly clip: AnimationClip | null
  readonly doc: SceneDocument | null
  readonly timeSec: number
  readonly profile?: ModelFormatProfile | null
  readonly vars?: Readonly<Record<string, number>>
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly allowed?: ReadonlySet<string>
  readonly spring?: ReadonlyMap<string, Vec3>
  readonly deferDqsSync?: boolean
}

export interface GhostPoseScratch {
  readonly poseMap: Map<string, EvaluatedBonePose>
  readonly quat: THREE.Quaternion
  readonly invMat: THREE.Matrix4
}

function evaluateBaseClipOrLayers(
  input: GhostPoseApplyInput,
  outPoses: Map<string, EvaluatedBonePose>
): void {
  const evalOpts = {
    variables: input.vars,
    doc: input.doc ?? undefined,
    profile: input.profile ?? undefined,
    outPoses
  }
  if (input.layers?.length) {
    stackAnimations(
      input.layers.map((l) => ({ ...l, timeSec: input.timeSec })),
      evalOpts
    )
    return
  }
  if (input.clip) evaluateClipPose(input.clip, input.timeSec, evalOpts)
}

function evaluateComposedGhostPoses(
  input: GhostPoseApplyInput,
  outPoses: Map<string, EvaluatedBonePose>
): Map<string, EvaluatedBonePose> | null {
  const hasAnim = Boolean(input.clip || input.layers?.length)
  if (!hasAnim) {
    if (!input.stanceBasePose?.enabled) return null
    outPoses.clear()
  } else {
    evaluateBaseClipOrLayers(input, outPoses)
  }
  if (input.stanceBasePose?.enabled) {
    composePoseWithStance(outPoses, input.stanceBasePose, {
      doc: input.doc ?? undefined,
      eulerOrder: input.profile?.eulerOrder
    })
  }
  return outPoses
}

/** 求值组合动画与战斗基准姿态，按大小写不敏感匹配骨骼并驱动虚影 DQS 蒙皮。 */
export function applyGhostSlotPose(
  slot: GhostRigSlot,
  input: GhostPoseApplyInput,
  scratch: GhostPoseScratch
): void {
  const poses = evaluateComposedGhostPoses(input, scratch.poseMap)
  for (const grp of slot.groupNodes) {
    const sp = input.spring?.get(grp.name.toLowerCase())
    const pose = sp
      ? { rotationDeg: sp }
      : poses
        ? lookupCaseInsensitive(poses, grp.name)
        : undefined
    resetAndApplyGroupPose(grp, pose, scratch.quat)
  }
  if (input.allowed) {
    const hasFilter = input.allowed.size > 0
    for (const mesh of slot.meshes) {
      const path = (mesh.userData.bonePath as readonly string[] | undefined) ?? []
      mesh.visible = !hasFilter || path.some((b) => input.allowed?.has(b))
    }
  }
  if (!input.deferDqsSync && slot.dqsBindings.length > 0) {
    syncDqsUniformBlocksForRoot(slot.root, slot.dqsBindings, scratch.invMat)
  }
}

export function alignSlotBoneWorld(
  slot: GhostRigSlot,
  boneLower: string,
  opts: {
    readonly pos: Vec3
    readonly quat: Vec4
    readonly scratch: {
      readonly v: THREE.Vector3
      readonly q: THREE.Quaternion
      readonly pq: THREE.Quaternion
    }
  }
): void {
  const { pos, quat, scratch } = opts
  slot.root.updateMatrixWorld(true)
  const target = boneLower ? slot.byLower.get(boneLower) : undefined
  if (!target) return
  scratch.v.set(pos[0], pos[1], pos[2])
  scratch.q.set(quat[0], quat[1], quat[2], quat[3])
  if (target.parent) {
    target.parent.updateMatrixWorld(true)
    target.parent.worldToLocal(scratch.v)
    target.parent.getWorldQuaternion(scratch.pq).invert()
    scratch.q.premultiply(scratch.pq)
  }
  target.position.copy(scratch.v)
  target.quaternion.copy(scratch.q)
}

function findTimeBracket<T extends { readonly time: number }>(
  items: readonly T[],
  t: number
): { readonly a: T; readonly b: T; readonly alpha: number } | null {
  const first = items[0]
  const last = items[items.length - 1]
  if (!first || !last) return null
  if (t <= first.time) return { a: first, b: first, alpha: 0 }
  if (t >= last.time) return { a: last, b: last, alpha: 0 }
  let [lo, hi] = [0, items.length - 1]
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if ((items[mid]?.time ?? 0) <= t) lo = mid
    else hi = mid
  }
  const [a, b] = [items[lo] ?? first, items[hi] ?? last]
  const span = b.time - a.time
  const alpha = span > 1e-6 ? Math.max(0, Math.min(1, (t - a.time) / span)) : 0
  return { a, b, alpha }
}

export function interpolateRigidSample(
  samples: readonly PhysicsStepSample[],
  elapsedSec: number
): { readonly position: Vec3; readonly quaternion: Vec4 } | null {
  const br = findTimeBracket(samples, elapsedSec)
  if (!br) return null
  if (br.alpha <= 0) return { position: br.a.position, quaternion: br.a.quaternion }
  const { a, b, alpha } = br
  return {
    position: [
      a.position[0] + (b.position[0] - a.position[0]) * alpha,
      a.position[1] + (b.position[1] - a.position[1]) * alpha,
      a.position[2] + (b.position[2] - a.position[2]) * alpha
    ],
    quaternion: quatNormalize(quatSlerp(a.quaternion, b.quaternion, alpha))
  }
}

export function interpolateSpringFrame(
  frames: readonly SecondarySpringFrameSample[],
  timeSec: number
): Map<string, Vec3> | null {
  const br = findTimeBracket(frames, timeSec)
  if (!br) return null
  const out = new Map<string, Vec3>()
  const bMap = new Map(br.b.bones.map((x) => [x.boneName.toLowerCase(), x.rotationDeg]))
  for (const x of br.a.bones) {
    const rB = bMap.get(x.boneName.toLowerCase()) ?? x.rotationDeg
    out.set(x.boneName.toLowerCase(), [
      x.rotationDeg[0] + (rB[0] - x.rotationDeg[0]) * br.alpha,
      x.rotationDeg[1] + (rB[1] - x.rotationDeg[1]) * br.alpha,
      x.rotationDeg[2] + (rB[2] - x.rotationDeg[2]) * br.alpha
    ])
  }
  return out
}
