/** 物理离散轨迹抽稀与防过冲三次贝塞尔拟合（欧拉连续解缠 + 3D RDP + 误差校验 ClampedBezier）。 */
import { snapTimeToFps, unwrapEulerPair } from '../animation'
import type { BoneTrack, EulerOrder, Keyframe, Vec3 } from '../ir'
import { eulerFromQuat } from '../math'
import type { PhysicsStepSample } from '../physics'
import {
  applySegmentsToKeyframes,
  fitVerifiedTrackSegments,
  interpolatePointAtTime,
  round4,
  roundVec3
} from './trajectory-unbake-fit'

export interface UnbakeSamplesOptions {
  readonly samples: readonly PhysicsStepSample[]
  readonly boneName: string
  readonly eulerOrder?: EulerOrder
  readonly posTolerance?: number
  readonly rotToleranceDeg?: number
  readonly fps?: number
  readonly fitCurves?: boolean
  readonly initialReferenceEuler?: Vec3
}

export interface UnbakeTracksResult {
  readonly posTrack: BoneTrack
  readonly rotTrack: BoneTrack
  readonly keyframeCount: number
  readonly preservedIndices: readonly number[]
}

function unwrapSampleEulers(
  samples: readonly PhysicsStepSample[],
  order: EulerOrder,
  initialRef?: Vec3
): Vec3[] {
  const out: Vec3[] = []
  let prev = initialRef ?? null
  for (const s of samples) {
    const raw = eulerFromQuat(s.quaternion, order)
    const unwrapped = prev ? unwrapEulerPair(prev, raw, order) : raw
    out.push(unwrapped)
    prev = unwrapped
  }
  return out
}

type ExtremumKind = 'apex' | 'trough'

interface MandatoryAcc {
  readonly mandatory: Set<number>
  readonly kinds: Map<number, ExtremumKind>
}

function checkVelExtremum(
  samples: readonly PhysicsStepSample[],
  i: number,
  acc: MandatoryAcc
): void {
  const [prev, cur] = [samples[i - 1], samples[i]]
  if (!prev || !cur) return
  if (prev.linearVel[1] > 1e-4 && cur.linearVel[1] <= 1e-4) {
    const idx = cur.position[1] >= prev.position[1] ? i : i - 1
    acc.mandatory.add(idx)
    acc.kinds.set(idx, 'apex')
    return
  }
  if (prev.linearVel[1] < -1e-4 && cur.linearVel[1] >= -1e-4) {
    const idx = cur.position[1] <= prev.position[1] ? i : i - 1
    acc.mandatory.add(idx)
    acc.kinds.set(idx, 'trough')
  }
}

function checkPosExtremum(
  samples: readonly PhysicsStepSample[],
  i: number,
  acc: MandatoryAcc
): void {
  const [prev, cur, next] = [samples[i - 1], samples[i], samples[i + 1]]
  if (!prev || !cur || !next) return
  const dyPrev = cur.position[1] - prev.position[1]
  const dyNext = next.position[1] - cur.position[1]
  if (dyPrev > 1e-4 && dyNext <= -1e-4) {
    acc.mandatory.add(i)
    acc.kinds.set(i, 'apex')
  } else if (dyPrev < -1e-4 && dyNext >= 1e-4) {
    acc.mandatory.add(i)
    acc.kinds.set(i, 'trough')
  }
}

function collectMandatoryInfo(samples: readonly PhysicsStepSample[]): MandatoryAcc {
  const acc: MandatoryAcc = {
    mandatory: new Set<number>([0, samples.length - 1]),
    kinds: new Map<number, ExtremumKind>()
  }
  for (let i = 1; i < samples.length; i++) {
    const [prev, cur] = [samples[i - 1], samples[i]]
    if (!prev || !cur) continue
    if (cur.contactCount > 0 !== prev.contactCount > 0) {
      acc.mandatory.add(i)
      if (cur.contactCount > 0 && !acc.kinds.has(i)) acc.kinds.set(i, 'trough')
    }
    if (cur.sleeping && !prev.sleeping) acc.mandatory.add(i)
    checkVelExtremum(samples, i, acc)
    checkPosExtremum(samples, i, acc)
  }
  return acc
}

