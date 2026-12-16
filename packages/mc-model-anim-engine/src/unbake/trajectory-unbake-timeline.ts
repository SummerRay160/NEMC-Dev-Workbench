/** 物理轨迹 FPS 网格重采样与超出容差的极值/碰撞帧锚点保留时间轴构造器。 */
import { snapTimeToFps } from '../animation'
import type { Vec3 } from '../ir'
import { interpolatePointAtTime } from './trajectory-unbake-fit'

export interface ResampledTimeline {
  readonly times: readonly number[]
  readonly positions: readonly Vec3[]
  readonly eulers: readonly Vec3[]
  readonly mandatory: ReadonlySet<number>
}

interface OffGridAnchor {
  readonly time: number
  readonly pos: Vec3
  readonly rot: Vec3
}

const vec3Dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function mergeTimelineWithAnchors(opts: {
  readonly gridTimes: readonly number[]
  readonly gridPos: readonly Vec3[]
  readonly gridRot: readonly Vec3[]
  readonly gridMandatory: ReadonlySet<number>
  readonly extras: readonly OffGridAnchor[]
}): ResampledTimeline {
  if (opts.extras.length === 0) {
    return {
      times: opts.gridTimes,
      positions: opts.gridPos,
      eulers: opts.gridRot,
      mandatory: opts.gridMandatory
    }
  }
  const merged: {
    readonly time: number
    readonly pos: Vec3
    readonly rot: Vec3
    readonly isMandatory: boolean
  }[] = opts.gridTimes.map((time, i) => ({
    time,
    pos: opts.gridPos[i] as Vec3,
    rot: opts.gridRot[i] as Vec3,
    isMandatory: opts.gridMandatory.has(i)
  }))
  for (const extra of opts.extras) {
    merged.push({ time: extra.time, pos: extra.pos, rot: extra.rot, isMandatory: true })
  }
  merged.sort((a, b) => a.time - b.time)
  const mandatory = new Set<number>()
  merged.forEach((item, i) => {
    if (item.isMandatory) mandatory.add(i)
  })
  return {
    times: merged.map((m) => m.time),
    positions: merged.map((m) => m.pos),
    eulers: merged.map((m) => m.rot),
    mandatory
  }
}

function exceedsTimelineTolerance(
  timeline: {
    readonly times: readonly number[]
    readonly positions: readonly Vec3[]
    readonly eulers: readonly Vec3[]
  },
  sample: {
    readonly rawT: number
    readonly rawPos: Vec3
    readonly rawRot: Vec3
    readonly posTolerance: number
    readonly rotToleranceDeg: number
  }
): boolean {
  const posErr = vec3Dist(
    sample.rawPos,
    interpolatePointAtTime(timeline.times, timeline.positions, sample.rawT)
  )
  const rotErr = vec3Dist(
    sample.rawRot,
    interpolatePointAtTime(timeline.times, timeline.eulers, sample.rawT)
  )
  return posErr > sample.posTolerance || rotErr > sample.rotToleranceDeg
}

function appendExceededRawSamples(ctx: {
  readonly times: readonly number[]
  readonly positions: readonly Vec3[]
  readonly eulers: readonly Vec3[]
  readonly gridTimes: readonly number[]
  readonly gridPos: readonly Vec3[]
  readonly gridRot: readonly Vec3[]
  readonly posTolerance: number
  readonly rotToleranceDeg: number
  readonly gridMandatory: ReadonlySet<number>
  readonly extras: OffGridAnchor[]
  readonly tryPushExtra: (idx: number) => void
}): void {
  const prelim = mergeTimelineWithAnchors({
    gridTimes: ctx.gridTimes,
    gridPos: ctx.gridPos,
    gridRot: ctx.gridRot,
    gridMandatory: ctx.gridMandatory,
    extras: ctx.extras
  })
  const startT = ctx.times[0] ?? 0
  for (let i = 0; i < ctx.times.length; i++) {
    const [rawT, rawPos, rawRot] = [ctx.times[i] ?? startT, ctx.positions[i], ctx.eulers[i]]
    if (
      rawPos &&
      rawRot &&
      exceedsTimelineTolerance(prelim, {
        rawT,
        rawPos,
        rawRot,
        posTolerance: ctx.posTolerance,
        rotToleranceDeg: ctx.rotToleranceDeg
      })
    ) {
      ctx.tryPushExtra(i)
    }
  }
}

