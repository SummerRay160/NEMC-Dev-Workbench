/** 插件宿主机 RPC 与进程清理辅助（仅供 plugin-worker-host.ts 内部使用）。 */
import { randomUUID } from 'node:crypto'
import type { UtilityProcess } from 'electron'
import {
  PLUGIN_RPC_VERSION,
  type PluginRpcCapability,
  type PluginRpcError,
  type PluginRpcEvent,
  type PluginRpcRequest,
  type PluginRpcResponse
} from '@workbench/plugin-contract'

interface PendingRpc {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

export interface WorkerEntry {
  readonly pluginId: string
  readonly proc: UtilityProcess
  readonly pending: Map<string, PendingRpc>
  lastActiveAt: number
  idleTimer: ReturnType<typeof setTimeout> | null
  stopping: boolean
  stopPromise: Promise<void> | null
}

const MAX_PENDING_PER_WORKER = 64

export const makeRpcError = (errCode: string, message: string): PluginRpcError => ({
  code: errCode,
  message
})

export function makeRpcResponse(
  msg: PluginRpcRequest,
  outcome: { readonly payload?: unknown; readonly error?: PluginRpcError }
): PluginRpcResponse {
  return {
    v: PLUGIN_RPC_VERSION,
    id: msg.id,
    kind: 'response',
    capability: msg.capability,
    method: msg.method,
    ...outcome
  }
}

export function safeKillProc(proc: UtilityProcess): void {
  try {
    proc.kill()
  } catch {
    // 进程已退出时忽略终止异常。
  }
}

export function clearEntryTimers(entry: WorkerEntry): void {
  if (entry.idleTimer) clearTimeout(entry.idleTimer)
  entry.idleTimer = null
  for (const call of entry.pending.values()) clearTimeout(call.timer)
}

export function rejectAllPending(entry: WorkerEntry, reason: string): void {
  for (const [id, call] of [...entry.pending.entries()]) {
    clearTimeout(call.timer)
    entry.pending.delete(id)
    call.reject(new Error(reason))
  }
}

export function sendWorkerRpcRequest<T>(
  entry: WorkerEntry,
  req: {
    readonly capability: PluginRpcCapability
    readonly method: string
    readonly payload?: unknown
    readonly timeoutMs: number
    readonly allowWhileStopping?: boolean
  },
  onActivity: () => void
): Promise<T> {
  if (entry.stopping && !req.allowWhileStopping) {
    return Promise.reject(new Error('插件工作进程正在关闭'))
  }
  if (entry.pending.size >= MAX_PENDING_PER_WORKER) {
    return Promise.reject(new Error('插件 RPC 队列已满'))
  }
  const id = randomUUID()
  const env: PluginRpcRequest = {
    v: PLUGIN_RPC_VERSION,
    id,
    kind: 'request',
    capability: req.capability,
    method: req.method,
    payload: req.payload
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      entry.pending.delete(id)
      reject(new Error(`插件调用超时：${req.capability}.${req.method}`))
    }, req.timeoutMs)
    entry.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
    try {
      entry.proc.postMessage(env)
      onActivity()
    } catch (error) {
      clearTimeout(timer)
      entry.pending.delete(id)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

export function postWorkerEvent(
  entry: WorkerEntry,
  event: {
    readonly capability: PluginRpcCapability
    readonly method: string
    readonly payload?: unknown
  }
): void {
  if (entry.stopping) return
  try {
    entry.proc.postMessage({
      v: PLUGIN_RPC_VERSION,
      id: randomUUID(),
      kind: 'event',
      capability: event.capability,
      method: event.method,
      payload: event.payload
    } satisfies PluginRpcEvent)
  } catch {
    // 管道不可用时忽略事件投递。
  }
}
