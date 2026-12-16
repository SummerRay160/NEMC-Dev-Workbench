/** 视口时间轴高频播放时钟：解耦 playbackTime 与静态 tabState，并驱动帧级音频步进。 */
import type { AnimationClip } from '@workbench/mc-model-anim-engine'
import type { PerTab3DState } from '../../rendering/types'
import { stepRegisteredAudioPlayback } from '../timeline/timeline-audio-sync'
import type { ViewportLocalState } from '../viewport-eval/viewport-eval-memo'

export interface PlaybackClock {
  clockTime: number
  prevTime: number
  wrapped: boolean
  lastUiSyncTs: number
  lastPushedTime: number
  wasPlaying: boolean
}

export function createInitialClock(t: number): PlaybackClock {
  return {
    clockTime: t,
    prevTime: t,
    wrapped: false,
    lastUiSyncTs: 0,
    lastPushedTime: t,
    wasPlaying: false
  }
}

export function resetPlaybackClock(clock: PlaybackClock, t: number): void {
  clock.clockTime = t
  clock.prevTime = t
  clock.wrapped = false
  clock.lastUiSyncTs = 0
  clock.lastPushedTime = t
  clock.wasPlaying = false
}

function syncPausedClock(
  clock: PlaybackClock,
  tl: PerTab3DState['timeline'],
  ls: ViewportLocalState
): number {
  const pausedSameFrame =
    clock.wasPlaying &&
    Math.abs(tl.currentTime - clock.lastPushedTime) < 0.0005 &&
    Math.abs(clock.clockTime - tl.currentTime) > 0.0005
  clock.wasPlaying = false
  clock.wrapped = false
  if (pausedSameFrame) {
    const exact = Number(clock.clockTime.toFixed(4))
    clock.lastPushedTime = exact
    if (ls.playbackTime) ls.playbackTime.value = exact
    ls.updateTabState({ timeline: { ...tl, currentTime: exact } })
    return exact
  }
  clock.clockTime = tl.currentTime
  clock.lastPushedTime = tl.currentTime
  if (ls.playbackTime && ls.playbackTime.value !== clock.clockTime) {
    ls.playbackTime.value = clock.clockTime
  }
  return clock.clockTime
}

function wrapLoopRangeTime(
  raw: number,
  dur: number,
  lr: NonNullable<PerTab3DState['timeline']['loopRange']>
): { readonly nextTime: number; readonly nextPlaying: boolean; readonly wrapped: boolean } {
  const start = Math.max(0, Math.min(dur - 0.01, lr.start))
  const end = Math.max(start + 0.01, Math.min(dur, lr.end))
  if (raw >= start && raw < end) return { nextTime: raw, nextPlaying: true, wrapped: false }
  const span = end - start
  return {
    nextTime: start + ((((raw - start) % span) + span) % span),
    nextPlaying: true,
    wrapped: true
  }
}

function resolveOutOfBoundsTime(
  raw: number,
  dur: number,
  loopMode: PerTab3DState['timeline']['loopMode']
): { readonly nextTime: number; readonly nextPlaying: boolean; readonly wrapped: boolean } {
  if (loopMode === 'loop') {
    return { nextTime: ((raw % dur) + dur) % dur, nextPlaying: true, wrapped: true }
  }
  const clamped = loopMode === 'hold_on_last_frame' ? (raw < 0 ? 0 : dur) : raw < 0 ? dur : 0
  return { nextTime: clamped, nextPlaying: false, wrapped: false }
}