function collectGridMandatoryAndExtras(opts: {
  readonly times: readonly number[]
  readonly positions: readonly Vec3[]
  readonly eulers: readonly Vec3[]
  readonly mandatory: ReadonlySet<number>
  readonly gridTimes: readonly number[]
  readonly gridPos: readonly Vec3[]
  readonly gridRot: readonly Vec3[]
  readonly fps: number
  readonly fStart: number
  readonly fitCurves: boolean
  readonly posTolerance: number
  readonly rotToleranceDeg: number
}): { readonly gridMandatory: Set<number>; readonly extras: OffGridAnchor[] } {
  const gridMandatory = new Set<number>([0, Math.max(0, opts.gridTimes.length - 1)])
  const extras: OffGridAnchor[] = []
  const seenExtraTimes = new Set<number>()
  const startT = opts.times[0] ?? 0
  const gridView = { times: opts.gridTimes, positions: opts.gridPos, eulers: opts.gridRot }
  const tryPushExtra = (idx: number): void => {
    const [rawT, rawPos, rawRot] = [
      opts.times[idx] ?? startT,
      opts.positions[idx],
      opts.eulers[idx]
    ]
    const timeKey = Math.round(rawT * 1e5)
    if (!rawPos || !rawRot || seenExtraTimes.has(timeKey)) return
    seenExtraTimes.add(timeKey)
    extras.push({ time: rawT, pos: rawPos, rot: rawRot })
  }
  for (const idx of opts.mandatory) {
    const rawT = opts.times[idx] ?? startT
    const frameOffset = Math.max(
      0,
      Math.min(opts.gridTimes.length - 1, Math.round(rawT * opts.fps) - opts.fStart)
    )
    const [rawPos, rawRot] = [opts.positions[idx], opts.eulers[idx]]
    const onGrid = !opts.fitCurves || Math.abs(rawT - (opts.gridTimes[frameOffset] ?? rawT)) < 1e-4
    if (onGrid || !rawPos || !rawRot) {
      gridMandatory.add(frameOffset)
    } else if (
      exceedsTimelineTolerance(gridView, {
        rawT,
        rawPos,
        rawRot,
        posTolerance: opts.posTolerance,
        rotToleranceDeg: opts.rotToleranceDeg
      })
    ) {
      tryPushExtra(idx)
    } else {
      gridMandatory.add(frameOffset)
    }
  }
  if (opts.fitCurves) {
    appendExceededRawSamples({ ...opts, gridMandatory, extras, tryPushExtra })
  }
  return { gridMandatory, extras }
}

/** 按可选目标 FPS 构建重采样时间轴，并在曲线模式下保留超出容差的离线峰值帧。 */
export function buildTargetTimeline(opts: {
  readonly times: readonly number[]
  readonly positions: readonly Vec3[]
  readonly eulers: readonly Vec3[]
  readonly mandatory: ReadonlySet<number>
  readonly fps?: number
  readonly fitCurves: boolean
  readonly posTolerance: number
  readonly rotToleranceDeg: number
}): ResampledTimeline {
  const { times, positions, eulers, mandatory, fps } = opts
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
  const { gridMandatory, extras } = collectGridMandatoryAndExtras({
    times,
    positions,
    eulers,
    mandatory,
    gridTimes,
    gridPos,
    gridRot,
    fps,
    fStart,
    fitCurves: opts.fitCurves,
    posTolerance: opts.posTolerance,
    rotToleranceDeg: opts.rotToleranceDeg
  })
  return mergeTimelineWithAnchors({ gridTimes, gridPos, gridRot, gridMandatory, extras })
}
