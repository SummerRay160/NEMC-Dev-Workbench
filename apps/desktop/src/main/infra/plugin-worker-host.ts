/** Tier 1 插件宿主机 UtilityProcess 池：堆上限约束、双向 JSON-RPC、空闲回收与崩溃熔断。 */
import { join } from 'node:path'
import { utilityProcess } from 'electron'
import {
  isPluginRpcMessage,
  PLUGIN_DEFAULT_MEMORY_MB,
  PLUGIN_MAX_MEMORY_MB,
  PLUGIN_MIN_MEMORY_MB,
  type PluginPermission,
  type PluginRpcCapability,
  type PluginRpcRequest,
  type PluginRpcResponse
} from '@workbench/plugin-contract'
import type { Logger } from './logger'
import {
  clearEntryTimers,
  makeRpcError,
  makeRpcResponse,
  postWorkerEvent,
  rejectAllPending,
  safeKillProc,
  sendWorkerRpcRequest,
  type WorkerEntry
} from './plugin-worker-rpc'
import { filterWorkerEnv } from './worker-env'

interface PluginWorkerStartOptions {
  readonly pluginId: string
  readonly version: string
  readonly entryPath: string
  readonly dataDir: string
  readonly grantedPermissions: readonly PluginPermission[]
  readonly memoryMb?: number
}

interface PluginWorkerCallInput {
  readonly capability: PluginRpcCapability
  readonly method: string
  readonly payload?: unknown
}

interface PluginWorkerCallOptions {
  readonly timeoutMs?: number
}

interface PluginHostCallInput {
  readonly pluginId: string
  readonly capability: PluginRpcCapability
  readonly method: string
  readonly payload: unknown
}

interface PluginWorkerFaultInfo {
  readonly pluginId: string
  readonly reason: string
  readonly crashCount: number
}

export interface PluginWorkerHostDeps {
  readonly logger: Logger
  readonly workerPath?: string
  readonly maxActiveWorkers?: number
  readonly activateTimeoutMs?: number
  readonly deactivateTimeoutMs?: number
  readonly idleTimeoutMs?: number
  readonly crashWindowMs?: number
  readonly crashThreshold?: number
  readonly isIdle?: (pluginId: string) => boolean
  readonly onHostCall: (call: PluginHostCallInput) => Promise<unknown>
  readonly onPluginEvent?: (event: PluginHostCallInput) => void
  readonly onFaulted?: (fault: PluginWorkerFaultInfo) => void
  readonly onIdleShutdown?: (pluginId: string) => void
  readonly onUnexpectedExit?: (pluginId: string, code: number) => void
  readonly now?: () => number
}

export interface PluginWorkerHost {
  startWorker(options: PluginWorkerStartOptions): Promise<{ readonly pid: number | null }>
  stopWorker(pluginId: string): Promise<void>
  callPlugin<T = unknown>(
    pluginId: string,
    call: PluginWorkerCallInput,
    options?: PluginWorkerCallOptions
  ): Promise<T>
  notifyPlugin(pluginId: string, event: PluginWorkerCallInput): void
  touchActivity(pluginId: string): void
  isRunning(pluginId: string): boolean
  workerPid(pluginId: string): number | null
  activePluginIds(): readonly string[]
  activeCount(): number
  resetFault(pluginId: string): void
  killAll(): Promise<void>
  dispose(): void
}

interface PoolConfig {
  readonly workerPath: string
  readonly maxActiveWorkers: number
  readonly activateTimeoutMs: number
  readonly deactivateTimeoutMs: number
  readonly idleTimeoutMs: number
  readonly crashWindowMs: number
  readonly crashThreshold: number
  readonly now: () => number
}

interface PoolState {
  readonly deps: PluginWorkerHostDeps
  readonly cfg: PoolConfig
  readonly workers: Map<string, WorkerEntry>
  readonly crashHistory: Map<string, number[]>
  disposed: boolean
}

const DEFAULT_RPC_TIMEOUT_MS = 30_000

class PluginWorkerPoolBusyError extends Error {
  readonly code = 'plugin_worker_busy' as const

  constructor(message = '插件工作进程池已满且均处于繁忙状态') {
    super(message)
    this.name = 'PluginWorkerPoolBusyError'
  }
}

function clampMemoryMb(value: number | undefined): number {
  const raw = typeof value === 'number' && Number.isFinite(value) ? value : PLUGIN_DEFAULT_MEMORY_MB
  return Math.max(PLUGIN_MIN_MEMORY_MB, Math.min(PLUGIN_MAX_MEMORY_MB, Math.round(raw)))
}

