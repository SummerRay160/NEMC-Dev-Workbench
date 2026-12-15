/** UtilityProcess 渲染宿主：按需拉起 editor-worker.js，带超时熔断与崩溃自动重启。 */
import { join } from 'node:path'
import { utilityProcess, type UtilityProcess } from 'electron'
import type { RenderSceneOptions, RenderSceneResult } from '@etrnex-studio/jsonui-engine'
import type { Logger } from './logger'
import { filterWorkerEnv } from './worker-env'

export interface EditorWorkerHost {
  renderScene(options: RenderSceneOptions): Promise<RenderSceneResult>
  invalidatePack(packRoot?: string): Promise<void>
  scheduleIdleTerminate?: (delayMs?: number) => void
  dispose(): void
}

interface PendingCall {
  readonly proc: UtilityProcess
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

interface WorkerResponse {
  readonly id?: number
  readonly ok?: boolean
  readonly result?: unknown
  readonly error?: string
}

interface WorkerHostState {
  readonly workerPath: string
  readonly logger: Logger
  readonly pending: Map<number, PendingCall>
  child: UtilityProcess | null
  idleTimer: ReturnType<typeof setTimeout> | null
  disposed: boolean
  nextId: number
}

const REQUEST_TIMEOUT_MS = 12_000
const DEFAULT_IDLE_TERMINATE_MS = 30_000
const MAX_PENDING = 64

function safeKill(proc: UtilityProcess): void {
  try {
    proc.kill()
  } catch {
    // 子进程已退出时忽略终止异常。
  }
}

function rejectMatching(
  pending: Map<number, PendingCall>,
  pred: (call: PendingCall) => boolean,
  reason: string
): void {
  for (const [id, call] of [...pending.entries()]) {
    if (!pred(call)) continue
    clearTimeout(call.timer)
    pending.delete(id)
    call.reject(new Error(reason))
  }
}

function handleWorkerMessage(
  pending: Map<number, PendingCall>,
  proc: UtilityProcess,
  data: unknown
): void {
  const msg = data as WorkerResponse
  if (typeof msg.id !== 'number') return
  const call = pending.get(msg.id)
  if (!call || call.proc !== proc) return
  clearTimeout(call.timer)
  pending.delete(msg.id)
  if (msg.ok) call.resolve(msg.result)
  else call.reject(new Error(msg.error || '渲染引擎执行失败'))
}

function ensureWorkerChild(state: WorkerHostState): UtilityProcess {
  if (state.child) return state.child
  const proc = utilityProcess.fork(state.workerPath, [], {
    serviceName: 'NEMC JSON UI Engine',
    env: filterWorkerEnv(),
    execArgv: ['--max-old-space-size=256']
  })
  proc.on('message', (data: unknown) => handleWorkerMessage(state.pending, proc, data))
  proc.on('exit', (code) => {
    if (state.child === proc) state.child = null
    state.logger.warn('studio-editor', `离线渲染子进程已退出（code=${code}）`)
    rejectMatching(
      state.pending,
      (call) => call.proc === proc,
      '离线渲染子进程意外退出，已准备自动重启'
    )
  })
  state.child = proc
  return proc
}

function handleRequestTimeout(state: WorkerHostState, id: number, proc: UtilityProcess): void {
  const timedOut = state.pending.get(id)
  if (!timedOut || timedOut.proc !== proc) return
  state.pending.delete(id)
  timedOut.reject(new Error('离线渲染请求超时'))
  if (state.child === proc) state.child = null
  state.logger.warn('studio-editor', '离线渲染请求超时，正在终止卡死子进程以备自动重启')
  rejectMatching(
    state.pending,
    (call) => call.proc === proc,
    '离线渲染子进程超时，已终止并等待重启'
  )
  safeKill(proc)
}

function clearIdleTimer(state: WorkerHostState): void {
  if (!state.idleTimer) return
  clearTimeout(state.idleTimer)
  state.idleTimer = null
}

function sendWorkerRequest<T>(
  state: WorkerHostState,
  payload: Record<string, unknown>
): Promise<T> {
  if (state.disposed) return Promise.reject(new Error('编辑器引擎已关闭'))
  if (state.pending.size >= MAX_PENDING) {
    return Promise.reject(new Error('离线渲染队列已满，请稍后重试'))
  }
  clearIdleTimer(state)
  return new Promise<T>((resolve, reject) => {
    const proc = ensureWorkerChild(state)
    const id = state.nextId++
    const timer = setTimeout(() => handleRequestTimeout(state, id, proc), REQUEST_TIMEOUT_MS)
    state.pending.set(id, { proc, resolve: resolve as (v: unknown) => void, reject, timer })
    try {
      proc.postMessage({ id, ...payload })
    } catch (error) {
      clearTimeout(timer)
      state.pending.delete(id)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

export function createEditorWorkerHost(logger: Logger): EditorWorkerHost {
  const state: WorkerHostState = {
    workerPath: join(__dirname, 'editor-worker.js'),
    logger,
    pending: new Map(),
    child: null,
    idleTimer: null,
    disposed: false,
    nextId: 1
  }
  return {
    renderScene: (options) =>
      sendWorkerRequest<RenderSceneResult>(state, { kind: 'render', options }),
    async invalidatePack(packRoot) {
      if (state.disposed || !state.child) return
      await sendWorkerRequest<null>(state, { kind: 'invalidate', packRoot })
    },
    scheduleIdleTerminate(delayMs = DEFAULT_IDLE_TERMINATE_MS) {
      if (state.disposed || !state.child) return
      clearIdleTimer(state)
      state.idleTimer = setTimeout(() => {
        state.idleTimer = null
        if (state.disposed || !state.child || state.pending.size > 0) return
        const proc = state.child
        state.child = null
        safeKill(proc)
      }, delayMs)
    },
    dispose() {
      clearIdleTimer(state)
      state.disposed = true
      rejectMatching(state.pending, () => true, '编辑器引擎已关闭')
      if (state.child) safeKill(state.child)
      state.child = null
    }
  }
}