export function resolveLoopNextTime(
  clockTime: number,
  tl: PerTab3DState['timeline'],
  ctx: { readonly clips: readonly AnimationClip[]; readonly dt: number }
): { readonly nextTime: number; readonly nextPlaying: boolean; readonly wrapped?: boolean } {
  const clip = ctx.clips.find((c) => c.id === tl.clipId) ?? ctx.clips[0]
  const dur = Math.max(0.1, clip?.length || tl.duration || 2)
  const raw = clockTime + ctx.dt * tl.playbackRate
  const lr = tl.loopRange
  if (lr?.enabled && lr.end > lr.start) return wrapLoopRangeTime(raw, dur, lr)
  if (raw >= 0 && raw < dur) return { nextTime: raw, nextPlaying: true, wrapped: false }
  return resolveOutOfBoundsTime(raw, dur, tl.loopMode)
}

export function advanceTimelineTick(
  clock: PlaybackClock,
  opts: {
    readonly st: PerTab3DState
    readonly clips: readonly AnimationClip[]
    readonly dt: number
    readonly ts: number
  },
  ls: ViewportLocalState
): number {
  clock.prevTime = clock.clockTime
  clock.wrapped = false
  const tl = opts.st.timeline
  if (!tl.playing) return syncPausedClock(clock, tl, ls)
  if (!clock.wasPlaying || Math.abs(tl.currentTime - clock.lastPushedTime) > 0.001) {
    Object.assign(clock, {
      clockTime: tl.currentTime,
      prevTime: tl.currentTime,
      lastPushedTime: tl.currentTime,
      lastUiSyncTs: opts.ts,
      wasPlaying: true
    })
    if (ls.playbackTime) ls.playbackTime.value = tl.currentTime
  }
  if (opts.dt <= 0) return clock.clockTime
  const { nextTime, nextPlaying, wrapped } = resolveLoopNextTime(clock.clockTime, tl, opts)
  clock.clockTime = nextTime
  clock.wrapped = Boolean(wrapped)
  const rounded = Number(nextTime.toFixed(4))
  if (ls.playbackTime) ls.playbackTime.value = rounded
  if (!nextPlaying) {
    Object.assign(clock, {
      lastUiSyncTs: opts.ts,
      lastPushedTime: rounded,
      wasPlaying: false
    })
    ls.updateTabState({ timeline: { ...tl, currentTime: rounded, playing: false } })
  }
  return clock.clockTime
}

export function flushPlaybackClock(clock: PlaybackClock, ls: ViewportLocalState): void {
  if (!clock.wasPlaying) return
  clock.wasPlaying = false
  const exact = Number(clock.clockTime.toFixed(4))
  clock.lastPushedTime = exact
  if (ls.playbackTime) ls.playbackTime.value = exact
  ls.updateTabState({ timeline: { ...ls.tabState.value.timeline, currentTime: exact } })
}

function resolveAudioLoopBounds(
  tl: PerTab3DState['timeline'],
  activeClip: AnimationClip | null
): { readonly loopStart: number; readonly loopEnd: number } {
  const clipDur = Math.max(0.1, activeClip?.length || tl.duration || 2)
  const lr = tl.loopRange
  if (lr?.enabled && lr.end > lr.start) {
    const loopStart = Math.max(0, Math.min(clipDur - 0.01, lr.start))
    const loopEnd = Math.max(loopStart + 0.01, Math.min(clipDur, lr.end))
    return { loopStart, loopEnd }
  }
  return { loopStart: 0, loopEnd: clipDur }
}

export function stepAudioForFrame(opts: {
  readonly tabId: string
  readonly tl: PerTab3DState['timeline']
  readonly activeClips: readonly AnimationClip[]
  readonly timeSec: number
  readonly clock: PlaybackClock
}): void {
  const { tl, activeClips, timeSec, clock } = opts
  const activeClip = activeClips.find((c) => c.id === tl.clipId) ?? activeClips[0] ?? null
  const { loopStart, loopEnd } = resolveAudioLoopBounds(tl, activeClip)
  stepRegisteredAudioPlayback(opts.tabId, {
    playing: tl.playing,
    timeSec,
    prevTime: clock.prevTime,
    wrapped: clock.wrapped,
    loopStart,
    loopEnd,
    playbackRate: tl.playbackRate,
    clip: activeClip
  })
}
