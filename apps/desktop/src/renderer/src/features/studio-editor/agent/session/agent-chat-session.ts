/** Agent 对话连接与历史会话切换操作：多窗口历史协同、项目切换隔离与跨标签草稿清理。 */
import { ref, shallowRef } from 'vue'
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
  AgentChatStreamEvent,
  AgentChatUsage
} from '../../../../../../shared/dto/agent-chat'
import type { EditorDesignMockupSummary } from '../../../../../../shared/dto/studio-editor'
import { agentChatApi } from './agent-chat-api'
import { persistConversationOp, resetLocalConversationState } from './agent-chat-history'
import {
  fromSavedMessages,
  loadSavedAgentId,
  loadSavedPolicy,
  saveAgentIdPref
} from './agent-chat-persistence'
import {
  hasNativeModeOption,
  newConvId,
  pickInitialAgentId,
  settleActiveTurnsOnDisconnect,
  type ChatCtx,
  type ChatRefs,
  type ChatTurnMessage
} from './agent-chat-state'
import type { EditorAgentAttachment } from '../adapter'

export type { ChatCtx, ChatRefs } from './agent-chat-state'
export {
  editUserTurnOp,
  persistConversationOp,
  refreshHistoryOp,
  switchDomainConversationOp
} from './agent-chat-history'

export function createChatRefs(): ChatRefs {
  return {
    allClis: shallowRef<readonly AgentChatCliOption[]>([]),
    selectedAgentId: ref(''),
    status: ref<AgentChatConnectionState>('disconnected'),
    statusMessage: ref<string | null>(null),
    conversationId: ref(newConvId()),
    conversationProjectId: ref(''),
    conversationDomain: ref<AgentChatDomain | null>(null),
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

function ensureConversationScope(ctx: ChatCtx, projectId: string, domain: AgentChatDomain): void {
  if (!ctx.s.conversationProjectId.value) ctx.s.conversationProjectId.value = projectId
  if (ctx.s.conversationDomain && !ctx.s.conversationDomain.value) {
    ctx.s.conversationDomain.value = domain
  }
}

async function runConnectRpc(
  ctx: ChatCtx,
  opts: {
    readonly silent?: boolean
    readonly agentId: string
    readonly projectId: string
    readonly domain: AgentChatDomain
  }
) {
  const inv = () =>
    agentChatApi.connect({
      chatId: ctx.getChatId(),
      agentId: opts.agentId,
      projectId: opts.projectId,
      domain: opts.domain,
      conversationId: ctx.s.conversationId.value,
      resumeSessionId: ctx.s.acpSessionId.value,
      permissionPolicy: ctx.s.permissionPolicy.value
    })
  ctx.pendingConnectOrSend = (ctx.pendingConnectOrSend ?? 0) + 1
  try {
    return opts.silent
      ? await inv().then((r) => (r.kind === 'ok' ? r.value : null))
      : await ctx.run(inv)
  } finally {
    ctx.pendingConnectOrSend = Math.max(0, (ctx.pendingConnectOrSend ?? 1) - 1)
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
  ensureConversationScope(ctx, projectId, adapter.domain)
  const domain = adapter.domain
  const seq = ++ctx.connectSeq
  ctx.s.status.value = 'connecting'
  ctx.s.statusMessage.value = null
  const res = await runConnectRpc(ctx, { silent: opts.silent, agentId, projectId, domain })
  if (seq !== ctx.connectSeq || ctx.getAdapter().domain !== domain) return false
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
  if (ctx.s.conversationDomain) ctx.s.conversationDomain.value = res.domain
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

export async function newConversationOp(ctx: ChatCtx): Promise<void> {
  if (ctx.isStreaming.value) return
  await persistConversationOp(ctx)
  ctx.pendingTurnEvents.clear()
  resetLocalConversationState(ctx)
  // 直接复用热进程通过 session/new 秒级新建会话，不强杀 CLI 子进程
  await connectOp(ctx, { silent: true })
}

async function loadInitialProjectHistory(ctx: ChatCtx, projectId: string): Promise<void> {
  const domain = ctx.getAdapter().domain
  const histRes = await agentChatApi.historyList(projectId, {
    domain,
    chatId: ctx.getChatId()
  })
  if (ctx.getAdapter().projectId() !== projectId || ctx.getAdapter().domain !== domain) return
  if (histRes.kind === 'ok') ctx.s.history.value = histRes.value
  const latest = ctx.s.history.value[0]
  const isEmpty = ctx.s.messages.value.length === 0
  if (latest && !latest.activeInOtherWindow && isEmpty) {
    await loadConversationOp(ctx, latest.id)
    return
  }
  if (latest?.activeInOtherWindow && isEmpty)
    resetLocalConversationState(ctx, { projectId, domain })
  if (ctx.s.selectedAgentId.value) await connectOp(ctx, { silent: true })
}

export async function bootstrapProjectOp(ctx: ChatCtx): Promise<void> {
  const projectId = ctx.getAdapter().projectId()
  if (!projectId || projectId === ctx.initializedProject || ctx.isStreaming.value) return
  const switching = Boolean(ctx.initializedProject)
  ctx.initializedProject = projectId
  if (switching) {
    await persistConversationOp(ctx)
    ctx.domainConversations?.clear()
    ctx.pendingTurnEvents.clear()
    resetLocalConversationState(ctx, { projectId })
  } else {
    ensureConversationScope(ctx, projectId, ctx.getAdapter().domain)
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
