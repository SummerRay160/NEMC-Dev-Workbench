/** agent-chat 服务：管理每个编辑窗口的 ACP 会话、并发锁保护、配置项/鉴权策略、自动检查点与跨窗口历史协同。 */
import { randomBytes } from 'node:crypto'
import { fail, isOk, ok, redactSecrets, type Result } from '@workbench/shared'
import type {
  AgentChatCliOption,
  AgentChatConfigOption,
  AgentChatConnectInput,
  AgentChatConnectResult,
  AgentChatConversationRecord,
  AgentChatConversationSummary,
  AgentChatDomain,
  AgentChatMcpStatus,
  AgentChatPermissionPolicy,
  AgentChatSendInput,
  AgentChatSendResult,
  AgentChatStreamEvent
} from '../../../shared/dto/agent-chat'
import { cancelAcpTurn, setAcpConfigOption } from './agent-chat.acp-turn'
import { createAgentChatHistoryStore } from './agent-chat.history'
import {
  abortConnecting,
  beginConnecting,
  cancelledConnectFailure,
  clearForceCancelTimer,
  endConnecting,
  ensureSession,
  evictSession,
  isCancelledConnect,
  killPendingProc,
  startTurnStream,
  type ChatRuntime
} from './agent-chat.lifecycle'
import { createPermissionQueue } from './agent-chat.permissions'
import type { AgentChatDeps } from './agent-chat.ports'
import { toCliOptions } from './agent-chat.protocol'

export interface AgentChatService {
  listClis(): Promise<readonly AgentChatCliOption[]>
  mcpStatus(): AgentChatMcpStatus
  enableMcp(): Promise<AgentChatMcpStatus>
  connect(input: AgentChatConnectInput): Promise<Result<AgentChatConnectResult>>
  send(input: AgentChatSendInput): Promise<Result<AgentChatSendResult>>
  cancel(chatId: string): Promise<Result<null>>
  reset(chatId: string): Promise<Result<null>>
  setConfig(
    chatId: string,
    configId: string,
    value: string
  ): Promise<Result<readonly AgentChatConfigOption[]>>
  setPolicy(chatId: string, policy: AgentChatPermissionPolicy): Result<null>
  answerPermission(requestId: string, optionId: string | null, chatId?: string): Result<null>
  rollback(tabId: string, checkpointId: string): Promise<Result<null>>
  historyList(
    projectId: string,
    domain?: AgentChatDomain,
    callerChatId?: string
  ): Promise<Result<readonly AgentChatConversationSummary[]>>
  historyGet(conversationId: string): Promise<Result<AgentChatConversationRecord | null>>
  historySave(record: AgentChatConversationRecord): Promise<Result<AgentChatConversationSummary>>
  historyDelete(conversationId: string): Promise<Result<null>>
  dispose(): void
}

function composePromptText(input: AgentChatSendInput, includePrior: boolean): string {
  const parts = [
    includePrior ? input.priorContext?.trim() : '',
    input.contextSummary?.trim()
  ].filter(Boolean)
  if (parts.length === 0) return input.prompt
  return `[Workbench Editor Context (${input.domain})]\n${parts.join('\n\n')}\n\n[User Request]\n${input.prompt}`
}

function trackConversation(
  rt: ChatRuntime,
  chatId: string,
  conversationId: string | null | undefined
): void {
  if (conversationId === undefined) return
  if (conversationId) rt.activeConversations.set(chatId, conversationId)
  else rt.activeConversations.delete(chatId)
}

async function listClisOp(deps: AgentChatDeps): Promise<readonly AgentChatCliOption[]> {
  return toCliOptions(await deps.listAgents())
}

async function connectOp(
  rt: ChatRuntime,
  input: AgentChatConnectInput
): Promise<Result<AgentChatConnectResult>> {
  if (rt.disposed) return fail('invalid', '服务已关闭', { code: 'agent_acp_disconnected' })
  if (rt.connecting.has(input.chatId)) {
    return fail('invalid', 'CLI 正在连接中，请稍候', { code: 'agent_chat_connecting' })
  }
  const active = rt.sessions.get(input.chatId)
  if (active?.busy && active.alive) {
    return fail('invalid', '当前对话仍在生成中，请先等待完成或点击停止', {
      code: 'agent_chat_busy'
    })
  }
  const token = beginConnecting(rt, input.chatId)
  trackConversation(rt, input.chatId, input.conversationId)
  try {
    const cwdRes = await rt.deps.projectDirOf(input.projectId)
    if (isCancelledConnect(rt, input.chatId, token)) return cancelledConnectFailure()
    if (!isOk(cwdRes)) return cwdRes
    const sessionRes = await ensureSession(rt, {
      chatId: input.chatId,
      agentId: input.agentId,
      domain: input.domain,
      cwd: cwdRes.value,
      resumeSessionId: input.resumeSessionId,
      permissionPolicy: input.permissionPolicy,
      epoch: token
    })
    if (!isOk(sessionRes)) return sessionRes
    const s = sessionRes.value
    return ok({
      agentId: s.agentId,
      agentName: s.agentName,
      acpSessionId: s.sessionId,
      resumed: s.hasRemoteHistory,
      supportsImage: s.supportsImage,
      supportsLoadSession: s.supportsLoadSession,
      configOptions: s.configOptions,
      commands: s.commands
    })
  } finally {
    endConnecting(rt, input.chatId, token)
  }
}