function scheduleIdleCheck(state: PoolState, entry: WorkerEntry): void {
  if (entry.idleTimer) clearTimeout(entry.idleTimer)
  if (state.disposed || entry.stopping || state.cfg.idleTimeoutMs <= 0) return
  entry.idleTimer = setTimeout(() => {
    entry.idleTimer = null
    if (state.disposed || entry.stopping || state.workers.get(entry.pluginId) !== entry) return
    const idleAllowed = state.deps.isIdle ? state.deps.isIdle(entry.pluginId) : true
    if (!idleAllowed || entry.pending.size > 0) return scheduleIdleCheck(state, entry)
    void stopWorkerEntry(state, entry.pluginId).then(() =>
      state.deps.onIdleShutdown?.(entry.pluginId)
    )
  }, state.cfg.idleTimeoutMs)
}

function touchWorkerEntry(state: PoolState, entry: WorkerEntry): void {
  entry.lastActiveAt = state.cfg.now()
  scheduleIdleCheck(state, entry)
}

function handleWorkerResponse(entry: WorkerEntry, msg: PluginRpcResponse): void {
  const pending = entry.pending.get(msg.id)
  if (!pending) return
  clearTimeout(pending.timer)
  entry.pending.delete(msg.id)
  if (msg.error) return pending.reject(new Error(msg.error.message || '插件执行失败'))
  pending.resolve(msg.payload)
}

function handleHostCallRequest(state: PoolState, entry: WorkerEntry, msg: PluginRpcRequest): void {
  void state.deps
    .onHostCall({
      pluginId: entry.pluginId,
      capability: msg.capability,
      method: msg.method,
      payload: msg.payload
    })
    .then(
      (payload) => makeRpcResponse(msg, { payload }),
      (error: unknown) =>
        makeRpcResponse(msg, {
          error: makeRpcError(
            'host_call_failed',
            error instanceof Error ? error.message : String(error)
          )
        })
    )
    .then((response) => {
      if (state.disposed || entry.stopping || state.workers.get(entry.pluginId) !== entry) return
      try {
        entry.proc.postMessage(response)
      } catch {
        // 管道已关闭时忽略回写。
      }
    })
}

function handleWorkerMessage(state: PoolState, entry: WorkerEntry, raw: unknown): void {
  if (!isPluginRpcMessage(raw)) return
  touchWorkerEntry(state, entry)
  if (raw.kind === 'response') return handleWorkerResponse(entry, raw)
  if (raw.kind === 'request') return handleHostCallRequest(state, entry, raw)
  state.deps.onPluginEvent?.({
    pluginId: entry.pluginId,
    capability: raw.capability,
    method: raw.method,
    payload: raw.payload
  })
}

function handleWorkerExit(state: PoolState, entry: WorkerEntry, code: number): void {
  if (entry.idleTimer) clearTimeout(entry.idleTimer)
  entry.idleTimer = null
  if (state.workers.get(entry.pluginId) === entry) state.workers.delete(entry.pluginId)
  rejectAllPending(entry, `插件子进程已退出（code=${code}）`)
  if (entry.stopping || state.disposed) return
  state.deps.logger.warn('plugins', `插件工作进程意外退出：${entry.pluginId}（code=${code}）`)
  const now = state.cfg.now()
  const cutoff = now - state.cfg.crashWindowMs
  const list = (state.crashHistory.get(entry.pluginId) ?? []).filter((t) => t >= cutoff)
  list.push(now)
  state.crashHistory.set(entry.pluginId, list)
  if (list.length >= state.cfg.crashThreshold && state.deps.onFaulted) {
    state.deps.onFaulted({
      pluginId: entry.pluginId,
      reason: `插件进程在 ${Math.round(state.cfg.crashWindowMs / 1000)} 秒内异常退出 ${list.length} 次（最近退出码 ${code}）`,
      crashCount: list.length
    })
    return
  }
  state.deps.onUnexpectedExit?.(entry.pluginId, code)
}

function cleanupEntry(state: PoolState, entry: WorkerEntry, reason: string): void {
  entry.stopping = true
  clearEntryTimers(entry)
  if (state.workers.get(entry.pluginId) === entry) state.workers.delete(entry.pluginId)
  rejectAllPending(entry, reason)
  safeKillProc(entry.proc)
}

async function evictIdleIfNeeded(state: PoolState): Promise<void> {
  if (state.workers.size < state.cfg.maxActiveWorkers) return
  let victim: WorkerEntry | null = null
  for (const entry of state.workers.values()) {
    if (entry.stopping || entry.pending.size > 0) continue
    const idleAllowed = state.deps.isIdle ? state.deps.isIdle(entry.pluginId) : true
    if (idleAllowed && (!victim || entry.lastActiveAt < victim.lastActiveAt)) victim = entry
  }
  if (!victim) throw new PluginWorkerPoolBusyError()
  await stopWorkerEntry(state, victim.pluginId)
  state.deps.onIdleShutdown?.(victim.pluginId)
}

