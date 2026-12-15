/** 3D 运动轨迹采样与关键帧/切线反算：支持局部位移精确反解与单骨旋转增量近似（无多骨 IK）。 */
import {
  eulerFromQuat,
  type AnimationBlendLayer,
  type AnimationClip,
  type BoneGroupNode,
  type InterpolationMode,
  type LocatorNode,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  applyTangentDragOnKeyframe,
  bezierHandlesWorld,
  evalWorldTransforms,
  findTrack,
  getOrder,
  patchChannelKf,
  resolvePrimaryTrack,
  resolveTrailTargetNodes,
  round3,
  sub3,
  worldToLocalAnim,
  type NodeTf,
  type TrailEvalBase
} from './motion-trail-math'

export const MAX_TRAIL_BONES = 8

interface TrailSamplePoint {
  readonly time: number
  readonly worldPos: Vec3
}
export interface TrailKeyframePoint {
  readonly keyframeId: string
  readonly time: number
  readonly worldPos: Vec3
  readonly hasPositionTrack: boolean
  readonly interpolation: InterpolationMode
  readonly bezierRightHandleWorld?: Vec3
  readonly bezierLeftHandleWorld?: Vec3
}
export interface BoneTrailData {
  readonly nodeId: string
  readonly boneName: string
  readonly nodeKind: 'group' | 'locator'
  readonly samples: readonly TrailSamplePoint[]
  readonly keyframes: readonly TrailKeyframePoint[]
}
export interface TrailSampleInput extends TrailEvalBase {
  readonly selectedNodeIds: readonly string[]
  readonly trackedNodeIds?: readonly string[]
  readonly startTime?: number
  readonly endTime?: number
  readonly sampleSteps?: number
  readonly layers?: readonly AnimationBlendLayer[]
}
export interface TrailDragSolveInput extends TrailEvalBase {
  readonly nodeId: string
  readonly timeSec: number
  readonly targetWorldPos: Vec3
  readonly unlockPosition?: boolean
}
export interface TrailDragSolveResult {
  readonly clip: AnimationClip
  readonly applied: boolean
  readonly mode: 'position' | 'rotation'
  readonly targetBoneName: string
  readonly suggestUnlockPosition: boolean
  readonly solvedLocalValue?: Vec3
}
export interface TrailTangentDragInput extends TrailEvalBase {
  readonly nodeId: string
  readonly keyframeId: string
  readonly side: 'left' | 'right'
  readonly targetWorldPos: Vec3
  readonly locked?: boolean
}

/** 采样选中骨骼/定位点在给定时间窗内的 3D 运动轨迹与关键帧句柄坐标。 */
export function sampleBoneTrailPoints(input: TrailSampleInput): readonly BoneTrailData[] {
  const targets = resolveTrailTargetNodes(input.doc, input.selectedNodeIds, {
    trackedNodeIds: input.trackedNodeIds,
    maxBones: MAX_TRAIL_BONES
  })
  if (!targets.length) return []
  const t0 = Math.max(0, input.startTime ?? 0)
  const t1 = Math.max(t0 + 1e-4, input.endTime ?? Math.max(0.1, input.clip.length || 1))
  const steps = Math.max(2, Math.min(120, Math.round(input.sampleSteps ?? 24)))
  const samplesMap = new Map<string, TrailSamplePoint[]>(targets.map((n) => [n.id, []]))
  for (let i = 0; i <= steps; i++) {
    const timeSec = t0 + ((t1 - t0) * i) / steps
    const tfs = evalWorldTransforms({ ...input, timeSec })
    for (const node of targets) {
      const tf = tfs.get(node.id)
      if (tf) samplesMap.get(node.id)?.push({ time: timeSec, worldPos: tf.worldPos })
    }
  }
  return targets.map((node) => {
    const { posTrack, primaryTrack } = resolvePrimaryTrack(input.doc, input.clip, node)
    const keyframes: TrailKeyframePoint[] = []
    for (const kf of [...(primaryTrack?.keyframes ?? [])].sort((a, b) => a.time - b.time)) {
      if (kf.time < t0 - 1e-6 || kf.time > t1 + 1e-6) continue
      const tf = evalWorldTransforms({ ...input, timeSec: kf.time }).get(node.id)
      if (!tf) continue
      const h = posTrack && node.kind === 'group' ? bezierHandlesWorld(kf, node, tf) : {}
      keyframes.push({
        keyframeId: kf.id,
        time: kf.time,
        worldPos: tf.worldPos,
        hasPositionTrack: Boolean(posTrack) && node.kind === 'group',
        interpolation: kf.interpolation,
        bezierRightHandleWorld: h.right,
        bezierLeftHandleWorld: h.left
      })
    }
    return {
      nodeId: node.id,
      boneName: node.name,
      nodeKind: node.kind,
      samples: samplesMap.get(node.id) ?? [],
      keyframes
    }
  })
}

