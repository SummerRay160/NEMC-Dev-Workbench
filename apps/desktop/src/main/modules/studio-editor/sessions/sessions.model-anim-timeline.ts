/** 时间轴原子批量编辑器：<= 64 步扁平操作，任一步校验失败整体回滚。 */
import { randomBytes } from 'node:crypto'
import {
  clampBezierSegmentHandles,
  mirrorClipPose,
  scaleKeyframesTime,
  unwrapEulerTrack,
  type AnimationClip,
  type BoneChannel,
  type BoneTrack,
  type EulerOrder,
  type Keyframe,
  type KeyframeDataPoint,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { AnimEditTimelineStep } from '../../../../shared/dto/studio-editor'
import {
  handleDeleteCombatWindow,
  handleDeleteEffectEvent,
  handleSetClipMeta,
  handleSetCombatWindow,
  handleSetEffectEvent,
  type TimelineBatchState
} from './sessions.model-anim-timeline-events'

export type { TimelineBatchState }

const TIME_EPS = 1e-4

const stepErr = (idx: number, msg: string): Result<never> =>
  fail('invalid', `第 ${idx + 1} 步无效，已整体回滚：${msg}`, {
    code: 'studio_anim_timeline_step_invalid'
  })

const findTrackIdx = (clip: AnimationClip, boneName: string, channel: BoneChannel): number =>
  clip.tracks.findIndex(
    (t) => t.boneName.toLowerCase() === boneName.toLowerCase() && t.channel === channel
  )

const findKfIdx = (kfs: readonly Keyframe[], timeSec: number): number =>
  kfs.findIndex((k) => Math.abs(k.time - timeSec) <= TIME_EPS)

function replaceClipTrack(
  clip: AnimationClip,
  tIdx: number,
  nextKfs: readonly Keyframe[]
): AnimationClip {
  const tracks =
    nextKfs.length > 0
      ? clip.tracks.map((item, i) => (i === tIdx ? { ...item, keyframes: [...nextKfs] } : item))
      : clip.tracks.filter((_, i) => i !== tIdx)
  return { ...clip, tracks }
}

function locateTargetKeyframe(clip: AnimationClip, step: AnimEditTimelineStep, idx: number) {
  if (!step.boneName || !step.channel || step.timeSec === undefined) {
    return stepErr(idx, `${step.op} 缺少 boneName/channel/timeSec`)
  }
  const tIdx = findTrackIdx(clip, step.boneName, step.channel)
  const tr = tIdx >= 0 ? clip.tracks[tIdx] : undefined
  const kIdx = tr ? findKfIdx(tr.keyframes, step.timeSec) : -1
  if (!tr || kIdx < 0) {
    return stepErr(idx, `未找到目标关键帧 ${step.boneName}.${step.channel}@${step.timeSec}`)
  }
  return ok({ tIdx, tr, kIdx })
}

function upsertTrackWithKf(
  clip: AnimationClip,
  opts: { readonly boneName: string; readonly channel: BoneChannel; readonly nextKf: Keyframe }
): AnimationClip {
  const tIdx = findTrackIdx(clip, opts.boneName, opts.channel)
  const existing = tIdx >= 0 ? clip.tracks[tIdx] : undefined
  const kfs = [...(existing?.keyframes ?? [])]
  const kIdx = findKfIdx(kfs, opts.nextKf.time)
  if (kIdx >= 0) kfs[kIdx] = opts.nextKf
  else kfs.push(opts.nextKf)
  kfs.sort((a, b) => a.time - b.time)
  const nextTrack: BoneTrack = existing
    ? { ...existing, keyframes: kfs }
    : { boneName: opts.boneName, channel: opts.channel, keyframes: kfs }
  const tracks = [...clip.tracks]
  if (tIdx >= 0) tracks[tIdx] = nextTrack
  else tracks.push(nextTrack)
  return { ...clip, length: Math.max(clip.length, opts.nextKf.time), tracks }
}

function handleSetKeyframe(state: TimelineBatchState, step: AnimEditTimelineStep, idx: number) {
  const pre = step.preValue ?? step.value
  if (!step.boneName || !step.channel || step.timeSec === undefined || !pre) {
    return stepErr(idx, 'set_keyframe 缺少 boneName/channel/timeSec/value')
  }
  const dp: KeyframeDataPoint = step.postValue
    ? { pre: [...pre], post: [...step.postValue] }
    : { pre: [...pre] }
  state.clip = upsertTrackWithKf(state.clip, {
    boneName: step.boneName,
    channel: step.channel,
    nextKf: {
      id: `kf_tl_${randomBytes(3).toString('hex')}`,
      time: Number(step.timeSec.toFixed(4)),
      interpolation: step.interpolation ?? 'linear',
      uniform: false,
      dataPoints: [dp]
    }
  })
  return ok(undefined)
}

function handleDeleteKeyframe(state: TimelineBatchState, step: AnimEditTimelineStep, idx: number) {
  const loc = locateTargetKeyframe(state.clip, step, idx)
  if (!isOk(loc)) return loc
  const nextKfs = loc.value.tr.keyframes.filter((_, i) => i !== loc.value.kIdx)
  state.clip = replaceClipTrack(state.clip, loc.value.tIdx, nextKfs)
  return ok(undefined)
}

function handleSetInterpolation(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  idx: number
) {
  const interp = step.interpolation
  if (!interp) return stepErr(idx, 'set_interpolation 缺少 interpolation')
  const loc = locateTargetKeyframe(state.clip, step, idx)
  if (!isOk(loc)) return loc
  const nextKfs = loc.value.tr.keyframes.map((k, i) =>
    i === loc.value.kIdx ? { ...k, interpolation: interp } : k
  )
  state.clip = replaceClipTrack(state.clip, loc.value.tIdx, nextKfs)
  return ok(undefined)
}

function readNumericPre(kf: Keyframe | undefined): Vec3 {
  const pre = kf?.dataPoints[0]?.pre
  if (!pre) return [0, 0, 0]
  return [
    typeof pre[0] === 'number' && Number.isFinite(pre[0]) ? pre[0] : 0,
    typeof pre[1] === 'number' && Number.isFinite(pre[1]) ? pre[1] : 0,
    typeof pre[2] === 'number' && Number.isFinite(pre[2]) ? pre[2] : 0
  ]
}

interface BezierNeighborContext {
  readonly prevKfRef?: Keyframe
  readonly kf: Keyframe
  readonly nextKfRef?: Keyframe
}

function clampSingleSideBezier(
  ctx: BezierNeighborContext,
  inPair: readonly [number, number] | undefined,
  outPair: readonly [number, number] | undefined
) {
  const curVal = readNumericPre(ctx.kf)
  const prevVal = readNumericPre(ctx.prevKfRef)
  const nextVal = readNumericPre(ctx.nextKfRef)
  const dtIn = Math.max(0.01, ctx.prevKfRef ? ctx.kf.time - ctx.prevKfRef.time : 0.25)
  const dtOut = Math.max(0.01, ctx.nextKfRef ? ctx.nextKfRef.time - ctx.kf.time : 0.25)
  const leftTime: [number, number, number] = [0, 0, 0]
  const leftValue: [number, number, number] = [0, 0, 0]
  const rightTime: [number, number, number] = [0, 0, 0]
  const rightValue: [number, number, number] = [0, 0, 0]
  for (let ax = 0; ax < 3; ax++) {
    const curA = curVal[ax] ?? 0
    if (inPair) {
      const cIn = clampBezierSegmentHandles(
        {
          dt: dtIn,
          v0: ctx.prevKfRef ? (prevVal[ax] ?? 0) : curA - inPair[1],
          v1: curA,
          rightTime: dtIn * 0.33,
          rightValue: 0,
          leftTime: inPair[0],
          leftValue: inPair[1]
        },
        { clampOvershoot: Boolean(ctx.prevKfRef) }
      )
      leftTime[ax] = cIn.leftTime
      leftValue[ax] = cIn.leftValue
    }
    if (outPair) {
      const cOut = clampBezierSegmentHandles(
        {
          dt: dtOut,
          v0: curA,
          v1: ctx.nextKfRef ? (nextVal[ax] ?? 0) : curA + outPair[1],
          rightTime: outPair[0],
          rightValue: outPair[1],
          leftTime: -dtOut * 0.33,
          leftValue: 0
        },
        { clampOvershoot: Boolean(ctx.nextKfRef) }
      )
      rightTime[ax] = cOut.rightTime
      rightValue[ax] = cOut.rightValue
    }
  }
  return { leftTime, leftValue, rightTime, rightValue }
}

function buildClampedBezierKf(ctx: BezierNeighborContext, step: AnimEditTimelineStep): Keyframe {
  const { leftTime, leftValue, rightTime, rightValue } = clampSingleSideBezier(
    ctx,
    step.bezierIn,
    step.bezierOut
  )
  return {
    ...ctx.kf,
    interpolation: 'bezier',
    ...(step.bezierIn ? { bezierLeftTime: leftTime, bezierLeftValue: leftValue } : {}),
    ...(step.bezierOut ? { bezierRightTime: rightTime, bezierRightValue: rightValue } : {})
  }
}

function handleSetBezierHandles(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  idx: number
) {
  if (!step.bezierIn && !step.bezierOut) {
    return stepErr(idx, 'set_bezier_handles 缺少 bezierIn/bezierOut')
  }
  const loc = locateTargetKeyframe(state.clip, step, idx)
  if (!isOk(loc)) return loc
  const { tr, kIdx, tIdx } = loc.value
  const target = tr.keyframes[kIdx]
  if (!target) return stepErr(idx, '未找到目标关键帧')
  const updated = buildClampedBezierKf(
    { prevKfRef: tr.keyframes[kIdx - 1], kf: target, nextKfRef: tr.keyframes[kIdx + 1] },
    step
  )
  state.clip = replaceClipTrack(
    state.clip,
    tIdx,
    tr.keyframes.map((k, i) => (i === kIdx ? updated : k))
  )
  return ok(undefined)
}

function collectRangeKeyframeIds(
  clip: AnimationClip,
  opts: { readonly start: number; readonly end: number; readonly boneName?: string }
): Set<string> {
  const ids = new Set<string>()
  const filterBone = opts.boneName?.toLowerCase()
  for (const tr of clip.tracks) {
    if (filterBone && tr.boneName.toLowerCase() !== filterBone) continue
    for (const kf of tr.keyframes) {
      if (kf.time >= opts.start - TIME_EPS && kf.time <= opts.end + TIME_EPS) ids.add(kf.id)
    }
  }
  return ids
}

function maxTrackKeyframeTime(clip: AnimationClip): number {
  let maxT = 0
  for (const tr of clip.tracks) {
    for (const kf of tr.keyframes) {
      if (kf.time > maxT) maxT = kf.time
    }
  }
  return maxT
}

function handleScaleSpeed(state: TimelineBatchState, step: AnimEditTimelineStep, idx: number) {
  if (step.speedScale === undefined || step.speedScale <= 0) {
    return stepErr(idx, 'scale_speed 需要大于 0 的 speedScale')
  }
  const start = step.startTimeSec ?? 0
  const end = step.endTimeSec ?? Math.max(state.clip.length, start)
  if (end < start) return stepErr(idx, 'scale_speed 区间起止时间无效')
  const ids = collectRangeKeyframeIds(state.clip, { start, end, boneName: step.boneName })
  const factor = 1 / step.speedScale
  const prevLength = state.clip.length
  const scaled = scaleKeyframesTime(state.clip, { keyframeIds: ids, anchorTime: start, factor })
  const maxKfTime = maxTrackKeyframeTime(scaled)
  const fullClip = !step.boneName && start <= TIME_EPS && end >= prevLength - TIME_EPS
  const nextLength = fullClip
    ? Math.max(Number((prevLength * factor).toFixed(4)), maxKfTime)
    : Math.max(prevLength, maxKfTime)
  state.clip = { ...scaled, length: nextLength }
  return ok(undefined)
}

function handleMirrorPose(state: TimelineBatchState, step: AnimEditTimelineStep): Result<void> {
  const mirrored = mirrorClipPose(state.clip)
  if (!step.mirrorMode || step.mirrorMode === 'swap') {
    state.clip = mirrored
    return ok(undefined)
  }
  const keepLeft = step.mirrorMode === 'left_to_right'
  const isLeft = (name: string) =>
    /(?:^|[._-])(?:l|left)(?:$|[._-\d])/i.test(name) ||
    /(?:^|(?<=[a-z0-9]))[Ll]eft(?=[A-Z0-9_.-]|$)/.test(name)
  const isRight = (name: string) =>
    /(?:^|[._-])(?:r|right)(?:$|[._-\d])/i.test(name) ||
    /(?:^|(?<=[a-z0-9]))[Rr]ight(?=[A-Z0-9_.-]|$)/.test(name)
  state.clip = {
    ...state.clip,
    tracks: [
      ...state.clip.tracks.filter((t) => (keepLeft ? !isRight(t.boneName) : !isLeft(t.boneName))),
      ...mirrored.tracks.filter((t) => (keepLeft ? isRight(t.boneName) : isLeft(t.boneName)))
    ]
  }
  return ok(undefined)
}

function handleEulerFilter(
  state: TimelineBatchState,
  step: AnimEditTimelineStep,
  order: EulerOrder
): Result<void> {
  const filterBone = step.boneName?.toLowerCase()
  state.clip = {
    ...state.clip,
    tracks: state.clip.tracks.map((tr) =>
      tr.channel === 'rotation' && (!filterBone || tr.boneName.toLowerCase() === filterBone)
        ? unwrapEulerTrack(tr, { order })
        : tr
    )
  }
  return ok(undefined)
}

/** 原子执行 <= 64 步时间轴编辑指令，失败时返回错误且不改写传入对象。 */
export function executeTimelineBatch(
  initial: TimelineBatchState,
  steps: readonly AnimEditTimelineStep[],
  order: EulerOrder
): Result<TimelineBatchState> {
  if (steps.length === 0 || steps.length > 64) {
    return fail('invalid', '时间轴批量步骤数须在 1~64 之间', {
      code: 'studio_anim_timeline_step_invalid'
    })
  }
  const working: TimelineBatchState = {
    clip: structuredClone(initial.clip),
    sidecar: structuredClone(initial.sidecar)
  }
  const dispatch: Record<
    AnimEditTimelineStep['op'],
    (s: TimelineBatchState, st: AnimEditTimelineStep, i: number) => Result<void>
  > = {
    set_keyframe: handleSetKeyframe,
    delete_keyframe: handleDeleteKeyframe,
    set_interpolation: handleSetInterpolation,
    set_bezier_handles: handleSetBezierHandles,
    scale_speed: handleScaleSpeed,
    mirror_pose: (s, st) => handleMirrorPose(s, st),
    euler_filter: (s, st) => handleEulerFilter(s, st, order),
    set_combat_window: handleSetCombatWindow,
    delete_combat_window: handleDeleteCombatWindow,
    set_effect_event: handleSetEffectEvent,
    delete_effect_event: handleDeleteEffectEvent,
    set_clip_meta: handleSetClipMeta
  }
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    if (!step) continue
    const res = dispatch[step.op](working, step, i)
    if (!isOk(res)) return res
  }
  return ok(working)
}
