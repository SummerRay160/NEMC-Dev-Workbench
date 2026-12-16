/** 时间轴 WebAudio 底层引擎：伴奏调度、音效事件一次性触发与本地存储读写。 */
import { isOk } from '@workbench/shared'
import type { AnimationClip, ClipAudioBinding } from '@workbench/mc-model-anim-engine'
import type { ProjectAudioEntry } from '../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../studio-editor-api'
import { decodeAudioBytes } from './audio-waveform'

export interface AudioTrackState {
  readonly filePath: string | null
  readonly muted: boolean
  readonly volume: number
  readonly offsetSec: number
  readonly durationSec: number
}

export interface AudioSyncPlaybackTick {
  readonly playing: boolean
  readonly timeSec: number
  readonly prevTime: number
  readonly wrapped?: boolean
  readonly loopStart?: number
  readonly loopEnd?: number
  readonly playbackRate: number
  readonly clip: AnimationClip | null
}

export interface InternalPlaybackEngine {
  ctx: AudioContext | null
  gain: GainNode | null
  buffer: AudioBuffer | null
  peaks: Float32Array | null
  activeSource: AudioBufferSourceNode | null
  startAudioPos: number
  startCtxTime: number
  activeRate: number
  loadedFilePath: string | null
  loadToken: number
  lastScrubMs: number
  disposed: boolean
  readonly effectBuffers: Map<string, AudioBuffer>
  readonly loadingEffects: Set<string>
  readonly failedEffects: Set<string>
}

const STORAGE_KEY = 'nw.modelAnim.audioTrackByClip.v1'

export function readStoredAudioBinding(
  pid: string | null,
  clipKey: string
): ClipAudioBinding | null {
  if (!pid || !clipKey) return null
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return null
    const map = JSON.parse(raw) as Record<string, ClipAudioBinding>
    return map[`${pid}::${clipKey}`] ?? null
  } catch {
    return null
  }
}

export function writeStoredAudioBinding(
  pid: string | null,
  clipKey: string,
  val: ClipAudioBinding | null
): void {
  if (!pid || !clipKey) return
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, ClipAudioBinding>) : {}
    if (val) map[`${pid}::${clipKey}`] = val
    else delete map[`${pid}::${clipKey}`]
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // 忽略宿主存储异常
  }
}

export function createAudioPlaybackEngine(): InternalPlaybackEngine {
  return {
    ctx: null,
    gain: null,
    buffer: null,
    peaks: null,
    activeSource: null,
    startAudioPos: 0,
    startCtxTime: 0,
    activeRate: 1,
    loadedFilePath: null,
    loadToken: 0,
    lastScrubMs: -Infinity,
    disposed: false,
    effectBuffers: new Map(),
    loadingEffects: new Set(),
    failedEffects: new Set()
  }
}

export function ensureAudioCtx(
  eng: InternalPlaybackEngine,
  state: AudioTrackState
): AudioContext | null {
  if (eng.disposed || typeof AudioContext === 'undefined') return null
  if (!eng.ctx) {
    eng.ctx = new AudioContext()
    eng.gain = eng.ctx.createGain()
    eng.gain.gain.value = state.muted ? 0 : state.volume
    eng.gain.connect(eng.ctx.destination)
  }
  return eng.ctx
}

export function stopAccompaniment(eng: InternalPlaybackEngine): void {
  if (!eng.activeSource) return
  try {
    eng.activeSource.stop()
    eng.activeSource.disconnect()
  } catch {
    // 忽略已停止音源
  }
  eng.activeSource = null
}

export function startAccompaniment(
  eng: InternalPlaybackEngine,
  state: AudioTrackState,
  tick: AudioSyncPlaybackTick
): void {
  stopAccompaniment(eng)
  if (!eng.buffer || state.muted) return
  const ctx = ensureAudioCtx(eng, state)
  if (!ctx || !eng.gain) return
  if (ctx.state === 'suspended') void ctx.resume()
  const rate = Math.max(0.1, tick.playbackRate || 1)
  const audioPos = tick.timeSec - state.offsetSec
  if (audioPos >= eng.buffer.duration) return
  const src = ctx.createBufferSource()
  src.buffer = eng.buffer
  src.playbackRate.value = rate
  src.connect(eng.gain)
  src.onended = () => {
    try {
      src.disconnect()
    } catch {
      // 忽略已断开音源
    }
    if (eng.activeSource === src) eng.activeSource = null
  }
  src.start(
    audioPos < 0 ? ctx.currentTime + -audioPos / rate : ctx.currentTime,
    Math.max(0, audioPos)
  )
  Object.assign(eng, {
    activeSource: src,
    startAudioPos: audioPos,
    startCtxTime: ctx.currentTime,
    activeRate: rate
  })
}

export function needsAccompanimentRestart(
  eng: InternalPlaybackEngine,
  state: AudioTrackState,
  tick: AudioSyncPlaybackTick
): boolean {
  if (!eng.activeSource || !eng.ctx) return true
  if (Math.abs((tick.playbackRate || 1) - eng.activeRate) > 0.01) return true
  if (tick.timeSec < tick.prevTime - 0.01) return true
  const expected = eng.startAudioPos + (eng.ctx.currentTime - eng.startCtxTime) * eng.activeRate
  return Math.abs(tick.timeSec - state.offsetSec - expected) > 0.14
}

