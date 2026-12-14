/** 编辑器通用 Agent 对话状态机：自动连接、多窗历史同步、ACP 配置项、权限策略、按标签隔离的草稿与设计稿。 */
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMessage } from 'naive-ui'
import type {
  AgentChatPermissionPolicy,
  AgentChatStreamEvent
} from '../../../../../../shared/dto/agent-chat'
import { useConfirm, type Confirm } from '../../../../composables/use-confirm'
import { useRequest } from '../../../../composables/use-request'
import { agentChatApi } from './agent-chat-api'
import {
  applyDraftTurnOp,
  attachLatestMockupToActiveTurn,
  discardDraftTurnOp,
  enableMcpOp,
  fetchMcpStatusOp,
  refreshDraftForTurn,
  refreshMockupsOp,
  removeMockupFromTurns
} from './agent-chat-draft'
import { buildCarryoverSummary, savePolicyPref } from './agent-chat-persistence'
import {
  applySessionEventOp,
  bootstrapProjectOp,
  connectOp,
  createChatRefs,
  editUserTurnOp,
  loadClisOp,
  loadConversationOp,
  newConversationOp,
  persistConversationOp,
  refreshHistoryOp,
  selectAgentOp,
  setConfigOptionOp,
  type ChatCtx
} from './agent-chat-session'
import {
  applyTurnStreamEvent,
  extractImagePayloads,
  makeTurnMessage,
  pruneOldTurnSnapshots,
  selectAvailableClis,
  serializeAttachmentNotes,
  type ChatTurnMessage
} from './agent-chat-state'
import type { EditorAgentAdapter, EditorAgentAttachment } from './editor-agent-adapter'
import { useAgentDomainSync } from './use-agent-domain-sync'

function buildSendContext(ctx: ChatCtx, adapter: EditorAgentAdapter): string {
  const attachText = serializeAttachmentNotes(ctx.s.attachments.value)
  const baseCtx = ctx.s.includeContext.value ? adapter.buildContextSummary() : ''
  return [baseCtx, attachText].filter(Boolean).join('\n\n')
}

function canSendPrompt(
  ctx: ChatCtx,
  prompt: string,
  projectId: string | null
): projectId is string {
  return Boolean(
    prompt &&
    projectId &&
    ctx.s.selectedAgentId.value &&
    !ctx.isStreaming.value &&
    ctx.s.status.value !== 'connecting'
  )
}

function buildUserTurn(
  prompt: string,
  attachments: readonly EditorAgentAttachment[],
  tabId: string | null
): ChatTurnMessage {
  return makeTurnMessage({
    id: `u_${Date.now()}`,
    role: 'user',
    text: prompt,
    attachments: [...attachments],
    tabId,
    checkpointId: null,
    beforeSnapshot: null,
    streaming: false
  })
}

async function sendOp(ctx: ChatCtx, promptText: string): Promise<boolean> {
  const prompt = promptText.trim()
  const adapter = ctx.getAdapter()
  const projectId = adapter.projectId()
  if (!canSendPrompt(ctx, prompt, projectId)) return false
  if (!ctx.s.conversationProjectId.value) ctx.s.conversationProjectId.value = projectId
  const tabId = adapter.tabId()
  const beforeSnapshot = adapter.captureSnapshot?.() ?? null
  const contextSummary = buildSendContext(ctx, adapter)
  const priorContext = buildCarryoverSummary(ctx.s.messages.value)
  const images = extractImagePayloads(ctx.s.attachments.value)
  ctx.s.messages.value.push(buildUserTurn(prompt, ctx.s.attachments.value, tabId))
  ctx.pendingConnectOrSend = (ctx.pendingConnectOrSend ?? 0) + 1
  const runSend = async () => {
    try {
      return await ctx.run(() =>
        agentChatApi.send({
          chatId: ctx.getChatId(),
          agentId: ctx.s.selectedAgentId.value,
          projectId,
          tabId,
          domain: adapter.domain,
          conversationId: ctx.s.conversationId.value,
          prompt,
          resumeSessionId: ctx.s.acpSessionId.value,
          permissionPolicy: ctx.s.permissionPolicy.value,
          ...(contextSummary ? { contextSummary } : {}),
          ...(priorContext ? { priorContext } : {}),
          ...(images.length > 0 ? { images } : {})
        })
      )
    } finally {
      ctx.pendingConnectOrSend = Math.max(0, (ctx.pendingConnectOrSend ?? 1) - 1)
    }
  }
  const res = await runSend()
  if (!res) {
    ctx.s.messages.value.pop()
    if (ctx.s.status.value === 'connecting' || ctx.s.status.value === 'streaming') {
      ctx.s.status.value = 'error'
    }
    return false
  }
  ctx.s.acpSessionId.value = res.acpSessionId
  ctx.s.attachments.value = []
  const assistantMsg = makeTurnMessage({
    id: res.turnId,
    role: 'assistant',
    text: '',
    attachments: [],
    tabId,
    checkpointId: res.checkpointId,
    beforeSnapshot,
    streaming: true
  })
  ctx.s.messages.value.push(assistantMsg)
  drainPendingTurnEvents(ctx, assistantMsg)
  void persistConversationOp(ctx)
  return true
}

