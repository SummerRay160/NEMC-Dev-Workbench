/** 关键帧段静态数值与防过冲贝塞尔系数预编译缓存。 */
import type { Keyframe, KeyframeDataPoint, Vec3 } from '../../ir'
import type { BezierSegment } from '../../math'
import { clampBezierSegmentHandles } from './clamped-bezier'

interface CompiledBezierData {
  readonly uniformTime: boolean
  readonly cp1x0: number
  readonly cp1x1: number
  readonly cp1x2: number
  readonly cp2x0: number
  readonly cp2x1: number
  readonly cp2x2: number
  readonly p1y0: number
  readonly p1y1: number
  readonly p1y2: number
  readonly p2y0: number
  readonly p2y1: number
  readonly p2y2: number
  readonly clampBounds: boolean
}

export interface CompiledStaticSegment {
  readonly invSpan: number
  readonly p0: Vec3
  readonly p1: Vec3
  readonly bezier?: CompiledBezierData
}

const ZERO_VEC3: Vec3 = [0, 0, 0]

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function isVecDiscontinuous(dp: KeyframeDataPoint | undefined): boolean {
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

function tryReadNumericVec(dp: KeyframeDataPoint | undefined, side: 'pre' | 'post'): Vec3 | null {
  if (!dp) return null
  const raw = side === 'pre' ? (dp.pre ?? dp.post) : (dp.post ?? dp.pre)
  if (!raw) return null
  const [a, b, c] = raw
  if (typeof a !== 'number' || typeof b !== 'number' || typeof c !== 'number') return null
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return null
  return [a, b, c]
}

function clampAxisForCompile(
  seg: BezierSegment,
  breakDisc: boolean
): { readonly cp1x: number; readonly cp2x: number; readonly p1y: number; readonly p2y: number } {
  const safeSpan = Math.abs(seg.dt) > 1e-8 ? seg.dt : 1
  const c = clampBezierSegmentHandles(seg, { breakDiscontinuity: breakDisc })
  return {
    cp1x: clamp01(c.rightTime / safeSpan),
    cp2x: clamp01(1 + c.leftTime / safeSpan),
    p1y: seg.v0 + c.rightValue,
    p2y: seg.v1 + c.leftValue
  }
}

function buildCompiledBezier(
  prev: Keyframe,
  next: Keyframe,
  pts: { readonly p0: Vec3; readonly p1: Vec3; readonly span: number }
): CompiledBezierData {
  const { p0, p1, span } = pts
  // 统一默认手柄时间系数为 span / 3，与曲线编辑器保持一致
  const defT = span / 3
  const h1 = prev.bezierRightValue ?? ZERO_VEC3
  const h2 = next.bezierLeftValue ?? ZERO_VEC3
  const t1 = prev.bezierRightTime ?? [defT, defT, defT]
  const t2 = next.bezierLeftTime ?? [-defT, -defT, -defT]
  const breakDisc = isVecDiscontinuous(prev.dataPoints[0]) || isVecDiscontinuous(next.dataPoints[0])
  const mk = (ax: 0 | 1 | 2) =>
    clampAxisForCompile(
      {
        dt: span,
        v0: p0[ax],
        v1: p1[ax],
        rightTime: t1[ax],
        rightValue: h1[ax],
        leftTime: t2[ax],
        leftValue: h2[ax]
      },
      breakDisc
    )
  const c0 = mk(0)
  const c1 = mk(1)
  const c2 = mk(2)
  return {
    uniformTime:
      c0.cp1x === c1.cp1x && c1.cp1x === c2.cp1x && c0.cp2x === c1.cp2x && c1.cp2x === c2.cp2x,
    cp1x0: c0.cp1x,
    cp1x1: c1.cp1x,
    cp1x2: c2.cp1x,
    cp2x0: c0.cp2x,
    cp2x1: c1.cp2x,
    cp2x2: c2.cp2x,
    p1y0: c0.p1y,
    p1y1: c1.p1y,
    p1y2: c2.p1y,
    p2y0: c0.p2y,
    p2y1: c1.p2y,
    p2y2: c2.p2y,
    clampBounds: !breakDisc
  }
}

/** 预编译轨道相邻关键帧段的静态数值与防过冲贝塞尔参数。 */
export function compileTrackSegments(
  kfs: readonly Keyframe[]
): readonly (CompiledStaticSegment | null)[] {
  if (kfs.length < 2) return []
  const out: (CompiledStaticSegment | null)[] = new Array(kfs.length - 1)
  for (let i = 0; i < kfs.length - 1; i++) {
    const prev = kfs[i]
    const next = kfs[i + 1]
    if (!prev || !next) {
      out[i] = null
      continue
    }
    const p0 = tryReadNumericVec(prev.dataPoints[0], 'post')
    const p1 = tryReadNumericVec(next.dataPoints[0], 'pre')
    if (!p0 || !p1) {
      out[i] = null
      continue
    }
    const span = next.time - prev.time
    const invSpan = span > 1e-7 ? 1 / span : 0
    // 统一贝塞尔触发条件：非 step/catmullrom 且任一端为 bezier
    const isBezierSeg =
      prev.interpolation !== 'step' &&
      prev.interpolation !== 'catmullrom' &&
      (prev.interpolation === 'bezier' || next.interpolation === 'bezier')
    const bezier = isBezierSeg ? buildCompiledBezier(prev, next, { p0, p1, span }) : undefined
    out[i] = { invSpan, p0, p1, bezier }
  }
  return out
}
