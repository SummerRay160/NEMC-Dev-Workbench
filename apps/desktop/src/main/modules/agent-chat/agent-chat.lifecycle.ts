/** agent-chat 会话生命周期管理：ACP 连接复用、连接中进程即时清理、断线清理与流式回合派发。 */
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AgentChatDomain,
  AgentChatImageAttachment,
  AgentChatPermissionPolicy,
  AgentChatStreamEvent
} from '../../../shared/dto/agent-chat'
import type { AcpProcessHandle } from '../../infra/acp-process'
import { openAcpSession, type AcpLiveSession } from './agent-chat.acp'
import { runAcpTurn, switchAcpSession } from './agent-chat.acp-turn'
import type { AgentChatHistoryStore } from './agent-chat.history'
import type { createPermissionQueue } from './agent-chat.permissions'
import type { AgentChatDeps } from './agent-chat.ports'
import type { TextRedactor } from './agent-chat.protocol'

export interface ChatRuntime {
  readonly deps: AgentChatDeps
  readonly history: AgentChatHistoryStore
  readonly sessions: Map<string, AcpLiveSession>
  readonly connecting: Map<string, number>
  readonly connectEpoch: Map<string, number>
  nextEpoch: number
  readonly pendingProcs: Map<string, AcpProcessHandle>
  readonly forceCancelTimers: Map<string, ReturnType<typeof setTimeout>>
  readonly policies: Map<string, AgentChatPermissionPolicy>
  readonly activeConversations: Map<string, string>
  disposed: boolean
  readonly perms: ReturnType<typeof createPermissionQueue>
  readonly emit: (event: AgentChatStreamEvent) => void
  readonly redact: TextRedactor
  readonly rememberSecret: (secret: string) => void
}

function bumpConnectEpoch(rt: ChatRuntime, chatId: string): number {
  rt.nextEpoch += 1
  const next = rt.nextEpoch
  rt.connectEpoch.set(chatId, next)
  return next
}

export function killPendingProc(rt: ChatRuntime, chatId: string): void {
  const proc = rt.pendingProcs.get(chatId)
  if (!proc) return
  rt.pendingProcs.delete(chatId)
  proc.kill()
}

export function beginConnecting(rt: ChatRuntime, chatId: string): number {
  const epoch = bumpConnectEpoch(rt, chatId)
  rt.connecting.set(chatId, epoch)
  return epoch
}

export function endConnecting(rt: ChatRuntime, chatId: string, token: number): void {
  if (rt.connecting.get(chatId) === token) rt.connecting.delete(chatId)
}

export function abortConnecting(rt: ChatRuntime, chatId: string): void {
  bumpConnectEpoch(rt, chatId)
  rt.connecting.delete(chatId)
  killPendingProc(rt, chatId)
}

export function clearForceCancelTimer(rt: ChatRuntime, chatId: string): void {
  const timer = rt.forceCancelTimers.get(chatId)
  if (!timer) return
  clearTimeout(timer)
  rt.forceCancelTimers.delete(chatId)
}

export function evictSession(rt: ChatRuntime, chatId: string, live?: AcpLiveSession): void {
  clearForceCancelTimer(rt, chatId)
  const current = rt.sessions.get(chatId)
  if (!current || (live && current !== live)) return
  rt.sessions.delete(chatId)
  rt.perms.cancelByChat(chatId)
  current.close()
}

export function isCancelledConnect(rt: ChatRuntime, chatId: string, epoch: number): boolean {
  return rt.disposed || rt.connectEpoch.get(chatId) !== epoch
}

export function cancelledConnectFailure(): Result<never> {
  return fail('invalid', '会话已重置或关闭，已取消本次连接', { code: 'agent_acp_disconnected' })
}

function failConnect(
  rt: ChatRuntime,
  err: {
    readonly chatId: string
    readonly agentId: string
    readonly message: string
    readonly code: string
  }
): Result<never> {
  if (!rt.disposed) {
    rt.emit({
      type: 'status',
      chatId: err.chatId,
      agentId: err.agentId,
      state: 'error',
      message: err.message
    })
  }
  return fail('invalid', err.message, { code: err.code })
}

interface ConnectSessionInput {
  readonly chatId: string
  readonly agentId: string
  readonly domain: AgentChatDomain
  readonly cwd: string
  readonly resumeSessionId?: string | null
  readonly permissionPolicy: AgentChatPermissionPolicy
  readonly epoch: number
}