function drainPendingTurnEvents(ctx: ChatCtx, msg: ChatTurnMessage): void {
  const buffered = ctx.pendingTurnEvents.get(msg.id)
  if (!buffered || buffered.length === 0) return
  ctx.pendingTurnEvents.delete(msg.id)
  for (const ev of buffered) applyMsgTurnEvent(ctx, msg, ev)
}

function resumeDeferredProjectSwitch(ctx: ChatCtx): void {
  const currentPid = ctx.getAdapter().projectId()
  if (currentPid && currentPid !== ctx.initializedProject && !ctx.isStreaming.value) {
    void bootstrapProjectOp(ctx)
  }
}

function applyMsgTurnEvent(ctx: ChatCtx, msg: ChatTurnMessage, event: AgentChatStreamEvent): void {
  if (
    applyTurnStreamEvent(msg, event as Parameters<typeof applyTurnStreamEvent>[1], ctx.getAdapter())
  ) {
    if (event.type === 'turn_done') {
      void refreshDraftForTurn(ctx.s.messages, msg, ctx.getAdapter()).finally(() => {
        pruneOldTurnSnapshots(ctx.s.messages.value)
        void persistConversationOp(ctx).finally(() => resumeDeferredProjectSwitch(ctx))
      })
    } else {
      void persistConversationOp(ctx).finally(() => resumeDeferredProjectSwitch(ctx))
    }
  }
}

function handleStreamEventOp(ctx: ChatCtx, event: AgentChatStreamEvent): void {
  if (event.chatId !== ctx.getChatId() || applySessionEventOp(ctx, event)) return
  if (!('turnId' in event) || !event.turnId) return
  const msg = ctx.s.messages.value.find((m) => m.id === event.turnId)
  if (!msg) {
    // send() IPC 返回前若后端已快速发出事件（如瞬间报错或极快 turn_done），暂存待消息入队后立即补放
    const list = ctx.pendingTurnEvents.get(event.turnId) ?? []
    if (list.length < 200) {
      list.push(event)
      ctx.pendingTurnEvents.set(event.turnId, list)
    }
    return
  }
  applyMsgTurnEvent(ctx, msg, event)
}

interface UiServices {
  readonly t: ReturnType<typeof useI18n>['t']
  readonly toast: ReturnType<typeof useMessage>
  readonly confirm: Confirm
}

