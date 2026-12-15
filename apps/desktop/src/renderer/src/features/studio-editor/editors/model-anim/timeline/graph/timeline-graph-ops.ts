/** 曲线编辑器纯数学与关键帧手柄更新算子：三轴采样、缓动预设与贝塞尔手柄写入。 */
import {
  evaluateClampedBezier,
  interpolateCatmullRom,
  interpolateLinear,
  interpolateStep,
  resolveCatmullNeighbors,
  solveBezierHandlesFromPoint,
  type BezierSegment,
  type BoneChannel,
  type BoneTrack,
  type Keyframe,
  type MolangScalar,
  type SolvedBezierHandles,
  type Vec3
} from '@workbench/mc-model-anim-engine'

export type GraphEasingPreset = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'clampedSmooth'

export interface CurveSamplePoint {
  readonly time: number
  readonly value: number
}

function readAxisScalar(val: MolangScalar | undefined, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback
}

export function readKeyframeVec3(
  kf: Keyframe,
  channel: BoneChannel,
  side: 'pre' | 'post' = 'pre'
): Vec3 {
  const fb = channel === 'scale' ? 1 : 0
  const dp = kf.dataPoints[0]
  const vec = side === 'post' ? (dp?.post ?? dp?.pre) : dp?.pre
  return [readAxisScalar(vec?.[0], fb), readAxisScalar(vec?.[1], fb), readAxisScalar(vec?.[2], fb)]
}

function buildBezierSegmentForAxis(opts: {
  readonly k0: Keyframe
  readonly k1: Keyframe
  readonly axis: 0 | 1 | 2
  readonly channel: BoneChannel
}): BezierSegment {
  const dt = Math.max(1e-6, opts.k1.time - opts.k0.time)
  const v0 = readKeyframeVec3(opts.k0, opts.channel, 'post')[opts.axis]
  const v1 = readKeyframeVec3(opts.k1, opts.channel, 'pre')[opts.axis]
  return {
    dt,
    v0,
    v1,
    rightTime: opts.k0.bezierRightTime?.[opts.axis] ?? dt / 3,
    rightValue: opts.k0.bezierRightValue?.[opts.axis] ?? 0,
    leftTime: opts.k1.bezierLeftTime?.[opts.axis] ?? -dt / 3,
    leftValue: opts.k1.bezierLeftValue?.[opts.axis] ?? 0
  }
}

function isDataPointDiscontinuous(dp: Keyframe['dataPoints'][number] | undefined): boolean {
  if (!dp?.post) return false
  for (let i = 0; i < 3; i++) {
    const a = dp.pre[i]
    const b = dp.post[i]
    if (typeof a === 'number' && typeof b === 'number') {
      if (Math.abs(a - b) > 1e-6) return true
    } else if (a !== b) {
      return true
    }
  }
  return false
}

function evaluateSegmentAxis(opts: {
  readonly sorted: readonly Keyframe[]
  readonly idx: number
  readonly u: number
  readonly axis: 0 | 1 | 2
  readonly channel: BoneChannel
}): number {
  const k0 = opts.sorted[opts.idx]
  const k1 = opts.sorted[opts.idx + 1]
  if (!k0 || !k1) return 0
  const v0 = readKeyframeVec3(k0, opts.channel, 'post')[opts.axis]
  const v1 = readKeyframeVec3(k1, opts.channel, 'pre')[opts.axis]
  if (k0.interpolation === 'step') return interpolateStep(v0, v1, opts.u)
  if (k0.interpolation === 'catmullrom') {
    const [iPrev, , , iNext] = resolveCatmullNeighbors(opts.idx, opts.sorted.length, false)
    const km1 = opts.sorted[iPrev] ?? k0
    const kp2 = opts.sorted[iNext] ?? k1
    const pm1 = readKeyframeVec3(km1, opts.channel, 'post')[opts.axis]
    const p2 = readKeyframeVec3(kp2, opts.channel, 'pre')[opts.axis]
    return interpolateCatmullRom([pm1, v0, v1, p2], opts.u)
  }
  if (k0.interpolation === 'bezier' || k1.interpolation === 'bezier') {
    const seg = buildBezierSegmentForAxis({ k0, k1, axis: opts.axis, channel: opts.channel })
    const breakDiscontinuity =
      isDataPointDiscontinuous(k0.dataPoints[0]) || isDataPointDiscontinuous(k1.dataPoints[0])
    return evaluateClampedBezier(seg, opts.u, { breakDiscontinuity })
  }
  return interpolateLinear(v0, v1, opts.u)
}

function evaluateTrackAxisAtTime(opts: {
  readonly sorted: readonly Keyframe[]
  readonly time: number
  readonly axis: 0 | 1 | 2
  readonly channel: BoneChannel
}): number {
  const { sorted, time, axis, channel } = opts
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  if (!first || !last) return channel === 'scale' ? 1 : 0
  if (time <= first.time) return readKeyframeVec3(first, channel, 'pre')[axis]
  if (time >= last.time) return readKeyframeVec3(last, channel, 'post')[axis]
  for (let i = 0; i < sorted.length - 1; i++) {
    const k0 = sorted[i]
    const k1 = sorted[i + 1]
    if (!k0 || !k1 || time > k1.time) continue
    const dt = k1.time - k0.time
    const u = dt <= 1e-8 ? 0 : (time - k0.time) / dt
    return evaluateSegmentAxis({ sorted, idx: i, u, axis, channel })
  }
  return readKeyframeVec3(last, channel, 'post')[axis]
}

