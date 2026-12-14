/** 3D 运动轨迹几何与矩阵求值辅助：骨骼世界矩阵、局部反算、关键帧补丁与切线求解。 */
import {
  composePoseWithStance,
  evaluateClipPose,
  getFormatProfile,
  solveBezierHandlesFromPoint,
  stackAnimations,
  type AnimationBlendLayer,
  type AnimationClip,
  type BoneChannel,
  type BoneGroupNode,
  type EvaluatedBonePose,
  type EulerOrder,
  type Keyframe,
  type LocatorNode,
  type ModelFormatProfile,
  type SceneDocument,
  type SceneNode,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { upsertKeyframeOnClip } from '../timeline/timeline-ops'

const DEG_TO_RAD = Math.PI / 180

export interface TrailEvalBase {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly vars?: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile
  readonly stanceBasePose?: StanceBasePoseConfig
}

export interface NodeTf {
  readonly worldPos: Vec3
  readonly worldMat: THREE.Matrix4
  readonly parentWorldMat: THREE.Matrix4
  readonly parentOrigin: Vec3
}

export const getOrder = (doc: SceneDocument, p?: ModelFormatProfile): EulerOrder =>
  (p ?? getFormatProfile(doc.formatId)).eulerOrder
const roundN = (n: number, d = 4): number => Number(n.toFixed(d))
export const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const round3 = (v: Vec3, d = 4): Vec3 => [roundN(v[0], d), roundN(v[1], d), roundN(v[2], d)]
const num0 = (x: unknown) => Number(x) || 0
const toVec3 = (v?: readonly unknown[]): Vec3 => [num0(v?.[0]), num0(v?.[1]), num0(v?.[2])]
export const findTrack = (clip: AnimationClip, name: string, ch: BoneChannel) =>
  clip.tracks.find((t) => t.boneName.toLowerCase() === name.toLowerCase() && t.channel === ch)

function nodeLocalMatrix(
  node: BoneGroupNode | LocatorNode,
  pOrigin: Vec3,
  ctx: {
    readonly poses: ReadonlyMap<string, EvaluatedBonePose>
    readonly posesLower: ReadonlyMap<string, EvaluatedBonePose>
    readonly order: EulerOrder
  }
): THREE.Matrix4 {
  const pose =
    node.kind === 'group'
      ? (ctx.poses.get(node.name) ?? ctx.posesLower.get(node.name.toLowerCase()))
      : undefined
  const d = add3(
    sub3(node.kind === 'group' ? node.origin : node.position, pOrigin),
    pose?.position ?? [0, 0, 0]
  )
  const r = node.rotation
  const mkEu = (v: Vec3) =>
    new THREE.Euler(v[0] * DEG_TO_RAD, v[1] * DEG_TO_RAD, v[2] * DEG_TO_RAD, ctx.order)
  const q = pose?.rotationQuat
    ? new THREE.Quaternion()
        .set(...pose.rotationQuat)
        .premultiply(new THREE.Quaternion().setFromEuler(mkEu(r)))
    : new THREE.Quaternion().setFromEuler(mkEu(add3(r, pose?.rotationDeg ?? [0, 0, 0])))
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...d),
    q,
    new THREE.Vector3(...(pose?.scale ?? [1, 1, 1]))
  )
}

/** 评估场景所有骨骼与定位点在指定时刻（含叠层）的世界变换。 */
export function evalWorldTransforms(
  ctx: TrailEvalBase & {
    readonly timeSec: number
    readonly layers?: readonly AnimationBlendLayer[]
  }
): Map<string, NodeTf> {
  const base = ctx.profile ?? getFormatProfile(ctx.doc.formatId)
  const profile =
    ctx.timeSec <= (ctx.clip.length || 1) + 1e-6 ? { ...base, animationLoopWrapping: false } : base
  const opts = { variables: ctx.vars, doc: ctx.doc, profile, eulerOrder: base.eulerOrder }
  const poses = ctx.layers?.length
    ? stackAnimations(
        ctx.layers.map((l) => ({ ...l, timeSec: ctx.timeSec })),
        opts
      )
    : evaluateClipPose(ctx.clip, ctx.timeSec, opts)
  if (ctx.stanceBasePose?.enabled) {
    composePoseWithStance(poses, ctx.stanceBasePose, {
      doc: ctx.doc,
      eulerOrder: base.eulerOrder
    })
  }
  const posesLower = new Map<string, EvaluatedBonePose>()
  for (const [k, v] of poses.entries()) posesLower.set(k.toLowerCase(), v)
  const res = new Map<string, NodeTf>()
  const visit = (id: string, pMat: THREE.Matrix4, pOrig: Vec3): void => {
    const node = ctx.doc.nodes[id]
    if (!node || (node.kind !== 'group' && node.kind !== 'locator')) return
    const worldMat = pMat
      .clone()
      .multiply(nodeLocalMatrix(node, pOrig, { poses, posesLower, order: base.eulerOrder }))
    const e = worldMat.elements
    res.set(node.id, {
      worldPos: [e[12] ?? 0, e[13] ?? 0, e[14] ?? 0],
      worldMat,
      parentWorldMat: pMat.clone(),
      parentOrigin: pOrig
    })
    if (node.kind === 'group') for (const cid of node.children) visit(cid, worldMat, node.origin)
  }
  for (const rid of ctx.doc.rootNodes) visit(rid, new THREE.Matrix4(), [0, 0, 0])
  return res
}