function buildChatActions(ctx: ChatCtx, ui: UiServices) {
  const { s } = ctx
  return {
    loadClis: () => loadClisOp(ctx),
    enableMcp: async () => {
      if (s.enablingMcp.value) return
      const ok = await enableMcpOp({
        status: s.mcpStatus,
        busy: s.enablingMcp,
        reconnect: () => connectOp(ctx, { silent: true })
      })
      if (ok) ui.toast.success(ui.t('studioEditor.agentChat.mcpEnabled'))
      else ui.toast.error(ui.t('studioEditor.agentChat.enableMcpFailed'))
    },
    connect: (opts?: { readonly silent?: boolean }) => connectOp(ctx, opts),
    selectAgent: (id: string) => selectAgentOp(ctx, id),
    setConfigOption: (configId: string, value: string) => setConfigOptionOp(ctx, configId, value),
    async setPermissionPolicy(policy: AgentChatPermissionPolicy) {
      s.permissionPolicy.value = policy
      savePolicyPref(policy)
      await agentChatApi.setPolicy(ctx.getChatId(), policy)
      void persistConversationOp(ctx)
    },
    newConversation: () => newConversationOp(ctx),
    loadConversation: (id: string) => loadConversationOp(ctx, id),
    async deleteConversation(id: string) {
      await ctx.run(() => agentChatApi.historyDelete(id))
      s.history.value = s.history.value.filter((h) => h.id !== id)
      if (id === s.conversationId.value) await newConversationOp(ctx)
    },
    send: (promptText: string) => sendOp(ctx, promptText),
    editUserTurn: (msgId: string) => editUserTurnOp(ctx, msgId),
    async retryTurn(msg: ChatTurnMessage): Promise<void> {
      const idx = s.messages.value.findIndex((m) => m.id === msg.id)
      const prevUser = idx > 0 ? s.messages.value[idx - 1] : null
      if (!prevUser || prevUser.role !== 'user') return
      const recalled = await editUserTurnOp(ctx, prevUser.id)
      if (!recalled) return
      s.attachments.value = [...recalled.attachments]
      await sendOp(ctx, recalled.text)
    },
    cancel: () => ctx.run(() => agentChatApi.cancel(ctx.getChatId())),
    answerPermission: (requestId: string, optionId: string | null) =>
      ctx.run(() => agentChatApi.answerPermission(requestId, optionId, ctx.getChatId()))
  }
}

function buildTurnActions(ctx: ChatCtx, ui: UiServices) {
  const { s } = ctx
  return {
    addAttachment(item: EditorAgentAttachment) {
      if (!s.attachments.value.some((a) => a.id === item.id)) {
        s.attachments.value = [...s.attachments.value, item]
      }
    },
    removeAttachment(id: string) {
      s.attachments.value = s.attachments.value.filter((a) => a.id !== id)
    },
    async applyDraftTurn(msg: ChatTurnMessage): Promise<boolean> {
      const outcome = await applyDraftTurnOp(msg, ctx.getAdapter(), () =>
        ui.confirm({
          title: ui.t('studioEditor.agentChat.draftBaseChangedTitle'),
          content: ui.t('studioEditor.agentChat.draftBaseChangedContent'),
          positiveText: ui.t('studioEditor.agentChat.applyDraft')
        })
      )
      if (outcome === 'applied') ui.toast.success(ui.t('studioEditor.agentChat.draftAppliedToast'))
      else if (outcome === 'failed') ui.toast.error(ui.t('studioEditor.agentChat.draftApplyFailed'))
      return outcome === 'applied'
    },
    async discardDraftTurn(msg: ChatTurnMessage): Promise<boolean> {
      const ok = await discardDraftTurnOp(msg, ctx.getAdapter())
      if (ok) ui.toast.info(ui.t('studioEditor.agentChat.draftDiscardedToast'))
      else ui.toast.error(ui.t('studioEditor.agentChat.draftDiscardFailed'))
      return ok
    },
    listMockups: (tabId?: string) => ctx.getAdapter().listMockups?.(tabId) ?? Promise.resolve([]),
    getMockup: (mockupId: string, tabId?: string) =>
      ctx.getAdapter().getMockup?.(mockupId, tabId) ?? Promise.resolve(null),
    async deleteMockup(mockupId: string, tabId?: string): Promise<boolean> {
      const ok = (await ctx.getAdapter().deleteMockup?.(mockupId, tabId)) ?? false
      if (ok) {
        s.mockups.value = s.mockups.value.filter((m) => m.id !== mockupId)
        removeMockupFromTurns(s.messages, mockupId)
      } else {
        ui.toast.error(ui.t('studioEditor.agentChat.deleteMockupFailed'))
      }
      return ok
    },
    async rollbackTurn(msg: ChatTurnMessage): Promise<void> {
      const tabId = msg.tabId
      const checkpointId = msg.checkpointId
      if (!checkpointId || !tabId) return
      const res = await ctx.run(
        () => agentChatApi.rollback(tabId, checkpointId),
        ui.t('studioEditor.agentChat.rollbackSuccess')
      )
      if (res !== undefined) msg.rolledBack = true
    }
  }
}