async function stopWorkerEntry(state: PoolState, pluginId: string): Promise<void> {
  const entry = state.workers.get(pluginId)
  if (!entry) return
  if (entry.stopPromise) return entry.stopPromise
  entry.stopping = true
  if (entry.idleTimer) clearTimeout(entry.idleTimer)
  entry.idleTimer = null
  const task = (async () => {
    try {
      await sendWorkerRpcRequest(
        entry,
        {
          capability: 'lifecycle',
          method: 'deactivate',
          timeoutMs: state.cfg.deactivateTimeoutMs,
          allowWhileStopping: true
        },
        () => touchWorkerEntry(state, entry)
      )
    } catch {
      // 优雅停用超时或失败时继续强制清理进程。
    } finally {
      cleanupEntry(state, entry, '插件工作进程已停用')
    }
  })()
  entry.stopPromise = task
  await task
}

async function startPluginEntry(
  state: PoolState,
  options: PluginWorkerStartOptions
): Promise<{ readonly pid: number | null }> {
  if (state.disposed) throw new Error('插件工作进程池已关闭')
  const existing = state.workers.get(options.pluginId)
  if (existing && !existing.stopping) {
    touchWorkerEntry(state, existing)
    return { pid: existing.proc.pid ?? null }
  }
  await evictIdleIfNeeded(state)
  const proc = utilityProcess.fork(state.cfg.workerPath, ['--plugin-harness'], {
    serviceName: `NEMC Plugin Worker (${options.pluginId})`,
    env: filterWorkerEnv(),
    execArgv: [`--js-flags=--max-old-space-size=${clampMemoryMb(options.memoryMb)}`]
  })
  const entry: WorkerEntry = {
    pluginId: options.pluginId,
    proc,
    pending: new Map(),
    lastActiveAt: state.cfg.now(),
    idleTimer: null,
    stopping: false,
    stopPromise: null
  }
  proc.on('message', (data: unknown) => handleWorkerMessage(state, entry, data))
  proc.on('exit', (code) => handleWorkerExit(state, entry, code))
  state.workers.set(options.pluginId, entry)
  try {
    const timeoutMs = state.cfg.activateTimeoutMs
    const touch = () => touchWorkerEntry(state, entry)
    await sendWorkerRpcRequest(
      entry,
      { capability: 'lifecycle', method: 'init', payload: options, timeoutMs },
      touch
    )
    touch()
    return { pid: entry.proc.pid ?? null }
  } catch (error) {
    cleanupEntry(state, entry, '插件初始化失败')
    throw error
  }
}

export function createPluginWorkerHost(deps: PluginWorkerHostDeps): PluginWorkerHost {
  const state: PoolState = {
    deps,
    cfg: {
      workerPath: deps.workerPath ?? join(__dirname, 'plugin-host-worker.js'),
      maxActiveWorkers: Math.max(1, deps.maxActiveWorkers ?? 3),
      activateTimeoutMs: deps.activateTimeoutMs ?? 10_000,
      deactivateTimeoutMs: deps.deactivateTimeoutMs ?? 5_000,
      idleTimeoutMs: deps.idleTimeoutMs ?? 60_000,
      crashWindowMs: deps.crashWindowMs ?? 60_000,
      crashThreshold: deps.crashThreshold ?? 3,
      now: deps.now ?? Date.now
    },
    workers: new Map(),
    crashHistory: new Map(),
    disposed: false
  }
  return {
    startWorker: (options) => startPluginEntry(state, options),
    stopWorker: (pluginId) => stopWorkerEntry(state, pluginId),
    callPlugin: <T = unknown>(
      pluginId: string,
      call: PluginWorkerCallInput,
      options?: PluginWorkerCallOptions
    ) => {
      const entry = state.workers.get(pluginId)
      if (!entry || state.disposed)
        return Promise.reject(new Error(`插件工作进程未运行：${pluginId}`))
      return sendWorkerRpcRequest<T>(
        entry,
        { ...call, timeoutMs: options?.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS },
        () => touchWorkerEntry(state, entry)
      )
    },
    notifyPlugin: (pluginId, event) => {
      const entry = state.workers.get(pluginId)
      if (entry && !state.disposed) postWorkerEvent(entry, event)
    },
    touchActivity: (pluginId) => {
      const entry = state.workers.get(pluginId)
      if (entry) touchWorkerEntry(state, entry)
    },
    isRunning: (pluginId) =>
      Boolean(state.workers.get(pluginId) && !state.workers.get(pluginId)?.stopping),
    workerPid: (pluginId) => state.workers.get(pluginId)?.proc.pid ?? null,
    activePluginIds: () => [...state.workers.keys()],
    activeCount: () => state.workers.size,
    resetFault: (pluginId) => void state.crashHistory.delete(pluginId),
    killAll: () =>
      Promise.all([...state.workers.keys()].map((id) => stopWorkerEntry(state, id))).then(
        () => undefined
      ),
    dispose: () => {
      state.disposed = true
      for (const entry of [...state.workers.values()])
        cleanupEntry(state, entry, '插件工作进程池已关闭')
      state.workers.clear()
    }
  }
}