function checkSendPreconditions(rt: ChatRuntime, chatId: string): Result<never> | null {
  if (rt.disposed) return fail('invalid', '服务已关闭', { code: 'agent_acp_disconnected' })
  if (rt.connecting.has(chatId)) {
    return fail('invalid', 'CLI 正在连接中，请连接完成后再发送消息', {
      code: 'agent_chat_connecting'
    })
  }
  const active = rt.sessions.get(chatId)
  if (active && (!active.alive || active.connection.signal.aborted)) {
    evictSession(rt, chatId, active)
  } else if (active?.busy) {
    return fail('invalid', '当前对话仍在生成中，请先等待完成或点击停止', {
      code: 'agent_chat_busy'
    })
  }
  return null
}

async function sendPromptOp(
  rt: ChatRuntime,
  input: AgentChatSendInput
): Promise<Result<AgentChatSendResult>> {
  const blocked = checkSendPreconditions(rt, input.chatId)
  if (blocked) return blocked
  const token = beginConnecting(rt, input.chatId)
  trackConversation(rt, input.chatId, input.conversationId)
  try {
    const cwdRes = await rt.deps.projectDirOf(input.projectId)
    if (isCancelledConnect(rt, input.chatId, token)) return cancelledConnectFailure()
    if (!isOk(cwdRes)) return cwdRes
    const sessionRes = await ensureSession(rt, {
      chatId: input.chatId,
      agentId: input.agentId,
      domain: input.domain,
      cwd: cwdRes.value,
      resumeSessionId: input.resumeSessionId,
      permissionPolicy: input.permissionPolicy,
      epoch: token
    })
    if (!isOk(sessionRes)) return sessionRes
    const turnId = `turn_${randomBytes(5).toString('hex')}`
    const checkpointId = input.tabId
      ? await rt.deps.createCheckpoint(input.tabId, `Agent ${input.agentId}`)
      : null
    if (isCancelledConnect(rt, input.chatId, token)) return cancelledConnectFailure()
    const live = sessionRes.value
    const includePrior = !live.hasRemoteHistory
    live.hasRemoteHistory = true
    startTurnStream(rt, live, {
      turnId,
      checkpointId,
      prompt: composePromptText(input, includePrior),
      images: input.images
    })
    return ok({ turnId, checkpointId, acpSessionId: live.sessionId })
  } finally {
    endConnecting(rt, input.chatId, token)
  }
}

const FORCE_CANCEL_GRACE_MS = 4_000

async function cancelOp(rt: ChatRuntime, chatId: string): Promise<Result<null>> {
  rt.perms.cancelByChat(chatId)
  const wasConnecting = rt.connecting.has(chatId)
  if (wasConnecting) abortConnecting(rt, chatId)
  const live = rt.sessions.get(chatId)
  if (!live) {
    if (wasConnecting) {
      rt.emit({ type: 'status', chatId, agentId: '', state: 'disconnected' })
    }
    return ok(null)
  }
  if (!live.alive || live.connection.signal.aborted) {
    evictSession(rt, chatId, live)
    rt.emit({ type: 'status', chatId, agentId: live.agentId, state: 'disconnected' })
    return ok(null)
  }
  const pendingTurnId = live.activeTurnId
  await cancelAcpTurn(live)
  if (pendingTurnId && live.busy && !rt.disposed) {
    clearForceCancelTimer(rt, chatId)
    const timer = setTimeout(() => {
      rt.forceCancelTimers.delete(chatId)
      if (rt.disposed || live.activeTurnId !== pendingTurnId || !live.busy) return
      live.abortTurn?.('cancelled')
      evictSession(rt, chatId, live)
    }, FORCE_CANCEL_GRACE_MS)
    rt.forceCancelTimers.set(chatId, timer)
  }
  return ok(null)
}

async function setConfigOp(
  rt: ChatRuntime,
  chatId: string,
  change: { readonly configId: string; readonly value: string }
): Promise<Result<readonly AgentChatConfigOption[]>> {
  const live = rt.sessions.get(chatId)
  if (!live || !live.alive) {
    return fail('invalid', '当前尚未连接到 Agent 会话', { code: 'agent_acp_disconnected' })
  }
  try {
    return ok(await setAcpConfigOption(live, change, rt.emit))
  } catch (err) {
    return fail('invalid', rt.redact(err instanceof Error ? err.message : String(err)), {
      code: 'agent_acp_config_failed'
    })
  }
}