function isTimeCrossed(kfTime: number, tick: AudioSyncPlaybackTick): boolean {
  const [prev, cur] = [tick.prevTime, tick.timeSec]
  if (cur === prev) return false
  if (cur > prev) return kfTime > prev && kfTime <= cur
  if (!tick.wrapped) return false
  const endMatch =
    tick.loopEnd !== undefined ? kfTime > prev && kfTime <= tick.loopEnd : kfTime > prev
  const startMin = tick.loopStart ?? 0
  return endMatch || (kfTime >= startMin && kfTime <= cur)
}

function playOneShotBuffer(
  eng: InternalPlaybackEngine,
  state: AudioTrackState,
  opts: { readonly buf: AudioBuffer; readonly rate: number }
): void {
  const ctx = ensureAudioCtx(eng, state)
  if (!ctx || !eng.gain || state.muted) return
  if (ctx.state === 'suspended') void ctx.resume()
  const src = ctx.createBufferSource()
  src.buffer = opts.buf
  src.playbackRate.value = Math.max(0.1, opts.rate || 1)
  src.connect(eng.gain)
  src.onended = () => {
    try {
      src.disconnect()
    } catch {
      // 忽略已断开音源
    }
  }
  src.start()
}

function closeDisposedEffectCtx(eng: InternalPlaybackEngine): boolean {
  if (!eng.disposed) return false
  if (eng.ctx) {
    void eng.ctx.close()
    ;[eng.ctx, eng.gain] = [null, null]
  }
  return true
}

function loadAudioBytesForEffect(
  eng: InternalPlaybackEngine,
  state: AudioTrackState,
  ctx: { readonly projectId: string; readonly filePath: string }
): void {
  if (eng.disposed || eng.loadingEffects.has(ctx.filePath) || eng.failedEffects.has(ctx.filePath)) {
    return
  }
  const token = eng.loadToken
  eng.loadingEffects.add(ctx.filePath)
  void studioEditorApi
    .readProjectAudio(ctx.projectId, ctx.filePath)
    .then(async (res) => {
      if (closeDisposedEffectCtx(eng) || token !== eng.loadToken) return
      if (!isOk(res)) {
        eng.failedEffects.add(ctx.filePath)
        return
      }
      const audioCtx = ensureAudioCtx(eng, state)
      if (!audioCtx) return
      const decoded = await decodeAudioBytes(audioCtx, res.value.bytes)
      if (closeDisposedEffectCtx(eng) || token !== eng.loadToken) return
      eng.effectBuffers.set(ctx.filePath, decoded.buffer)
    })
    .catch(() => {
      if (!eng.disposed && token === eng.loadToken) eng.failedEffects.add(ctx.filePath)
    })
    .finally(() => eng.loadingEffects.delete(ctx.filePath))
}

function findMatchedAudioEntry(
  entries: readonly ProjectAudioEntry[],
  effectKey: string
): ProjectAudioEntry | undefined {
  const norm = effectKey.trim().toLowerCase()
  if (!norm) return undefined
  return entries.find(
    (e) =>
      e.resourceKey.toLowerCase() === norm ||
      e.filePath.toLowerCase() === norm ||
      e.filePath.toLowerCase().endsWith(`/${norm}`)
  )
}

/** 在加载剪辑或项目音频清单时预热活跃剪辑引用的音效缓冲区，避免首帧触发竞态丢音。 */
export function prewarmClipEffectAudio(
  eng: InternalPlaybackEngine,
  ctxData: {
    readonly projectId: string | null
    readonly entries: readonly ProjectAudioEntry[]
    readonly state: AudioTrackState
    readonly clip: AnimationClip | null
  }
): void {
  const { projectId, entries, state, clip } = ctxData
  if (!projectId || !clip || entries.length === 0 || eng.disposed) return
  const soundTrack = clip.effects.find((ef) => ef.channel === 'sound')
  if (!soundTrack?.keyframes.length) return
  for (const kf of soundTrack.keyframes) {
    const entry = findMatchedAudioEntry(entries, kf.effect)
    if (!entry || eng.effectBuffers.has(entry.filePath)) continue
    loadAudioBytesForEffect(eng, state, { projectId, filePath: entry.filePath })
  }
}

export function triggerEffectSounds(
  eng: InternalPlaybackEngine,
  ctxData: {
    readonly projectId: string | null
    readonly entries: readonly ProjectAudioEntry[]
    readonly state: AudioTrackState
    readonly tick: AudioSyncPlaybackTick
  }
): void {
  const { tick, state, entries, projectId } = ctxData
  const soundTrack =
    !state.muted && tick.clip ? tick.clip.effects.find((ef) => ef.channel === 'sound') : null
  if (!soundTrack?.keyframes.length) return
  for (const kf of soundTrack.keyframes) {
    if (!isTimeCrossed(kf.time, tick)) continue
    const entry = findMatchedAudioEntry(entries, kf.effect)
    if (!entry) continue
    const cached = eng.effectBuffers.get(entry.filePath)
    if (cached) playOneShotBuffer(eng, state, { buf: cached, rate: tick.playbackRate })
    else if (projectId) loadAudioBytesForEffect(eng, state, { projectId, filePath: entry.filePath })
  }
}
