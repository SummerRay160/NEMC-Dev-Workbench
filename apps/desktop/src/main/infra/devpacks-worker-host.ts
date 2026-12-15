/** 开发包工作线程宿主：按需拉起 devpacks-worker.js，托管进度推送、任务取消与崩溃自动重建。 */
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { DevPackVerifyProgress } from '../../shared/dto/devpacks'
import type {
  PrepareDownloadInput,
  PrepareDownloadProgress,
  PrepareDownloadResult,
  VerifyMd5Input,
  VerifyMd5Result
} from '../workers/devpacks-worker-core'
import type {
  DevPacksWorkerMessage,
  DevPacksWorkerRequest,
  DirSizeProgress,
  DirSizesInput,
  DirSizesResult,
  ScanVersionsInput,
  ScanVersionsResult
} from '../workers/devpacks-worker'
import type { Logger } from './logger'

export interface DevPacksWorkerHost {
  scanVersions(input: ScanVersionsInput): Promise<ScanVersionsResult>
  dirSizes(
    input: DirSizesInput,
    onProgress?: (progress: DirSizeProgress) => void
  ): Promise<DirSizesResult>
  verifyMd5(
    input: VerifyMd5Input,
    onProgress?: (progress: DevPackVerifyProgress) => void
  ): Promise<VerifyMd5Result>
  prepareDownload(
    input: PrepareDownloadInput,
    onProgress?: (progress: PrepareDownloadProgress) => void
  ): Promise<PrepareDownloadResult>
  cancelJob(jobId: string): void
  dispose(): void
}

export interface WorkerThreadLike {
  postMessage(value: unknown): void
  terminate(): Promise<number>
  on(event: 'message', listener: (value: unknown) => void): this
  on(event: 'error', listener: (err: Error) => void): this
  on(event: 'exit', listener: (code: number) => void): this
}

export interface DevPacksWorkerHostOptions {
  readonly workerPath?: string
  readonly createWorker?: (workerPath: string) => WorkerThreadLike
}

interface PendingCall {
  readonly worker: WorkerThreadLike
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly onProgress?: (progress: unknown) => void
}

interface HostState {
  readonly workerPath: string
  readonly logger: Logger
  readonly createWorker: (workerPath: string) => WorkerThreadLike
  readonly pending: Map<number, PendingCall>
  worker: WorkerThreadLike | null
  disposed: boolean
  nextId: number
}

const MAX_PENDING = 64

function safeTerminate(worker: WorkerThreadLike): void {
  void worker.terminate().catch(() => undefined)
}

function rejectMatching(
  pending: Map<number, PendingCall>,
  pred: (call: PendingCall) => boolean,
  reason: string
): void {
  for (const [id, call] of [...pending.entries()]) {
    if (!pred(call)) continue
    pending.delete(id)
    call.reject(new Error(reason))
  }
}

function handleMessage(
  pending: Map<number, PendingCall>,
  worker: WorkerThreadLike,
  raw: unknown
): void {
  const msg = raw as DevPacksWorkerMessage
  if (typeof msg?.id !== 'number') return
  const call = pending.get(msg.id)
  if (!call || call.worker !== worker) return
  if (msg.type === 'progress') {
    call.onProgress?.(msg.progress)
    return
  }
  pending.delete(msg.id)
  if (msg.type === 'result') call.resolve(msg.result)
  else call.reject(new Error(msg.error || '开发包工作线程执行失败'))
}

function ensureWorker(state: HostState): WorkerThreadLike {
  if (state.worker) return state.worker
  const worker = state.createWorker(state.workerPath)
  worker.on('message', (data) => handleMessage(state.pending, worker, data))
  worker.on('error', (error) => {
    if (state.worker === worker) state.worker = null
    state.logger.warn('devpacks', `开发包工作线程异常：${error.message}`)
    rejectMatching(state.pending, (call) => call.worker === worker, error.message)
  })
  worker.on('exit', (code) => {
    if (state.worker === worker) state.worker = null
    if (code !== 0) state.logger.warn('devpacks', `开发包工作线程已退出（code=${code}）`)
    rejectMatching(
      state.pending,
      (call) => call.worker === worker,
      `开发包工作线程已退出（code=${code}）`
    )
  })
  state.worker = worker
  return worker
}

function sendRequest<T>(
  state: HostState,
  build: (id: number) => DevPacksWorkerRequest,
  onProgress?: (progress: unknown) => void
): Promise<T> {
  if (state.disposed) return Promise.reject(new Error('开发包工作线程已关闭'))
  if (state.pending.size >= MAX_PENDING) {
    return Promise.reject(new Error('开发包工作线程队列已满'))
  }
  return new Promise<T>((resolve, reject) => {
    const worker = ensureWorker(state)
    const id = state.nextId++
    state.pending.set(id, {
      worker,
      resolve: resolve as (v: unknown) => void,
      reject,
      onProgress
    })
    try {
      worker.postMessage(build(id))
    } catch (error) {
      state.pending.delete(id)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

export function createDevPacksWorkerHost(
  logger: Logger,
  options: DevPacksWorkerHostOptions = {}
): DevPacksWorkerHost {
  const state: HostState = {
    workerPath: options.workerPath ?? join(__dirname, 'devpacks-worker.js'),
    logger,
    createWorker: options.createWorker ?? ((path) => new Worker(path)),
    pending: new Map(),
    worker: null,
    disposed: false,
    nextId: 1
  }

  return {
    scanVersions: (input) =>
      sendRequest<ScanVersionsResult>(state, (id) => ({ id, kind: 'scan-versions', input })),

    dirSizes: (input, onProgress) =>
      sendRequest<DirSizesResult>(
        state,
        (id) => ({ id, kind: 'dir-sizes', input }),
        onProgress as ((progress: unknown) => void) | undefined
      ),

    verifyMd5: (input, onProgress) =>
      sendRequest<VerifyMd5Result>(
        state,
        (id) => ({ id, kind: 'verify-md5', input }),
        onProgress as ((progress: unknown) => void) | undefined
      ),

    prepareDownload: (input, onProgress) =>
      sendRequest<PrepareDownloadResult>(
        state,
        (id) => ({ id, kind: 'prepare-download', input }),
        onProgress as ((progress: unknown) => void) | undefined
      ),

    cancelJob(jobId) {
      if (state.disposed || !state.worker) return
      const id = state.nextId++
      try {
        state.worker.postMessage({ id, kind: 'cancel', jobId } satisfies DevPacksWorkerRequest)
      } catch {
        // 线程已退出时忽略取消消息发送异常
      }
    },

    dispose() {
      state.disposed = true
      rejectMatching(state.pending, () => true, '开发包工作线程已关闭')
      if (state.worker) safeTerminate(state.worker)
      state.worker = null
    }
  }
}
