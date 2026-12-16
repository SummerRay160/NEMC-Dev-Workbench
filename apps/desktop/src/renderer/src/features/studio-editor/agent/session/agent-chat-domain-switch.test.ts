/** 渲染层 Agent 编辑域切换单测：createWindowAgentAdapter 动态 domain 代理与 useAgentDomainSync / useAgentChat 自动重连。 */
import { computed, effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { AgentChatDomain } from '../../../../../../shared/dto/agent-chat'
import type { EditorTabSummary } from '../../../../../../shared/dto/studio-editor'

const mocks = vi.hoisted(() => ({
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
  listClis: vi.fn(async () => ({ kind: 'ok' as const, value: [] })),
  historyList: vi.fn(async () => ({ kind: 'ok' as const, value: [] })),
  historySave: vi.fn(async () => ({ kind: 'ok' as const, value: null })),
  studioDraftPreview: vi.fn(async () => ({
    kind: 'ok' as const,
    value: { hasDraft: false }
  })),
  studioDraftApply: vi.fn(async () => ({ kind: 'ok' as const, value: { applied: true } })),
  studioDraftDiscard: vi.fn(async () => ({ kind: 'ok' as const, value: { discarded: true } })),
  animDraftPreview: vi.fn(async () => ({
    kind: 'ok' as const,
    value: {
      tabId: 'tab_ma',
      hasDraft: true,
      draftId: 'ma_d1',
      draftLabel: 'Pose',
      baseChanged: true,
      diffs: []
    }
  })),
  animDraftApply: vi.fn(async () => ({ kind: 'ok' as const, value: { applied: true } })),
  animDraftDiscard: vi.fn(async () => ({ kind: 'ok' as const, value: { discarded: true } }))
}))

vi.mock('./agent-chat-api', () => ({
  agentChatApi: {
    listClis: mocks.listClis,
    mcpStatus: mocks.mcpStatus,
    enableMcp: vi.fn(),
    connect: mocks.connect,
    send: vi.fn(),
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

vi.mock('../../studio-editor-api', () => ({
  studioEditorApi: {
    draftPreview: mocks.studioDraftPreview,
    draftApply: mocks.studioDraftApply,
    draftDiscard: mocks.studioDraftDiscard,
    animDraftPreview: mocks.animDraftPreview,
    animDraftApply: mocks.animDraftApply,
    animDraftDiscard: mocks.animDraftDiscard,
    mockupList: vi.fn(async () => ({ kind: 'ok' as const, value: [] })),
    mockupGet: vi.fn(),
    mockupDelete: vi.fn(),
    onMockupChanged: vi.fn(() => () => undefined)
  }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k)
  })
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

import { createChatRefs, type ChatCtx } from './agent-chat-session'
import { makeTurnMessage, type ChatTurnMessage } from './agent-chat-state'
import {
  createWindowAgentAdapter,
  createWorkspaceAgentAdapter,
  type EditorAgentAdapter
} from '../adapter'
import { useAgentChat } from './use-agent-chat'
import { useAgentDomainSync } from './use-agent-domain-sync'

function makeStubAdapter(opts: {
  readonly domain: AgentChatDomain
  readonly tabId: string | null
  readonly fetchDraftComparison?: EditorAgentAdapter['fetchDraftComparison']
  readonly applyDraft?: EditorAgentAdapter['applyDraft']
  readonly discardDraft?: EditorAgentAdapter['discardDraft']
}): EditorAgentAdapter {
  return {
    domain: opts.domain,
    supportsCheckpoint: true,
    supportsCapture: true,
    supportsDraft: Boolean(opts.fetchDraftComparison),
    supportsVisualDiff: Boolean(opts.fetchDraftComparison),
    projectId: () => 'proj_1',
    tabId: () => opts.tabId,
    buildContextSummary: () => `summary:${opts.domain}:${opts.tabId}`,
    mentionItems: () => [],
    diagnostics: () => [],
    selectedNodeInfo: () => null,
    fetchDraftComparison: opts.fetchDraftComparison,
    applyDraft: opts.applyDraft,
    discardDraft: opts.discardDraft
  }
}

describe('createWindowAgentAdapter & useAgentDomainSync', () => {
  it('createWindowAgentAdapter 动态代理激活标签的 domain 与 draft 能力', async () => {
    const fetchCmp = vi.fn(async () => ({
      draftId: 'dr_ma',
      label: 'IK Pose',
      baseChanged: false,
      before: { dataUrl: '', width: 0, height: 0, propsByPath: {} },
      after: { dataUrl: '', width: 0, height: 0, propsByPath: {} },
      diffs: []
    }))
    const applyMa = vi.fn(async () => true)
    const discardMa = vi.fn(async () => true)

    const fallback = createWorkspaceAgentAdapter({
      projectId: () => 'proj_1',
      projectFiles: () => []
    })
    const jsonuiAdapter = makeStubAdapter({ domain: 'jsonui', tabId: 'tab_ui' })
    const modelAnimAdapter = makeStubAdapter({
      domain: 'model_anim',
      tabId: 'tab_ma',
      fetchDraftComparison: fetchCmp,
      applyDraft: applyMa,
      discardDraft: discardMa
    })

    const active = ref<EditorAgentAdapter | null>(null)
    const tabs: readonly EditorTabSummary[] = [
      {
        tabId: 'tab_ui',
        kind: 'jsonui',
        projectId: 'proj_1',
        projectName: 'Demo',
        filePath: 'ui/hud.json',
        relativePath: 'ui/hud.json',
        title: 'hud.json',
        dirty: false,
        externalChanged: false,
        canUndo: false,
        canRedo: false,
        undoCount: 0
      }
    ]
    const winAdapter = createWindowAgentAdapter({
      fallback,
      active: () => active.value,
      openTabs: () => tabs
    })

    expect(winAdapter.domain).toBe('workspace')
    expect(winAdapter.supportsDraft).toBe(false)

    active.value = jsonuiAdapter
    expect(winAdapter.domain).toBe('jsonui')
    expect(winAdapter.tabId()).toBe('tab_ui')

    active.value = modelAnimAdapter
    expect(winAdapter.domain).toBe('model_anim')
    expect(winAdapter.tabId()).toBe('tab_ma')
    expect(winAdapter.supportsDraft).toBe(true)
    expect(winAdapter.supportsVisualDiff).toBe(true)

    await winAdapter.fetchDraftComparison?.()
    await winAdapter.applyDraft?.(undefined, true)
    await winAdapter.discardDraft?.()
    expect(fetchCmp).toHaveBeenCalledTimes(1)
    expect(applyMa).toHaveBeenCalledWith(undefined, true)
    expect(discardMa).toHaveBeenCalledTimes(1)
  })

  it('useAgentDomainSync 在切换 domain 时清理瞬态附件、取消流式输出并按新域重连 ACP', async () => {
    mocks.connect.mockClear()
    mocks.cancel.mockClear()

    const activeAdapter = ref<EditorAgentAdapter>(
      makeStubAdapter({ domain: 'jsonui', tabId: 'tab_ui' })
    )
    const s = createChatRefs()
    s.selectedAgentId.value = 'gemini'
    s.status.value = 'ready'
    s.acpSessionId.value = 'acp_jsonui'
    s.attachments.value = [
      { id: 'n1', kind: 'node', label: 'root', path: '/main' },
      { id: 'f1', kind: 'file', label: 'hero.geo.json', relativePath: 'models/hero.geo.json' }
    ]
    const isStreaming = computed(() => s.status.value === 'streaming')
    const ctx: ChatCtx = {
      getChatId: () => 'chat_1',
      getAdapter: () => activeAdapter.value,
      fallbackTitle: () => 'New',
      run: async <T>(fn: () => Promise<{ kind: string; value?: T }>) => {
        const r = await fn()
        return r.kind === 'ok' ? (r.value as T) : undefined
      },
      s,
      clis: computed(() => []),
      isStreaming,
      pendingTurnEvents: new Map(),
      connectSeq: 0,
      initializedProject: 'proj_1'
    }
    const toast = { info: vi.fn() }
    const scope = effectScope()
    const sync = scope.run(() =>
      useAgentDomainSync(ctx, {
        t: (key: string) => key,
        toast: toast as never
      })
    )!

    expect(sync.composerPlaceholder.value).toBe('studioEditor.agentChat.placeholderJsonUi')

    // 1. jsonui -> model_anim（空闲状态直接重连）
    activeAdapter.value = makeStubAdapter({ domain: 'model_anim', tabId: 'tab_ma' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 15))

    expect(sync.composerPlaceholder.value).toBe('studioEditor.agentChat.placeholderModelAnim')
    expect(sync.emptyDesc.value).toBe('studioEditor.agentChat.emptyDescModelAnim')
    // 仅保留跨编辑域有效的文件引用，清除原域节点附件
    expect(s.attachments.value.map((a) => a.id)).toEqual(['f1'])
    expect(toast.info).toHaveBeenCalledTimes(1)
    expect(mocks.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ domain: 'model_anim', agentId: 'gemini' })
    )
    expect(s.acpSessionId.value).toBe('acp_model_anim')

    // 2. model_anim -> workspace（流式输出中先 cancel，流式结束后再自动重连）
    s.status.value = 'streaming'
    mocks.connect.mockClear()
    activeAdapter.value = makeStubAdapter({ domain: 'workspace', tabId: 'tab_ws' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 10))
    expect(mocks.cancel).toHaveBeenCalledWith('chat_1')
    expect(mocks.connect).not.toHaveBeenCalled()

    s.status.value = 'disconnected'
    await nextTick()
    await new Promise((r) => setTimeout(r, 15))
    expect(sync.composerPlaceholder.value).toBe('studioEditor.agentChat.placeholderWorkspace')
    expect(mocks.connect).toHaveBeenCalledWith(expect.objectContaining({ domain: 'workspace' }))

    scope.stop()
  })

  it('useAgentChat 导出响应式 composerPlaceholder 与 domainSync 重连行为', async () => {
    mocks.connect.mockClear()
    const activeAdapter = ref<EditorAgentAdapter>(
      makeStubAdapter({ domain: 'jsonui', tabId: 'tab_ui' })
    )
    const scope = effectScope()
    const chat = scope.run(() =>
      useAgentChat(
        () => 'chat_2',
        () => activeAdapter.value
      )
    )!
    chat.selectedAgentId.value = 'gemini'
    chat.status.value = 'ready'

    expect(chat.composerPlaceholder.value).toBe('studioEditor.agentChat.placeholderJsonUi')
    activeAdapter.value = makeStubAdapter({ domain: 'model_anim', tabId: 'tab_ma' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 15))
    expect(chat.composerPlaceholder.value).toBe('studioEditor.agentChat.placeholderModelAnim')
    expect(mocks.connect).toHaveBeenCalledWith(expect.objectContaining({ domain: 'model_anim' }))
    scope.stop()
  })

  it('回归: model_anim 后台草稿路由与 overwrite 透传、panelActive 门控自动重连、以及 markRaw 快照与连接态清除', async () => {
    mocks.connect.mockClear()
    mocks.cancel.mockClear()
    mocks.animDraftApply.mockClear()

    // createWindowAgentAdapter 在未挂载 model_anim 后台页签时路由到 animDraft* 并透传 overwrite=true
    const fallback = makeStubAdapter({ domain: 'workspace', tabId: null })
    const uiActive = ref<EditorAgentAdapter | null>(
      makeStubAdapter({ domain: 'jsonui', tabId: 'tab_ui' })
    )
    const domainRef = ref<AgentChatDomain>('jsonui')
    const winAdapter = createWindowAgentAdapter({
      fallback,
      active: () => uiActive.value,
      domain: () => domainRef.value,
      openTabs: () => [
        {
          tabId: 'tab_ui',
          kind: 'jsonui',
          projectId: 'proj_1',
          projectName: 'Proj',
          title: 'hud.json',
          filePath: 'ui/hud.json',
          relativePath: 'ui/hud.json',
          dirty: false,
          externalChanged: false,
          canUndo: false,
          canRedo: false,
          undoCount: 0
        },
        {
          tabId: 'tab_ma_bg',
          kind: 'model_anim',
          projectId: 'proj_1',
          projectName: 'Proj',
          title: 'hero.geo.json',
          filePath: 'models/hero.geo.json',
          relativePath: 'models/hero.geo.json',
          dirty: false,
          externalChanged: false,
          canUndo: false,
          canRedo: false,
          undoCount: 0
        }
      ]
    })
    // domain 由窗口级 computed 同步驱动，无需等待子视图注册
    domainRef.value = 'model_anim'
    expect(winAdapter.domain).toBe('model_anim')

    const { applyDraftTurnOp, refreshDraftForTurn } = await import('./agent-chat-draft')
    const cmp = await winAdapter.fetchDraftComparison?.('tab_ma_bg')
    expect(cmp?.baseChanged).toBe(true)

    const { isReactive } = await import('vue')
    const msgs = ref<ChatTurnMessage[]>([
      makeTurnMessage({
        id: 'm1',
        role: 'assistant',
        text: '',
        attachments: [],
        tabId: 'tab_ma_bg',
        checkpointId: null,
        beforeSnapshot: null,
        streaming: false
      })
    ])
    await refreshDraftForTurn(msgs, msgs.value[0]!, winAdapter)
    expect(isReactive(msgs.value[0]!.beforeSnapshot)).toBe(false)
    expect(isReactive(msgs.value[0]!.afterSnapshot)).toBe(false)

    await applyDraftTurnOp(msgs.value[0]!, winAdapter)
    expect(mocks.animDraftApply).toHaveBeenCalledWith({
      tabId: 'tab_ma_bg',
      overwrite: true,
      notifyRenderer: true
    })

    // connecting 期间切域触发 cancel；panel 隐藏时不自动重连，重新打开后恢复重连
    const activeAdapter = ref<EditorAgentAdapter>(
      makeStubAdapter({ domain: 'jsonui', tabId: 'tab_ui' })
    )
    const panelActive = ref(false)
    const s = createChatRefs()
    s.selectedAgentId.value = 'gemini'
    s.status.value = 'connecting'
    const ctx: ChatCtx = {
      getChatId: () => 'chat_hidden',
      getAdapter: () => activeAdapter.value,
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
      initializedProject: 'proj_1'
    }
    const toast = { info: vi.fn() }
    const scope = effectScope()
    scope.run(() => useAgentDomainSync(ctx, { t: (k: string) => k, toast: toast as never }))

    activeAdapter.value = makeStubAdapter({ domain: 'model_anim', tabId: 'tab_ma' })
    await nextTick()
    await new Promise((r) => setTimeout(r, 15))
    expect(mocks.cancel).toHaveBeenCalledWith('chat_hidden')
    expect(mocks.connect).not.toHaveBeenCalled()

    panelActive.value = true
    await nextTick()
    await new Promise((r) => setTimeout(r, 15))
    expect(mocks.connect).toHaveBeenCalledWith(expect.objectContaining({ domain: 'model_anim' }))
    expect(s.status.value).toBe('ready')
    scope.stop()
  })

  it('按域隔离会话与历史列表：切换域不篡改原会话 domain 且 refreshHistoryOp 按域过滤', async () => {
    mocks.historyList.mockClear()
    mocks.historySave.mockClear()
    const { refreshHistoryOp, switchDomainConversationOp } = await import('./agent-chat-session')

    const activeAdapter = ref<EditorAgentAdapter>(
      makeStubAdapter({ domain: 'jsonui', tabId: 'tab_ui' })
    )
    const s = createChatRefs()
    s.conversationId.value = 'conv_jsonui_1'
    s.conversationProjectId.value = 'proj_1'
    if (s.conversationDomain) s.conversationDomain.value = 'jsonui'
    s.messages.value = [
      makeTurnMessage({
        id: 'u_ui_1',
        role: 'user',
        text: '调整按钮圆角',
        attachments: [],
        tabId: 'tab_ui',
        checkpointId: null,
        beforeSnapshot: null,
        streaming: false
      })
    ]
    const ctx: ChatCtx = {
      getChatId: () => 'chat_iso',
      getAdapter: () => activeAdapter.value,
      fallbackTitle: () => 'New',
      run: async <T>(fn: () => Promise<{ kind: string; value?: T }>) => {
        const r = await fn()
        return r.kind === 'ok' ? (r.value as T) : undefined
      },
      s,
      clis: computed(() => []),
      isStreaming: computed(() => false),
      pendingTurnEvents: new Map(),
      domainConversations: new Map(),
      connectSeq: 0,
      sendSeq: 0,
      initializedProject: 'proj_1'
    }

    // 切换到 model_anim 时暂存 jsonui 会话并开启独立的 model_anim 会话，不得覆写原会话 domain
    activeAdapter.value = makeStubAdapter({ domain: 'model_anim', tabId: 'tab_ma' })
    switchDomainConversationOp(ctx, 'model_anim', 'jsonui')
    expect(s.conversationDomain?.value).toBe('model_anim')
    expect(s.conversationId.value).not.toBe('conv_jsonui_1')
    expect(s.messages.value).toHaveLength(0)
    expect(mocks.historySave).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv_jsonui_1', domain: 'jsonui' })
    )

    // 切回 jsonui 时恢复原会话与 domain
    activeAdapter.value = makeStubAdapter({ domain: 'jsonui', tabId: 'tab_ui' })
    switchDomainConversationOp(ctx, 'jsonui', 'model_anim')
    expect(s.conversationId.value).toBe('conv_jsonui_1')
    expect(s.conversationDomain?.value).toBe('jsonui')
    expect(s.messages.value.map((m) => m.id)).toEqual(['u_ui_1'])

    // refreshHistoryOp 按当前域过滤历史记录
    await refreshHistoryOp(ctx)
    expect(mocks.historyList).toHaveBeenCalledWith('proj_1', {
      domain: 'jsonui',
      chatId: 'chat_iso'
    })
  })
})
