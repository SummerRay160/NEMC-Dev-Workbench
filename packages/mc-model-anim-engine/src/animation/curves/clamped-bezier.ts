/** 防过冲三次贝塞尔求值与手柄钳位/反算工具（Fritsch-Carlson 单调约束）。 */
import type { Vec3 } from '../../ir'
import { solveBezierParameter, type BezierSegment } from '../../math'

export interface ClampedBezierOptions {
  readonly clampTime?: boolean
  readonly clampOvershoot?: boolean
  readonly breakDiscontinuity?: boolean
}

export interface SolvedBezierHandles {
  readonly rightTime: number
  readonly rightValue: number
  readonly leftTime: number
  readonly leftValue: number
}

function clampRange(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val
}

function clampTimePair(dt: number, rt: number, lt: number): readonly [number, number] {
  if (Math.abs(dt) <= 1e-8) return [0, 0]
  const lo = Math.min(0, dt)
  const hi = Math.max(0, dt)
  return [clampRange(rt, lo, hi), clampRange(lt, -hi, -lo)]
}

function clampSlopePair(
  bounds: { readonly v0: number; readonly v1: number },
  handles: { readonly rv: number; readonly lv: number },
  clampOvershoot = true
): readonly [number, number] {
  if (!clampOvershoot) return [handles.rv, handles.lv]
  const dv = bounds.v1 - bounds.v0
  if (Math.abs(dv) <= 1e-12) return [0, 0]
  const rVal = handles.rv * dv < 0 ? 0 : handles.rv
  const lVal = -handles.lv * dv < 0 ? 0 : handles.lv
  const alpha = (3 * rVal) / dv
  const beta = (3 * -lVal) / dv
  const normSq = alpha * alpha + beta * beta
  if (normSq <= 9) return [rVal, lVal]
  const scale = 3 / Math.sqrt(normSq)
  return [rVal * scale, lVal * scale]
}

/** 对单轴贝塞尔段执行时间区间与 Fritsch-Carlson 防过冲单调斜率钳位。 */
export function clampBezierSegmentHandles(
  seg: BezierSegment,
  opts?: ClampedBezierOptions
): BezierSegment {
  const doTime = opts?.clampTime !== false
  const doOvershoot = opts?.clampOvershoot !== false && opts?.breakDiscontinuity !== true
  const [rightTime, leftTime] = doTime
    ? clampTimePair(seg.dt, seg.rightTime, seg.leftTime)
    : [seg.rightTime, seg.leftTime]
  const [rightValue, leftValue] = doOvershoot
    ? clampSlopePair({ v0: seg.v0, v1: seg.v1 }, { rv: seg.rightValue, lv: seg.leftValue })
    : [seg.rightValue, seg.leftValue]
  return { dt: seg.dt, v0: seg.v0, v1: seg.v1, rightTime, rightValue, leftTime, leftValue }
}

/** 求解防过冲钳位后的单轴三次贝塞尔值。 */
export function evaluateClampedBezier(
  seg: BezierSegment,
  t: number,
  opts?: ClampedBezierOptions
): number {
  if (t <= 0) return seg.v0
  if (t >= 1) return seg.v1
  const doOvershoot = opts?.clampOvershoot !== false && opts?.breakDiscontinuity !== true
  const [rt, lt] =
    opts?.clampTime !== false
      ? clampTimePair(seg.dt, seg.rightTime, seg.leftTime)
      : [seg.rightTime, seg.leftTime]
  const [rv, lv] = doOvershoot
    ? clampSlopePair({ v0: seg.v0, v1: seg.v1 }, { rv: seg.rightValue, lv: seg.leftValue })
    : [seg.rightValue, seg.leftValue]
  const span = Math.abs(seg.dt) > 1e-8 ? seg.dt : 1
  const u = solveBezierParameter(t, clampRange(rt / span, 0, 1), clampRange(1 + lt / span, 0, 1))
  const inv = 1 - u
  const p1y = seg.v0 + rv
  const p2y = seg.v1 + lv
  const val =
    inv * inv * inv * seg.v0 + 3 * inv * inv * u * p1y + 3 * inv * u * u * p2y + u * u * u * seg.v1
  return doOvershoot ? clampRange(val, Math.min(seg.v0, seg.v1), Math.max(seg.v0, seg.v1)) : val
}

/** 批量求解三轴防过冲贝塞尔插值。 */
export function evaluateClampedBezierVec3(
  segments: readonly [BezierSegment, BezierSegment, BezierSegment],
  t: number,
  opts?: ClampedBezierOptions
): Vec3 {
  return [
    evaluateClampedBezier(segments[0], t, opts),
    evaluateClampedBezier(segments[1], t, opts),
    evaluateClampedBezier(segments[2], t, opts)
  ]
}

/** 根据拖拽控制点反算左/右贝塞尔手柄时间与数值偏移（支持联动锁定与断开）。 */
export function solveBezierHandlesFromPoint(opts: {
  readonly dt: number
  readonly v0: number
  readonly v1: number
  readonly tNorm: number
  readonly targetValue: number
  readonly side: 'left' | 'right'
  readonly currentSegment: BezierSegment
  readonly locked?: boolean
}): SolvedBezierHandles {
  const span = Math.abs(opts.dt) > 1e-8 ? opts.dt : 1
  const tClamped = clampRange(opts.tNorm, 0, 1)
  if (opts.side === 'right') {
    const rightTime = tClamped * span
    const rightValue = opts.targetValue - opts.v0
    if (opts.locked) {
      return {
        rightTime,
        rightValue,
        leftTime: -rightTime,
        leftValue: -rightValue
      }
    }
    return {
      rightTime,
      rightValue,
      leftTime: opts.currentSegment.leftTime,
      leftValue: opts.currentSegment.leftValue
    }
  }
  const leftTime = (tClamped - 1) * span
  const leftValue = opts.targetValue - opts.v1
  if (opts.locked) {
    return {
      rightTime: -leftTime,
      rightValue: -leftValue,
      leftTime,
      leftValue
    }
  }
  return {
    rightTime: opts.currentSegment.rightTime,
    rightValue: opts.currentSegment.rightValue,
    leftTime,
    leftValue
  }
}
