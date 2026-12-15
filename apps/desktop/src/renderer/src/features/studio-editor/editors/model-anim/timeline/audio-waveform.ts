/** 音频波形峰值提取、短片断刮擦试听与音画特效轨 Canvas 绘制。 */
import type { AnimationClip, EffectChannel } from '@workbench/mc-model-anim-engine'
import { readCanvasThemeVar, timeToCanvasX } from './dope-sheet/dope-sheet-draw'

export const MAX_SCRUB_SLICE_SEC = 0.25
export const EFFECT_TRACK_HEIGHT = 52
export const SOUND_LANE_H = 20
export const PARTICLE_LANE_H = 16

/** 从单声道 PCM 采样提取 [min, max] 交错峰值数组，供快速绘制波形条带。 */
export function extractWaveformPeaks(samples: Float32Array, bucketCount: number): Float32Array {
  const count = Math.max(1, Math.floor(bucketCount))
  const out = new Float32Array(count * 2)
  if (samples.length === 0) return out
  const stride = samples.length / count
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * stride)
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * stride)))
    let minVal = 1
    let maxVal = -1
    for (let j = start; j < end; j++) {
      const s = samples[j] ?? 0
      if (s < minVal) minVal = s
      if (s > maxVal) maxVal = s
    }
    out[i * 2] = minVal
    out[i * 2 + 1] = maxVal
  }
  return out
}

/** 解码音频字节为 AudioBuffer 并提取降采样峰值。 */
export async function decodeAudioBytes(
  ctx: AudioContext,
  bytes: Uint8Array,
  bucketCount = 240
): Promise<{ readonly buffer: AudioBuffer; readonly peaks: Float32Array }> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const buffer = await ctx.decodeAudioData(copy.buffer)
  const channel = buffer.numberOfChannels > 0 ? buffer.getChannelData(0) : new Float32Array(0)
  return { buffer, peaks: extractWaveformPeaks(channel, bucketCount) }
}

const scrubGainByCtx = new WeakMap<AudioContext, GainNode>()

function resolveScrubGain(ctx: AudioContext): GainNode | null {
  const cached = scrubGainByCtx.get(ctx)
  if (cached) return cached
  if (typeof ctx.createGain !== 'function') return null
  const gain = ctx.createGain()
  gain.connect(ctx.destination)
  scrubGainByCtx.set(ctx, gain)
  return gain
}

/** 播放不超过 250ms 的刮擦试听切片。 */
export function playScrubSlice(opts: {
  readonly ctx: AudioContext
  readonly buffer: AudioBuffer
  readonly offsetSec: number
  readonly durationSec?: number
  readonly volume?: number
}): void {
  const { ctx, buffer, offsetSec } = opts
  if (buffer.duration <= 0) return
  if (ctx.state === 'suspended') void ctx.resume()
  const safeOffset = Math.max(0, Math.min(Math.max(0, buffer.duration - 0.02), offsetSec))
  const safeDur = Math.min(
    MAX_SCRUB_SLICE_SEC,
    Math.max(0.03, opts.durationSec ?? 0.16),
    Math.max(0.02, buffer.duration - safeOffset)
  )
  const src = ctx.createBufferSource()
  src.buffer = buffer
  const gain = opts.volume !== undefined ? resolveScrubGain(ctx) : null
  if (gain && opts.volume !== undefined) {
    gain.gain.value = Math.max(0, Math.min(2, opts.volume))
    src.connect(gain)
  } else {
    src.connect(ctx.destination)
  }
  src.onended = () => {
    try {
      src.disconnect()
    } catch {
      // 忽略已断开音源
    }
  }
  src.start(0, safeOffset, safeDur)
}

function drawSoundWaveform(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly width: number
  readonly tMin: number
  readonly tMax: number
  readonly peaks: Float32Array | null
  readonly audioDurationSec: number
  readonly audioOffsetSec: number
  readonly muted: boolean
  readonly color: string
}): void {
  const { ctx, peaks, audioDurationSec, audioOffsetSec, tMin, tMax, width } = opts
  if (!peaks || peaks.length < 2 || audioDurationSec <= 0) return
  const buckets = peaks.length / 2
  const midY = SOUND_LANE_H * 0.5
  const amp = SOUND_LANE_H * 0.42
  ctx.save()
  ctx.globalAlpha = opts.muted ? 0.3 : 1
  ctx.strokeStyle = opts.color
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let i = 0; i < buckets; i++) {
    const t = audioOffsetSec + (i / buckets) * audioDurationSec
    if (t < tMin || t > tMax) continue
    const x = timeToCanvasX({ time: t, tMin, tMax, width })
    const minV = peaks[i * 2] ?? 0
    const maxV = peaks[i * 2 + 1] ?? 0
    ctx.moveTo(x, midY - maxV * amp)
    ctx.lineTo(x, midY - minV * amp)
  }
  ctx.stroke()
  ctx.restore()
}

