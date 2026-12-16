/** 音画同步引擎边界与生命周期回归测试：半开区间触发、回拖防误触与卸载期并发解码 AudioContext 清理。 */
import { ok } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import type { AnimationClip } from '@workbench/mc-model-anim-engine'

const mocks = vi.hoisted(() => ({
  readProjectAudio: vi.fn(),
  listProjectAudio: vi.fn(async () => ok({ resourcePackRoot: null, entries: [] })),
  importProjectAudio: vi.fn()
}))

vi.mock('../../../studio-editor-api', () => ({
  studioEditorApi: {
    readProjectAudio: mocks.readProjectAudio,
    listProjectAudio: mocks.listProjectAudio,
    importProjectAudio: mocks.importProjectAudio
  }
}))

import {
  createAudioPlaybackEngine,
  prewarmClipEffectAudio,
  triggerEffectSounds,
  type AudioTrackState
} from './audio-sync-engine'
import { useTimelineAudioSync } from '../composables'

interface FakeAudioCtxRecord {
  closed: boolean
  readonly startedAt: number[]
}

function installFakeAudioContext(records: FakeAudioCtxRecord[], decodeGate?: () => Promise<void>) {
  class FakeAudioBuffer {
    readonly duration = 2
    readonly numberOfChannels = 1
    getChannelData() {
      return new Float32Array(128)
    }
  }
  class FakeSource {
    buffer: FakeAudioBuffer | null = null
    playbackRate = { value: 1 }
    onended: (() => void) | null = null
    connect() {}
    disconnect() {}
    start(_when = 0, offset = 0) {
      records[records.length - 1]?.startedAt.push(offset)
    }
    stop() {}
  }
  class FakeAudioContext {
    state: AudioContextState = 'running'
    currentTime = 0
    destination = {}
    private readonly rec: FakeAudioCtxRecord = { closed: false, startedAt: [] }
    constructor() {
      records.push(this.rec)
    }
    createGain() {
      return { gain: { value: 1 }, connect() {} }
    }
    createBufferSource() {
      return new FakeSource()
    }
    async decodeAudioData() {
      if (decodeGate) await decodeGate()
      return new FakeAudioBuffer()
    }
    resume = async () => {}
    close = async () => {
      this.rec.closed = true
    }
  }
  vi.stubGlobal('AudioContext', FakeAudioContext)
}

function makeClipWithSound(timeSec: number): AnimationClip {
  return {
    id: 'clip_audio',
    name: 'animation.hero.slash',
    length: 1.0,
    loop: 'loop',
    override: false,
    snapping: 24,
    tracks: [],
    effects: [
      {
        channel: 'sound',
        keyframes: [{ id: 'sfx_1', time: timeSec, effect: 'combat.slash' }]
      }
    ]
  }
}

const DEFAULT_STATE: AudioTrackState = {
  filePath: null,
  muted: false,
  volume: 1,
  offsetSec: 0,
  durationSec: 0
}

const ENTRY_LIST = [
  {
    filePath: 'resource_pack/sounds/combat/slash.ogg',
    resourceKey: 'combat.slash',
    ext: '.ogg' as const,
    sizeBytes: 16
  }
]

afterEach(() => {
  vi.unstubAllGlobals()
  mocks.readProjectAudio.mockReset()
})