function decimateSegmentRdp(opts: {
  readonly times: readonly number[]
  readonly points: readonly Vec3[]
  readonly lo: number
  readonly hi: number
  readonly tol: number
  readonly keep: Set<number>
}): void {
  if (opts.hi - opts.lo <= 1) return
  const tLo = opts.times[opts.lo] ?? 0
  const tHi = opts.times[opts.hi] ?? 1
  const span = Math.max(1e-8, tHi - tLo)
  const a = opts.points[opts.lo] as Vec3
  const b = opts.points[opts.hi] as Vec3
  let maxErr = -1
  let maxIdx = -1
  for (let i = opts.lo + 1; i < opts.hi; i++) {
    const alpha = ((opts.times[i] ?? tLo) - tLo) / span
    const p = opts.points[i] as Vec3
    const err = Math.hypot(
      p[0] - (a[0] + (b[0] - a[0]) * alpha),
      p[1] - (a[1] + (b[1] - a[1]) * alpha),
      p[2] - (a[2] + (b[2] - a[2]) * alpha)
    )
    if (err > maxErr) {
      maxErr = err
      maxIdx = i
    }
  }
  if (maxErr > opts.tol && maxIdx > opts.lo) {
    opts.keep.add(maxIdx)
    decimateSegmentRdp({ ...opts, hi: maxIdx })
    decimateSegmentRdp({ ...opts, lo: maxIdx })
  }
}

function decimateIndicesWithMandatory(opts: {
  readonly times: readonly number[]
  readonly points: readonly Vec3[]
  readonly mandatory: ReadonlySet<number>
  readonly tolerance: number
}): number[] {
  const keep = new Set<number>(opts.mandatory)
  const anchors = [...opts.mandatory].sort((a, b) => a - b)
  for (let i = 0; i < anchors.length - 1; i++) {
    decimateSegmentRdp({
      times: opts.times,
      points: opts.points,
      lo: anchors[i] as number,
      hi: anchors[i + 1] as number,
      tol: opts.tolerance,
      keep
    })
  }
  return [...keep].sort((a, b) => a - b)
}

interface ResampledTimeline {
  readonly times: readonly number[]
  readonly positions: readonly Vec3[]
  readonly eulers: readonly Vec3[]
  readonly mandatory: ReadonlySet<number>
}

function shouldReplaceGridSlot(opts: {
  readonly kind: ExtremumKind
  readonly pos: Vec3
  readonly prevKind: ExtremumKind | undefined
  readonly existing: Vec3 | undefined
}): boolean {
  if (!opts.prevKind) return true
  if (opts.kind === 'trough') return !opts.existing || opts.pos[1] < opts.existing[1]
  return opts.prevKind !== 'trough' && (!opts.existing || opts.pos[1] > opts.existing[1])
}

function applyMandatoryToGrid(opts: {
  readonly times: readonly number[]
  readonly positions: readonly Vec3[]
  readonly eulers: readonly Vec3[]
  readonly mandatory: ReadonlySet<number>
  readonly kinds: ReadonlyMap<number, ExtremumKind>
  readonly gridPos: Vec3[]
  readonly gridRot: Vec3[]
  readonly gridLen: number
  readonly fps: number
  readonly fStart: number
}): Set<number> {
  const gridMandatory = new Set<number>([0, Math.max(0, opts.gridLen - 1)])
  const slotKind = new Map<number, ExtremumKind>()
  const startT = opts.times[0] ?? 0
  for (const idx of opts.mandatory) {
    const rawT = opts.times[idx] ?? startT
    const frameOffset = Math.max(
      0,
      Math.min(opts.gridLen - 1, Math.round(rawT * opts.fps) - opts.fStart)
    )
    gridMandatory.add(frameOffset)
    const [kind, pos, rot] = [opts.kinds.get(idx), opts.positions[idx], opts.eulers[idx]]
    if (!kind || !pos || !rot) continue
    if (
      shouldReplaceGridSlot({
        kind,
        pos,
        prevKind: slotKind.get(frameOffset),
        existing: opts.gridPos[frameOffset]
      })
    ) {
      opts.gridPos[frameOffset] = pos
      opts.gridRot[frameOffset] = rot
      slotKind.set(frameOffset, kind)
    }
  }
  return gridMandatory
}