async function openAndRegisterSession(
  rt: ChatRuntime,
  input: ConnectSessionInput,
  proc: AcpProcessHandle
): Promise<Result<AcpLiveSession>> {
  rt.pendingProcs.set(input.chatId, proc)
  try {
    const mcp = await rt.deps.mcpConnection(input.domain)
    if (mcp.token) rt.rememberSecret(mcp.token)
    if (isCancelledConnect(rt, input.chatId, input.epoch)) {
      proc.kill()
      return cancelledConnectFailure()
    }
    const live = await openAcpSession({
      chatId: input.chatId,
      agentId: input.agentId,
      domain: input.domain,
      cwd: input.cwd,
      appVersion: rt.deps.appVersion,
      resumeSessionId: input.resumeSessionId,
      permissionPolicy: input.permissionPolicy,
      process: proc,
      mcp,
      emit: rt.emit,
      redact: rt.redact,
      onPermission: (params, policy) => rt.perms.handle(input.chatId, params, policy),
      onDisconnect: (reason) => {
        if (rt.sessions.get(input.chatId) !== live) return
        rt.sessions.delete(input.chatId)
        rt.perms.cancelByChat(input.chatId)
        rt.emit({
          type: 'status',
          chatId: input.chatId,
          agentId: input.agentId,
          state: 'disconnected',
          message: reason
        })
      }
    })
    if (isCancelledConnect(rt, input.chatId, input.epoch)) {
      live.close()
      return cancelledConnectFailure()
    }
    rt.sessions.set(input.chatId, live)
    rt.emit({ type: 'status', chatId: input.chatId, agentId: input.agentId, state: 'ready' })
    return ok(live)
  } catch (error) {
    proc.kill()
    if (isCancelledConnect(rt, input.chatId, input.epoch)) return cancelledConnectFailure()
    const detail = rt.redact(proc.recentStderr().trim())
    const msg = rt.redact(error instanceof Error ? error.message : String(error))
    return failConnect(rt, {
      ...input,
      message: detail ? `${msg}\n${detail}` : msg,
      code: 'agent_acp_connect_failed'
    })
  } finally {
    if (rt.pendingProcs.get(input.chatId) === proc) rt.pendingProcs.delete(input.chatId)
  }
}

function isSameProcess(
  existing: AcpLiveSession | undefined,
  input: {
    readonly agentId: string
    readonly domain: AgentChatDomain
    readonly cwd: string
  }
): existing is AcpLiveSession {
  if (!existing || !existing.alive || existing.connection.signal.aborted || existing.busy) {
    return false
  }
  return (
    existing.agentId === input.agentId &&
    existing.cwd === input.cwd &&
    existing.domain === input.domain
  )
}

type WarmSwitchOutcome =
  | { readonly kind: 'switched'; readonly session: AcpLiveSession }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'fallback' }

async function tryWarmSwitch(
  rt: ChatRuntime,
  existing: AcpLiveSession,
  input: {
    readonly chatId: string
    readonly domain: AgentChatDomain
    readonly resumeSessionId?: string | null
    readonly permissionPolicy: AgentChatPermissionPolicy
    readonly epoch: number
  }
): Promise<WarmSwitchOutcome> {
  const { epoch } = input
  try {
    const mcp = await rt.deps.mcpConnection(input.domain)
    if (mcp.token) rt.rememberSecret(mcp.token)
    if (isCancelledConnect(rt, input.chatId, epoch)) return { kind: 'cancelled' }
    const switched = await switchAcpSession(existing, {
      mcp,
      resumeSessionId: input.resumeSessionId,
      emit: rt.emit
    })
    if (isCancelledConnect(rt, input.chatId, epoch)) return { kind: 'cancelled' }
    switched.permissionPolicy = input.permissionPolicy
    rt.emit({ type: 'status', chatId: input.chatId, agentId: switched.agentId, state: 'ready' })
    return { kind: 'switched', session: switched }
  } catch {
    if (isCancelledConnect(rt, input.chatId, epoch)) return { kind: 'cancelled' }
    return { kind: 'fallback' }
  }
}

