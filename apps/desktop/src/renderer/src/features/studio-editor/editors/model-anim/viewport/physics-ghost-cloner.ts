/** 物理虚影槽位克隆、DQS 双阶段绑定与连续时间采样插值工具。 */
import {
  evaluateClipPose,
  quatNormalize,
  quatSlerp,
  type AnimationClip,
  type ModelFormatProfile,
  type PhysicsStepSample,
  type SceneDocument,
  type SecondarySpringFrameSample,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  resetAndApplyGroupPose,
  type AssembledSceneGraph,
  type DqsMeshEntry,
  type syncDqsUniformBlocksForRoot
} from '../rendering'
import {
  createDqsPoseUniformBlock,
  uploadDqsPoseBlockToMaterial,
  type DqsPoseUniformBlock
} from '../rendering/shaders'

const ID_MAT4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const

type DqsBind = Parameters<typeof syncDqsUniformBlocksForRoot>[1][number]
interface PendingDqs {
  readonly entry: DqsMeshEntry
  readonly uniformBlock: DqsPoseUniformBlock
}
interface CloneCtx {
  readonly getMat: (dqs: boolean) => THREE.Material
  readonly groups: THREE.Group[]
  readonly byLower: Map<string, THREE.Group>
  readonly meshes: THREE.Mesh[]
  readonly pendingDqs: PendingDqs[]
}

function copyTf(dst: THREE.Object3D, src: THREE.Object3D): void {
  ;[dst.name, dst.visible] = [src.name, src.visible]
  dst.position.copy(src.position)
  dst.rotation.copy(src.rotation)
  dst.scale.copy(src.scale)
}

function cloneMesh(src: THREE.Mesh, path: readonly string[], ctx: CloneCtx): THREE.Mesh | null {
  if (src.userData?.dqsHiddenRigid === true) return null
  const entry =
    src.userData?.isDqsMesh === true ? (src.userData?.dqsEntry as DqsMeshEntry) : undefined
  const m = new THREE.Mesh(src.geometry, ctx.getMat(Boolean(entry)))
  copyTf(m, src)
  m.renderOrder = -1
  m.userData.bonePath = entry ? entry.skinnedData.boneNames.map((n) => n.toLowerCase()) : path
  if (entry) {
    const uniformBlock: DqsPoseUniformBlock = createDqsPoseUniformBlock(true)
    m.frustumCulled = false
    m.onBeforeRender = (...a: Parameters<THREE.Mesh['onBeforeRender']>) =>
      uploadDqsPoseBlockToMaterial(a[4], uniformBlock)
    ctx.pendingDqs.push({ entry, uniformBlock })
  }
  ctx.meshes.push(m)
  return m
}

function walkClone(
  src: THREE.Object3D,
  path: readonly string[],
  ctx: CloneCtx
): THREE.Object3D | null {
  if (src instanceof THREE.Mesh) return cloneMesh(src, path, ctx)
  if (!(src instanceof THREE.Group)) return null
  const grp = new THREE.Group()
  copyTf(grp, src)
  const { nodeKind, fixPosition, fixRotation } = src.userData ?? {}
  grp.userData = { nodeKind, fixPosition, fixRotation }
  const next = nodeKind === 'group' ? [...path, grp.name.toLowerCase()] : path
  if (nodeKind === 'group') {
    ctx.groups.push(grp)
    ctx.byLower.set(grp.name.toLowerCase(), grp)
  }
  for (const c of src.children) {
    const cl = walkClone(c, next, ctx)
    if (cl) grp.add(cl)
  }
  return grp
}

/** 深克隆场景节点以生成独立材质与独立 DQS 骨骼绑定的物理残影槽位。 */
export function cloneGhostSlot(
  graph: AssembledSceneGraph,
  rgb: readonly [number, number, number],
  opacity: number
) {
  const req = {
    mode: 'solid' as const,
    ghostTint: rgb,
    ghostOpacity: Number(opacity.toFixed(4)),
    depthWrite: false,
    shade: true
  }
  const mat = graph.materialFactory.createMaterial(req)
  let dqsMat: THREE.Material | null = null
  const ctx: CloneCtx = {
    getMat: (d) =>
      d ? (dqsMat ??= graph.materialFactory.createMaterial({ ...req, useDqsSkinning: true })) : mat,
    groups: [],
    byLower: new Map(),
    meshes: [],
    pendingDqs: []
  }
  const rootNode = walkClone(graph.root, [], ctx)
  const root = rootNode instanceof THREE.Group ? rootNode : new THREE.Group()
  root.visible = false
  const dqs: DqsBind[] = ctx.pendingDqs.map(({ entry, uniformBlock }) => ({
    skinnedData: entry.skinnedData,
    boneObjs: entry.skinnedData.boneNames.map((n) => ctx.byLower.get(n.toLowerCase()) ?? null),
    boneMatricesScratch: entry.skinnedData.boneNames.map(() => [...ID_MAT4]),
    uniformBlock
  }))
  return { root, groups: ctx.groups, byLower: ctx.byLower, meshes: ctx.meshes, dqs }
}

export type GhostSlot = ReturnType<typeof cloneGhostSlot>

export function applySlotPose(
  slot: GhostSlot,
  scratchQ: THREE.Quaternion,
  cfg: {
    readonly clip: AnimationClip | null
    readonly doc: SceneDocument | null
    readonly profile?: ModelFormatProfile | null
    readonly time: number
    readonly allowed: ReadonlySet<string>
    readonly spring?: ReadonlyMap<string, Vec3>
  }
): void {
  const poses =
    cfg.clip && cfg.doc
      ? evaluateClipPose(cfg.clip, cfg.time, { doc: cfg.doc, profile: cfg.profile ?? undefined })
      : null
  for (const grp of slot.groups) {
    const sp = cfg.spring?.get(grp.name.toLowerCase())
    resetAndApplyGroupPose(grp, sp ? { rotationDeg: sp } : poses?.get(grp.name), scratchQ)
  }
  for (const mesh of slot.meshes) {
    mesh.visible =
      cfg.allowed.size === 0 ||
      ((mesh.userData.bonePath as readonly string[] | undefined) ?? []).some((b) =>
        cfg.allowed.has(b)
      )
  }
}

export function alignSlotBoneWorld(
  slot: GhostSlot,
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
  let lo = 0
  let hi = items.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if ((items[mid]?.time ?? 0) <= t) lo = mid
    else hi = mid
  }
  const a = items[lo] ?? first
  const b = items[hi] ?? last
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