function buildTargetTimeline(opts: {
  readonly times: readonly number[]
  readonly positions: readonly Vec3[]
  readonly eulers: readonly Vec3[]
  readonly mandatory: ReadonlySet<number>
  readonly kinds: ReadonlyMap<number, ExtremumKind>
  readonly fps?: number
}): ResampledTimeline {
  const { times, positions, eulers, mandatory, kinds, fps } = opts
  if (!fps || fps <= 0) {
    return { times, positions, eulers, mandatory }
  }
  const startT = times[0] ?? 0
  const endT = times[times.length - 1] ?? startT
  const fStart = Math.round(snapTimeToFps(startT, fps) * fps)
  const fEnd = Math.max(fStart, Math.round(snapTimeToFps(endT, fps) * fps))
  const gridTimes: number[] = []
  const gridPos: Vec3[] = []
  const gridRot: Vec3[] = []
  for (let f = fStart; f <= fEnd; f++) {
    const t = Number((f / fps).toFixed(6))
    gridTimes.push(t)
    gridPos.push(interpolatePointAtTime(times, positions, t))
    gridRot.push(interpolatePointAtTime(times, eulers, t))
  }
  const gridMandatory = applyMandatoryToGrid({
    times,
    positions,
    eulers,
    mandatory,
    kinds,
    gridPos,
    gridRot,
    gridLen: gridTimes.length,
    fps,
    fStart
  })
  return { times: gridTimes, positions: gridPos, eulers: gridRot, mandatory: gridMandatory }
}

function buildVerifiedChannelTrack(opts: {
  readonly boneName: string
  readonly channel: 'position' | 'rotation'
  readonly times: readonly number[]
  readonly points: readonly Vec3[]
  readonly mandatory: ReadonlySet<number>
  readonly tolerance: number
  readonly fitCurves: boolean
}): { readonly track: BoneTrack; readonly keptIndices: readonly number[] } {
  const initialIndices = decimateIndicesWithMandatory({
    times: opts.times,
    points: opts.points,
    mandatory: opts.mandatory,
    tolerance: opts.tolerance
  })
  const verified = fitVerifiedTrackSegments({
    times: opts.times,
    points: opts.points,
    initialIndices,
    tolerance: opts.tolerance,
    fitCurves: opts.fitCurves
  })
  const kfs: Keyframe[] = verified.indices.map((sampleIdx, k) => ({
    id: `kf_unbake_${opts.channel}_${k}`,
    time: round4(opts.times[sampleIdx] ?? 0),
    interpolation: 'linear',
    uniform: false,
    dataPoints: [{ pre: roundVec3(opts.points[sampleIdx] as Vec3) }]
  }))
  if (opts.fitCurves && kfs.length >= 2) {
    applySegmentsToKeyframes(kfs, verified.segments)
  }
  return {
    track: { boneName: opts.boneName, channel: opts.channel, keyframes: kfs },
    keptIndices: verified.indices
  }
}

/** 将物理模拟密集采样序列经欧拉解缠、3D RDP 抽稀与误差校验 ClampedBezier 拟合转化为可编辑轨道。 */
export function unbakeSamplesToBoneTracks(opts: UnbakeSamplesOptions): UnbakeTracksResult {
  const { samples, boneName } = opts
  if (samples.length === 0) {
    return {
      posTrack: { boneName, channel: 'position', keyframes: [] },
      rotTrack: { boneName, channel: 'rotation', keyframes: [] },
      keyframeCount: 0,
      preservedIndices: []
    }
  }
  const order = opts.eulerOrder ?? 'ZYX'
  const rawTimes = samples.map((s) => s.time)
  const rawPositions = samples.map((s) => s.position)
  const rawEulers = unwrapSampleEulers(samples, order, opts.initialReferenceEuler)
  const { mandatory: rawMandatory, kinds } = collectMandatoryInfo(samples)
  const timeline = buildTargetTimeline({
    times: rawTimes,
    positions: rawPositions,
    eulers: rawEulers,
    mandatory: rawMandatory,
    kinds,
    fps: opts.fps
  })
  const fitCurves = opts.fitCurves !== false
  const posRes = buildVerifiedChannelTrack({
    boneName,
    channel: 'position',
    times: timeline.times,
    points: timeline.positions,
    mandatory: timeline.mandatory,
    tolerance: Math.max(1e-5, opts.posTolerance ?? 0.15),
    fitCurves
  })
  const rotRes = buildVerifiedChannelTrack({
    boneName,
    channel: 'rotation',
    times: timeline.times,
    points: timeline.eulers,
    mandatory: timeline.mandatory,
    tolerance: Math.max(1e-4, opts.rotToleranceDeg ?? 1.0),
    fitCurves
  })
  const union = new Set<number>([...posRes.keptIndices, ...rotRes.keptIndices])
  return {
    posTrack: posRes.track,
    rotTrack: rotRes.track,
    keyframeCount: posRes.track.keyframes.length + rotRes.track.keyframes.length,
    preservedIndices: [...union].sort((a, b) => a - b)
  }
}
