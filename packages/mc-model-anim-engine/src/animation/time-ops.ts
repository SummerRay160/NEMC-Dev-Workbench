/** 关键帧时间吸附、选区时间缩放/平移与剪贴板复制粘贴操作。 */
import type { AnimationClip, BoneChannel, Keyframe, Vec3 } from '../ir'
import { nextKeyframeId, upsertTrackKeyframe } from './pose-ops'

export type FpsSnapTarget = 20 | 30 | 60

export interface KeyframeClipboardItem {
  readonly boneName: string
  readonly channel: BoneChannel
  readonly offsetSec: number
  readonly keyframe: Keyframe
}

/** 将秒数对齐到目标帧率网格。 */
export function snapTimeToFps(timeSec: number, fps: FpsSnapTarget | number): number {
  const safeFps = fps > 0 && Number.isFinite(fps) ? fps : 24
  return Number((Math.round(timeSec * safeFps) / safeFps).toFixed(6))
}

const TIME_COLLISION_EPS = 1e-4

function scaleTimeOffset(v: Vec3, factor: number, nonNegative: boolean): Vec3 {
  const clampFn = (n: number): number =>
    nonNegative ? Math.max(0, n * factor) : Math.min(0, n * factor)
  return [clampFn(v[0]), clampFn(v[1]), clampFn(v[2])]
}

function flipStepDataPoints(dataPoints: Keyframe['dataPoints']): Keyframe['dataPoints'] {
  return dataPoints.map((dp) =>
    dp.post
      ? {
          pre: [...dp.post] as unknown as typeof dp.pre,
          post: [...dp.pre] as unknown as typeof dp.pre
        }
      : { pre: [...dp.pre] as unknown as typeof dp.pre }
  )
}

function scaleSingleKeyframe(
  kf: Keyframe,
  opts: { readonly anchorTime: number; readonly factor: number; readonly snapFps?: number }
): Keyframe {
  const rawTime = Math.max(0, opts.anchorTime + (kf.time - opts.anchorTime) * opts.factor)
  const time = opts.snapFps ? snapTimeToFps(rawTime, opts.snapFps) : Number(rawTime.toFixed(6))
  if (opts.factor >= 0) {
    return {
      ...kf,
      time,
      ...(kf.bezierLeftTime
        ? { bezierLeftTime: scaleTimeOffset(kf.bezierLeftTime, opts.factor, false) }
        : {}),
      ...(kf.bezierRightTime
        ? { bezierRightTime: scaleTimeOffset(kf.bezierRightTime, opts.factor, true) }
        : {})
    }
  }
  const {
    bezierLeftTime: oldLt,
    bezierRightTime: oldRt,
    bezierLeftValue: oldLv,
    bezierRightValue: oldRv,
    ...rest
  } = kf
  return {
    ...rest,
    time,
    dataPoints: flipStepDataPoints(kf.dataPoints),
    ...(oldRt ? { bezierLeftTime: scaleTimeOffset(oldRt, opts.factor, false) } : {}),
    ...(oldLt ? { bezierRightTime: scaleTimeOffset(oldLt, opts.factor, true) } : {}),
    ...(oldRv ? { bezierLeftValue: oldRv } : {}),
    ...(oldLv ? { bezierRightValue: oldLv } : {})
  }
}

function sortAndDedupKeyframes(
  keyframes: Keyframe[],
  prioritizedIds: ReadonlySet<string>
): Keyframe[] {
  keyframes.sort((a, b) => a.time - b.time)
  const out: Keyframe[] = []
  for (const kf of keyframes) {
    const last = out[out.length - 1]
    if (last && Math.abs(kf.time - last.time) <= TIME_COLLISION_EPS) {
      if (prioritizedIds.has(kf.id) || !prioritizedIds.has(last.id)) {
        out[out.length - 1] = kf
      }
      continue
    }
    out.push(kf)
  }
  return out
}

