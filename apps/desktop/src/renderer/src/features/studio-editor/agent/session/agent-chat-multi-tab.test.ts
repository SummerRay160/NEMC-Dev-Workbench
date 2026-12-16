/** Agent 多标签与多窗口协同状态机单测：草稿按标签隔离、跨标签快照对比防错配、项目归属与他窗占用跳过。 */
import { computed, ref, shallowRef } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AgentChatCliOption,
  AgentChatConfigOption,
  AgentChatConnectionState,
  AgentChatConversationSummary,
  AgentChatDomain,
  AgentChatMcpStatus,
  AgentChatPermissionPolicy,
  AgentChatPermissionRequest,
  AgentChatSlashCommand,
  AgentChatUsage
} from '../../../../../../shared/dto/agent-chat'
import type { EditorDesignMockupSummary } from '../../../../../../shared/dto/studio-editor'
import { agentChatApi } from './agent-chat-api'
import { applyDraftTurnOp, refreshDraftForTurn } from './agent-chat-draft'
import {
  bootstrapProjectOp,
  editUserTurnOp,
  persistConversationOp,
  type ChatCtx
} from './agent-chat-session'
import { finalizeTurnDiff, makeTurnMessage, type ChatTurnMessage } from './agent-chat-state'
import type {
  EditorAgentAdapter,
  EditorAgentAttachment,
  EditorAgentCanvasSnapshot,
  EditorAgentDraftComparison
} from '../adapter'

function makeSnapshot(label: string): EditorAgentCanvasSnapshot {
  return { dataUrl: `data:image/png;base64,${label}`, width: 100, height: 100, propsByPath: {} }
}

function makeAdapter(overrides: Partial<EditorAgentAdapter> = {}): EditorAgentAdapter {
  return {
    domain: 'workspace',
    supportsCheckpoint: true,
    supportsCapture: true,
    projectId: () => 'proj_a',
    tabId: () => 'tab_a',
    buildContextSummary: () => '',
    mentionItems: () => [],
    diagnostics: () => [],
    selectedNodeInfo: () => null,
    ...overrides
  }
}