async function connectFreshSession(
  rt: ChatRuntime,
  input: ConnectSessionInput
): Promise<Result<AcpLiveSession>> {
  const target = await rt.deps.resolveLaunch(input.agentId)
  if (isCancelledConnect(rt, input.chatId, input.epoch)) return cancelledConnectFailure()
  if (!isOk(target)) {
    return failConnect(rt, {
      ...input,
      message: target.message,
      code: target.code ?? 'agent_acp_not_found'
    })
  }
  const spawned = await rt.deps.spawnAcp({
    command: target.value.command,
    args: target.value.args,
    bridgePackage: target.value.bridgePackage,
    cwd: input.cwd
  })
  if (!isOk(spawned)) {
    if (isCancelledConnect(rt, input.chatId, input.epoch)) return cancelledConnectFailure()
    return failConnect(rt, {
      ...input,
      message: spawned.message,
      code: spawned.code ?? 'agent_acp_not_found'
    })
  }
  if (isCancelledConnect(rt, input.chatId, input.epoch)) {
    spawned.value.kill()
    return cancelledConnectFailure()
  }
  return openAndRegisterSession(rt, input, spawned.value)
}

export async function ensureSession(
  rt: ChatRuntime,
  input: {
    readonly chatId: string
    readonly agentId: string
    readonly domain: AgentChatDomain
    readonly cwd: string
    readonly resumeSessionId?: string | null
    readonly permissionPolicy?: AgentChatPermissionPolicy
    readonly epoch?: number
  }
): Promise<Result<AcpLiveSession>> {
  if (rt.disposed) return cancelledConnectFailure()
  const epoch = input.epoch ?? bumpConnectEpoch(rt, input.chatId)
  const policy = input.permissionPolicy ?? rt.policies.get(input.chatId) ?? 'ask'
  rt.policies.set(input.chatId, policy)
  const existing = rt.sessions.get(input.chatId)
  if (isSameProcess(existing, input)) {
    if (input.resumeSessionId && existing.sessionId === input.resumeSessionId) {
      existing.permissionPolicy = policy
      rt.emit({
        type: 'status',
        chatId: input.chatId,
        agentId: existing.agentId,
        state: 'ready'
      })
      return ok(existing)
    }
    const warm = await tryWarmSwitch(rt, existing, { ...input, permissionPolicy: policy, epoch })
    if (warm.kind === 'switched') return ok(warm.session)
    if (warm.kind === 'cancelled') return cancelledConnectFailure()
  }
  if (isCancelledConnect(rt, input.chatId, epoch)) return cancelledConnectFailure()
  if (existing) evictSession(rt, input.chatId, existing)
  rt.emit({ type: 'status', chatId: input.chatId, agentId: input.agentId, state: 'connecting' })
  return connectFreshSession(rt, { ...input, permissionPolicy: policy, epoch })
}

export function startTurnStream(
  rt: ChatRuntime,
  live: AcpLiveSession,
  turn: {
    readonly turnId: string
    readonly checkpointId: string | null
    readonly prompt: string
    readonly images?: readonly AgentChatImageAttachment[]
  }
): void {
  live.busy = true
  rt.emit({
    type: 'turn_start',
    chatId: live.chatId,
    turnId: turn.turnId,
    checkpointId: turn.checkpointId
  })
  rt.emit({ type: 'status', chatId: live.chatId, agentId: live.agentId, state: 'streaming' })
  void runAcpTurn(live, {
    turnId: turn.turnId,
    prompt: turn.prompt,
    images: turn.images,
    isWaitingPermission: () => rt.perms.hasPending(live.chatId),
    redact: rt.redact
  })
    .then((stopReason) => {
      live.busy = false
      rt.emit({ type: 'turn_done', chatId: live.chatId, turnId: turn.turnId, stopReason })
      rt.emit({ type: 'status', chatId: live.chatId, agentId: live.agentId, state: 'idle' })
    })
    .catch((error: unknown) => {
      live.busy = false
      const msg = rt.redact(error instanceof Error ? error.message : String(error))
      rt.deps.logger.warn('agent-chat', `ACP 对话失败（${live.agentId}）：${msg}`)
      rt.emit({ type: 'error', chatId: live.chatId, turnId: turn.turnId, message: msg })
      const dead =
        !live.alive ||
        live.connection.signal.aborted ||
        msg.includes('长时间无响应') ||
        msg.includes('强制停止')
      if (dead) evictSession(rt, live.chatId, live)
      rt.emit({
        type: 'status',
        chatId: live.chatId,
        agentId: live.agentId,
        state: dead ? 'disconnected' : 'error',
        message: msg
      })
    })
    .finally(() => {
      live.busy = false
    })
}