function drawEffectLaneMarkers(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly clip: AnimationClip | null
  readonly channel: EffectChannel
  readonly laneY: number
  readonly laneH: number
  readonly tMin: number
  readonly tMax: number
  readonly width: number
  readonly color: string
  readonly selectedColor: string
  readonly selectedId: string | null
}): void {
  const track = opts.clip?.effects.find((e) => e.channel === opts.channel)
  if (!track) return
  const cy = opts.laneY + opts.laneH * 0.5
  for (const kf of track.keyframes) {
    if (kf.time < opts.tMin || kf.time > opts.tMax) continue
    const isSel = opts.selectedId === kf.id
    const r = isSel ? 5.5 : 4
    const x = timeToCanvasX({ time: kf.time, tMin: opts.tMin, tMax: opts.tMax, width: opts.width })
    opts.ctx.fillStyle = isSel ? opts.selectedColor : opts.color
    opts.ctx.beginPath()
    opts.ctx.moveTo(x, cy - r)
    opts.ctx.lineTo(x + r, cy)
    opts.ctx.lineTo(x, cy + r)
    opts.ctx.lineTo(x - r, cy)
    opts.ctx.closePath()
    opts.ctx.fill()
  }
}

function drawEffectTrackBase(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly width: number
  readonly height: number
  readonly bg: string
  readonly border: string
}): void {
  const { ctx, width, height } = opts
  ctx.fillStyle = opts.bg
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = opts.border
  ctx.lineWidth = 1
  for (const y of [SOUND_LANE_H, SOUND_LANE_H + PARTICLE_LANE_H]) {
    ctx.beginPath()
    ctx.moveTo(0, y + 0.5)
    ctx.lineTo(width, y + 0.5)
    ctx.stroke()
  }
}

function buildEffectLanes(
  height: number,
  colors: { readonly cyan: string; readonly info: string; readonly purple: string }
): readonly {
  readonly channel: EffectChannel
  readonly laneY: number
  readonly laneH: number
  readonly color: string
}[] {
  return [
    { channel: 'sound', laneY: 0, laneH: SOUND_LANE_H, color: colors.cyan },
    { channel: 'particle', laneY: SOUND_LANE_H, laneH: PARTICLE_LANE_H, color: colors.info },
    {
      channel: 'timeline',
      laneY: SOUND_LANE_H + PARTICLE_LANE_H,
      laneH: height - SOUND_LANE_H - PARTICLE_LANE_H,
      color: colors.purple
    }
  ]
}

interface EffectTrackPalette {
  readonly bg: string
  readonly border: string
  readonly cyan: string
  readonly info: string
  readonly purple: string
  readonly gold: string
}

let cachedEffectPalette: EffectTrackPalette | null = null
let effectThemeObserved = false

function readEffectTrackPalette(): EffectTrackPalette {
  if (cachedEffectPalette) return cachedEffectPalette
  cachedEffectPalette = {
    bg: readCanvasThemeVar('--nw-bg-base', 'dimgray'),
    border: readCanvasThemeVar('--nw-border', 'gray'),
    cyan: readCanvasThemeVar('--nw-cyan', 'deepskyblue'),
    info: readCanvasThemeVar('--nw-info', 'dodgerblue'),
    purple: readCanvasThemeVar('--nw-purple', 'mediumpurple'),
    gold: readCanvasThemeVar('--nw-gold', 'goldenrod')
  }
  if (
    !effectThemeObserved &&
    typeof MutationObserver !== 'undefined' &&
    typeof document !== 'undefined'
  ) {
    effectThemeObserved = true
    const obs = new MutationObserver(() => {
      cachedEffectPalette = null
    })
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme']
    })
  }
  return cachedEffectPalette
}

/** 绘制 3 泳道音画特效轨（音效波形、粒子标记、脚本事件标记）。 */
export function drawEffectTrackCanvas(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly width: number
  readonly height: number
  readonly tMin: number
  readonly tMax: number
  readonly currentTime: number
  readonly peaks: Float32Array | null
  readonly audioDurationSec: number
  readonly audioOffsetSec?: number
  readonly muted?: boolean
  readonly selectedMarker?: { readonly channel: EffectChannel; readonly id: string } | null
  readonly clip: AnimationClip | null
}): void {
  const { bg, border, cyan, info, purple, gold } = readEffectTrackPalette()
  const { ctx, width, height, tMin, tMax } = opts

  drawEffectTrackBase({ ctx, width, height, bg, border })
  drawSoundWaveform({
    ctx,
    width,
    tMin,
    tMax,
    peaks: opts.peaks,
    audioDurationSec: opts.audioDurationSec,
    audioOffsetSec: opts.audioOffsetSec ?? 0,
    muted: opts.muted ?? false,
    color: cyan
  })
  for (const lane of buildEffectLanes(height, { cyan, info, purple })) {
    const selectedId = opts.selectedMarker?.channel === lane.channel ? opts.selectedMarker.id : null
    drawEffectLaneMarkers({
      ctx,
      clip: opts.clip,
      ...lane,
      tMin,
      tMax,
      width,
      selectedColor: gold,
      selectedId
    })
  }
  const px = timeToCanvasX({ time: opts.currentTime, tMin, tMax, width })
  ctx.fillStyle = cyan
  ctx.fillRect(Math.round(px) - 1, 0, 2, height)
}