/** 采样单轴曲线在可见时间区间内的绘制点序列。 */
export function sampleChannelCurvePoints(opts: {
  readonly track: BoneTrack
  readonly axis: 0 | 1 | 2
  readonly tMin: number
  readonly tMax: number
  readonly sampleCount: number
}): readonly CurveSamplePoint[] {
  const sorted = [...opts.track.keyframes].sort((a, b) => a.time - b.time)
  if (sorted.length === 0) return []
  const count = Math.max(2, opts.sampleCount)
  const span = Math.max(1e-4, opts.tMax - opts.tMin)
  const points: CurveSamplePoint[] = []
  for (let i = 0; i <= count; i++) {
    const time = opts.tMin + (span * i) / count
    points.push({
      time,
      value: evaluateTrackAxisAtTime({
        sorted,
        time,
        axis: opts.axis,
        channel: opts.track.channel
      })
    })
  }
  return points
}

function patchVec3Axis(opts: {
  readonly base: Vec3 | undefined
  readonly axis: 0 | 1 | 2
  readonly value: number
  readonly fb: Vec3
}): Vec3 {
  const next: [number, number, number] = [
    opts.base?.[0] ?? opts.fb[0],
    opts.base?.[1] ?? opts.fb[1],
    opts.base?.[2] ?? opts.fb[2]
  ]
  next[opts.axis] = Number(opts.value.toFixed(6))
  return next
}

/** 将求解后的单轴贝塞尔手柄写回关键帧。 */
export function patchKeyframeBezierHandles(opts: {
  readonly keyframe: Keyframe
  readonly axis: 0 | 1 | 2
  readonly solved: SolvedBezierHandles
  readonly dt: number
  readonly updateRight: boolean
  readonly updateLeft: boolean
}): Keyframe {
  const dt = Math.max(0.01, opts.dt)
  const rFb: Vec3 = [dt / 3, dt / 3, dt / 3]
  const lFb: Vec3 = [-dt / 3, -dt / 3, -dt / 3]
  const zFb: Vec3 = [0, 0, 0]
  return {
    ...opts.keyframe,
    interpolation: 'bezier',
    ...(opts.updateRight
      ? {
          bezierRightTime: patchVec3Axis({
            base: opts.keyframe.bezierRightTime,
            axis: opts.axis,
            value: opts.solved.rightTime,
            fb: rFb
          }),
          bezierRightValue: patchVec3Axis({
            base: opts.keyframe.bezierRightValue,
            axis: opts.axis,
            value: opts.solved.rightValue,
            fb: zFb
          })
        }
      : {}),
    ...(opts.updateLeft
      ? {
          bezierLeftTime: patchVec3Axis({
            base: opts.keyframe.bezierLeftTime,
            axis: opts.axis,
            value: opts.solved.leftTime,
            fb: lFb
          }),
          bezierLeftValue: patchVec3Axis({
            base: opts.keyframe.bezierLeftValue,
            axis: opts.axis,
            value: opts.solved.leftValue,
            fb: zFb
          })
        }
      : {})
  }
}

/** 根据拖拽指针时间与数值反算当前关键帧的新贝塞尔手柄。 */
export function solveDraggedBezierKeyframe(opts: {
  readonly track: BoneTrack
  readonly keyframeId: string
  readonly axis: 0 | 1 | 2
  readonly side: 'left' | 'right'
  readonly pointerTime: number
  readonly pointerValue: number
  readonly locked: boolean
}): Keyframe | null {
  const sorted = [...opts.track.keyframes].sort((a, b) => a.time - b.time)
  const idx = sorted.findIndex((k) => k.id === opts.keyframeId)
  const kf = sorted[idx]
  if (!kf) return null
  const k0 = opts.side === 'right' ? kf : (sorted[idx - 1] ?? kf)
  const k1 = opts.side === 'right' ? (sorted[idx + 1] ?? kf) : kf
  const dt = Math.max(0.1, k1.time - k0.time)
  const seg = buildBezierSegmentForAxis({ k0, k1, axis: opts.axis, channel: opts.track.channel })
  const rawNorm =
    opts.side === 'right'
      ? (opts.pointerTime - kf.time) / dt
      : 1 + (opts.pointerTime - kf.time) / dt
  const solved = solveBezierHandlesFromPoint({
    dt,
    v0: seg.v0,
    v1: seg.v1,
    tNorm: Math.min(1, Math.max(0, rawNorm)),
    targetValue: opts.pointerValue,
    side: opts.side,
    currentSegment: seg,
    locked: opts.locked
  })
  return patchKeyframeBezierHandles({
    keyframe: kf,
    axis: opts.axis,
    solved,
    dt,
    updateRight: opts.locked || opts.side === 'right',
    updateLeft: opts.locked || opts.side === 'left'
  })
}

const PRESET_FACTORS: Readonly<Record<GraphEasingPreset, readonly [number, number]>> = {
  linear: [0.33, -0.33],
  easeIn: [0.42, -0.1],
  easeOut: [0.1, -0.42],
  easeInOut: [0.42, -0.42],
  clampedSmooth: [0.38, -0.38]
}

/** 按指定缓动预设更新关键帧（及相邻段）的贝塞尔手柄。 */
export function applyGraphEasingPreset(opts: {
  readonly keyframe: Keyframe
  readonly preset: GraphEasingPreset
  readonly dtNext: number
}): Keyframe {
  if (opts.preset === 'linear') {
    return { ...opts.keyframe, interpolation: 'linear' }
  }
  const [rf, lf] = PRESET_FACTORS[opts.preset]
  const dt = Math.max(0.05, opts.dtNext)
  const rt = Number((dt * rf).toFixed(4))
  const lt = Number((dt * lf).toFixed(4))
  return {
    ...opts.keyframe,
    interpolation: 'bezier',
    bezierRightTime: [rt, rt, rt],
    bezierRightValue: [0, 0, 0],
    bezierLeftTime: [lt, lt, lt],
    bezierLeftValue: [0, 0, 0]
  }
}