function makeCtx(adapter: EditorAgentAdapter, overrides: Partial<ChatCtx> = {}): ChatCtx {
  const status = ref<AgentChatConnectionState>('ready')
  const messages = ref<ChatTurnMessage[]>([])
  const allClis = shallowRef<readonly AgentChatCliOption[]>([])
  return {
    getChatId: () => 'editor_win2',
    getAdapter: () => adapter,
    fallbackTitle: () => 'New conversation',
    run: async (call) => {
      const r = await call()
      return r.kind === 'ok' ? r.value : undefined
    },
    s: {
      allClis,
      selectedAgentId: ref('claude'),
      status,
      statusMessage: ref<string | null>(null),
      conversationId: ref('conv_1'),
      conversationDomain: ref<AgentChatDomain | null>('workspace'),
      conversationProjectId: ref('proj_a'),
      conversationCreatedAt: ref(1000),
      acpSessionId: ref<string | null>('acp_1'),
      history: shallowRef<readonly AgentChatConversationSummary[]>([]),
      configOptions: shallowRef<readonly AgentChatConfigOption[]>([]),
      savedConfigValues: ref<Record<string, string>>({}),
      commands: shallowRef<readonly AgentChatSlashCommand[]>([]),
      usage: shallowRef<AgentChatUsage | null>(null),
      permissionPolicy: ref<AgentChatPermissionPolicy>('ask'),
      messages,
      permissions: ref<AgentChatPermissionRequest[]>([]),
      attachments: ref<EditorAgentAttachment[]>([]),
      includeContext: ref(true),
      mcpStatus: ref<AgentChatMcpStatus | null>(null),
      enablingMcp: ref(false),
      mockups: shallowRef<readonly EditorDesignMockupSummary[]>([])
    },
    clis: computed(() => allClis.value),
    isStreaming: computed(
      () => status.value === 'streaming' || messages.value.some((m) => m.streaming)
    ),
    pendingTurnEvents: new Map(),
    connectSeq: 0,
    initializedProject: 'proj_a',
    ...overrides
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('agent-chat multi-tab & multi-window coordination', () => {
  it('refreshDraftForTurn clears draftPending only for the same tab and records baseChanged', async () => {
    const msgTabA = makeTurnMessage({
      id: 'a1',
      role: 'assistant',
      text: 'tab a',
      attachments: [],
      tabId: 'tab_a',
      checkpointId: null,
      beforeSnapshot: null,
      streaming: false
    })
    msgTabA.draftPending = true

    const msgTabB1 = makeTurnMessage({
      id: 'b1',
      role: 'assistant',
      text: 'tab b old',
      attachments: [],
      tabId: 'tab_b',
      checkpointId: null,
      beforeSnapshot: null,
      streaming: false
    })
    msgTabB1.draftPending = true

    const msgTabB2 = makeTurnMessage({
      id: 'b2',
      role: 'assistant',
      text: 'tab b new',
      attachments: [],
      tabId: 'tab_b',
      checkpointId: null,
      beforeSnapshot: null,
      streaming: false
    })

    const messages = ref([msgTabA, msgTabB1, msgTabB2])
    const cmp: EditorAgentDraftComparison = {
      draftId: 'dr_b2',
      label: 'Draft B2',
      baseChanged: true,
      before: makeSnapshot('live'),
      after: makeSnapshot('draft'),
      diffs: []
    }
    const fetchSpy = vi.fn().mockResolvedValue(cmp)
    const adapter = makeAdapter({ fetchDraftComparison: fetchSpy })

    const ok = await refreshDraftForTurn(messages, msgTabB2, adapter)
    expect(ok).toBe(true)
    expect(fetchSpy).toHaveBeenCalledWith('tab_b')
    expect(msgTabA.draftPending).toBe(true)
    expect(msgTabB1.draftPending).toBe(false)
    expect(msgTabB2.draftPending).toBe(true)
    expect(msgTabB2.draftBaseChanged).toBe(true)
  })

  it('applyDraftTurnOp asks confirmation when draftBaseChanged is true and passes explicit tabId', async () => {
    const msg = makeTurnMessage({
      id: 'a1',
      role: 'assistant',
      text: 'draft',
      attachments: [],
      tabId: 'tab_a',
      checkpointId: null,
      beforeSnapshot: null,
      streaming: false
    })
    msg.draftPending = true
    msg.draftBaseChanged = true

    const applySpy = vi.fn().mockResolvedValue(true)
    const adapter = makeAdapter({ tabId: () => 'tab_b', applyDraft: applySpy })

    const cancelled = await applyDraftTurnOp(msg, adapter, async () => false)
    expect(cancelled).toBe('cancelled')
    expect(applySpy).not.toHaveBeenCalled()
    expect(msg.draftPending).toBe(true)

    const applied = await applyDraftTurnOp(msg, adapter, async () => true)
    expect(applied).toBe('applied')
    expect(applySpy).toHaveBeenCalledWith('tab_a', true)
    expect(msg.draftPending).toBe(false)
    expect(msg.draftApplied).toBe(true)
  })

  it('finalizeTurnDiff skips capturing afterSnapshot when active tab differs from msg.tabId', () => {
    const captureSpy = vi.fn().mockReturnValue(makeSnapshot('tab_b_canvas'))
    const diffSpy = vi.fn().mockReturnValue([])
    const adapter = makeAdapter({
      tabId: () => 'tab_b',
      captureSnapshot: captureSpy,
      computeDiff: diffSpy
    })
    const msg = makeTurnMessage({
      id: 'a1',
      role: 'assistant',
      text: '',
      attachments: [],
      tabId: 'tab_a',
      checkpointId: null,
      beforeSnapshot: makeSnapshot('tab_a_before'),
      streaming: false
    })

    finalizeTurnDiff(msg, adapter)
    expect(captureSpy).not.toHaveBeenCalled()
    expect(msg.afterSnapshot).toBeNull()

    const sameTabAdapter = makeAdapter({
      tabId: () => 'tab_a',
      captureSnapshot: captureSpy,
      computeDiff: diffSpy
    })
    finalizeTurnDiff(msg, sameTabAdapter)
    expect(captureSpy).toHaveBeenCalledTimes(1)
    expect(msg.afterSnapshot).not.toBeNull()
  })

  it('persistConversationOp saves under conversationProjectId even after adapter switches project', async () => {
    const adapter = makeAdapter({ projectId: () => 'proj_b' })
    const ctx = makeCtx(adapter)
    ctx.s.conversationProjectId.value = 'proj_a'
    ctx.s.messages.value = [
      makeTurnMessage({
        id: 'u1',
        role: 'user',
        text: 'hello',
        attachments: [],
        tabId: 'tab_a',
        checkpointId: null,
        beforeSnapshot: null,
        streaming: false
      })
    ]
    const saveSpy = vi.spyOn(agentChatApi, 'historySave').mockResolvedValue({
      kind: 'ok',
      value: {
        id: 'conv_1',
        projectId: 'proj_a',
        domain: 'workspace',
        title: 'hello',
        agentId: 'claude',
        acpSessionId: 'acp_1',
        messageCount: 1,
        createdAt: 1000,
        updatedAt: 2000
      }
    })

    await persistConversationOp(ctx)
    expect(saveSpy).toHaveBeenCalledTimes(1)
    expect(saveSpy.mock.calls[0]?.[0].projectId).toBe('proj_a')
    expect(ctx.s.history.value).toHaveLength(0)
  })

  it('bootstrapProjectOp defers while streaming and skips history active in another window', async () => {
    const adapter = makeAdapter({ projectId: () => 'proj_b' })
    const ctx = makeCtx(adapter, { initializedProject: 'proj_a' })
    ctx.s.status.value = 'streaming'

    const listSpy = vi.spyOn(agentChatApi, 'historyList')
    await bootstrapProjectOp(ctx)
    expect(ctx.initializedProject).toBe('proj_a')
    expect(listSpy).not.toHaveBeenCalled()

    ctx.s.status.value = 'ready'
    ctx.initializedProject = ''
    ctx.s.conversationId.value = 'conv_initial'
    listSpy.mockResolvedValue({
      kind: 'ok',
      value: [
        {
          id: 'conv_win1',
          projectId: 'proj_b',
          domain: 'workspace',
          title: 'win1 active',
          agentId: 'claude',
          acpSessionId: 'acp_win1',
          messageCount: 4,
          createdAt: 1000,
          updatedAt: 2000,
          activeInOtherWindow: true
        }
      ]
    })
    const getSpy = vi.spyOn(agentChatApi, 'historyGet')
    const connectSpy = vi.spyOn(agentChatApi, 'connect').mockResolvedValue({
      kind: 'ok',
      value: {
        agentId: 'claude',
        agentName: 'Claude',
        acpSessionId: 'acp_win2_fresh',
        resumed: false,
        supportsImage: true,
        supportsLoadSession: true,
        configOptions: [],
        commands: []
      }
    })

    await bootstrapProjectOp(ctx)
    expect(listSpy).toHaveBeenCalledWith('proj_b', { domain: 'workspace', chatId: 'editor_win2' })
    expect(getSpy).not.toHaveBeenCalled()
    expect(ctx.s.conversationId.value).not.toBe('conv_win1')
    expect(connectSpy).toHaveBeenCalledTimes(1)
  })

  it('editUserTurnOp discards pending drafts across all dropped tabs', async () => {
    const discardSpy = vi.fn().mockResolvedValue(true)
    const adapter = makeAdapter({ discardDraft: discardSpy })
    const ctx = makeCtx(adapter)
    const u1 = makeTurnMessage({
      id: 'u1',
      role: 'user',
      text: 'step 1',
      attachments: [],
      tabId: 'tab_a',
      checkpointId: null,
      beforeSnapshot: null,
      streaming: false
    })
    const a1 = makeTurnMessage({
      id: 'a1',
      role: 'assistant',
      text: 'draft a',
      attachments: [],
      tabId: 'tab_a',
      checkpointId: null,
      beforeSnapshot: null,
      streaming: false
    })
    a1.draftPending = true
    const a2 = makeTurnMessage({
      id: 'a2',
      role: 'assistant',
      text: 'draft b',
      attachments: [],
      tabId: 'tab_b',
      checkpointId: null,
      beforeSnapshot: null,
      streaming: false
    })
    a2.draftPending = true
    ctx.s.messages.value = [u1, a1, a2]
    vi.spyOn(agentChatApi, 'historySave').mockResolvedValue({
      kind: 'ok',
      value: {
        id: 'conv_1',
        projectId: 'proj_a',
        domain: 'workspace',
        title: 'step 1',
        agentId: 'claude',
        acpSessionId: null,
        messageCount: 0,
        createdAt: 1000,
        updatedAt: 2000
      }
    })

    const recalled = await editUserTurnOp(ctx, 'u1')
    expect(recalled?.text).toBe('step 1')
    expect(discardSpy).toHaveBeenCalledWith('tab_a')
    expect(discardSpy).toHaveBeenCalledWith('tab_b')
  })
})
