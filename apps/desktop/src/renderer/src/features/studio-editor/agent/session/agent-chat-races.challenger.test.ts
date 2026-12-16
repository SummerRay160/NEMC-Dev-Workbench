/** useMountedAnimation 多次编辑/flushSyncToMain 与 agent-chat 同域切换/隐藏面板竞态探针。 */
import { decodeBedrockAnimation } from '@workbench/mc-model-anim-engine'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'
import type { AgentChatDomain } from '../../../../../../shared/dto/agent-chat'
import type { ProjectAssetEntry } from '../../../../../../shared/dto/studio-editor'

const mocks = vi.hoisted(() => ({
  syncMountedAnim: vi.fn(async () => ({ kind: 'ok' as const, value: { dirty: true } })),
  readProjectText: vi.fn(),
  saveAnimationFile: vi.fn(),
  connect: vi.fn(async (_input: { readonly domain: AgentChatDomain }) => ({
    kind: 'ok' as const,
    value: {
      agentId: 'gemini',
      agentName: 'Gemini CLI',
      acpSessionId: `acp_${_input.domain}`,
      resumed: false,
      supportsImage: true,
      supportsLoadSession: true,
      configOptions: [],
      commands: []
    }
  })),
  cancel: vi.fn(async () => ({ kind: 'ok' as const, value: null })),
  mcpStatus: vi.fn(async () => ({
    kind: 'ok' as const,
    value: { enabled: true, running: true, port: 42619 }
  })),
  historyList: vi.fn(async () => ({ kind: 'ok' as const, value: [] })),
  historySave: vi.fn(async () => ({ kind: 'ok' as const, value: null })),
  send: vi.fn()
}))

vi.mock('../../studio-editor-api', () => ({
  studioEditorApi: {
    syncMountedAnim: mocks.syncMountedAnim,
    readProjectText: mocks.readProjectText,
    saveAnimationFile: mocks.saveAnimationFile,
    mockupList: vi.fn(async () => ({ kind: 'ok' as const, value: [] })),
    onMockupChanged: vi.fn(() => () => undefined)
  }
}))

vi.mock('./agent-chat-api', () => ({
  agentChatApi: {
    listClis: vi.fn(async () => ({ kind: 'ok' as const, value: [] })),
    mcpStatus: mocks.mcpStatus,
    enableMcp: vi.fn(),
    connect: mocks.connect,
    send: mocks.send,
    cancel: mocks.cancel,
    reset: vi.fn(),
    setConfig: vi.fn(),
    setPolicy: vi.fn(),
    answerPermission: vi.fn(),
    rollback: vi.fn(),
    historyList: mocks.historyList,
    historyGet: vi.fn(),
    historySave: mocks.historySave,
    historyDelete: vi.fn(),
    openExternal: vi.fn(),
    onEvent: vi.fn(() => () => undefined),
    onHistoryChanged: vi.fn(() => () => undefined)
  }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (k: string) => k })
}))

vi.mock('naive-ui', () => ({
  useMessage: () => ({ info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() })
}))

vi.mock('../../../../composables/use-confirm', () => ({
  useConfirm: () => vi.fn(async () => true)
}))

vi.mock('../../../../composables/use-request', () => ({
  useRequest: () => ({
    run: async <T>(fn: () => Promise<{ kind: string; value?: T }>) => {
      const r = await fn()
      return r.kind === 'ok' ? (r.value as T) : undefined
    }
  })
}))

import { useMountedAnimation } from '../../editors/model-anim/composables'
import { createChatRefs, type ChatCtx } from './agent-chat-session'
import { createWindowAgentAdapter, type EditorAgentAdapter } from '../adapter'
import { useAgentChat } from './use-agent-chat'
import { useAgentDomainSync } from './use-agent-domain-sync'

afterEach(() => {
  vi.clearAllMocks()
})

