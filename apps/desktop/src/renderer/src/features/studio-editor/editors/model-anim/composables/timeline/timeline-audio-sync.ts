/** 时间轴音画同步控制器：托管音频状态、WebAudio 解码播放调度、音效事件触发与刮擦试听。 */
import { isOk } from '@workbench/shared'
import {
  computed,
  getCurrentInstance,
  onBeforeUnmount,
  onScopeDispose,
  ref,
  watch,
  type ComputedRef,
  type Ref
} from 'vue'
import type { AnimationClip, ClipAudioBinding } from '@workbench/mc-model-anim-engine'
import type { ProjectAudioEntry } from '../../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { TimelinePlaybackState } from '../../rendering/types'
import {
  createAudioPlaybackEngine,
  ensureAudioCtx,
  needsAccompanimentRestart,
  readStoredAudioBinding,
  startAccompaniment,
  stopAccompaniment,
  triggerEffectSounds,
  writeStoredAudioBinding,
  type AudioSyncPlaybackTick,
  type AudioTrackState,
  type InternalPlaybackEngine
} from '../../timeline/audio-sync-engine'
import { decodeAudioBytes, playScrubSlice } from '../../timeline/audio-waveform'

export type { AudioSyncPlaybackTick, AudioTrackState }

export interface TimelineAudioSyncOptions {
  readonly tabId: Ref<string | null>
  readonly projectId: Ref<string | null>
  readonly activeClip: ComputedRef<AnimationClip | null>
  readonly timeline: Ref<TimelinePlaybackState>
  readonly playbackTime?: Ref<number>
  readonly audioTrack?: Ref<ClipAudioBinding | null | undefined>
  readonly onUpdateAudioTrack?: (next: ClipAudioBinding | null) => void
}

const DEFAULT_AUDIO_STATE: AudioTrackState = {
  filePath: null,
  muted: false,
  volume: 1,
  offsetSec: 0,
  durationSec: 0
}

interface RegisteredSyncEntry {
  readonly step: (tick: AudioSyncPlaybackTick) => void
  readonly dispose: () => void
}

const registriesByWindow = new Map<string, Map<string, RegisteredSyncEntry>>()

function resolveWindowId(): string | undefined {
  if (typeof globalThis.location === 'undefined') return undefined
  const q = new URLSearchParams(globalThis.location.search).get('window')
  if (q) return q
  const idx = globalThis.location.hash.indexOf('?')
  return idx < 0
    ? undefined
    : (new URLSearchParams(globalThis.location.hash.slice(idx + 1)).get('window') ?? undefined)
}

function resolveWindowAudioRegistry(): Map<string, RegisteredSyncEntry> {
  const winKey = resolveWindowId() ?? '__default_window__'
  let reg = registriesByWindow.get(winKey)
  if (!reg) {
    reg = new Map()
    registriesByWindow.set(winKey, reg)
  }
  return reg
}

const resolveTabKey = (id: string | null | undefined): string => (id?.trim() ? id : '__default__')

interface AudioSyncLifecycle {
  disposed: boolean
  inFlightKey: string | null
  inFlightPromise: Promise<void> | null
}

interface SyncRefs {
  readonly eng: InternalPlaybackEngine
  readonly opts: TimelineAudioSyncOptions
  readonly clipKey: ComputedRef<string>
  readonly audioState: ComputedRef<AudioTrackState>
  readonly localState: Ref<AudioTrackState>
  readonly audioEntries: Ref<readonly ProjectAudioEntry[]>
  readonly waveformPeaks: Ref<Float32Array | null>
  readonly scrubAudition: Ref<boolean>
  readonly loadingAudio: Ref<boolean>
  readonly importingAudio: Ref<boolean>
  readonly lifecycle: AudioSyncLifecycle
}

function clearEngineAudio(r: SyncRefs): void {
  Object.assign(r.eng, { buffer: null, peaks: null, loadedFilePath: null })
  r.waveformPeaks.value = null
  r.localState.value = { ...r.localState.value, durationSec: 0 }
}

function closeDisposedAudioCtx(r: SyncRefs): boolean {
  if (!r.lifecycle.disposed) return false
  if (r.eng.ctx) {
    void r.eng.ctx.close()
    ;[r.eng.ctx, r.eng.gain] = [null, null]
  }
  return true
}

