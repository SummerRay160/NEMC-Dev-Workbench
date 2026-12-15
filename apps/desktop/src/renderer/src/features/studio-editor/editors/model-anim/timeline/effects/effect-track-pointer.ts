/** 音画事件轨指针命中测试、拖拽改时、画布重绘与上下文菜单坐标计算。 */
import {
  snapTimeToFps,
  type AnimationClip,
  type EffectChannel,
  type EffectKeyframe
} from '@workbench/mc-model-anim-engine'
import type { Ref } from 'vue'
import type { ProjectAudioEntry } from '../../../../../../../../shared/dto/studio-editor'
import type { AudioTrackState } from '../../composables'
import type { TimelinePlaybackState } from '../../rendering/types'
import {
  drawEffectTrackCanvas,
  EFFECT_TRACK_HEIGHT,
  PARTICLE_LANE_H,
  SOUND_LANE_H
} from '../audio-waveform'
import { canvasXToTime, timeToCanvasX } from '../dope-sheet/dope-sheet-draw'
import { upsertEffectMarker } from '../timeline-ops'

export function buildAddMarkerDropdownOptions(
  t: (k: string) => string
): { readonly label: string; readonly key: string }[] {
  return [
    { label: t('studioEditor.modelAnim.timeline.effectSound'), key: 'sound' },
    { label: t('studioEditor.modelAnim.timeline.effectParticle'), key: 'particle' },
    { label: t('studioEditor.modelAnim.timeline.effectTimeline'), key: 'timeline' }
  ]
}

export function buildEffectCtxDropdownOptions(
  t: (k: string) => string,
  hasSelection: boolean
): Array<{
  readonly label?: string
  readonly key: string
  readonly disabled?: boolean
  readonly type?: 'divider'
}> {
  return [
    {
      label: t('studioEditor.modelAnim.timeline.editMarker'),
      key: 'edit',
      disabled: !hasSelection
    },
    {
      label: t('studioEditor.modelAnim.timeline.deleteMarker'),
      key: 'delete',
      disabled: !hasSelection
    },
    { type: 'divider', key: 'div-add' },
    { label: t('studioEditor.modelAnim.timeline.addMarkerAtCursor'), key: 'add-here' }
  ]
}