describe('useMountedAnimation & agent-chat 渲染层竞态探针', () => {
  it('useMountedAnimation 连续第 1/2/3 次编辑均同步主进程且 flushSyncToMain 立即刷出防抖挂起编辑', async () => {
    const initialText = JSON.stringify(
      {
        format_version: '1.8.0',
        animations: {
          'animation.hero.slash': {
            animation_length: 1.0,
            bones: { head: { rotation: { '0.0': [0, 0, 0] } } }
          }
        }
      },
      null,
      2
    )
    mocks.readProjectText.mockResolvedValue({
      kind: 'ok',
      value: {
        filePath: 'C:/proj/animations/hero.animation.json',
        relativePath: 'animations/hero.animation.json',
        text: initialText
      }
    })

    const scope = effectScope()
    const mounted = scope.run(() =>
      useMountedAnimation({
        tabId: ref('tab_ma_1'),
        projectId: ref('p1'),
        hostAssetKind: computed(() => 'model'),
        hostRelativePath: computed(() => 'models/hero.geo.json'),
        contextAnimations: computed(() => [
          {
            kind: 'animation' as const,
            name: 'hero.animation.json',
            filePath: 'C:/proj/animations/hero.animation.json',
            relativePath: 'animations/hero.animation.json',
            text: initialText
          }
        ]),
        projectFiles: ref<readonly ProjectAssetEntry[]>([]),
        getTimeline: () => ({
          clipId: null,
          playing: false,
          currentTime: 0,
          duration: 1,
          fps: 30,
          playbackRate: 1,
          loopMode: 'loop'
        }),
        updateTimeline: () => undefined
      })
    )!

    await nextTick()
    await new Promise((r) => setTimeout(r, 20))
    mocks.syncMountedAnim.mockClear()

    const mutateHeadRot = (deg: number) => {
      const base = decodeBedrockAnimation(initialText).animations[0]!
      return [
        {
          ...base,
          tracks: [
            {
              boneName: 'head',
              channel: 'rotation' as const,
              keyframes: [
                {
                  id: 'k1',
                  time: 0,
                  interpolation: 'linear' as const,
                  uniform: false,
                  dataPoints: [{ pre: [deg, 0, 0] as [number, number, number] }]
                }
              ]
            }
          ]
        }
      ]
    }

    // 第 1 次编辑 -> 等待防抖完成
    mounted.commitClips(mutateHeadRot(10))
    await new Promise((r) => setTimeout(r, 150))
    expect(mocks.syncMountedAnim).toHaveBeenCalledTimes(1)

    // 第 2 次编辑 -> 立即等待防抖完成
    mounted.commitClips(mutateHeadRot(20))
    await new Promise((r) => setTimeout(r, 150))
    expect(mocks.syncMountedAnim).toHaveBeenCalledTimes(2)

    // 第 3 次编辑 -> 不等 120ms 定时器，立即调用 flushSyncToMain() 同步刷盘
    mounted.commitClips(mutateHeadRot(35))
    expect(mocks.syncMountedAnim).toHaveBeenCalledTimes(2)
    await mounted.flushSyncToMain()
    expect(mocks.syncMountedAnim).toHaveBeenCalledTimes(3)
    const lastCall = mocks.syncMountedAnim.mock.calls.at(-1) as unknown as [
      { mountedAnim: { currentText: string } | null }
    ]
    expect(lastCall[0].mountedAnim?.currentText).toContain('35')
    scope.stop()
  })

  it('同域切换 tab 不触发 domain transition；隐藏 Agent 面板不自动重连 ACP', async () => {
    const active = ref<EditorAgentAdapter | null>(null)
    const domainRef = ref<AgentChatDomain>('model_anim')
    const winAdapter = createWindowAgentAdapter({
      fallback: {
        domain: 'workspace',
        supportsCheckpoint: false,
        supportsCapture: false,
        supportsDraft: false,
        supportsVisualDiff: false,
        projectId: () => 'p1',
        tabId: () => null,
        buildContextSummary: () => '',
        mentionItems: () => [],
        diagnostics: () => [],
        selectedNodeInfo: () => null
      },
      active: () => active.value,
      domain: () => domainRef.value,
      openTabs: () => []
    })

    const panelActive = ref(false)
    const s = createChatRefs()
    s.selectedAgentId.value = 'gemini'
    s.status.value = 'ready'
    const ctx: ChatCtx = {
      getChatId: () => 'chat_same_domain',
      getAdapter: () => winAdapter,
      fallbackTitle: () => 'New',
      run: async <T>(fn: () => Promise<{ kind: string; value?: T }>) => {
        const r = await fn()
        return r.kind === 'ok' ? (r.value as T) : undefined
      },
      s,
      clis: computed(() => []),
      isStreaming: computed(() => s.status.value === 'streaming'),
      pendingTurnEvents: new Map(),
      isPanelActive: () => panelActive.value,
      connectSeq: 0,
      initializedProject: 'p1'
    }
    const toast = { info: vi.fn() }
    const scope = effectScope()
    scope.run(() => useAgentDomainSync(ctx, { t: (k: string) => k, toast: toast as never }))

    // 同域 tab 切换期间子组件先 unmount (active=null) 再 mount 新 adapter，domain 始终保持 model_anim
    active.value = {
      ...winAdapter,
      projectId: () => 'p1',
      domain: 'model_anim',
      tabId: () => 'tab_1'
    }
    await nextTick()
    active.value = null
    await nextTick()
    active.value = {
      ...winAdapter,
      projectId: () => 'p1',
      domain: 'model_anim',
      tabId: () => 'tab_2'
    }
    await nextTick()
    await new Promise((r) => setTimeout(r, 20))
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(toast.info).not.toHaveBeenCalled()

    // 切换到不同域但面板隐藏：不得自动重连 ACP
    domainRef.value = 'jsonui'
    await nextTick()
    await new Promise((r) => setTimeout(r, 20))
    expect(mocks.connect).not.toHaveBeenCalled()
    scope.stop()
  })

  it('sendOp 在域切换中止时不将新域置为 error 且清理原域乐观用户消息', async () => {
    let releaseSend!: (res: { kind: 'fail'; code: string; message: string }) => void
    mocks.send.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseSend = resolve
        })
    )
    const makeAdapter = (domain: AgentChatDomain, tabId: string): EditorAgentAdapter => ({
      domain,
      supportsCheckpoint: true,
      supportsCapture: false,
      supportsDraft: false,
      supportsVisualDiff: false,
      projectId: () => 'p1',
      tabId: () => tabId,
      buildContextSummary: () => '',
      mentionItems: () => [],
      diagnostics: () => [],
      selectedNodeInfo: () => null
    })
    const activeAdapter = ref<EditorAgentAdapter>(makeAdapter('jsonui', 'tab_ui'))
    const scope = effectScope()
    const chat = scope.run(() =>
      useAgentChat(
        () => 'chat_send_race',
        () => activeAdapter.value,
        () => true
      )
    )!
    chat.selectedAgentId.value = 'gemini'
    chat.status.value = 'ready'

    const sendPromise = chat.send('检查布局')
    await nextTick()
    expect(chat.messages.value).toHaveLength(1)

    // 发送尚未返回时切域到 model_anim
    activeAdapter.value = makeAdapter('model_anim', 'tab_ma')
    await nextTick()
    await new Promise((r) => setTimeout(r, 20))

    // 原请求返回失败：新域不得变成 error，切回 jsonui 时也不得残留中止的消息
    releaseSend({ kind: 'fail', code: 'aborted', message: 'cancelled' })
    const ok = await sendPromise
    expect(ok).toBe(false)
    expect(chat.status.value).not.toBe('error')
    expect(chat.messages.value).toHaveLength(0)

    activeAdapter.value = makeAdapter('jsonui', 'tab_ui')
    await nextTick()
    await new Promise((r) => setTimeout(r, 20))
    expect(chat.messages.value).toHaveLength(0)
    scope.stop()
  })
})