async function historyListOp(
  rt: ChatRuntime,
  query: {
    readonly projectId: string
    readonly domain?: AgentChatDomain
    readonly callerChatId?: string
  }
): Promise<Result<readonly AgentChatConversationSummary[]>> {
  const list = await rt.history.list(query.projectId, query.domain)
  const otherActive = new Set<string>()
  for (const [chatId, convId] of rt.activeConversations) {
    if (chatId !== query.callerChatId) otherActive.add(convId)
  }
  return ok(
    list.map((item) => (otherActive.has(item.id) ? { ...item, activeInOtherWindow: true } : item))
  )
}

function buildSecretRedactor(activeMcpToken?: () => string) {
  const remembered = new Set<string>()
  const rememberSecret = (secret: string) => {
    if (secret.length >= 8) remembered.add(secret)
  }
  const redact = (text: string) => {
    const current = activeMcpToken?.() ?? ''
    if (current.length >= 8) remembered.add(current)
    return redactSecrets(text, [...remembered])
  }
  return { redact, rememberSecret }
}

function createChatRuntime(deps: AgentChatDeps): ChatRuntime {
  const emit = (event: AgentChatStreamEvent) => {
    if (deps.publishToChat) deps.publishToChat(event.chatId, event)
    else deps.publish('agent-chat:event', event)
  }
  const { redact, rememberSecret } = buildSecretRedactor(deps.activeMcpToken)
  return {
    deps,
    history: createAgentChatHistoryStore(deps.historyFile, deps.logger, redact),
    sessions: new Map(),
    connecting: new Map(),
    connectEpoch: new Map(),
    nextEpoch: 0,
    pendingProcs: new Map(),
    forceCancelTimers: new Map(),
    policies: new Map(),
    activeConversations: new Map(),
    disposed: false,
    perms: createPermissionQueue(emit, redact),
    emit,
    redact,
    rememberSecret
  }
}

function resetChatOp(rt: ChatRuntime, chatId: string): Result<null> {
  abortConnecting(rt, chatId)
  rt.connectEpoch.delete(chatId)
  rt.policies.delete(chatId)
  rt.activeConversations.delete(chatId)
  const prevAgent = rt.sessions.get(chatId)?.agentId ?? ''
  evictSession(rt, chatId)
  if (prevAgent) rt.emit({ type: 'status', chatId, agentId: prevAgent, state: 'disconnected' })
  return ok(null)
}

function disposeRuntimeOp(rt: ChatRuntime): void {
  rt.disposed = true
  for (const timer of rt.forceCancelTimers.values()) clearTimeout(timer)
  rt.forceCancelTimers.clear()
  for (const chatId of [...rt.pendingProcs.keys()]) killPendingProc(rt, chatId)
  for (const chatId of [...rt.connecting.keys()]) abortConnecting(rt, chatId)
  rt.connecting.clear()
  rt.connectEpoch.clear()
  rt.policies.clear()
  rt.activeConversations.clear()
  rt.perms.clearAll()
  for (const live of rt.sessions.values()) live.close()
  rt.sessions.clear()
}

export function createAgentChatService(deps: AgentChatDeps): AgentChatService {
  const rt = createChatRuntime(deps)
  return {
    listClis: () => listClisOp(deps),
    mcpStatus: () => deps.mcpStatus(),
    enableMcp: () => deps.enableMcp(),
    connect: (input) => connectOp(rt, input),
    send: (input) => sendPromptOp(rt, input),
    cancel: (chatId) => cancelOp(rt, chatId),
    reset: async (chatId) => resetChatOp(rt, chatId),
    setConfig: (chatId, configId, value) => setConfigOp(rt, chatId, { configId, value }),
    setPolicy(chatId, policy) {
      rt.policies.set(chatId, policy)
      const live = rt.sessions.get(chatId)
      if (live) live.permissionPolicy = policy
      return ok(null)
    },
    answerPermission: (requestId, optionId, chatId) =>
      rt.perms.answer(requestId, optionId, chatId)
        ? ok(null)
        : fail('invalid', '该权限请求已失效或参数无效', { code: 'approval_expired' }),
    async rollback(tabId, checkpointId) {
      const res = await deps.restoreCheckpoint(tabId, checkpointId)
      return isOk(res) ? ok(null) : res
    },
    historyList: (projectId, domain, callerChatId) =>
      historyListOp(rt, { projectId, domain, callerChatId }),
    historyGet: async (conversationId) => ok(await rt.history.get(conversationId)),
    async historySave(record) {
      const saved = await rt.history.save(record)
      deps.publish('agent-chat:history-changed', { projectId: saved.projectId })
      return ok(saved)
    },
    async historyDelete(conversationId) {
      const projectId = await rt.history.remove(conversationId)
      for (const [chatId, convId] of [...rt.activeConversations.entries()]) {
        if (convId === conversationId) rt.activeConversations.delete(chatId)
      }
      if (projectId) deps.publish('agent-chat:history-changed', { projectId })
      return ok(null)
    },
    dispose: () => disposeRuntimeOp(rt)
  }
}
