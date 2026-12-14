/** 关键帧曲线插值：step、linear、带循环边界的 Catmull-Rom 与牛顿求解三次 Bezier。 */
import type { Vec3 } from '../ir'

export function interpolateStep(a: number, b: number, t: number): number {
  return t >= 1 ? b : a
}

export function interpolateLinear(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function interpolateLinearVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    interpolateLinear(a[0], b[0], t),
    interpolateLinear(a[1], b[1], t),
    interpolateLinear(a[2], b[2], t)
  ]
}

/** 标准 Catmull-Rom 样条标量插值，传入 [p0, p1, p2, p3] 四个控制点。 */
export function interpolateCatmullRom(
  points: readonly [number, number, number, number],
  t: number
): number {
  const [p0, p1, p2, p3] = points
  const t2 = t * t
  const t3 = t2 * t
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  )
}

export function interpolateCatmullRomVec3(
  points: readonly [Vec3, Vec3, Vec3, Vec3],
  t: number
): Vec3 {
  const [p0, p1, p2, p3] = points
  return [
    interpolateCatmullRom([p0[0], p1[0], p2[0], p3[0]], t),
    interpolateCatmullRom([p0[1], p1[1], p2[1], p3[1]], t),
    interpolateCatmullRom([p0[2], p1[2], p2[2], p3[2]], t)
  ]
}

/** 估算循环动画在 Catmull-Rom 边界处的邻点索引（支持 loop 首尾回绕）。 */
export function resolveCatmullNeighbors(
  index: number,
  count: number,
  loopWrap: boolean
): readonly [number, number, number, number] {
  const last = count - 1
  if (count <= 1) return [0, 0, 0, 0]
  const next = Math.min(index + 1, last)
  if (!loopWrap) {
    return [Math.max(0, index - 1), index, next, Math.min(last, next + 1)]
  }
  const prev = index === 0 ? Math.max(0, last - 1) : index - 1
  const next2 = next === last ? Math.min(1, last) : next + 1
  return [prev, index, next, next2]
}

function cubicBezierSample(u: number, p1: number, p2: number): number {
  const inv = 1 - u
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u
}

function cubicBezierSlope(u: number, p1: number, p2: number): number {
  const inv = 1 - u
  return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2)
}

/** 给定归一化时间 x ∈ [0,1] 与控制点时间分量 cp1x、cp2x，牛顿法加二分兜底反解参数 u。 */
export function solveBezierParameter(x: number, cp1x: number, cp2x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  let lo = 0
  let hi = 1
  let u = x
  for (let i = 0; i < 16; i++) {
    const err = cubicBezierSample(u, cp1x, cp2x) - x
    if (Math.abs(err) < 1e-6) return u
    if (err < 0) lo = u
    else hi = u
    const slope = cubicBezierSlope(u, cp1x, cp2x)
    const next = Math.abs(slope) > 1e-6 ? u - err / slope : (lo + hi) * 0.5
    u = next > lo && next < hi ? next : (lo + hi) * 0.5
  }
  return u
}

export interface BezierSegment {
  readonly dt: number
  readonly v0: number
  readonly v1: number
  readonly rightTime: number
  readonly rightValue: number
  readonly leftTime: number
  readonly leftValue: number
}

/** 使用时间与值双向控制手柄求解三次 Bezier 曲线在归一化进度 t ∈ [0,1] 处的值。 */
export function evaluateBezierSegment(seg: BezierSegment, t: number): number {
  if (t <= 0) return seg.v0
  if (t >= 1) return seg.v1
  const span = Math.abs(seg.dt) > 1e-8 ? seg.dt : 1
  const cp1x = Math.max(0, Math.min(1, seg.rightTime / span))
  const cp2x = Math.max(0, Math.min(1, 1 + seg.leftTime / span))
  const u = solveBezierParameter(t, cp1x, cp2x)
  const inv = 1 - u
  const p1y = seg.v0 + seg.rightValue
  const p2y = seg.v1 + seg.leftValue
  return (
    inv * inv * inv * seg.v0 + 3 * inv * inv * u * p1y + 3 * inv * u * u * p2y + u * u * u * seg.v1
  )
}

export function evaluateBezierVec3(
  segments: readonly [BezierSegment, BezierSegment, BezierSegment],
  t: number
): Vec3 {
  return [
    evaluateBezierSegment(segments[0], t),
    evaluateBezierSegment(segments[1], t),
    evaluateBezierSegment(segments[2], t)
  ]
}