function buildChatExports(ctx: ChatCtx, ui: UiServices) {
  const { s } = ctx
  return {
    clis: ctx.clis,
    selectedAgentId: s.selectedAgentId,
    status: s.status,
    statusMessage: s.statusMessage,
    isConnecting: computed(() => s.status.value === 'connecting'),
    isStreaming: ctx.isStreaming,
    conversationId: s.conversationId,
    history: s.history,
    configOptions: s.configOptions,
    commands: s.commands,
    usage: s.usage,
    permissionPolicy: s.permissionPolicy,
    messages: s.messages,
    permissions: s.permissions,
    attachments: s.attachments,
    includeContext: s.includeContext,
    mcpStatus: s.mcpStatus,
    enablingMcp: s.enablingMcp,
    mockups: s.mockups,
    ...buildChatActions(ctx, ui),
    ...buildTurnActions(ctx, ui)
  }
}

function bindChatLifecycle(ctx: ChatCtx): void {
  const { s, getAdapter } = ctx
  let unsub: (() => void) | null = null
  let unsubHistory: (() => void) | null = null
  let unsubMockup: (() => void) | null = null

  onMounted(() => {
    void loadClisOp(ctx)
    void fetchMcpStatusOp(s.mcpStatus)
    void refreshMockupsOp(s.mockups, getAdapter())
    unsub = agentChatApi.onEvent((event) => handleStreamEventOp(ctx, event))
    unsubHistory = agentChatApi.onHistoryChanged((ev) => {
      if (ev.projectId === getAdapter().projectId()) void refreshHistoryOp(ctx)
    })
    unsubMockup =
      getAdapter().onMockupChanged?.((ev) => {
        const adapter = getAdapter()
        const activeTabId = adapter.tabId()
        const relevant =
          ev.tabId === activeTabId ||
          Boolean(adapter.hasTab?.(ev.tabId)) ||
          s.messages.value.some((m) => m.tabId === ev.tabId)
        if (!relevant) return
        if (ev.tabId === activeTabId) s.mockups.value = ev.mockups
        if (ev.latestId) {
          void attachLatestMockupToActiveTurn(
            s.messages,
            { tabId: ev.tabId, latestId: ev.latestId },
            adapter
          )
        }
      }) ?? null
  })
  watch(
    () => getAdapter().projectId(),
    (pid) => {
      if (pid && s.allClis.value.length > 0) void bootstrapProjectOp(ctx)
    }
  )
  watch(
    () => getAdapter().tabId(),
    () => void refreshMockupsOp(s.mockups, getAdapter())
  )
  onBeforeUnmount(() => {
    void persistConversationOp(ctx)
    unsub?.()
    unsubHistory?.()
    unsubMockup?.()
  })
}

export function useAgentChat(
  getChatId: () => string,
  getAdapter: () => EditorAgentAdapter,
  isActive?: () => boolean
) {
  const { t } = useI18n()
  const toast = useMessage()
  const confirm = useConfirm()
  const { run } = useRequest()
  const s = createChatRefs()
  const clis = computed(() => selectAvailableClis(s.allClis.value))
  const isStreaming = computed(
    () => s.status.value === 'streaming' || s.messages.value.some((m) => m.streaming)
  )
  const ctx: ChatCtx = {
    getChatId,
    getAdapter,
    fallbackTitle: () => t('studioEditor.agentChat.newConversationTitle'),
    run,
    s,
    clis,
    isStreaming,
    pendingTurnEvents: new Map(),
    isPanelActive: isActive,
    connectSeq: 0,
    initializedProject: ''
  }
  bindChatLifecycle(ctx)
  const domainSync = useAgentDomainSync(ctx, { t, toast })
  return { ...buildChatExports(ctx, { t, toast, confirm }), ...domainSync }
}
