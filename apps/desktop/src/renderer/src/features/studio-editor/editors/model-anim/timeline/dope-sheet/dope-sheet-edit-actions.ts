/** 摄影表关键帧剪贴板、插帧、微调、缩放、书签与循环区间动作构造。 */
import {
  copyKeyframesSelection,
  pasteKeyframesSelection,
  scaleKeyframesTime,
  shiftKeyframesTime,
  snapTimeToFps,
  type AnimationClip,
  type BoneChannel,
  type KeyframeClipboardItem,
  type ModelFormatProfile,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import type { ComputedRef, Ref } from 'vue'
import type { TimelinePlaybackState } from '../../rendering/types'
import { removeKeyframesByIds, upsertKeyframeOnClip } from '../timeline-ops'
import { makePoseSampledKeyframe } from '../timeline-pose-sample'

export interface DopeEditBridge {
  readonly selectedIds: Ref<Set<string>>
  readonly clipboard: Ref<readonly KeyframeClipboardItem[]>
  readonly bookmarks: Ref<number[]>
  readonly effectiveFps: ComputedRef<number>
  readonly clipDuration: ComputedRef<number>
  readonly getProps: () => {
    readonly doc: SceneDocument | null
    readonly clip: AnimationClip | null
    readonly clips: readonly AnimationClip[]
    readonly timeline: TimelinePlaybackState
    readonly playbackTimeRef?: Ref<number>
    readonly molangVars: Readonly<Record<string, number>>
    readonly profile?: ModelFormatProfile | null
    readonly selectedBone: string
    readonly selectedChannel: BoneChannel
    readonly selectedKfId?: string | null
    readonly snapEnabled: boolean
  }
  readonly emitUpdateTimeline: (next: TimelinePlaybackState) => void
  readonly emitUpdateClips: (next: readonly AnimationClip[]) => void
  readonly emitSelectBone: (bone: string) => void
  readonly emitSelectChannel: (ch: BoneChannel) => void
  readonly emitSelectKfId: (id: string | null) => void
}

export const commitDopeClip = (b: DopeEditBridge, nextClip: AnimationClip): void =>
  b.emitUpdateClips(b.getProps().clips.map((c) => (c.id === nextClip.id ? nextClip : c)))

export function resolveDopeSnappedTime(b: DopeEditBridge, tSec: number, altKey: boolean): number {
  const clamped = Math.max(0, tSec)
  return b.getProps().snapEnabled && !altKey
    ? snapTimeToFps(clamped, b.effectiveFps.value)
    : Number(clamped.toFixed(4))
}

function duplicateSelectedAction(b: DopeEditBridge): void {
  const p = b.getProps()
  if (!p.clip || b.selectedIds.value.size === 0) return
  const copied = copyKeyframesSelection(p.clip, b.selectedIds.value)
  if (copied.length === 0) return
  let minT = Infinity
  for (const tr of p.clip.tracks) {
    for (const kf of tr.keyframes)
      if (b.selectedIds.value.has(kf.id) && kf.time < minT) minT = kf.time
  }
  const base = Number.isFinite(minT) ? minT : p.timeline.currentTime
  commitDopeClip(b, pasteKeyframesSelection(p.clip, copied, base + 1 / b.effectiveFps.value))
}

function insertPoseAction(b: DopeEditBridge, bone?: string, ch?: BoneChannel): void {
  const p = b.getProps()
  const [targetBone, targetCh] = [bone ?? p.selectedBone, ch ?? p.selectedChannel]
  if (!p.clip || !targetBone) return
  const kf = makePoseSampledKeyframe({
    doc: p.doc,
    clip: p.clip,
    currentTime: p.playbackTimeRef?.value ?? p.timeline.currentTime,
    boneName: targetBone,
    channel: targetCh,
    vars: p.molangVars,
    profile: p.profile
  })
  b.selectedIds.value = new Set([kf.id])
  b.emitSelectBone(targetBone)
  b.emitSelectChannel(targetCh)
  b.emitSelectKfId(kf.id)
  commitDopeClip(
    b,
    upsertKeyframeOnClip(p.clip, { boneName: targetBone, channel: targetCh, keyframe: kf })
  )
}

export function buildDopeEditActions(b: DopeEditBridge) {
  return {
    copy: (): void => {
      const { clip } = b.getProps()
      if (clip && b.selectedIds.value.size > 0) {
        b.clipboard.value = copyKeyframesSelection(clip, b.selectedIds.value)
      }
    },
    paste: (): void => {
      const p = b.getProps()
      if (p.clip && b.clipboard.value.length > 0) {
        commitDopeClip(
          b,
          pasteKeyframesSelection(
            p.clip,
            b.clipboard.value,
            p.playbackTimeRef?.value ?? p.timeline.currentTime
          )
        )
      }
    },
    duplicate: () => duplicateSelectedAction(b),
    remove: (): void => {
      const { clip } = b.getProps()
      if (!clip || b.selectedIds.value.size === 0) return
      commitDopeClip(b, removeKeyframesByIds(clip, b.selectedIds.value))
      b.selectedIds.value = new Set()
      b.emitSelectKfId(null)
    },
    insertPose: (bone?: string, ch?: BoneChannel) => insertPoseAction(b, bone, ch)
  }
}

export function buildDopeTimeActions(b: DopeEditBridge) {
  return {
    shift: (sign: -1 | 1): void => {
      const p = b.getProps()
      if (!p.clip || b.selectedIds.value.size === 0) return
      const fps = b.effectiveFps.value
      commitDopeClip(
        b,
        shiftKeyframesTime(p.clip, {
          keyframeIds: b.selectedIds.value,
          deltaTime: (1 / fps) * sign,
          snapFps: p.snapEnabled ? fps : undefined
        })
      )
    },
    scale: (factor: number): void => {
      const p = b.getProps()
      if (!p.clip || b.selectedIds.value.size === 0) return
      commitDopeClip(
        b,
        scaleKeyframesTime(p.clip, {
          keyframeIds: b.selectedIds.value,
          anchorTime: p.playbackTimeRef?.value ?? p.timeline.currentTime,
          factor,
          snapFps: p.snapEnabled ? b.effectiveFps.value : undefined
        })
      )
    },
    addBookmark: (): void => {
      const p = b.getProps()
      const tMark = resolveDopeSnappedTime(
        b,
        p.playbackTimeRef?.value ?? p.timeline.currentTime,
        false
      )
      if (!b.bookmarks.value.some((bm) => Math.abs(bm - tMark) <= 1e-4)) {
        b.bookmarks.value = [...b.bookmarks.value, tMark].sort((a, c) => a - c)
      }
    },
    toggleLoopRange: (): void => {
      const p = b.getProps()
      const { timeline } = p
      const cur = timeline.loopRange
      const curT = p.playbackTimeRef?.value ?? timeline.currentTime
      const start = cur?.start ?? 0.25
      const end = Math.max(
        start + 1 / b.effectiveFps.value,
        Math.min(b.clipDuration.value, cur?.end ?? Math.max(curT + 0.5, 1.5))
      )
      b.emitUpdateTimeline({
        ...timeline,
        loopRange: { enabled: !(cur?.enabled ?? false), start, end }
      })
    }
  }
}
