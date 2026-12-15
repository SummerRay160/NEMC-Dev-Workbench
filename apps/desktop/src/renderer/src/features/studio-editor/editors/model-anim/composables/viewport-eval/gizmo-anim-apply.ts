/** 动画子模式 Gizmo 拖拽计算与关键帧录制：负责骨骼通道映射、实时姿态预览与关键帧写入。 */
import {
  eulerFromQuat,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  subtractStanceFromBoneDelta,
  vec3Sub,
  type AnimationBlendLayer,
  type AnimationClip,
  type BoneChannel,
  type BoneGroupNode,
  type EulerOrder,
  type Keyframe,
  type ModelFormatProfile,
  type MolangVec3,
  type SceneDocument,
  type SceneNode,
  type StanceBasePoseConfig,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { TransformDragResult } from '../../gizmo'
import { resetAndApplyGroupPose, type AssembledSceneGraph } from '../../rendering'
import { upsertKeyframeOnClip } from '../../timeline/timeline-ops'
import { evaluateComposedAnimPoses, type EvaluatedBonePose } from './animation-pose-eval'

type AnimDragPayload = TransformDragResult & { readonly handleSign?: 1 | -1 }

function round4(n: number): number {
  return Number(n.toFixed(4))
}

function roundVec3(v: Vec3): Vec3 {
  return [round4(v[0]), round4(v[1]), round4(v[2])]
}

function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [round4(a[0] + b[0]), round4(a[1] + b[1]), round4(a[2] + b[2])]
}

function gizmoModeToBoneChannel(mode: AnimDragPayload['mode']): BoneChannel | null {
  if (mode === 'move') return 'position'
  if (mode === 'rotate') return 'rotation'
  if (mode === 'scale') return 'scale'
  return null
}

function findPoseForBone(
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  boneName: string
): EvaluatedBonePose | undefined {
  const direct = poses.get(boneName)
  if (direct) return direct
  const lower = boneName.toLowerCase()
  for (const [k, v] of poses.entries()) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}

function hasStanceChannelOffset(
  boneName: string,
  channel: BoneChannel,
  stance?: StanceBasePoseConfig
): boolean {
  if (!stance?.enabled || channel === 'scale') return false
  const lower = boneName.toLowerCase()
  const entry =
    stance.boneOffsets[boneName] ??
    Object.entries(stance.boneOffsets).find(([k]) => k.toLowerCase() === lower)?.[1]
  if (!entry) return false
  return channel === 'position' ? Boolean(entry.position) : Boolean(entry.rotation)
}

function stripStanceChannel(ctx: {
  readonly boneName: string
  readonly channel: BoneChannel
  readonly vec: Vec3
  readonly order: EulerOrder
  readonly stanceBasePose?: StanceBasePoseConfig
}): Vec3 {
  if (!hasStanceChannelOffset(ctx.boneName, ctx.channel, ctx.stanceBasePose)) return ctx.vec
  if (ctx.channel === 'position') {
    const sub = subtractStanceFromBoneDelta(ctx.boneName, { position: ctx.vec }, ctx.stanceBasePose)
    return sub.position ? roundVec3(sub.position) : ctx.vec
  }
  const sub = subtractStanceFromBoneDelta(
    ctx.boneName,
    { rotationQuat: quatFromEuler(ctx.vec, ctx.order), eulerOrder: ctx.order },
    ctx.stanceBasePose
  )
  return sub.rotationDeg ? roundVec3(sub.rotationDeg) : ctx.vec
}

function resolveAdditiveLayerPose(ctx: {
  readonly boneName: string
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly doc?: SceneDocument
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
}): EvaluatedBonePose | undefined {
  const addLayers = ctx.layers?.filter((l) => l.additive)
  if (!addLayers || addLayers.length === 0) return undefined
  const poses = evaluateComposedAnimPoses({
    clip: null,
    timeSec: ctx.timeSec,
    vars: ctx.vars,
    doc: ctx.doc,
    profile: ctx.profile,
    layers: addLayers
  })
  return findPoseForBone(poses, ctx.boneName)
}

function stripAdditiveChannel(opts: {
  readonly channel: BoneChannel
  readonly vec: Vec3
  readonly order: EulerOrder
  readonly addPose?: EvaluatedBonePose
}): Vec3 {
  const { addPose } = opts
  if (!addPose) return opts.vec
  if (opts.channel === 'position') {
    return addPose.position ? roundVec3(vec3Sub(opts.vec, addPose.position)) : opts.vec
  }
  if (opts.channel === 'scale') {
    if (!addPose.scale) return opts.vec
    return [
      Math.max(0.01, round4(opts.vec[0] / Math.max(1e-4, addPose.scale[0]))),
      Math.max(0.01, round4(opts.vec[1] / Math.max(1e-4, addPose.scale[1]))),
      Math.max(0.01, round4(opts.vec[2] / Math.max(1e-4, addPose.scale[2])))
    ]
  }
  const qAdd =
    addPose.rotationQuat ??
    (addPose.rotationDeg ? quatFromEuler(addPose.rotationDeg, opts.order) : null)
  if (!qAdd) return opts.vec
  const qConj: Vec4 = [-qAdd[0], -qAdd[1], -qAdd[2], qAdd[3]]
  const qBase = quatNormalize(quatMultiply(quatFromEuler(opts.vec, opts.order), qConj))
  return roundVec3(eulerFromQuat(qBase, opts.order))
}

function resolveCommitVec(ctx: {
  readonly boneName: string
  readonly channel: BoneChannel
  readonly nextVec: Vec3
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly doc?: SceneDocument
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
}): Vec3 {
  const order: EulerOrder = ctx.profile?.eulerOrder ?? 'ZYX'
  const afterStance = stripStanceChannel({
    boneName: ctx.boneName,
    channel: ctx.channel,
    vec: ctx.nextVec,
    order,
    stanceBasePose: ctx.stanceBasePose
  })
  const addPose = resolveAdditiveLayerPose(ctx)
  return stripAdditiveChannel({
    channel: ctx.channel,
    vec: afterStance,
    order,
    addPose
  })
}