/** 以指定锚点时间对选中关键帧集合进行时间缩放，可选帧率吸附。 */
export function scaleKeyframesTime(
  clip: AnimationClip,
  opts: {
    readonly keyframeIds: ReadonlySet<string>
    readonly anchorTime: number
    readonly factor: number
    readonly snapFps?: number
  }
): AnimationClip {
  const tracks = clip.tracks.map((tr) => {
    let changed = false
    const keyframes = tr.keyframes.map((kf) => {
      if (!opts.keyframeIds.has(kf.id)) return kf
      changed = true
      return scaleSingleKeyframe(kf, opts)
    })
    if (!changed) return tr
    return { ...tr, keyframes: sortAndDedupKeyframes(keyframes, opts.keyframeIds) }
  })
  return { ...clip, tracks }
}

/** 对选中关键帧集合整体平移时间，可选帧率吸附。 */
export function shiftKeyframesTime(
  clip: AnimationClip,
  opts: {
    readonly keyframeIds: ReadonlySet<string>
    readonly deltaTime: number
    readonly snapFps?: number
  }
): AnimationClip {
  let minSelectedTime = Infinity
  for (const tr of clip.tracks) {
    for (const kf of tr.keyframes) {
      if (opts.keyframeIds.has(kf.id) && kf.time < minSelectedTime) {
        minSelectedTime = kf.time
      }
    }
  }
  if (!Number.isFinite(minSelectedTime)) return clip
  // 刚性平移整体受最早选中帧约束，避免触碰 t=0 时压扁相对帧距
  const effectiveDelta = Math.max(opts.deltaTime, -minSelectedTime)
  const tracks = clip.tracks.map((tr) => {
    let changed = false
    const keyframes = tr.keyframes.map((kf) => {
      if (!opts.keyframeIds.has(kf.id)) return kf
      changed = true
      const rawTime = Math.max(0, kf.time + effectiveDelta)
      const time = opts.snapFps ? snapTimeToFps(rawTime, opts.snapFps) : Number(rawTime.toFixed(6))
      return { ...kf, time }
    })
    if (!changed) return tr
    return { ...tr, keyframes: sortAndDedupKeyframes(keyframes, opts.keyframeIds) }
  })
  return { ...clip, tracks }
}

/** 复制选中的关键帧集合，并按最早选中帧计算相对时间偏移。 */
export function copyKeyframesSelection(
  clip: AnimationClip,
  keyframeIds: ReadonlySet<string>
): readonly KeyframeClipboardItem[] {
  const collected: {
    readonly boneName: string
    readonly channel: BoneChannel
    readonly keyframe: Keyframe
  }[] = []
  let minTime = Infinity
  for (const tr of clip.tracks) {
    for (const kf of tr.keyframes) {
      if (!keyframeIds.has(kf.id)) continue
      if (kf.time < minTime) minTime = kf.time
      collected.push({ boneName: tr.boneName, channel: tr.channel, keyframe: kf })
    }
  }
  if (collected.length === 0) return []
  return collected.map((item) => ({
    boneName: item.boneName,
    channel: item.channel,
    offsetSec: Number((item.keyframe.time - minTime).toFixed(6)),
    keyframe: item.keyframe
  }))
}

/** 将剪贴板关键帧项按相对偏移粘贴至目标时刻（自动分配新关键帧 ID）。 */
export function pasteKeyframesSelection(
  clip: AnimationClip,
  items: readonly KeyframeClipboardItem[],
  targetTime: number
): AnimationClip {
  let nextClip = clip
  let maxPastedTime = clip.length
  for (const item of items) {
    const time = Math.max(0, Number((targetTime + item.offsetSec).toFixed(6)))
    if (time > maxPastedTime) maxPastedTime = time
    const cloned: Keyframe = {
      ...item.keyframe,
      id: nextKeyframeId('kf_paste'),
      time,
      dataPoints: item.keyframe.dataPoints.map((dp) => ({
        pre: [...dp.pre] as unknown as Keyframe['dataPoints'][number]['pre'],
        ...(dp.post
          ? { post: [...dp.post] as unknown as Keyframe['dataPoints'][number]['pre'] }
          : {})
      }))
    }
    nextClip = upsertTrackKeyframe(nextClip, {
      boneName: item.boneName,
      channel: item.channel,
      keyframe: cloned
    })
  }
  return maxPastedTime > nextClip.length ? { ...nextClip, length: maxPastedTime } : nextClip
}
