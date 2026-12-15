/** Agent 历史会话持久化、分域暂存隔离与用户轮次裁切操作。 */
import type { AgentChatDomain } from '../../../../../../shared/dto/agent-chat'
import type { EditorAgentAttachment } from '../adapter'
import { agentChatApi } from './agent-chat-api'
import { toConversationRecord } from './agent-chat-persistence'
import { newConvId } from './agent-chat-state'
import type { ChatCtx, DomainConversationSlot } from './agent-chat-state'

export interface ResetConversationOpts {
  readonly projectId?: string | null
  readonly domain?: AgentChatDomain
  readonly keepAttachments?: boolean
}

export function resetLocalConversationState(ctx: ChatCtx, opts: ResetConversationOpts = {}): void {
  ctx.s.conversationId.value = newConvId()
  ctx.s.conversationProjectId.value = opts.projectId ?? ctx.getAdapter().projectId() ?? ''
  if (ctx.s.conversationDomain) {
    ctx.s.conversationDomain.value = opts.domain ?? ctx.getAdapter().domain
  }
  ctx.s.conversationCreatedAt.value = Date.now()
  ctx.s.acpSessionId.value = null
  ctx.s.messages.value = []
  ctx.s.permissions.value = []
  if (!opts.keepAttachments) ctx.s.attachments.value = []
  ctx.s.usage.value = null
  ctx.s.statusMessage.value = null
}

export async function persistConversationOp(ctx: ChatCtx): Promise<void> {
  const adapter = ctx.getAdapter()
  const projectId = ctx.s.conversationProjectId.value || adapter.projectId()
  if (!projectId || ctx.s.messages.value.length === 0) return
  const domain = ctx.s.conversationDomain?.value ?? adapter.domain
  const record = toConversationRecord({
    id: ctx.s.conversationId.value,
    projectId,
    domain,
    agentId: ctx.s.selectedAgentId.value,
    acpSessionId: ctx.s.acpSessionId.value,
    permissionPolicy: ctx.s.permissionPolicy.value,
    configValues: ctx.s.savedConfigValues.value,
    createdAt: ctx.s.conversationCreatedAt.value,
    messages: ctx.s.messages.value,
    fallbackTitle: ctx.fallbackTitle()
  })
  const summary = await agentChatApi.historySave(record)
  if (summary.kind === 'ok' && projectId === adapter.projectId() && domain === adapter.domain) {
    const rest = ctx.s.history.value.filter((h) => h.id !== summary.value.id)
    ctx.s.history.value = [summary.value, ...rest]
  }
}

export async function refreshHistoryOp(ctx: ChatCtx): Promise<void> {
  const adapter = ctx.getAdapter()
  const projectId = adapter.projectId()
  const domain = adapter.domain
  if (!projectId) return
  const histRes = await agentChatApi.historyList(projectId, {
    domain,
    chatId: ctx.getChatId()
  })
  if (
    histRes.kind === 'ok' &&
    ctx.getAdapter().projectId() === projectId &&
    ctx.getAdapter().domain === domain
  ) {
    ctx.s.history.value = histRes.value
  }
}

function captureDomainSlot(
  ctx: ChatCtx,
  sourceDomain: AgentChatDomain,
  projectId: string
): DomainConversationSlot {
  return {
    conversationId: ctx.s.conversationId.value,
    conversationProjectId: projectId,
    conversationDomain: sourceDomain,
    conversationCreatedAt: ctx.s.conversationCreatedAt.value,
    savedConfigValues: { ...ctx.s.savedConfigValues.value },
    messages: [...ctx.s.messages.value]
  }
}

function applyDomainSlot(
  ctx: ChatCtx,
  slot: DomainConversationSlot,
  nextDomain: AgentChatDomain
): void {
  ctx.s.conversationId.value = slot.conversationId
  ctx.s.conversationProjectId.value = slot.conversationProjectId
  if (ctx.s.conversationDomain) ctx.s.conversationDomain.value = nextDomain
  ctx.s.conversationCreatedAt.value = slot.conversationCreatedAt
  ctx.s.savedConfigValues.value = { ...slot.savedConfigValues }
  ctx.s.messages.value = [...slot.messages]
}

/** 切换编辑域时持久化并隔离原域会话状态，再恢复目标域会话或开启新会话，防止跨域改写 conversation.domain。 */
export function switchDomainConversationOp(
  ctx: ChatCtx,
  nextDomain: AgentChatDomain,
  prevDomain: AgentChatDomain
): void {
  const sourceDomain = ctx.s.conversationDomain?.value ?? prevDomain
  const curPid = ctx.s.conversationProjectId.value || ctx.getAdapter().projectId() || ''
  if (ctx.s.messages.value.length > 0) void persistConversationOp(ctx)
  ctx.domainConversations?.set(sourceDomain, captureDomainSlot(ctx, sourceDomain, curPid))
  const targetPid = ctx.getAdapter().projectId() ?? curPid
  const restored = ctx.domainConversations?.get(nextDomain)
  if (restored && (!targetPid || restored.conversationProjectId === targetPid)) {
    applyDomainSlot(ctx, restored, nextDomain)
    return
  }
  resetLocalConversationState(ctx, {
    projectId: targetPid,
    domain: nextDomain,
    keepAttachments: true
  })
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