export function computeAnimationBonePoseWithDrag(ctx: {
  readonly clip: AnimationClip | null
  readonly boneName: string
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly drag: AnimDragPayload
  readonly doc?: SceneDocument
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
}): {
  readonly channel: BoneChannel
  readonly nextVec: Vec3
  readonly pose: EvaluatedBonePose
} | null {
  const channel = gizmoModeToBoneChannel(ctx.drag.mode)
  if (!channel) return null
  const poses = evaluateComposedAnimPoses({
    clip: ctx.clip,
    timeSec: ctx.timeSec,
    vars: ctx.vars,
    doc: ctx.doc,
    profile: ctx.profile,
    layers: ctx.layers,
    stanceBasePose: ctx.stanceBasePose
  })
  const basePose = findPoseForBone(poses, ctx.boneName) ?? {}
  const d = ctx.drag.deltaVector
  if (channel === 'position') {
    const nextVec = addVec3(basePose.position ?? [0, 0, 0], d)
    return { channel, nextVec, pose: { ...basePose, position: nextVec } }
  }
  if (channel === 'rotation') {
    const nextVec = addVec3(basePose.rotationDeg ?? [0, 0, 0], d)
    return {
      channel,
      nextVec,
      pose: { ...basePose, rotationDeg: nextVec, rotationQuat: undefined }
    }
  }
  const cur = basePose.scale ?? [1, 1, 1]
  const nextVec: Vec3 = [
    Math.max(0.01, round4(cur[0] + d[0])),
    Math.max(0.01, round4(cur[1] + d[1])),
    Math.max(0.01, round4(cur[2] + d[2]))
  ]
  return { channel, nextVec, pose: { ...basePose, scale: nextVec } }
}

/** 解析动画模式拖拽的目标骨骼节点（选中组本身或子节点所属父骨骼组）。 */
export function resolveTargetBoneForAnimation(
  doc: SceneDocument | null,
  selectedIds: readonly string[]
): BoneGroupNode | null {
  if (!doc || selectedIds.length === 0) return null
  for (const id of selectedIds) {
    let cur: SceneNode | undefined = doc.nodes[id]
    while (cur) {
      if (cur.kind === 'group' && !cur.locked) return cur
      cur = cur.parentId ? doc.nodes[cur.parentId] : undefined
    }
  }
  return null
}

/** 在动画子模式下预览骨骼关键帧拖拽效果。 */
export function applyAnimationPreviewToGraph(ctx: {
  readonly graph: AssembledSceneGraph
  readonly bone: BoneGroupNode
  readonly clip: AnimationClip | null
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly drag: AnimDragPayload
  readonly doc?: SceneDocument
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
}): void {
  const obj = ctx.graph.nodeObjects.get(ctx.bone.id)
  if (!(obj instanceof THREE.Group)) return
  const res = computeAnimationBonePoseWithDrag({
    clip: ctx.clip,
    boneName: ctx.bone.name,
    timeSec: ctx.timeSec,
    vars: ctx.vars,
    drag: ctx.drag,
    doc: ctx.doc,
    profile: ctx.profile,
    layers: ctx.layers,
    stanceBasePose: ctx.stanceBasePose
  })
  if (res) resetAndApplyGroupPose(obj, res.pose)
}

/** 在动画子模式下提交骨骼 Gizmo 拖拽为当前时间点关键帧。 */
export function applyAnimationGizmoKeyframe(ctx: {
  readonly clips: readonly AnimationClip[]
  readonly clipId: string | null
  readonly bone: BoneGroupNode
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly drag: AnimDragPayload
  readonly doc?: SceneDocument
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
}): readonly AnimationClip[] | null {
  const clip = ctx.clips.find((c) => c.id === ctx.clipId) ?? ctx.clips[0]
  if (!clip) return null
  const res = computeAnimationBonePoseWithDrag({
    clip,
    boneName: ctx.bone.name,
    timeSec: ctx.timeSec,
    vars: ctx.vars,
    drag: ctx.drag,
    doc: ctx.doc,
    profile: ctx.profile,
    layers: ctx.layers,
    stanceBasePose: ctx.stanceBasePose
  })
  if (!res) return null
  const commitVec = resolveCommitVec({
    boneName: ctx.bone.name,
    channel: res.channel,
    nextVec: res.nextVec,
    timeSec: ctx.timeSec,
    vars: ctx.vars,
    doc: ctx.doc,
    profile: ctx.profile,
    layers: ctx.layers,
    stanceBasePose: ctx.stanceBasePose
  })
  const tRounded = Number(ctx.timeSec.toFixed(3))
  const track = clip.tracks.find(
    (tr) => tr.boneName.toLowerCase() === ctx.bone.name.toLowerCase() && tr.channel === res.channel
  )
  const existingKf = track?.keyframes.find((k) => Math.abs(k.time - tRounded) < 0.002)
  const vec: MolangVec3 = [commitVec[0], commitVec[1], commitVec[2]]
  const kf: Keyframe = existingKf
    ? { ...existingKf, dataPoints: [{ ...(existingKf.dataPoints[0] ?? {}), pre: vec }] }
    : {
        id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        time: tRounded,
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: vec }]
      }
  const updated = upsertKeyframeOnClip(clip, {
    boneName: track?.boneName ?? ctx.bone.name,
    channel: res.channel,
    keyframe: kf
  })
  return ctx.clips.map((c) => (c.id === updated.id ? updated : c))
}