async function runAudioLoad(
  r: SyncRefs,
  opts: { readonly pid: string; readonly filePath: string; readonly token: number }
): Promise<void> {
  r.loadingAudio.value = true
  try {
    const res = await studioEditorApi.readProjectAudio(opts.pid, opts.filePath)
    if (closeDisposedAudioCtx(r) || opts.token !== r.eng.loadToken) return
    if (!isOk(res)) {
      clearEngineAudio(r)
      return
    }
    const ctx = ensureAudioCtx(r.eng, r.audioState.value)
    if (!ctx) {
      clearEngineAudio(r)
      return
    }
    const decoded = await decodeAudioBytes(ctx, res.value.bytes)
    if (closeDisposedAudioCtx(r) || opts.token !== r.eng.loadToken) return
    Object.assign(r.eng, {
      buffer: decoded.buffer,
      peaks: decoded.peaks,
      loadedFilePath: opts.filePath
    })
    r.waveformPeaks.value = decoded.peaks
    r.localState.value = { ...r.localState.value, durationSec: decoded.buffer.duration }
  } catch {
    if (!r.lifecycle.disposed && opts.token === r.eng.loadToken) clearEngineAudio(r)
  } finally {
    if (opts.token === r.eng.loadToken) r.loadingAudio.value = false
  }
}

async function loadAudioFileIntoEngine(r: SyncRefs, filePath: string | null): Promise<void> {
  if (r.lifecycle.disposed) return
  const pid = r.opts.projectId.value
  const key = filePath && pid ? `${pid}::${filePath}` : null
  if (key && r.lifecycle.inFlightKey === key && r.lifecycle.inFlightPromise) {
    return r.lifecycle.inFlightPromise
  }
  const token = ++r.eng.loadToken
  stopAccompaniment(r.eng)
  if (!key || !filePath || !pid) {
    clearEngineAudio(r)
    return
  }
  if (r.eng.loadedFilePath === filePath && r.eng.buffer) return
  const run = runAudioLoad(r, { pid, filePath, token }).finally(() => {
    if (r.lifecycle.inFlightKey === key) {
      r.lifecycle.inFlightKey = null
      r.lifecycle.inFlightPromise = null
    }
  })
  r.lifecycle.inFlightKey = key
  r.lifecycle.inFlightPromise = run
  return run
}

function buildSyncActions(r: SyncRefs) {
  const refreshProjectAudioList = async (): Promise<void> => {
    const pid = r.opts.projectId.value
    const res = pid ? await studioEditorApi.listProjectAudio(pid) : null
    r.audioEntries.value = res && isOk(res) ? res.value.entries : []
  }
  const updateAudioState = (patch: Partial<AudioTrackState>): void => {
    const next: AudioTrackState = { ...r.audioState.value, ...patch }
    if (r.eng.gain) r.eng.gain.gain.value = next.muted ? 0 : Math.max(0, Math.min(2, next.volume))
    if (next.muted) stopAccompaniment(r.eng)
    r.localState.value = next
    const binding: ClipAudioBinding | null = next.filePath
      ? {
          filePath: next.filePath,
          offsetSec: next.offsetSec,
          volume: next.volume,
          muted: next.muted
        }
      : null
    writeStoredAudioBinding(r.opts.projectId.value, r.clipKey.value, binding)
    r.opts.onUpdateAudioTrack?.(binding)
    if ('filePath' in patch && patch.filePath !== r.eng.loadedFilePath) {
      void loadAudioFileIntoEngine(r, next.filePath)
    }
  }
  const importLocalAudio = async (): Promise<ProjectAudioEntry | null> => {
    const pid = r.opts.projectId.value
    if (!pid || r.importingAudio.value) return null
    r.importingAudio.value = true
    try {
      const res = await studioEditorApi.importProjectAudio({
        projectId: pid,
        windowId: resolveWindowId()
      })
      if (!isOk(res)) return null
      await refreshProjectAudioList()
      updateAudioState({ filePath: res.value.entry.filePath, muted: false })
      await loadAudioFileIntoEngine(r, res.value.entry.filePath)
      return res.value.entry
    } finally {
      r.importingAudio.value = false
    }
  }
  return { refreshProjectAudioList, updateAudioState, importLocalAudio }
}

function buildPlaybackHelpers(r: SyncRefs) {
  const auditionAtTime = (timeSec: number): void => {
    const st = r.audioState.value
    if (!r.scrubAudition.value || st.muted || !r.eng.buffer) return
    const ctx = ensureAudioCtx(r.eng, st)
    const now = performance.now()
    if (!ctx || now - r.eng.lastScrubMs < 90) return
    r.eng.lastScrubMs = now
    const audioOffset = timeSec - st.offsetSec
    if (audioOffset >= 0 && audioOffset < r.eng.buffer.duration) {
      playScrubSlice({ ctx, buffer: r.eng.buffer, offsetSec: audioOffset, volume: st.volume })
    }
  }
  const stepPlayback = (tick: AudioSyncPlaybackTick): void => {
    const st = r.audioState.value
    if (r.eng.gain) r.eng.gain.gain.value = st.muted ? 0 : Math.max(0, Math.min(2, st.volume))
    if (!tick.playing) {
      stopAccompaniment(r.eng)
      return
    }
    if (r.eng.buffer && !st.muted && needsAccompanimentRestart(r.eng, st, tick)) {
      startAccompaniment(r.eng, st, tick)
    } else if (!r.eng.buffer || st.muted) stopAccompaniment(r.eng)
    triggerEffectSounds(r.eng, {
      projectId: r.opts.projectId.value,
      entries: r.audioEntries.value,
      state: st,
      tick
    })
  }
  return { auditionAtTime, stepPlayback }
}

