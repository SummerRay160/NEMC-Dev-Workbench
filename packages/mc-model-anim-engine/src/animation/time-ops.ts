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

function scaleTimeHandles(v: Vec3, factor: number, nonNegative: boolean): Vec3 {
  const absF = Math.abs(factor)
  const clampFn = (n: number): number =>
    nonNegative ? Math.max(0, n * absF) : Math.min(0, n * absF)
  return [clampFn(v[0]), clampFn(v[1]), clampFn(v[2])]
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
      const rawTime = Math.max(0, opts.anchorTime + (kf.time - opts.anchorTime) * opts.factor)
      const time = opts.snapFps ? snapTimeToFps(rawTime, opts.snapFps) : Number(rawTime.toFixed(6))
      return {
        ...kf,
        time,
        ...(kf.bezierLeftTime
          ? { bezierLeftTime: scaleTimeHandles(kf.bezierLeftTime, opts.factor, false) }
          : {}),
        ...(kf.bezierRightTime
          ? { bezierRightTime: scaleTimeHandles(kf.bezierRightTime, opts.factor, true) }
          : {})
      }
    })
    if (!changed) return tr
    keyframes.sort((a, b) => a.time - b.time)
    return { ...tr, keyframes }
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
    keyframes.sort((a, b) => a.time - b.time)
    return { ...tr, keyframes }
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
  for (const item of items) {
    const time = Math.max(0, Number((targetTime + item.offsetSec).toFixed(6)))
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
  return nextClip
}
