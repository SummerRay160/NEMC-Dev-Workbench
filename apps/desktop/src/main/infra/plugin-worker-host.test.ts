/** plugin-worker-host 单元测试：堆上限参数、环境净化、池淘汰、超时与 60 秒熔断。 */
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginRpcMessage } from '@workbench/plugin-contract'
import type { Logger } from './logger'

class FakeUtilityProcess extends EventEmitter {
  static nextPid = 1000
  readonly pid = FakeUtilityProcess.nextPid++
  killed = false
  readonly sent: PluginRpcMessage[] = []
  autoReplyLifecycle = true

  postMessage(data: PluginRpcMessage): void {
    this.sent.push(data)
    if (this.autoReplyLifecycle && data.kind === 'request' && data.capability === 'lifecycle') {
      queueMicrotask(() => {
        this.emit('message', {
          v: 1,
          id: data.id,
          kind: 'response',
          capability: data.capability,
          method: data.method,
          payload: { ok: true }
        })
      })
    }
  }

  kill(): boolean {
    this.killed = true
    return true
  }
}

const forked: Array<{
  proc: FakeUtilityProcess
  args: string[]
  opts: { serviceName?: string; env?: Record<string, string>; execArgv?: string[] }
}> = []

vi.mock('electron', () => ({
  utilityProcess: {
    fork: vi.fn(
      (
        _path: string,
        args: string[],
        opts: { serviceName?: string; env?: Record<string, string>; execArgv?: string[] }
      ) => {
        const proc = new FakeUtilityProcess()
        forked.push({ proc, args, opts })
        return proc
      }
    )
  }
}))

import { createPluginWorkerHost } from './plugin-worker-host'

const silent: Logger = { debug() {}, info() {}, warn: vi.fn(), error() {} }

describe('createPluginWorkerHost', () => {
  const savedEnv = { ...process.env }

  beforeEach(() => {
    forked.length = 0
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key]
    }
    Object.assign(process.env, savedEnv)
  })

  it('以 --js-flags=--max-old-space-size 启动并净化 ELECTRON_* 与令牌环境变量', async () => {
    process.env.ELECTRON_RUN_AS_NODE = '1'
    process.env.NEMC_MCP_TOKEN = 'secret'
    process.env.SAFE_VAR = 'hello'

    const host = createPluginWorkerHost({
      logger: silent,
      onHostCall: async () => null
    })

    await host.startWorker({
      pluginId: 'p1',
      version: '1.0.0',
      entryPath: '/tmp/p1/index.js',
      dataDir: '/tmp/data/p1',
      grantedPermissions: [],
      memoryMb: 512
    })

    expect(forked).toHaveLength(1)
    expect(forked[0]?.args).toEqual(['--plugin-harness'])
    expect(forked[0]?.opts.execArgv).toEqual(['--js-flags=--max-old-space-size=256'])
    expect(forked[0]?.opts.env?.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(forked[0]?.opts.env?.NEMC_MCP_TOKEN).toBeUndefined()
    expect(forked[0]?.opts.env?.SAFE_VAR).toBe('hello')
    const lifecycleMethods = forked[0]?.proc.sent
      .filter((m) => m.kind === 'request' && m.capability === 'lifecycle')
      .map((m) => m.method)
    expect(lifecycleMethods).toEqual(['init'])
    host.dispose()
  })

  it('达到并发上限时淘汰最久空闲的非繁忙 Worker', async () => {
    let now = 1000
    const host = createPluginWorkerHost({
      logger: silent,
      maxActiveWorkers: 2,
      now: () => (now += 100),
      onHostCall: async () => null
    })

    await host.startWorker({
      pluginId: 'a',
      version: '1.0.0',
      entryPath: '/a.js',
      dataDir: '/d/a',
      grantedPermissions: []
    })
    await host.startWorker({
      pluginId: 'b',
      version: '1.0.0',
      entryPath: '/b.js',
      dataDir: '/d/b',
      grantedPermissions: []
    })
    await host.startWorker({
      pluginId: 'c',
      version: '1.0.0',
      entryPath: '/c.js',
      dataDir: '/d/c',
      grantedPermissions: []
    })

    expect(host.isRunning('a')).toBe(false)
    expect(host.isRunning('b')).toBe(true)
    expect(host.isRunning('c')).toBe(true)
    expect(forked[0]?.proc.killed).toBe(true)
    host.dispose()
  })

  it('60 秒内意外退出满 3 次触发熔断回调且不重复触发普通退出回调', async () => {
    const onFaulted = vi.fn()
    const onUnexpectedExit = vi.fn()
    let now = 10_000
    const host = createPluginWorkerHost({
      logger: silent,
      crashWindowMs: 60_000,
      crashThreshold: 3,
      now: () => now,
      onHostCall: async () => null,
      onFaulted,
      onUnexpectedExit
    })

    for (let i = 0; i < 3; i++) {
      now += 1000
      await host.startWorker({
        pluginId: 'crasher',
        version: '1.0.0',
        entryPath: '/c.js',
        dataDir: '/d/c',
        grantedPermissions: []
      })
      forked.at(-1)?.proc.emit('exit', 1)
    }

    expect(onUnexpectedExit).toHaveBeenCalledTimes(2)
    expect(onFaulted).toHaveBeenCalledTimes(1)
    expect(onFaulted.mock.calls[0]?.[0]).toMatchObject({ pluginId: 'crasher', crashCount: 3 })
    host.dispose()
  })

  it('stopWorker 在 kill 前实际投递 lifecycle.deactivate 且拒绝停用期间的新调用', async () => {
    const events: string[] = []
    const host = createPluginWorkerHost({
      logger: silent,
      onHostCall: async () => null
    })

    await host.startWorker({
      pluginId: 'graceful',
      version: '1.0.0',
      entryPath: '/g.js',
      dataDir: '/d/g',
      grantedPermissions: []
    })
    const proc = forked[0]?.proc
    expect(proc).toBeDefined()
    if (!proc) return

    const origPost = proc.postMessage.bind(proc)
    proc.postMessage = (msg: PluginRpcMessage) => {
      if (msg.kind === 'request') events.push(`rpc:${msg.capability}.${msg.method}`)
      origPost(msg)
    }
    const origKill = proc.kill.bind(proc)
    proc.kill = () => {
      events.push('kill')
      return origKill()
    }

    const stopPromise = host.stopWorker('graceful')
    await expect(
      host.callPlugin('graceful', { capability: 'panel', method: 'viewAction' })
    ).rejects.toThrow('正在关闭')
    await stopPromise

    expect(events).toEqual(['rpc:lifecycle.deactivate', 'kill'])
    expect(proc.killed).toBe(true)
    expect(host.isRunning('graceful')).toBe(false)
    host.dispose()
  })

  it('全部工作进程均繁忙时抛出带 plugin_worker_busy 错误码的异常', async () => {
    const host = createPluginWorkerHost({
      logger: silent,
      maxActiveWorkers: 3,
      isIdle: () => false,
      onHostCall: async () => null
    })

    for (const id of ['p1', 'p2', 'p3']) {
      await host.startWorker({
        pluginId: id,
        version: '1.0.0',
        entryPath: `/${id}.js`,
        dataDir: `/d/${id}`,
        grantedPermissions: []
      })
    }

    await expect(
      host.startWorker({
        pluginId: 'p4',
        version: '1.0.0',
        entryPath: '/p4.js',
        dataDir: '/d/p4',
        grantedPermissions: []
      })
    ).rejects.toMatchObject({ code: 'plugin_worker_busy' })
    host.dispose()
  })
})
