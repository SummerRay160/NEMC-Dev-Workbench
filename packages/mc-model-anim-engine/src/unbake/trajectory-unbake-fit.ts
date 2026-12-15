/** 轨迹抽稀分段拟合与 ClampedBezier 误差验证辅助函数。 */
import { clampBezierSegmentHandles, evaluateClampedBezier } from '../animation'
import type { Keyframe, Vec3 } from '../ir'

interface MutableKfHandles {
  bezierLeftTime?: Vec3
  bezierLeftValue?: Vec3
  bezierRightTime?: Vec3
  bezierRightValue?: Vec3
}

export interface SegmentFitResult {
  readonly interpolation: 'bezier' | 'linear'
  readonly handles?: {
    readonly rightTime: Vec3
    readonly rightValue: Vec3
    readonly leftTime: Vec3
    readonly leftValue: Vec3
  }
}

export const round4 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(4)))
export const roundVec3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])]

function findBracketIndex(times: readonly number[], targetTime: number): number {
  let lo = 0
  let hi = times.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if ((times[mid] as number) <= targetTime) lo = mid
    else hi = mid
  }
  return lo
}

/** 在有序时间序列上对指定时刻进行线性重采样。 */
export function interpolatePointAtTime(
  times: readonly number[],
  points: readonly Vec3[],
  targetTime: number
): Vec3 {
  const n = times.length
  if (n === 0) return [0, 0, 0]
  if (n === 1 || targetTime <= (times[0] as number)) return points[0] as Vec3
  if (targetTime >= (times[n - 1] as number)) return points[n - 1] as Vec3
  const lo = findBracketIndex(times, targetTime)
  const t0 = times[lo] as number
  const t1 = times[lo + 1] as number
  const span = t1 - t0
  const alpha = span > 1e-8 ? (targetTime - t0) / span : 0
  const a = points[lo] as Vec3
  const b = points[lo + 1] as Vec3
  return [a[0] + (b[0] - a[0]) * alpha, a[1] + (b[1] - a[1]) * alpha, a[2] + (b[2] - a[2]) * alpha]
}

function solveFallbackSlopeHandles(opts: {
  readonly times: readonly number[]
  readonly points: readonly Vec3[]
  readonly i0: number
  readonly i1: number
  readonly ax: 0 | 1 | 2
}): readonly [number, number] {
  const { times, points, i0, i1, ax } = opts
  const dt = Math.max(1e-8, (times[i1] ?? 0) - (times[i0] ?? 0))
  const v0 = (points[i0] as Vec3)[ax]
  const v1 = (points[i1] as Vec3)[ax]
  const nextIdx = Math.min(i1, i0 + 1)
  const prevIdx = Math.max(i0, i1 - 1)
  const dt0 = Math.max(1e-8, (times[nextIdx] ?? 0) - (times[i0] ?? 0))
  const dt1 = Math.max(1e-8, (times[i1] ?? 0) - (times[prevIdx] ?? 0))
  const sOut = ((points[nextIdx] as Vec3)[ax] - v0) / dt0
  const sIn = (v1 - (points[prevIdx] as Vec3)[ax]) / dt1
  const third = dt / 3
  return [sOut * third, -sIn * third]
}

function solveLeastSquaresAxisHandles(opts: {
  readonly times: readonly number[]
  readonly points: readonly Vec3[]
  readonly i0: number
  readonly i1: number
  readonly ax: 0 | 1 | 2
}): readonly [number, number] {
  const { times, points, i0, i1, ax } = opts
  if (i1 - i0 < 2) return solveFallbackSlopeHandles(opts)
  const t0 = times[i0] ?? 0
  const dt = Math.max(1e-8, (times[i1] ?? t0) - t0)
  const v0 = (points[i0] as Vec3)[ax]
  const v1 = (points[i1] as Vec3)[ax]
  let [m00, m01, m11, b0, b1] = [0, 0, 0, 0, 0]
  for (let i = i0 + 1; i < i1; i++) {
    const a = ((times[i] ?? t0) - t0) / dt
    const inv = 1 - a
    const phi0 = 3 * inv * inv * a
    const phi1 = 3 * inv * a * a
    const base = inv * inv * (inv + 3 * a) * v0 + a * a * (3 * inv + a) * v1
    const target = (points[i] as Vec3)[ax] - base
    m00 += phi0 * phi0
    m01 += phi0 * phi1
    m11 += phi1 * phi1
    b0 += phi0 * target
    b1 += phi1 * target
  }
  const det = m00 * m11 - m01 * m01
  if (det <= 1e-10) return solveFallbackSlopeHandles(opts)
  return [(b0 * m11 - b1 * m01) / det, (m00 * b1 - m01 * b0) / det]
}