export function buildDefaultEffectMarker(
  channel: EffectChannel,
  timeSec: number,
  audioEntries: readonly ProjectAudioEntry[]
): EffectKeyframe {
  const effect =
    channel === 'sound'
      ? (audioEntries[0]?.resourceKey ?? 'mob.zombie.say')
      : channel === 'particle'
        ? 'minecraft:basic_flame_particle'
        : 'v.triggered = 1;'
  return {
    id: `ef_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    time: Number(Math.max(0, timeSec).toFixed(3)),
    effect
  }
}

export function isEditableEffectTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return Boolean(
    el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)
  )
}

export interface EffectMarkerHit {
  readonly channel: EffectChannel
  readonly marker: EffectKeyframe
}

function resolveEffectLaneChannel(y: number): EffectChannel {
  if (y < SOUND_LANE_H) return 'sound'
  if (y < SOUND_LANE_H + PARTICLE_LANE_H) return 'particle'
  return 'timeline'
}

export function hitTestEffectMarker(opts: {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly tMin: number
  readonly tMax: number
  readonly clip: AnimationClip | null
}): EffectMarkerHit | null {
  if (!opts.clip) return null
  const channel = resolveEffectLaneChannel(opts.y)
  const track = opts.clip.effects.find((ef) => ef.channel === channel)
  if (!track) return null
  let best: EffectKeyframe | null = null
  let bestDist = 7.5
  for (const kf of track.keyframes) {
    const mx = timeToCanvasX({ time: kf.time, tMin: opts.tMin, tMax: opts.tMax, width: opts.width })
    const dist = Math.abs(mx - opts.x)
    if (dist <= bestDist) {
      bestDist = dist
      best = kf
    }
  }
  return best ? { channel, marker: best } : null
}

export interface EffectPointerBridge {
  readonly canvasRef: Ref<HTMLCanvasElement | null>
  readonly selectedMarker: Ref<{ readonly channel: EffectChannel; readonly id: string } | null>
  readonly editingOpen: Ref<boolean>
  readonly ctxMenu: Ref<{
    show: boolean
    x: number
    y: number
    timeSec: number
    channel: EffectChannel
  }>
  readonly getProps: () => {
    readonly clip: AnimationClip | null
    readonly timeline: TimelinePlaybackState
    readonly currentTime?: number
    readonly tMin: number
    readonly tMax: number
    readonly waveformPeaks: Float32Array | null
    readonly audioState: AudioTrackState
  }
  readonly commitClip: (next: AnimationClip) => void
  readonly setPreviewClip?: (next: AnimationClip | null) => void
  readonly updateTimeline: (next: TimelinePlaybackState) => void
  readonly audition: (timeSec: number) => void
}

interface EffectPointerSession {
  dragTarget: EffectMarkerHit | null
  dragMode: 'none' | 'scrub' | 'marker'
  previewClip: AnimationClip | null
}

function toSnapped(
  b: EffectPointerBridge,
  opts: { readonly x: number; readonly width: number; readonly altKey: boolean }
): number {
  const p = b.getProps()
  const raw = Math.max(
    0,
    canvasXToTime({ x: opts.x, tMin: p.tMin, tMax: p.tMax, width: opts.width })
  )
  return opts.altKey ? Number(raw.toFixed(4)) : snapTimeToFps(raw, p.timeline.fps || 30)
}

function startEffectDown(
  b: EffectPointerBridge,
  sess: EffectPointerSession,
  e: PointerEvent
): void {
  const el = b.canvasRef.value
  if (!el) return
  b.ctxMenu.value.show = false
  if (e.button !== 0) return
  try {
    el.setPointerCapture?.(e.pointerId)
  } catch {
    // 忽略合成指针捕获异常
  }
  const rect = el.getBoundingClientRect()
  const [x, y] = [e.clientX - rect.left, e.clientY - rect.top]
  const p = b.getProps()
  const hit = hitTestEffectMarker({
    x,
    y,
    width: rect.width,
    tMin: p.tMin,
    tMax: p.tMax,
    clip: p.clip
  })
  if (hit) {
    b.selectedMarker.value = { channel: hit.channel, id: hit.marker.id }
    sess.dragTarget = hit
    sess.dragMode = 'marker'
    return
  }
  b.selectedMarker.value = null
  b.editingOpen.value = false
  sess.dragMode = 'scrub'
  const tVal = toSnapped(b, { x, width: rect.width, altKey: e.altKey })
  b.updateTimeline({ ...p.timeline, currentTime: tVal })
  b.audition(tVal)
}

function stepEffectMove(b: EffectPointerBridge, sess: EffectPointerSession, e: PointerEvent): void {
  const el = b.canvasRef.value
  if (sess.dragMode === 'none' || !el) return
  const rect = el.getBoundingClientRect()
  const tVal = toSnapped(b, { x: e.clientX - rect.left, width: rect.width, altKey: e.altKey })
  const p = b.getProps()
  if (sess.dragMode === 'marker' && sess.dragTarget && p.clip) {
    const updated = { ...sess.dragTarget.marker, time: tVal }
    const baseClip = sess.previewClip ?? p.clip
    const nextClip = upsertEffectMarker(baseClip, sess.dragTarget.channel, updated)
    sess.dragTarget = { channel: sess.dragTarget.channel, marker: updated }
    sess.previewClip = nextClip
    b.setPreviewClip?.(nextClip)
  } else if (sess.dragMode === 'scrub') {
    b.updateTimeline({ ...p.timeline, currentTime: tVal })
    b.audition(tVal)
  }
}

export function redrawEffectTrackCanvas(b: EffectPointerBridge, canvasWidth: number): void {
  const el = b.canvasRef.value
  if (!el) return
  const dpr = window.devicePixelRatio || 1
  const w = Math.max(1, el.clientWidth || canvasWidth)
  const hPx = EFFECT_TRACK_HEIGHT
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(hPx * dpr)) {
    el.width = Math.round(w * dpr)
    el.height = Math.round(hPx * dpr)
  }
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const p = b.getProps()
  drawEffectTrackCanvas({
    ctx,
    width: w,
    height: hPx,
    tMin: p.tMin,
    tMax: p.tMax,
    currentTime: p.currentTime ?? p.timeline.currentTime,
    peaks: p.waveformPeaks,
    audioDurationSec: p.audioState.durationSec,
    audioOffsetSec: p.audioState.offsetSec,
    muted: p.audioState.muted,
    selectedMarker: b.selectedMarker.value,
    clip: p.clip
  })
}

function releaseEffectCapture(b: EffectPointerBridge, pointerId: number): void {
  try {
    b.canvasRef.value?.releasePointerCapture?.(pointerId)
  } catch {
    // 忽略释放异常
  }
}

export function createEffectTrackPointer(b: EffectPointerBridge) {
  const sess: EffectPointerSession = { dragTarget: null, dragMode: 'none', previewClip: null }
  return {
    onPointerDown: (e: PointerEvent) => startEffectDown(b, sess, e),
    onPointerMove: (e: PointerEvent) => stepEffectMove(b, sess, e),
    onPointerUp: (e: PointerEvent): void => {
      releaseEffectCapture(b, e.pointerId)
      if (sess.dragMode === 'marker' && sess.previewClip) {
        const finalClip = sess.previewClip
        sess.previewClip = null
        b.setPreviewClip?.(null)
        b.commitClip(finalClip)
      }
      sess.dragMode = 'none'
      sess.dragTarget = null
    },
    onPointerCancel: (e: PointerEvent): void => {
      releaseEffectCapture(b, e.pointerId)
      sess.previewClip = null
      b.setPreviewClip?.(null)
      sess.dragMode = 'none'
      sess.dragTarget = null
    },
    onContextMenu: (e: MouseEvent): void => {
      const el = b.canvasRef.value
      if (!el) return
      const rect = el.getBoundingClientRect()
      const [x, y] = [e.clientX - rect.left, e.clientY - rect.top]
      const p = b.getProps()
      const hit = hitTestEffectMarker({
        x,
        y,
        width: rect.width,
        tMin: p.tMin,
        tMax: p.tMax,
        clip: p.clip
      })
      if (hit) b.selectedMarker.value = { channel: hit.channel, id: hit.marker.id }
      b.ctxMenu.value = {
        show: true,
        x: e.clientX,
        y: e.clientY,
        timeSec: toSnapped(b, { x, width: rect.width, altKey: false }),
        channel: resolveEffectLaneChannel(y)
      }
    }
  }
}