const mkDragRes = (
  clip: AnimationClip,
  targetBoneName: string,
  extra?: Partial<TrailDragSolveResult>
): TrailDragSolveResult => ({
  clip,
  applied: false,
  mode: 'rotation',
  targetBoneName,
  suggestUnlockPosition: false,
  ...extra
})

function solveSingleBoneRotation(
  input: TrailDragSolveInput,
  node: BoneGroupNode | LocatorNode,
  tfs: Map<string, NodeTf>
): TrailDragSolveResult {
  const tf = tfs.get(node.id)
  const parent = node.parentId ? input.doc.nodes[node.parentId] : undefined
  const pTf = parent ? tfs.get(parent.id) : undefined
  if (!tf || !parent || parent.kind !== 'group' || !pTf)
    return mkDragRes(input.clip, node.name, { suggestUnlockPosition: true })
  const pivot = new THREE.Vector3(...pTf.worldPos)
  const before = new THREE.Vector3(...tf.worldPos).sub(pivot)
  const after = new THREE.Vector3(...input.targetWorldPos).sub(pivot)
  const [lenB, lenA] = [before.length(), after.length()]
  if (lenB <= 1e-5 || lenA <= 1e-5)
    return mkDragRes(input.clip, parent.name, { suggestUnlockPosition: true })
  const qDelta = new THREE.Quaternion().setFromUnitVectors(before.normalize(), after.normalize())
  const qM = (m: THREE.Matrix4) => new THREE.Quaternion().setFromRotationMatrix(m)
  const qL = qM(pTf.parentWorldMat)
    .invert()
    .multiply(qDelta.multiply(qM(pTf.worldMat)))
  const eu = eulerFromQuat([qL.x, qL.y, qL.z, qL.w], getOrder(input.doc, input.profile))
  const vec = round3(sub3(eu, parent.rotation))
  return mkDragRes(
    patchChannelKf(input.clip, parent.name, { channel: 'rotation', timeSec: input.timeSec, vec }),
    parent.name,
    { applied: true, suggestUnlockPosition: Math.abs(lenA - lenB) > 0.25, solvedLocalValue: vec }
  )
}

/** 拖拽 3D 轨迹关键帧控制点：位移骨精确反解局部位置，纯旋转骨按单骨旋转增量近似或提示解锁。 */
export function solveTrailKeyframeDrag(input: TrailDragSolveInput): TrailDragSolveResult {
  const node = input.doc.nodes[input.nodeId]
  if (!node || (node.kind !== 'group' && node.kind !== 'locator')) return mkDragRes(input.clip, '')
  const tfs = evalWorldTransforms(input)
  const tf = tfs.get(node.id)
  if (!tf) return mkDragRes(input.clip, node.name)
  if (
    node.kind === 'group' &&
    (findTrack(input.clip, node.name, 'position') || input.unlockPosition)
  ) {
    const vec = worldToLocalAnim(input.targetWorldPos, node, tf)
    return mkDragRes(
      patchChannelKf(input.clip, node.name, { channel: 'position', timeSec: input.timeSec, vec }),
      node.name,
      { applied: true, mode: 'position', solvedLocalValue: vec }
    )
  }
  return solveSingleBoneRotation(input, node, tfs)
}

/** 拖拽 3D 运动轨迹贝塞尔切线手柄，反算对应位置关键帧的左右手柄时间与数值偏移。 */
export function solveTrailTangentDrag(input: TrailTangentDragInput): AnimationClip {
  const node = input.doc.nodes[input.nodeId]
  const track = node?.kind === 'group' ? findTrack(input.clip, node.name, 'position') : undefined
  if (!track || node?.kind !== 'group') return input.clip
  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time)
  const idx = sorted.findIndex((k) => k.id === input.keyframeId)
  const kf = sorted[idx]
  const tf = kf ? evalWorldTransforms({ ...input, timeSec: kf.time }).get(node.id) : undefined
  if (!kf || !tf) return input.clip
  const neighbor = (input.side === 'right' ? sorted[idx + 1] : sorted[idx - 1]) ?? kf
  return applyTangentDragOnKeyframe({
    clip: input.clip,
    boneName: track.boneName,
    kf,
    neighbor,
    side: input.side,
    target: worldToLocalAnim(input.targetWorldPos, node, tf),
    locked: input.locked ?? true
  })
}