function bindAudioWatches(r: SyncRefs, refreshList: () => Promise<void>): void {
  let lastTrackKey = ''
  watch(
    () => r.opts.projectId.value,
    () => void refreshList(),
    { immediate: true }
  )
  watch(
    [() => r.opts.projectId.value, r.clipKey, () => r.opts.audioTrack?.value],
    ([pid, cKey, ext]) => {
      const b = ext !== undefined ? ext : readStoredAudioBinding(pid, cKey)
      const next: AudioTrackState = b
        ? {
            ...b,
            durationSec: b.filePath === r.eng.loadedFilePath ? r.localState.value.durationSec : 0
          }
        : { ...DEFAULT_AUDIO_STATE }
      r.localState.value = next
      if (r.eng.gain) r.eng.gain.gain.value = next.muted ? 0 : Math.max(0, Math.min(2, next.volume))
      if (next.muted) stopAccompaniment(r.eng)
      const trackKey = `${pid ?? ''}::${cKey}::${next.filePath ?? ''}`
      if (trackKey !== lastTrackKey) {
        lastTrackKey = trackKey
        void loadAudioFileIntoEngine(r, next.filePath)
      }
    },
    { immediate: true }
  )
  watch(
    () => r.opts.timeline.value.playing,
    (playing) => {
      if (!playing) stopAccompaniment(r.eng)
    }
  )
}

/** 由渲染循环以 60fps 驱动已注册标签页的音轨同步与音效触发。 */
export function stepRegisteredAudioPlayback(
  tabId: string | null | undefined,
  tick: AudioSyncPlaybackTick
): void {
  resolveWindowAudioRegistry().get(resolveTabKey(tabId))?.step(tick)
}

function registerAudioTabCleanup(
  r: SyncRefs,
  stepPlayback: (tick: AudioSyncPlaybackTick) => void
): void {
  const registry = resolveWindowAudioRegistry()
  const dispose = (): void => {
    r.lifecycle.disposed = true
    r.eng.disposed = true
    ++r.eng.loadToken
    stopAccompaniment(r.eng)
    r.eng.effectBuffers.clear()
    if (r.eng.ctx) void r.eng.ctx.close()
    ;[r.eng.ctx, r.eng.gain] = [null, null]
  }
  watch(
    () => r.opts.tabId.value,
    (nextId, prevId) => {
      if (prevId !== undefined) {
        stopAccompaniment(r.eng)
        ++r.eng.loadToken
        if (registry.get(resolveTabKey(prevId))?.dispose === dispose) {
          registry.delete(resolveTabKey(prevId))
        }
      }
      registry.set(resolveTabKey(nextId), { step: stepPlayback, dispose })
    },
    { immediate: true }
  )
  const cleanup = (): void => {
    const k = resolveTabKey(r.opts.tabId.value)
    if (registry.get(k)?.dispose === dispose) registry.delete(k)
    dispose()
  }
  if (getCurrentInstance()) onBeforeUnmount(cleanup)
  else onScopeDispose(cleanup)
}

/** 在时间轴面板层托管音频状态与 WebAudio 播放同步（折叠音轨抽屉时仍持续工作）。 */
export function useTimelineAudioSync(opts: TimelineAudioSyncOptions) {
  const eng = createAudioPlaybackEngine()
  const localState = ref<AudioTrackState>({ ...DEFAULT_AUDIO_STATE })
  const clipKey = computed(() => opts.activeClip.value?.name || opts.activeClip.value?.id || '')
  const audioState = computed<AudioTrackState>(() => {
    const ext = opts.audioTrack?.value
    return ext ? { ...ext, durationSec: localState.value.durationSec } : localState.value
  })
  const lifecycle: AudioSyncLifecycle = {
    disposed: false,
    inFlightKey: null,
    inFlightPromise: null
  }
  const refs: SyncRefs = {
    eng,
    opts,
    clipKey,
    audioState,
    localState,
    audioEntries: ref<readonly ProjectAudioEntry[]>([]),
    waveformPeaks: ref<Float32Array | null>(null),
    scrubAudition: ref(true),
    loadingAudio: ref(false),
    importingAudio: ref(false),
    lifecycle
  }
  const actions = buildSyncActions(refs)
  const playback = buildPlaybackHelpers(refs)
  bindAudioWatches(refs, actions.refreshProjectAudioList)
  registerAudioTabCleanup(refs, playback.stepPlayback)
  return { ...refs, ...actions, ...playback }
}