function buildClampedSegmentHandles(opts: {
  readonly times: readonly number[]
  readonly points: readonly Vec3[]
  readonly i0: number
  readonly i1: number
}): SegmentFitResult['handles'] {
  const { times, points, i0, i1 } = opts
  const dt = Math.max(1e-8, (times[i1] ?? 0) - (times[i0] ?? 0))
  const v0 = roundVec3(points[i0] as Vec3)
  const v1 = roundVec3(points[i1] as Vec3)
  const third = round4(dt / 3)
  const clamped = ([0, 1, 2] as const).map((ax) => {
    const [rv, lv] = solveLeastSquaresAxisHandles({ times, points, i0, i1, ax })
    return clampBezierSegmentHandles({
      dt,
      v0: v0[ax],
      v1: v1[ax],
      rightTime: third,
      rightValue: rv,
      leftTime: -third,
      leftValue: lv
    })
  })
  const [c0, c1, c2] = clamped
  if (!c0 || !c1 || !c2) return undefined
  return {
    rightTime: [round4(c0.rightTime), round4(c1.rightTime), round4(c2.rightTime)],
    rightValue: [round4(c0.rightValue), round4(c1.rightValue), round4(c2.rightValue)],
    leftTime: [round4(c0.leftTime), round4(c1.leftTime), round4(c2.leftTime)],
    leftValue: [round4(c0.leftValue), round4(c1.leftValue), round4(c2.leftValue)]
  }
}

function evalBezierAxisPoint(
  seg: {
    readonly dt: number
    readonly v0: number
    readonly v1: number
    readonly handles: NonNullable<SegmentFitResult['handles']>
  },
  ax: 0 | 1 | 2,
  alpha: number
): number {
  return evaluateClampedBezier(
    {
      dt: seg.dt,
      v0: seg.v0,
      v1: seg.v1,
      rightTime: seg.handles.rightTime[ax],
      rightValue: seg.handles.rightValue[ax],
      leftTime: seg.handles.leftTime[ax],
      leftValue: seg.handles.leftValue[ax]
    },
    alpha
  )
}

function measureSegmentError(opts: {
  readonly times: readonly number[]
  readonly points: readonly Vec3[]
  readonly i0: number
  readonly i1: number
  readonly handles?: SegmentFitResult['handles']
}): { readonly maxErr: number; readonly maxIdx: number } {
  const { times, points, i0, i1, handles } = opts
  const t0 = round4(times[i0] ?? 0)
  const t1 = round4(times[i1] ?? t0)
  const dt = Math.max(1e-8, t1 - t0)
  const v0 = roundVec3(points[i0] as Vec3)
  const v1 = roundVec3(points[i1] as Vec3)
  let [maxErr, maxIdx] = [-1, -1]
  for (let i = i0 + 1; i < i1; i++) {
    const alpha = Math.max(0, Math.min(1, ((times[i] ?? t0) - t0) / dt))
    const p = points[i] as Vec3
    const ex = handles
      ? evalBezierAxisPoint({ dt, v0: v0[0], v1: v1[0], handles }, 0, alpha)
      : v0[0] + (v1[0] - v0[0]) * alpha
    const ey = handles
      ? evalBezierAxisPoint({ dt, v0: v0[1], v1: v1[1], handles }, 1, alpha)
      : v0[1] + (v1[1] - v0[1]) * alpha
    const ez = handles
      ? evalBezierAxisPoint({ dt, v0: v0[2], v1: v1[2], handles }, 2, alpha)
      : v0[2] + (v1[2] - v0[2]) * alpha
    const err = Math.hypot(p[0] - ex, p[1] - ey, p[2] - ez)
    if (err > maxErr) [maxErr, maxIdx] = [err, i]
  }
  return { maxErr, maxIdx }
}

