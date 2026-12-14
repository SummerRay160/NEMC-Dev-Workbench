/** Agent 对话连接与历史会话切换操作：多窗口历史协同、项目切换隔离与跨标签草稿清理。 */
import { ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type {
  AgentChatCliOption,
  AgentChatConfigOption,
  AgentChatConnectionState,
  AgentChatConversationSummary,
  AgentChatMcpStatus,
  AgentChatPermissionPolicy,
  AgentChatPermissionRequest,
  AgentChatSlashCommand,
  AgentChatStreamEvent,
  AgentChatUsage
} from '../../../../../../shared/dto/agent-chat'
import type { EditorDesignMockupSummary } from '../../../../../../shared/dto/studio-editor'
import type { useRequest } from '../../../../composables/use-request'
import { agentChatApi } from './agent-chat-api'
import {
  fromSavedMessages,
  loadSavedAgentId,
  loadSavedPolicy,
  saveAgentIdPref,
  toConversationRecord
} from './agent-chat-persistence'
import {
  hasNativeModeOption,
  newConvId,
  pickInitialAgentId,
  settleActiveTurnsOnDisconnect,
  type ChatTurnMessage
} from './agent-chat-state'
import type { EditorAgentAdapter, EditorAgentAttachment } from './editor-agent-adapter'

export interface ChatRefs {
  readonly allClis: ShallowRef<readonly AgentChatCliOption[]>
  readonly selectedAgentId: Ref<string>
  readonly status: Ref<AgentChatConnectionState>
  readonly statusMessage: Ref<string | null>
  readonly conversationId: Ref<string>
  readonly conversationProjectId: Ref<string>
  readonly conversationCreatedAt: Ref<number>
  readonly acpSessionId: Ref<string | null>
  readonly history: ShallowRef<readonly AgentChatConversationSummary[]>
  readonly configOptions: ShallowRef<readonly AgentChatConfigOption[]>
  readonly savedConfigValues: Ref<Record<string, string>>
  readonly commands: ShallowRef<readonly AgentChatSlashCommand[]>
  readonly usage: ShallowRef<AgentChatUsage | null>
  readonly permissionPolicy: Ref<AgentChatPermissionPolicy>
  readonly messages: Ref<ChatTurnMessage[]>
  readonly permissions: Ref<AgentChatPermissionRequest[]>
  readonly attachments: Ref<EditorAgentAttachment[]>
  readonly includeContext: Ref<boolean>
  readonly mcpStatus: Ref<AgentChatMcpStatus | null>
  readonly enablingMcp: Ref<boolean>
  readonly mockups: ShallowRef<readonly EditorDesignMockupSummary[]>
}

export interface ChatCtx {
  readonly getChatId: () => string
  readonly getAdapter: () => EditorAgentAdapter
  readonly fallbackTitle: () => string
  readonly run: ReturnType<typeof useRequest>['run']
  readonly s: ChatRefs
  readonly clis: ComputedRef<readonly AgentChatCliOption[]>
  readonly isStreaming: ComputedRef<boolean>
  readonly pendingTurnEvents: Map<string, AgentChatStreamEvent[]>
  readonly isPanelActive?: () => boolean
  connectSeq: number
  pendingConnectOrSend?: number
  initializedProject: string
}

export function createChatRefs(): ChatRefs {
  return {
    allClis: shallowRef<readonly AgentChatCliOption[]>([]),
    selectedAgentId: ref(''),
    status: ref<AgentChatConnectionState>('disconnected'),
    statusMessage: ref<string | null>(null),
    conversationId: ref(newConvId()),
    conversationProjectId: ref(''),
    conversationCreatedAt: ref(Date.now()),
    acpSessionId: ref<string | null>(null),
    history: shallowRef<readonly AgentChatConversationSummary[]>([]),
    configOptions: shallowRef<readonly AgentChatConfigOption[]>([]),
    savedConfigValues: ref<Record<string, string>>({}),
    commands: shallowRef<readonly AgentChatSlashCommand[]>([]),
    usage: shallowRef<AgentChatUsage | null>(null),
    permissionPolicy: ref<AgentChatPermissionPolicy>(loadSavedPolicy()),
    messages: ref<ChatTurnMessage[]>([]),
    permissions: ref<AgentChatPermissionRequest[]>([]),
    attachments: ref<EditorAgentAttachment[]>([]),
    includeContext: ref(true),
    mcpStatus: ref<AgentChatMcpStatus | null>(null),
    enablingMcp: ref(false),
    mockups: shallowRef<readonly EditorDesignMockupSummary[]>([])
  }
}

export async function persistConversationOp(ctx: ChatCtx): Promise<void> {
  const adapter = ctx.getAdapter()
  const projectId = ctx.s.conversationProjectId.value || adapter.projectId()
  if (!projectId || ctx.s.messages.value.length === 0) return
  const record = toConversationRecord({
    id: ctx.s.conversationId.value,
    projectId,
    domain: adapter.domain,
    agentId: ctx.s.selectedAgentId.value,
    acpSessionId: ctx.s.acpSessionId.value,
    permissionPolicy: ctx.s.permissionPolicy.value,
    configValues: ctx.s.savedConfigValues.value,
    createdAt: ctx.s.conversationCreatedAt.value,
    messages: ctx.s.messages.value,
    fallbackTitle: ctx.fallbackTitle()
  })
  const summary = await agentChatApi.historySave(record)
  if (summary.kind === 'ok' && projectId === adapter.projectId()) {
    const rest = ctx.s.history.value.filter((h) => h.id !== summary.value.id)
    ctx.s.history.value = [summary.value, ...rest]
  }
}

export async function refreshHistoryOp(ctx: ChatCtx): Promise<void> {
  const projectId = ctx.getAdapter().projectId()
  if (!projectId) return
  const histRes = await agentChatApi.historyList(projectId, { chatId: ctx.getChatId() })
  if (histRes.kind === 'ok' && ctx.getAdapter().projectId() === projectId) {
    ctx.s.history.value = histRes.value
  }
}

function syncPolicyWithNativeMode(ctx: ChatCtx, options: readonly AgentChatConfigOption[]): void {
  if (hasNativeModeOption(options) && ctx.s.permissionPolicy.value === 'auto_safe') {
    ctx.s.permissionPolicy.value = 'ask'
    void agentChatApi.setPolicy(ctx.getChatId(), 'ask')
  }
}

export async function setConfigOptionOp(
  ctx: ChatCtx,
  configId: string,
  value: string
): Promise<void> {
  ctx.s.savedConfigValues.value = { ...ctx.s.savedConfigValues.value, [configId]: value }
  const res = await ctx.run(() => agentChatApi.setConfig(ctx.getChatId(), configId, value))
  if (res) ctx.s.configOptions.value = res
  void persistConversationOp(ctx)
}

function restoreSavedConfigOptions(ctx: ChatCtx, options: readonly AgentChatConfigOption[]): void {
  syncPolicyWithNativeMode(ctx, options)
  for (const opt of options) {
    const desired = ctx.s.savedConfigValues.value[opt.id]
    if (desired && desired !== opt.currentValue && opt.options.some((o) => o.value === desired)) {
      void setConfigOptionOp(ctx, opt.id, desired)
    }
  }
}

function applyConnectedSession(
  ctx: ChatCtx,
  res: {
    readonly acpSessionId: string
    readonly configOptions: readonly AgentChatConfigOption[]
    readonly commands: readonly AgentChatSlashCommand[]
  }
): void {
  const prevSessionId = ctx.s.acpSessionId.value
  ctx.s.acpSessionId.value = res.acpSessionId
  ctx.s.configOptions.value = res.configOptions
  if (res.commands.length > 0) ctx.s.commands.value = res.commands
  restoreSavedConfigOptions(ctx, res.configOptions)
  if (ctx.s.messages.value.length > 0 && res.acpSessionId !== prevSessionId) {
    void persistConversationOp(ctx)
  }
  if (
    ctx.s.status.value === 'connecting' ||
    ctx.s.status.value === 'disconnected' ||
    ctx.s.status.value === 'error'
  ) {
    ctx.s.status.value = 'ready'
  }
}

export async function connectOp(
  ctx: ChatCtx,
  opts: { readonly silent?: boolean } = {}
): Promise<boolean> {
  const adapter = ctx.getAdapter()
  const projectId = adapter.projectId()
  const agentId = ctx.s.selectedAgentId.value
  if (!projectId || !agentId || ctx.isStreaming.value) return false
  if (!ctx.s.conversationProjectId.value) ctx.s.conversationProjectId.value = projectId
  const seq = ++ctx.connectSeq
  ctx.s.status.value = 'connecting'
  ctx.s.statusMessage.value = null
  const inv = () =>
    agentChatApi.connect({
      chatId: ctx.getChatId(),
      agentId,
      projectId,
      domain: adapter.domain,
      conversationId: ctx.s.conversationId.value,
      resumeSessionId: ctx.s.acpSessionId.value,
      permissionPolicy: ctx.s.permissionPolicy.value
    })
  ctx.pendingConnectOrSend = (ctx.pendingConnectOrSend ?? 0) + 1
  const runConnect = async () => {
    try {
      return opts.silent
        ? await inv().then((r) => (r.kind === 'ok' ? r.value : null))
        : await ctx.run(inv)
    } finally {
      ctx.pendingConnectOrSend = Math.max(0, (ctx.pendingConnectOrSend ?? 1) - 1)
    }
  }
  const res = await runConnect()
  if (seq !== ctx.connectSeq) return false
  if (!res) {
    if (ctx.s.status.value === 'connecting') ctx.s.status.value = 'error'
    return false
  }
  applyConnectedSession(ctx, res)
  return true
}

export async function loadConversationOp(ctx: ChatCtx, id: string): Promise<void> {
  if (ctx.isStreaming.value) return
  const res = await ctx.run(() => agentChatApi.historyGet(id))
  if (!res) return
  ctx.s.conversationId.value = res.id
  ctx.s.conversationProjectId.value = res.projectId
  ctx.s.conversationCreatedAt.value = res.createdAt
  ctx.s.acpSessionId.value = res.acpSessionId
  ctx.s.permissionPolicy.value = res.permissionPolicy
  ctx.s.savedConfigValues.value = { ...res.configValues }
  ctx.s.messages.value = fromSavedMessages(res.messages)
  ctx.s.permissions.value = []
  ctx.s.usage.value = null
  if (res.agentId && ctx.clis.value.some((c) => c.id === res.agentId)) {
    ctx.s.selectedAgentId.value = res.agentId
  }
  await connectOp(ctx, { silent: true })
}

function resetLocalConversationState(ctx: ChatCtx, projectId?: string | null): void {
  ctx.s.conversationId.value = newConvId()
  ctx.s.conversationProjectId.value = projectId ?? ctx.getAdapter().projectId() ?? ''
  ctx.s.conversationCreatedAt.value = Date.now()
  ctx.s.acpSessionId.value = null
  ctx.s.messages.value = []
  ctx.s.permissions.value = []
  ctx.s.attachments.value = []
  ctx.s.usage.value = null
  ctx.s.statusMessage.value = null
}

export async function newConversationOp(ctx: ChatCtx): Promise<void> {
  if (ctx.isStreaming.value) return
  await persistConversationOp(ctx)
  ctx.pendingTurnEvents.clear()
  resetLocalConversationState(ctx)
  // 直接复用热进程通过 session/new 秒级新建会话，不强杀 CLI 子进程
  await connectOp(ctx, { silent: true })
}

async function loadInitialProjectHistory(ctx: ChatCtx, projectId: string): Promise<void> {
  const histRes = await agentChatApi.historyList(projectId, { chatId: ctx.getChatId() })
  if (histRes.kind === 'ok') ctx.s.history.value = histRes.value
  const latest = ctx.s.history.value[0]
  const isEmpty = ctx.s.messages.value.length === 0
  if (latest && !latest.activeInOtherWindow && isEmpty) {
    await loadConversationOp(ctx, latest.id)
    return
  }
  if (latest?.activeInOtherWindow && isEmpty) resetLocalConversationState(ctx, projectId)
  if (ctx.s.selectedAgentId.value) await connectOp(ctx, { silent: true })
}

export async function bootstrapProjectOp(ctx: ChatCtx): Promise<void> {
  const projectId = ctx.getAdapter().projectId()
  if (!projectId || projectId === ctx.initializedProject || ctx.isStreaming.value) return
  const switching = Boolean(ctx.initializedProject)
  ctx.initializedProject = projectId
  if (switching) {
    await persistConversationOp(ctx)
    ctx.pendingTurnEvents.clear()
    resetLocalConversationState(ctx, projectId)
  } else if (!ctx.s.conversationProjectId.value) {
    ctx.s.conversationProjectId.value = projectId
  }
  await loadInitialProjectHistory(ctx, projectId)
}

export async function loadClisOp(ctx: ChatCtx): Promise<void> {
  const res = await ctx.run(() => agentChatApi.listClis())
  if (!res) return
  ctx.s.allClis.value = res
  ctx.s.selectedAgentId.value = pickInitialAgentId(
    ctx.clis.value,
    ctx.s.selectedAgentId.value,
    loadSavedAgentId()
  )
  if (ctx.s.selectedAgentId.value) saveAgentIdPref(ctx.s.selectedAgentId.value)
  await bootstrapProjectOp(ctx)
}

export async function selectAgentOp(ctx: ChatCtx, agentId: string): Promise<void> {
  if (!agentId || agentId === ctx.s.selectedAgentId.value || ctx.isStreaming.value) return
  ctx.s.selectedAgentId.value = agentId
  saveAgentIdPref(agentId)
  ctx.s.acpSessionId.value = null
  ctx.s.configOptions.value = []
  ctx.s.commands.value = []
  ctx.s.usage.value = null
  await connectOp(ctx, { silent: true })
}

/** 回退到指定用户消息并提取原文与附件，同时清理被裁掉轮次涉及的各标签草稿。 */
export async function editUserTurnOp(
  ctx: ChatCtx,
  msgId: string
): Promise<{
  readonly text: string
  readonly attachments: readonly EditorAgentAttachment[]
} | null> {
  if (ctx.isStreaming.value) return null
  const idx = ctx.s.messages.value.findIndex((m) => m.id === msgId && m.role === 'user')
  const target = idx >= 0 ? ctx.s.messages.value[idx] : undefined
  if (!target) return null
  const dropped = ctx.s.messages.value.slice(idx)
  ctx.s.messages.value = ctx.s.messages.value.slice(0, idx)
  ctx.s.acpSessionId.value = null
  ctx.s.permissions.value = []
  ctx.s.statusMessage.value = null
  ctx.pendingTurnEvents.clear()
  const draftTabIds = new Set<string | undefined>()
  for (const m of dropped) {
    if (m.draftPending) draftTabIds.add(m.tabId ?? undefined)
  }
  const adapter = ctx.getAdapter()
  for (const tid of draftTabIds) {
    await adapter.discardDraft?.(tid)
  }
  void persistConversationOp(ctx)
  return { text: target.text, attachments: [...target.attachments] }
}

/** 处理会话级流事件（状态、配置、命令、用量与权限弹窗）；返回 true 表示事件已被消费。 */
export function applySessionEventOp(ctx: ChatCtx, event: AgentChatStreamEvent): boolean {
  if (event.type === 'status') {
    ctx.s.status.value = event.state
    ctx.s.statusMessage.value = event.message ?? null
    if (event.state === 'disconnected' || event.state === 'error') {
      settleActiveTurnsOnDisconnect(ctx.s.messages.value, event.message)
      void persistConversationOp(ctx)
    }
    return true
  }
  if (event.type === 'session_info') return ((ctx.s.acpSessionId.value = event.acpSessionId), true)
  if (event.type === 'config_options') {
    ctx.s.configOptions.value = event.configOptions
    syncPolicyWithNativeMode(ctx, event.configOptions)
    return true
  }
  if (event.type === 'commands') return ((ctx.s.commands.value = event.commands), true)
  if (event.type === 'usage') return ((ctx.s.usage.value = event.usage), true)
  if (event.type === 'permission_request') {
    ctx.s.permissions.value = [...ctx.s.permissions.value, event.request]
    return true
  }
  if (event.type === 'permission_resolved') {
    ctx.s.permissions.value = ctx.s.permissions.value.filter((p) => p.requestId !== event.requestId)
    return true
  }
  return event.type === 'turn_start'
}