describe('audio-sync-engine 边界与生命周期探针', () => {
  it('半开区间 (prev, cur] 在精确事件点仅触发一次，且向后回拖不会回绕触发循环尾段音效', () => {
    const records: FakeAudioCtxRecord[] = []
    installFakeAudioContext(records)
    const eng = createAudioPlaybackEngine()
    eng.effectBuffers.set('resource_pack/sounds/combat/slash.ogg', {
      duration: 0.5,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(32)
    } as unknown as AudioBuffer)
    const clip = makeClipWithSound(0.5)

    // 1. 恰好到达事件时间戳 0.5：应在 (0.4, 0.5] 内触发一次
    triggerEffectSounds(eng, {
      projectId: 'p1',
      entries: ENTRY_LIST,
      state: DEFAULT_STATE,
      tick: {
        playing: true,
        prevTime: 0.4,
        timeSec: 0.5,
        playbackRate: 1,
        clip
      }
    })
    expect(records[0]?.startedAt.length).toBe(1)

    // 2. 紧接着从 0.5 推进到 0.516：不得在 0.5 处重复触发
    triggerEffectSounds(eng, {
      projectId: 'p1',
      entries: ENTRY_LIST,
      state: DEFAULT_STATE,
      tick: {
        playing: true,
        prevTime: 0.5,
        timeSec: 0.516,
        playbackRate: 1,
        clip
      }
    })
    expect(records[0]?.startedAt.length).toBe(1)

    // 3. 向后刮擦回拖（wrapped=false, prev=0.9 -> cur=0.2）：不得误触发循环尾段或事件
    const clipLate = makeClipWithSound(0.95)
    triggerEffectSounds(eng, {
      projectId: 'p1',
      entries: ENTRY_LIST,
      state: DEFAULT_STATE,
      tick: {
        playing: true,
        prevTime: 0.9,
        timeSec: 0.2,
        wrapped: false,
        loopStart: 0,
        loopEnd: 1.0,
        playbackRate: 1,
        clip: clipLate
      }
    })
    expect(records[0]?.startedAt.length).toBe(1)
  })

  it('回归: prev 位于事件点前极小阈值内 (0.4999995 -> 0.516) 时不应漏掉 0.5s 事件', () => {
    const records: FakeAudioCtxRecord[] = []
    installFakeAudioContext(records)
    const eng = createAudioPlaybackEngine()
    eng.effectBuffers.set('resource_pack/sounds/combat/slash.ogg', {
      duration: 0.5,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(32)
    } as unknown as AudioBuffer)
    const clip = makeClipWithSound(0.5)

    triggerEffectSounds(eng, {
      projectId: 'p1',
      entries: ENTRY_LIST,
      state: DEFAULT_STATE,
      tick: {
        playing: true,
        prevTime: 0.4999995,
        timeSec: 0.516,
        playbackRate: 1,
        clip
      }
    })
    expect(records[0]?.startedAt.length).toBe(1)
  })

  it('回归: 在途音效解码尚未完成时调用 dispose()，不得在完成后新建未关闭的 AudioContext', async () => {
    const records: FakeAudioCtxRecord[] = []
    installFakeAudioContext(records)
    let releaseRead!: () => void
    const readGate = new Promise<void>((r) => {
      releaseRead = r
    })
    mocks.readProjectAudio.mockImplementation(async () => {
      await readGate
      return ok({
        filePath: 'resource_pack/sounds/combat/slash.ogg',
        relativePath: 'resource_pack/sounds/combat/slash.ogg',
        mimeType: 'audio/ogg',
        bytes: new Uint8Array([1, 2, 3, 4])
      })
    })

    const clip = makeClipWithSound(0.2)
    const scope = effectScope()
    const sync = scope.run(() =>
      useTimelineAudioSync({
        tabId: ref('tab_audio_dispose'),
        projectId: ref('p1'),
        activeClip: { value: clip } as never,
        timeline: ref({
          clipId: clip.id,
          playing: true,
          currentTime: 0.25,
          duration: 1.0,
          fps: 30,
          playbackRate: 1,
          loopMode: 'loop'
        })
      })
    )!

    sync.audioEntries.value = ENTRY_LIST
    sync.stepPlayback({
      playing: true,
      prevTime: 0.1,
      timeSec: 0.25,
      playbackRate: 1,
      clip
    })

    // 在 readProjectAudio 仍挂起时销毁控制器
    scope.stop()
    releaseRead()
    await new Promise((r) => setTimeout(r, 20))

    // 若新建了 AudioContext，必须全部处于 closed 状态（理想情况为 0 个或全部 closed）
    const leaked = records.filter((r) => !r.closed)
    expect(leaked).toHaveLength(0)
  })

  it('回归: lastScrubMs 初始为 -Infinity、失败音效负缓存与 prewarmClipEffectAudio 预热', async () => {
    const records: FakeAudioCtxRecord[] = []
    installFakeAudioContext(records)
    const eng = createAudioPlaybackEngine()
    expect(eng.lastScrubMs).toBe(-Infinity)

    // 失败路径命中负缓存后，后续触发不再重复发起 readProjectAudio
    mocks.readProjectAudio.mockClear()
    mocks.readProjectAudio.mockResolvedValue({
      kind: 'fail',
      code: 'not_found',
      message: 'missing'
    })
    const clip = makeClipWithSound(0.25)
    triggerEffectSounds(eng, {
      projectId: 'p1',
      entries: ENTRY_LIST,
      state: DEFAULT_STATE,
      tick: { playing: true, prevTime: 0.1, timeSec: 0.3, playbackRate: 1, clip }
    })
    await new Promise((r) => setTimeout(r, 15))
    expect(mocks.readProjectAudio).toHaveBeenCalledTimes(1)
    expect(eng.failedEffects.has('resource_pack/sounds/combat/slash.ogg')).toBe(true)

    triggerEffectSounds(eng, {
      projectId: 'p1',
      entries: ENTRY_LIST,
      state: DEFAULT_STATE,
      tick: { playing: true, prevTime: 0.1, timeSec: 0.3, playbackRate: 1, clip }
    })
    await new Promise((r) => setTimeout(r, 15))
    expect(mocks.readProjectAudio).toHaveBeenCalledTimes(1)

    // 清除负缓存后通过 prewarmClipEffectAudio 预热加载剪辑音效缓冲区
    eng.failedEffects.clear()
    mocks.readProjectAudio.mockClear()
    mocks.readProjectAudio.mockResolvedValue(
      ok({
        filePath: 'resource_pack/sounds/combat/slash.ogg',
        relativePath: 'resource_pack/sounds/combat/slash.ogg',
        mimeType: 'audio/ogg',
        bytes: new Uint8Array([1, 2, 3, 4])
      })
    )
    prewarmClipEffectAudio(eng, {
      projectId: 'p1',
      entries: ENTRY_LIST,
      state: DEFAULT_STATE,
      clip
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(mocks.readProjectAudio).toHaveBeenCalledTimes(1)
    expect(eng.effectBuffers.has('resource_pack/sounds/combat/slash.ogg')).toBe(true)
  })
})