/** 解析待追踪的骨骼与定位点列表，受 maxBones 上限约束。 */
export function resolveTrailTargetNodes(
  doc: SceneDocument,
  selectedNodeIds: readonly string[],
  opts: { readonly trackedNodeIds?: readonly string[]; readonly maxBones: number }
): readonly (BoneGroupNode | LocatorNode)[] {
  const out: (BoneGroupNode | LocatorNode)[] = []
  const seen = new Set<string>()
  for (const id of opts.trackedNodeIds?.length ? opts.trackedNodeIds : selectedNodeIds) {
    let cur: SceneNode | undefined = doc.nodes[id]
    while (cur && cur.kind !== 'group' && cur.kind !== 'locator')
      cur = cur.parentId ? doc.nodes[cur.parentId] : undefined
    if (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      out.push(cur)
      if (out.length >= opts.maxBones) break
    }
  }
  return out
}

/** 将贝塞尔关键帧的局部偏移手柄转换到世界坐标。 */
export function bezierHandlesWorld(kf: Keyframe, node: BoneGroupNode, tf: NodeTf) {
  if (kf.interpolation !== 'bezier') return {}
  const base = add3(
    sub3(node.origin, tf.parentOrigin),
    toVec3(kf.dataPoints[0]?.post ?? kf.dataPoints[0]?.pre)
  )
  const toW = (o?: Vec3) =>
    o
      ? (new THREE.Vector3(...add3(base, o)).applyMatrix4(tf.parentWorldMat).toArray() as Vec3)
      : undefined
  return { right: toW(kf.bezierRightValue), left: toW(kf.bezierLeftValue) }
}

/** 将世界目标坐标反算为骨骼在父节点局部空间下的动画偏移量。 */
export function worldToLocalAnim(worldPos: Vec3, node: BoneGroupNode, tf: NodeTf): Vec3 {
  const lp = new THREE.Vector3(...worldPos).applyMatrix4(tf.parentWorldMat.clone().invert())
  return round3(sub3([lp.x, lp.y, lp.z], sub3(node.origin, tf.parentOrigin)), 6)
}

/** 解析骨骼或定位点对应的位移/旋转主轨道。 */
export function resolvePrimaryTrack(
  doc: SceneDocument,
  clip: AnimationClip,
  node: BoneGroupNode | LocatorNode
) {
  let cur: SceneNode | undefined = node
  while (cur) {
    const pos = findTrack(clip, cur.name, 'position')
    const rot = findTrack(clip, cur.name, 'rotation')
    if (pos || rot) return { posTrack: pos, primaryTrack: pos ?? rot }
    if (node.kind !== 'locator') break
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined
  }
  return { posTrack: undefined, primaryTrack: undefined }
}

/** 写入或覆盖指定骨骼通道的关键帧数值（清除旧 post 断点）。 */
export function patchChannelKf(
  clip: AnimationClip,
  boneName: string,
  opts: { readonly channel: 'position' | 'rotation'; readonly timeSec: number; readonly vec: Vec3 }
): AnimationClip {
  const track = findTrack(clip, boneName, opts.channel)
  const ex = track?.keyframes.find((k) => Math.abs(k.time - opts.timeSec) <= 1e-4)
  const keyframe: Keyframe = ex
    ? { ...ex, dataPoints: [{ pre: opts.vec }] }
    : {
        id: `kf_trail_${Math.round(opts.timeSec * 1000)}`,
        time: roundN(opts.timeSec),
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: opts.vec }]
      }
  const targetBone = track?.boneName ?? boneName
  return upsertKeyframeOnClip(clip, { boneName: targetBone, channel: opts.channel, keyframe })
}

/** 反算三轴贝塞尔切线手柄时间与数值偏移并写入关键帧。 */
export function applyTangentDragOnKeyframe(p: {
  readonly clip: AnimationClip
  readonly boneName: string
  readonly kf: Keyframe
  readonly neighbor: Keyframe
  readonly side: 'left' | 'right'
  readonly target: Vec3
  readonly locked: boolean
}): AnimationClip {
  const dt = Math.max(1e-3, Math.abs(p.neighbor.time - p.kf.time) || 0.5)
  const vSelf = toVec3(p.kf.dataPoints[0]?.post ?? p.kf.dataPoints[0]?.pre)
  const vNeigh = toVec3(p.neighbor.dataPoints[0]?.pre)
  const isR = p.side === 'right'
  const ax = (vec: Vec3 | undefined, fb: number, axis: 0 | 1 | 2) => (vec ? vec[axis] : fb)
  const solveAxis = (axis: 0 | 1 | 2) => {
    const [v0, v1] = isR ? [vSelf[axis], vNeigh[axis]] : [vNeigh[axis], vSelf[axis]]
    return solveBezierHandlesFromPoint({
      dt,
      v0,
      v1,
      tNorm: isR ? 1 / 3 : 2 / 3,
      targetValue: p.target[axis],
      side: p.side,
      currentSegment: {
        dt,
        v0,
        v1,
        rightTime: ax(p.kf.bezierRightTime, dt / 3, axis),
        rightValue: ax(p.kf.bezierRightValue, 0, axis),
        leftTime: ax(p.kf.bezierLeftTime, -dt / 3, axis),
        leftValue: ax(p.kf.bezierLeftValue, 0, axis)
      },
      locked: p.locked
    })
  }
  const [sx, sy, sz] = [solveAxis(0), solveAxis(1), solveAxis(2)]
  const pick = (k: 'rightTime' | 'rightValue' | 'leftTime' | 'leftValue'): Vec3 =>
    round3([sx[k], sy[k], sz[k]], 5)
  return upsertKeyframeOnClip(p.clip, {
    boneName: p.boneName,
    channel: 'position',
    keyframe: {
      ...p.kf,
      bezierRightTime: pick('rightTime'),
      bezierRightValue: pick('rightValue'),
      bezierLeftTime: pick('leftTime'),
      bezierLeftValue: pick('leftValue')
    }
  })
}
