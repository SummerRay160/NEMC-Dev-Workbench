/** 动画轨道关键帧零分配采样求值（step/linear/catmullrom/bezier/slerp）。 */
import type { EulerOrder, Keyframe, KeyframeDataPoint, MolangScalar, Vec3 } from '../../ir'
import {
  eulerFromQuat,
  interpolateCatmullRomVec3,
  interpolateStep,
  quatFromEuler,
  quatSlerp,
  resolveCatmullNeighbors,
  solveBezierParameter
} from '../../math'
import { evaluateMolangAst, type MolangContext, type MolangProgram } from '../../molang'
import { isVecDiscontinuous, type CompiledStaticSegment } from './bezier-segment-cache'
import { evaluateClampedBezier } from './clamped-bezier'

export interface MutableTrackSample {
  x: number
  y: number
  z: number
  qx: number
  qy: number
  qz: number
  qw: number
  hasQuat: boolean
}

export interface MutableTrackSampleRunner {
  readonly out: MutableTrackSample
  ctx: MolangContext
  astMap: ReadonlyMap<string, MolangProgram> | undefined
  loopWrap: boolean
  useQuat: boolean
  order: EulerOrder
  channel: 'position' | 'rotation' | 'scale'
  compiledSegs: readonly (CompiledStaticSegment | null)[] | undefined
  fallback: Vec3
  segIdx: number
  alpha: number
  span: number
  p0: Vec3
  p1: Vec3
}

const ZERO_VEC3: Vec3 = [0, 0, 0]
const ONE_VEC3: Vec3 = [1, 1, 1]
const EMPTY_MOLANG_CTX: MolangContext = {}

