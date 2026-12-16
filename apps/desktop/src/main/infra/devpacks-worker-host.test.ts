import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createDevPacksWorkerHost, type WorkerThreadLike } from './devpacks-worker-host'
import type { Logger } from './logger'

class FakeWorker extends EventEmitter implements WorkerThreadLike {
  terminated = false
  throwOnPost: Error | null = null
  readonly sent: Array<{ id: number; kind: string; jobId?: string }> = []

  postMessage(data: unknown): void {
    if (this.throwOnPost) throw this.throwOnPost
    this.sent.push(data as { id: number; kind: string; jobId?: string })
  }

  async terminate(): Promise<number> {
    this.terminated = true
    return 0
  }
}

const silent: Logger = { debug() {}, info() {}, warn: vi.fn(), error() {} }

describe('createDevPacksWorkerHost', () => {
  it('正常分派任务、透传进度事件并在收到结果后完成', async () => {
    const workers: FakeWorker[] = []
    const host = createDevPacksWorkerHost(silent, {
      workerPath: '/mock/devpacks-worker.js',
      createWorker: () => {
        const w = new FakeWorker()
        workers.push(w)
        return w
      }
    })

    const seen: Array<{ done: number; total: number }> = []
    const pending = host.verifyMd5({ jobId: 'v1', dir: 'D:\\pack' }, (p) =>
      seen.push({ done: p.done, total: p.total })
    )
    expect(workers).toHaveLength(1)
    const worker = workers[0]
    const reqId = worker?.sent[0]?.id ?? 0

    worker?.emit('message', {
      id: reqId,
      type: 'progress',
      progress: { path: 'D:\\pack', done: 1, total: 2 }
    })
    worker?.emit('message', {
      id: reqId,
      type: 'progress',
      progress: { path: 'D:\\pack', done: 2, total: 2 }
    })
    worker?.emit('message', {
      id: reqId,
      type: 'result',
      result: {
        foundManifest: true,
        result: { path: 'D:\\pack', total: 2, mismatched: [], missing: [], cancelled: false }
      }
    })

    const res = await pending
    expect(res.foundManifest).toBe(true)
    expect(seen).toEqual([
      { done: 1, total: 2 },
      { done: 2, total: 2 }
    ])

    host.cancelJob('v1')
    expect(worker?.sent[1]).toMatchObject({ kind: 'cancel', jobId: 'v1' })
    host.dispose()
  })

  it('工作线程异常退出后拒绝在途请求并在下次调用时自动重建', async () => {
    const workers: FakeWorker[] = []
    const host = createDevPacksWorkerHost(silent, {
      createWorker: () => {
        const w = new FakeWorker()
        workers.push(w)
        return w
      }
    })

    const p1 = host.scanVersions({ sources: [], cachedEntries: {}, platform: 'win32' })
    const first = workers[0]
    first?.emit('exit', 1)
    await expect(p1).rejects.toThrow('已退出')

    const p2 = host.scanVersions({ sources: [], cachedEntries: {}, platform: 'win32' })
    expect(workers).toHaveLength(2)
    const second = workers[1]
    const id2 = second?.sent[0]?.id ?? 0
    second?.emit('message', {
      id: id2,
      type: 'result',
      result: { versions: [], updatedEntries: {} }
    })
    expect(await p2).toEqual({ versions: [], updatedEntries: {} })
    host.dispose()
  })

  it('队列满、postMessage 异常与 dispose 边界处理正确', async () => {
    const workers: FakeWorker[] = []
    const host = createDevPacksWorkerHost(silent, {
      createWorker: () => {
        const w = new FakeWorker()
        workers.push(w)
        return w
      }
    })

    const inflight: Array<Promise<unknown>> = []
    for (let i = 0; i < 64; i += 1) {
      inflight.push(
        host
          .scanVersions({ sources: [], cachedEntries: {}, platform: 'win32' })
          .catch(() => 'rejected')
      )
    }
    await expect(
      host.scanVersions({ sources: [], cachedEntries: {}, platform: 'win32' })
    ).rejects.toThrow('队列已满')

    host.dispose()
    expect(workers[0]?.terminated).toBe(true)
    await Promise.all(inflight)

    await expect(
      host.scanVersions({ sources: [], cachedEntries: {}, platform: 'win32' })
    ).rejects.toThrow('已关闭')
    expect(workers).toHaveLength(1)

    const host2 = createDevPacksWorkerHost(silent, {
      createWorker: () => {
        const w = new FakeWorker()
        w.throwOnPost = new Error('channel closed')
        return w
      }
    })
    await expect(
      host2.scanVersions({ sources: [], cachedEntries: {}, platform: 'win32' })
    ).rejects.toThrow('channel closed')
    host2.dispose()
  })
})