/** 验证并递归细化每段 ClampedBezier / 线性插值，确保所有采样点误差不超过 tolerance。 */
export function fitVerifiedTrackSegments(opts: {
  readonly times: readonly number[]
  readonly points: readonly Vec3[]
  readonly initialIndices: readonly number[]
  readonly tolerance: number
  readonly fitCurves: boolean
}): { readonly indices: number[]; readonly segments: SegmentFitResult[] } {
  const outIndices: number[] = [opts.initialIndices[0] ?? 0]
  const outSegments: SegmentFitResult[] = []

  const processInterval = (i0: number, i1: number): void => {
    if (!opts.fitCurves || i1 - i0 <= 1) {
      outIndices.push(i1)
      outSegments.push({ interpolation: 'linear' })
      return
    }
    const handles = buildClampedSegmentHandles({ times: opts.times, points: opts.points, i0, i1 })
    const bezErr = handles
      ? measureSegmentError({ times: opts.times, points: opts.points, i0, i1, handles })
      : { maxErr: Infinity, maxIdx: -1 }
    if (bezErr.maxErr <= opts.tolerance) {
      outIndices.push(i1)
      outSegments.push({ interpolation: 'bezier', handles })
      return
    }
    const linErr = measureSegmentError({ times: opts.times, points: opts.points, i0, i1 })
    if (linErr.maxErr <= opts.tolerance) {
      outIndices.push(i1)
      outSegments.push({ interpolation: 'linear' })
      return
    }
    const splitIdx = bezErr.maxErr <= linErr.maxErr ? bezErr.maxIdx : linErr.maxIdx
    if (splitIdx <= i0 || splitIdx >= i1) {
      outIndices.push(i1)
      outSegments.push({ interpolation: 'linear' })
      return
    }
    processInterval(i0, splitIdx)
    processInterval(splitIdx, i1)
  }

  for (let k = 0; k < opts.initialIndices.length - 1; k++) {
    processInterval(opts.initialIndices[k] as number, opts.initialIndices[k + 1] as number)
  }
  return { indices: outIndices, segments: outSegments }
}

function applyLinearBoundaryHandles(opts: {
  readonly kf0: Keyframe
  readonly kf1: Keyframe
  readonly h0: MutableKfHandles
  readonly h1: MutableKfHandles
}): void {
  const { kf0, kf1, h0, h1 } = opts
  const third = round4(Math.max(1e-8, kf1.time - kf0.time) / 3)
  const p0 = kf0.dataPoints[0]?.pre as Vec3 | undefined
  const p1 = kf1.dataPoints[0]?.pre as Vec3 | undefined
  if (!p0 || !p1) return
  const dv: Vec3 = [
    round4((p1[0] - p0[0]) / 3),
    round4((p1[1] - p0[1]) / 3),
    round4((p1[2] - p0[2]) / 3)
  ]
  h0.bezierRightTime = [third, third, third]
  h0.bezierRightValue = dv
  h1.bezierLeftTime = [-third, -third, -third]
  h1.bezierLeftValue = [-dv[0], -dv[1], -dv[2]]
}

function writeSegmentPairHandles(
  kfs: readonly Keyframe[],
  handles: readonly MutableKfHandles[],
  ctx: { readonly segments: readonly SegmentFitResult[]; readonly index: number }
): void {
  const k = ctx.index
  const seg = ctx.segments[k]
  const [kf0, kf1, h0, h1] = [kfs[k], kfs[k + 1], handles[k], handles[k + 1]]
  if (!seg || !kf0 || !kf1 || !h0 || !h1) return
  if (seg.interpolation === 'bezier' && seg.handles) {
    h0.bezierRightTime = seg.handles.rightTime
    h0.bezierRightValue = seg.handles.rightValue
    h1.bezierLeftTime = seg.handles.leftTime
    h1.bezierLeftValue = seg.handles.leftValue
    return
  }
  if (kf0.interpolation === 'bezier' || kf1.interpolation === 'bezier') {
    // 相邻段为 bezier 时，求值器按双端 bezier 解析本段；写入 1/3 线性句柄防止退化为 S 曲线
    applyLinearBoundaryHandles({ kf0, kf1, h0, h1 })
  }
}

/** 将验证后的分段插值模式与左右贝塞尔手柄写入关键帧数组。 */
export function applySegmentsToKeyframes(
  kfs: Keyframe[],
  segments: readonly SegmentFitResult[]
): void {
  const handles: MutableKfHandles[] = kfs.map(() => ({}))
  for (let k = 0; k < segments.length; k++) {
    const seg = segments[k]
    const kf0 = kfs[k]
    if (seg && kf0) kfs[k] = { ...kf0, interpolation: seg.interpolation }
  }
  for (let k = 0; k < segments.length; k++) {
    writeSegmentPairHandles(kfs, handles, { segments, index: k })
  }
  for (let k = 0; k < kfs.length; k++) {
    const [kf, h] = [kfs[k], handles[k]]
    if (kf && h) kfs[k] = { ...kf, ...h }
  }
}