export function createTrackSampleRunner(): MutableTrackSampleRunner {
  return {
    out: { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hasQuat: false },
    ctx: EMPTY_MOLANG_CTX,
    astMap: undefined,
    loopWrap: false,
    useQuat: false,
    order: 'ZYX',
    channel: 'position',
    compiledSegs: undefined,
    fallback: ZERO_VEC3,
    segIdx: 0,
    alpha: 0,
    span: 0,
    p0: ZERO_VEC3,
    p1: ZERO_VEC3
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function clampRange(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function evalScalarFast(
  val: MolangScalar,
  ctx: MolangContext,
  astMap: ReadonlyMap<string, MolangProgram> | undefined
): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0
  const ast = astMap?.get(val)
  if (!ast) return 0
  const raw = evaluateMolangAst(ast, ctx)
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0
  if (typeof raw === 'boolean') return raw ? 1 : 0
  const n = Number(raw)
  return Number.isFinite(n) ? n : 0
}

function readPointVec(
  dp: KeyframeDataPoint | undefined,
  side: 'pre' | 'post',
  runner: MutableTrackSampleRunner
): Vec3 {
  if (!dp) return runner.fallback
  const raw = side === 'pre' ? (dp.pre ?? dp.post) : (dp.post ?? dp.pre)
  if (!raw) return runner.fallback
  const s0 = raw[0] ?? runner.fallback[0]
  const s1 = raw[1] ?? runner.fallback[1]
  const s2 = raw[2] ?? runner.fallback[2]
  if (typeof s0 === 'number' && typeof s1 === 'number' && typeof s2 === 'number') {
    return [s0, s1, s2]
  }
  return [
    evalScalarFast(s0, runner.ctx, runner.astMap),
    evalScalarFast(s1, runner.ctx, runner.astMap),
    evalScalarFast(s2, runner.ctx, runner.astMap)
  ]
}

function evalStaticBezierAxis(seg: CompiledStaticSegment, axis: 0 | 1 | 2, alpha: number): number {
  const bz = seg.bezier
  if (!bz) return seg.p0[axis]
  const v0 = seg.p0[axis]
  const v1 = seg.p1[axis]
  const p1y = axis === 0 ? bz.p1y0 : axis === 1 ? bz.p1y1 : bz.p1y2
  const p2y = axis === 0 ? bz.p2y0 : axis === 1 ? bz.p2y1 : bz.p2y2
  const cp1 = axis === 0 ? bz.cp1x0 : axis === 1 ? bz.cp1x1 : bz.cp1x2
  const cp2 = axis === 0 ? bz.cp2x0 : axis === 1 ? bz.cp2x1 : bz.cp2x2
  const u = solveBezierParameter(alpha, cp1, cp2)
  const inv = 1 - u
  const v = inv * inv * inv * v0 + 3 * inv * inv * u * p1y + 3 * inv * u * u * p2y + u * u * u * v1
  return bz.clampBounds ? clampRange(v, Math.min(v0, v1), Math.max(v0, v1)) : v
}

function evalStaticBezierInto(
  seg: CompiledStaticSegment,
  alpha: number,
  out: MutableTrackSample
): void {
  const bz = seg.bezier
  if (!bz) return
  const { p0, p1 } = seg
  if (bz.uniformTime) {
    const u = solveBezierParameter(alpha, bz.cp1x0, bz.cp2x0)
    const inv = 1 - u
    const b0 = inv * inv * inv
    const b1 = 3 * inv * inv * u
    const b2 = 3 * inv * u * u
    const b3 = u * u * u
    const x = b0 * p0[0] + b1 * bz.p1y0 + b2 * bz.p2y0 + b3 * p1[0]
    const y = b0 * p0[1] + b1 * bz.p1y1 + b2 * bz.p2y1 + b3 * p1[1]
    const z = b0 * p0[2] + b1 * bz.p1y2 + b2 * bz.p2y2 + b3 * p1[2]
    out.x = bz.clampBounds ? clampRange(x, Math.min(p0[0], p1[0]), Math.max(p0[0], p1[0])) : x
    out.y = bz.clampBounds ? clampRange(y, Math.min(p0[1], p1[1]), Math.max(p0[1], p1[1])) : y
    out.z = bz.clampBounds ? clampRange(z, Math.min(p0[2], p1[2]), Math.max(p0[2], p1[2])) : z
    out.hasQuat = false
    return
  }
  out.x = evalStaticBezierAxis(seg, 0, alpha)
  out.y = evalStaticBezierAxis(seg, 1, alpha)
  out.z = evalStaticBezierAxis(seg, 2, alpha)
  out.hasQuat = false
}

function evalDynamicBezierInto(
  prev: Keyframe,
  next: Keyframe,
  runner: MutableTrackSampleRunner
): void {
  const { p0, p1, span, alpha, out } = runner
  // 统一默认手柄时间系数为 span / 3，与曲线编辑器保持一致
  const defT = span / 3
  const h1 = prev.bezierRightValue ?? ZERO_VEC3
  const h2 = next.bezierLeftValue ?? ZERO_VEC3
  const t1 = prev.bezierRightTime ?? [defT, defT, defT]
  const t2 = next.bezierLeftTime ?? [-defT, -defT, -defT]
  const breakDisc = isVecDiscontinuous(prev.dataPoints[0]) || isVecDiscontinuous(next.dataPoints[0])
  const opts = breakDisc ? { breakDiscontinuity: true } : undefined
  const evalAx = (ax: 0 | 1 | 2): number =>
    evaluateClampedBezier(
      {
        dt: span,
        v0: p0[ax],
        v1: p1[ax],
        rightTime: t1[ax],
        rightValue: h1[ax],
        leftTime: t2[ax],
        leftValue: h2[ax]
      },
      alpha,
      opts
    )
  out.x = evalAx(0)
  out.y = evalAx(1)
  out.z = evalAx(2)
  out.hasQuat = false
}

function findKeyframeSegment(sorted: readonly Keyframe[], time: number): number {
  if (sorted.length === 2) return 0
  let lo = 0
  let hi = sorted.length - 2
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const cur = sorted[mid]
    const nxt = sorted[mid + 1]
    if (!cur || !nxt) break
    if (time < cur.time) hi = mid - 1
    else if (time > nxt.time) lo = mid + 1
    else return mid
  }
  return Math.max(0, Math.min(sorted.length - 2, lo))
}

function writeQuatSample(
  q: readonly [number, number, number, number],
  order: EulerOrder,
  out: MutableTrackSample
): void {
  const e = eulerFromQuat(q, order)
  out.x = e[0]
  out.y = e[1]
  out.z = e[2]
  out.qx = q[0]
  out.qy = q[1]
  out.qz = q[2]
  out.qw = q[3]
  out.hasQuat = true
}

function evalStaticFastPair(
  prev: Keyframe,
  staticSeg: CompiledStaticSegment,
  runner: MutableTrackSampleRunner
): void {
  const { alpha, out } = runner
  const { p0, p1 } = staticSeg
  if (prev.interpolation === 'step') {
    out.x = interpolateStep(p0[0], p1[0], alpha)
    out.y = interpolateStep(p0[1], p1[1], alpha)
    out.z = interpolateStep(p0[2], p1[2], alpha)
    out.hasQuat = false
    return
  }
  if (prev.interpolation !== 'catmullrom' && staticSeg.bezier) {
    evalStaticBezierInto(staticSeg, alpha, out)
    return
  }
  out.x = p0[0] + (p1[0] - p0[0]) * alpha
  out.y = p0[1] + (p1[1] - p0[1]) * alpha
  out.z = p0[2] + (p1[2] - p0[2]) * alpha
  out.hasQuat = false
}

function evalCatmullInto(kfs: readonly Keyframe[], runner: MutableTrackSampleRunner): void {
  const [i0, i1, i2, i3] = resolveCatmullNeighbors(runner.segIdx, kfs.length, runner.loopWrap)
  const pt = (kIdx: number, side: 'pre' | 'post', fb: Vec3): Vec3 => {
    runner.fallback = fb
    return readPointVec(kfs[kIdx]?.dataPoints[0], side, runner)
  }
  const res = interpolateCatmullRomVec3(
    [
      pt(i0, 'post', runner.p0),
      pt(i1, 'post', runner.p0),
      pt(i2, 'pre', runner.p1),
      pt(i3, 'pre', runner.p1)
    ],
    runner.alpha
  )
  runner.out.x = res[0]
  runner.out.y = res[1]
  runner.out.z = res[2]
  runner.out.hasQuat = false
}

function evalSlowPairInto(
  kfs: readonly Keyframe[],
  prev: Keyframe,
  runner: MutableTrackSampleRunner
): void {
  const { p0, p1, alpha, out } = runner
  if (runner.useQuat && runner.channel === 'rotation') {
    const q0 = quatFromEuler(p0, runner.order)
    const q1 = quatFromEuler(p1, runner.order)
    const q = prev.interpolation === 'step' ? (alpha >= 1 ? q1 : q0) : quatSlerp(q0, q1, alpha)
    writeQuatSample(q, runner.order, out)
    return
  }
  if (prev.interpolation === 'step') {
    out.x = interpolateStep(p0[0], p1[0], alpha)
    out.y = interpolateStep(p0[1], p1[1], alpha)
    out.z = interpolateStep(p0[2], p1[2], alpha)
    out.hasQuat = false
    return
  }
  if (prev.interpolation === 'catmullrom') {
    evalCatmullInto(kfs, runner)
    return
  }
  const next = kfs[runner.segIdx + 1]
  // 前驱或后继任一端为 bezier 且非 step/catmullrom 时按贝塞尔求值
  if (next && (prev.interpolation === 'bezier' || next.interpolation === 'bezier')) {
    evalDynamicBezierInto(prev, next, runner)
    return
  }
  out.x = p0[0] + (p1[0] - p0[0]) * alpha
  out.y = p0[1] + (p1[1] - p0[1]) * alpha
  out.z = p0[2] + (p1[2] - p0[2]) * alpha
  out.hasQuat = false
}

function interpolatePairInto(
  kfs: readonly Keyframe[],
  time: number,
  runner: MutableTrackSampleRunner
): void {
  const idx = runner.segIdx
  const prev = kfs[idx]
  const next = kfs[idx + 1]
  if (!prev || !next) {
    runner.out.x = runner.fallback[0]
    runner.out.y = runner.fallback[1]
    runner.out.z = runner.fallback[2]
    runner.out.hasQuat = false
    return
  }
  const staticSeg = runner.compiledSegs?.[idx]
  const span = next.time - prev.time
  const alpha = staticSeg
    ? clamp01((time - prev.time) * staticSeg.invSpan)
    : span > 1e-7
      ? clamp01((time - prev.time) / span)
      : 0
  runner.alpha = alpha
  runner.span = span
  if (staticSeg && !runner.useQuat && prev.interpolation !== 'catmullrom') {
    evalStaticFastPair(prev, staticSeg, runner)
    return
  }
  runner.p0 = staticSeg ? staticSeg.p0 : readPointVec(prev.dataPoints[0], 'post', runner)
  runner.p1 = staticSeg ? staticSeg.p1 : readPointVec(next.dataPoints[0], 'pre', runner)
  evalSlowPairInto(kfs, prev, runner)
}

function writeVecToSample(v: Vec3, runner: MutableTrackSampleRunner): void {
  const out = runner.out
  if (runner.useQuat && runner.channel === 'rotation') {
    const q = quatFromEuler(v, runner.order)
    out.x = v[0]
    out.y = v[1]
    out.z = v[2]
    out.qx = q[0]
    out.qy = q[1]
    out.qz = q[2]
    out.qw = q[3]
    out.hasQuat = true
    return
  }
  out.x = v[0]
  out.y = v[1]
  out.z = v[2]
  out.hasQuat = false
}

/** 按时间对已排序关键帧序列采样并写入复用 runner.out（零 per-track 对象分配）。 */
export function evaluateSortedKeyframesInto(
  kfs: readonly Keyframe[],
  time: number,
  runner: MutableTrackSampleRunner
): boolean {
  const first = kfs[0]
  const last = kfs[kfs.length - 1]
  if (!first || !last) return false
  runner.fallback = runner.channel === 'scale' ? ONE_VEC3 : ZERO_VEC3
  if (kfs.length === 1 || Math.abs(time - first.time) <= 1e-7) {
    writeVecToSample(readPointVec(first.dataPoints[0], 'post', runner), runner)
    return true
  }
  if (time < first.time - 1e-7) {
    writeVecToSample(readPointVec(first.dataPoints[0], 'pre', runner), runner)
    return true
  }
  if (time >= last.time - 1e-7) {
    writeVecToSample(readPointVec(last.dataPoints[0], 'post', runner), runner)
    return true
  }
  const idx = findKeyframeSegment(kfs, time)
  const segStart = kfs[idx]
  const segEnd = kfs[idx + 1]
  if (segStart && Math.abs(time - segStart.time) <= 1e-7) {
    writeVecToSample(readPointVec(segStart.dataPoints[0], 'post', runner), runner)
    return true
  }
  if (segEnd && Math.abs(time - segEnd.time) <= 1e-7) {
    writeVecToSample(readPointVec(segEnd.dataPoints[0], 'post', runner), runner)
    return true
  }
  runner.segIdx = idx
  interpolatePairInto(kfs, time, runner)
  return true
}
