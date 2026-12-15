/** 曲线编辑器拖拽数学与关键帧数值更新纯函数：支持冻结视域界限及断点关键帧联动偏移。 */
import type { AnimationClip, BoneTrack, Keyframe } from '@workbench/mc-model-anim-engine'
import {
  graphXToTime,
  graphYToValue,
  type GraphHandleTarget,
  type GraphViewportBounds
} from './graph-editor-draw'
import { readKeyframeVec3, solveDraggedBezierKeyframe } from './timeline-graph-ops'
import { patchKeyframeAxis, upsertKeyframeOnClip } from '../timeline-ops'

export type GraphDragSession =
  | {
      readonly kind: 'handle'
      readonly target: GraphHandleTarget
      readonly dragBounds: GraphViewportBounds
    }
  | {
      readonly kind: 'keyframe'
      readonly keyframeId: string
      readonly axis: 0 | 1 | 2
      readonly dragBounds: GraphViewportBounds
    }

export function patchDraggedKeyframeValue(
  ctx: { readonly track: BoneTrack; readonly kf: Keyframe; readonly dragAxis: 0 | 1 | 2 },
  opts: { readonly pointerTime: number; readonly pointerValue: number }
): Keyframe {
  const { track: tr, kf, dragAxis } = ctx
  const timed = { ...kf, time: Math.max(0, Number(opts.pointerTime.toFixed(3))) }
  const dp = kf.dataPoints[0]
  if (dp?.post !== undefined) {
    const oldPost = readKeyframeVec3(kf, tr.channel, 'post')[dragAxis]
    const delta = opts.pointerValue - oldPost
    let next = patchKeyframeAxis(timed, {
      side: 'post',
      axis: dragAxis,
      raw: opts.pointerValue.toFixed(3)
    })
    if (typeof dp.pre?.[dragAxis] === 'number') {
      const oldPre = readKeyframeVec3(kf, tr.channel, 'pre')[dragAxis]
      next = patchKeyframeAxis(next, {
        side: 'pre',
        axis: dragAxis,
        raw: (oldPre + delta).toFixed(3)
      })
    }
    return next
  }
  return patchKeyframeAxis(timed, {
    side: 'pre',
    axis: dragAxis,
    raw: opts.pointerValue.toFixed(3)
  })
}

export function stepGraphDragClip(opts: {
  readonly baseClip: AnimationClip
  readonly track: BoneTrack
  readonly drag: GraphDragSession
  readonly localX: number
  readonly localY: number
  readonly locked: boolean
}): AnimationClip | null {
  const pointerTime = graphXToTime(opts.localX, opts.drag.dragBounds)
  const pointerValue = graphYToValue(opts.localY, opts.drag.dragBounds)
  if (opts.drag.kind === 'handle') {
    const patched = solveDraggedBezierKeyframe({
      track: opts.track,
      keyframeId: opts.drag.target.keyframeId,
      axis: opts.drag.target.axis,
      side: opts.drag.target.side,
      pointerTime,
      pointerValue,
      locked: opts.locked
    })
    return patched
      ? upsertKeyframeOnClip(opts.baseClip, {
          boneName: opts.track.boneName,
          channel: opts.track.channel,
          keyframe: patched
        })
      : null
  }
  const drag = opts.drag
  const kf = opts.track.keyframes.find((k) => k.id === drag.keyframeId)
  if (!kf) return null
  const patched = patchDraggedKeyframeValue(
    { track: opts.track, kf, dragAxis: drag.axis },
    { pointerTime, pointerValue }
  )
  return upsertKeyframeOnClip(opts.baseClip, {
    boneName: opts.track.boneName,
    channel: opts.track.channel,
    keyframe: patched
  })
}
