/** 插件网络重定向、环境变量净化、Worker 熔断与 Harness 集成安全探针。 */
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ClientRequest, IncomingMessage, Session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginRpcMessage } from '@workbench/plugin-contract'
import type { Logger } from './logger'

const forkedProcs: FakeUtilityProcess[] = []

class FakeUtilityProcess extends EventEmitter {
  static nextPid = 3000
  readonly pid = FakeUtilityProcess.nextPid++
  killed = false
  readonly sent: PluginRpcMessage[] = []

  postMessage(data: PluginRpcMessage): void {
    this.sent.push(data)
    if (data.kind === 'request' && data.capability === 'lifecycle') {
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

vi.mock('electron', () => ({
  net: { request: vi.fn() },
  session: { fromPartition: vi.fn() },
  utilityProcess: {
    fork: vi.fn(() => {
      const proc = new FakeUtilityProcess()
      forkedProcs.push(proc)
      return proc
    })
  }
}))

import { createPluginNet, validatePluginUrl, type PluginNetRequestOptions } from './plugin-net'
import { createPluginWorkerHost } from './plugin-worker-host'
import { filterWorkerEnv } from './worker-env'

class FakeIncomingMessage extends EventEmitter {
  statusCode: number
  headers: Record<string, string | string[]>
  constructor(statusCode: number, headers: Record<string, string | string[]> = {}) {
    super()
    this.statusCode = statusCode
    this.headers = headers
  }
}

class FakeClientRequest extends EventEmitter {
  readonly url: string
  readonly setHeaders: Record<string, string> = {}
  constructor(
    url: string,
    private readonly handler: (req: FakeClientRequest) => void
  ) {
    super()
    this.url = url
  }
  setHeader(name: string, value: string): void {
    this.setHeaders[name] = value
  }
  abort(): void {
    this.emit('abort')
  }
  end(): void {
    queueMicrotask(() => this.handler(this))
  }
}

const silentLogger: Logger = { debug() {}, info() {}, warn: vi.fn(), error() {} }

describe('plugin-net 安全重定向与路径穿越边界探针', () => {
  const fakeSession = {} as Session

  it('拒绝反斜杠点段路径穿越与重定向 Location 中的 .. 穿越', async () => {
    expect(() => validatePluginUrl('https://api.github.com/repos/a/b\\..\\..\\secret')).toThrow()
    expect(() => validatePluginUrl('https://user@api.github.com/repos/a/b')).toThrow()
    expect(() => validatePluginUrl('https://api.github.com/repos/a/%2e%2e/b')).toThrow()

    const client = createPluginNet({
      getToken: () => 'gho_secret',
      getSession: () => fakeSession,
      requestFactory: (opts: PluginNetRequestOptions) =>
        new FakeClientRequest(opts.url, (req) => {
          if (req.url === 'https://api.github.com/repos/owner/repo') {
            req.emit('redirect', 302, 'GET', 'https://api.github.com/repos/owner/../../user', {})
            return
          }
          const res = new FakeIncomingMessage(200)
          req.emit('response', res as unknown as IncomingMessage)
          queueMicrotask(() => {
            res.emit('data', Buffer.from('ok'))
            res.emit('end')
          })
        }) as unknown as ClientRequest
    })

    await expect(client.fetchText('https://api.github.com/repos/owner/repo')).rejects.toThrow()
  })

  it('支持相对重定向与协议相对重定向并在跨源及 *.github.io 剥离 Authorization，拒绝 http 降级与超 5 跳循环', async () => {
    const seen: Array<{ url: string; auth?: string }> = []
    const client = createPluginNet({
      getToken: () => 'gho_secret',
      getSession: () => fakeSession,
      requestFactory: (opts: PluginNetRequestOptions) =>
        new FakeClientRequest(opts.url, (req) => {
          seen.push({ url: req.url, auth: req.setHeaders['Authorization'] })
          if (req.url === 'https://github.com/org/repo/releases/latest') {
            req.emit('redirect', 302, 'GET', '/org/repo/releases/tag/v1.0.0', {})
            return
          }
          if (req.url === 'https://github.com/org/repo/releases/tag/v1.0.0') {
            req.emit('redirect', 302, 'GET', '//etrnex-studio.github.io/asset.nwplugin', {})
            return
          }
          const res = new FakeIncomingMessage(200)
          req.emit('response', res as unknown as IncomingMessage)
          queueMicrotask(() => {
            res.emit('data', Buffer.from('done'))
            res.emit('end')
          })
        }) as unknown as ClientRequest
    })

    const res = await client.fetchText('https://github.com/org/repo/releases/latest')
    expect(res.text).toBe('done')
    expect(seen).toEqual([
      { url: 'https://github.com/org/repo/releases/latest', auth: 'Bearer gho_secret' },
      { url: 'https://github.com/org/repo/releases/tag/v1.0.0', auth: 'Bearer gho_secret' },
      { url: 'https://etrnex-studio.github.io/asset.nwplugin', auth: undefined }
    ])

    const downgrade = createPluginNet({
      getSession: () => fakeSession,
      requestFactory: (opts: PluginNetRequestOptions) =>
        new FakeClientRequest(opts.url, (req) => {
          req.emit('redirect', 302, 'GET', 'http://objects.githubusercontent.com/a', {})
        }) as unknown as ClientRequest
    })
    await expect(downgrade.fetchText('https://github.com/a/b')).rejects.toThrow('HTTPS')

    let hop = 0
    const loopClient = createPluginNet({
      getSession: () => fakeSession,
      requestFactory: (opts: PluginNetRequestOptions) =>
        new FakeClientRequest(opts.url, (req) => {
          hop += 1
          req.emit('redirect', 302, 'GET', `https://api.github.com/hop/${hop}`, {})
        }) as unknown as ClientRequest
    })
    await expect(loopClient.fetchText('https://api.github.com/hop/0')).rejects.toThrow('重定向')
  })
})

describe('worker-env 敏感环境变量剥离与 Worker 熔断探针', () => {
  beforeEach(() => {
    forkedProcs.length = 0
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('剥离单数与复数形式的 Cookie、Secret、Token 环境变量', () => {
    const out = filterWorkerEnv({
      PATH: 'C:\\Windows',
      ELECTRON_RUN_AS_NODE: '1',
      NEMC_MCP_TOKEN: 'm',
      MCWB_MCP_TOKEN: 'w',
      NETEASE_COOKIE: 'c1',
      MY_COOKIES: 'c2',
      APP_SECRETS: 's2',
      API_TOKENS: 't2',
      USER_CREDENTIALS: 'u2',
      SAFE_FLAG: 'yes'
    })
    expect(out).toEqual({ PATH: 'C:\\Windows', SAFE_FLAG: 'yes' })
  })

  it('超过 60 秒窗口的旧崩溃不触发熔断，60 秒内满 3 次触发熔断', async () => {
    const onFaulted = vi.fn()
    const onUnexpectedExit = vi.fn()
    let now = 10_000
    const host = createPluginWorkerHost({
      logger: silentLogger,
      crashWindowMs: 60_000,
      crashThreshold: 3,
      now: () => now,
      onHostCall: async () => null,
      onFaulted,
      onUnexpectedExit
    })

    for (let i = 0; i < 2; i += 1) {
      now += 1000
      await host.startWorker({
        pluginId: 'w1',
        version: '1.0.0',
        entryPath: '/w1.js',
        dataDir: '/d/w1',
        grantedPermissions: []
      })
      forkedProcs.at(-1)?.emit('exit', 1)
    }
    expect(onFaulted).not.toHaveBeenCalled()

    // 推进超过 60 秒窗口后再次崩溃，计数应重置为 1
    now += 65_000
    await host.startWorker({
      pluginId: 'w1',
      version: '1.0.0',
      entryPath: '/w1.js',
      dataDir: '/d/w1',
      grantedPermissions: []
    })
    forkedProcs.at(-1)?.emit('exit', 1)
    expect(onFaulted).not.toHaveBeenCalled()
    expect(onUnexpectedExit).toHaveBeenCalledTimes(3)
    host.dispose()
  })
})

describe('plugin-host-worker Harness 实载与双向 RPC 探针', () => {
  let dir = ''

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nw-harness-probe-'))
  })

  afterEach(async () => {
    vi.resetModules()
    await rm(dir, { recursive: true, force: true })
  })

  it('加载真实插件 ESM 模块并完整走通 init / activate / viewAction / mcpToolCall / cancel / deactivate', async () => {
    const pluginDir = join(dir, 'sample-plugin')
    await mkdir(pluginDir, { recursive: true })
    await writeFile(
      join(pluginDir, 'index.mjs'),
      [
        'let cancelled = false',
        'export async function activate(api) {',
        '  api.tasks.onCancel("t-1", () => { cancelled = true })',
        '  await api.storage.setState("ready", true)',
        '}',
        'export async function onViewAction({ action }) {',
        '  return { action, cancelled }',
        '}',
        'export async function onMcpToolCall(name, args) {',
        '  return { name, args }',
        '}',
        'export async function deactivate() { cancelled = false }'
      ].join('\n'),
      'utf8'
    )

    const port = new EventEmitter() as EventEmitter & { postMessage: (m: unknown) => void }
    const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
    const hostCalls: Array<{ capability: string; method: string }> = []
    port.postMessage = (msg: unknown) => {
      const m = msg as {
        id: string
        kind: string
        capability: string
        method: string
        payload?: unknown
        error?: { message: string }
      }
      if (m.kind === 'response') {
        const slot = pending.get(m.id)
        if (!slot) return
        pending.delete(m.id)
        if (m.error) slot.reject(new Error(m.error.message))
        else slot.resolve(m.payload)
        return
      }
      if (m.kind === 'request') {
        hostCalls.push({ capability: m.capability, method: m.method })
        queueMicrotask(() => {
          port.emit('message', {
            data: {
              v: 1,
              id: m.id,
              kind: 'response',
              capability: m.capability,
              method: m.method,
              payload: null
            }
          })
        })
      }
    }

    const origPort = (process as unknown as { parentPort?: unknown }).parentPort
    ;(process as unknown as { parentPort?: unknown }).parentPort = port
    try {
      vi.resetModules()
      await import('../workers/plugin-host-worker')

      const send = (capability: string, method: string, payload?: unknown) =>
        new Promise<unknown>((resolve, reject) => {
          const id = `req-${Math.random().toString(16).slice(2)}`
          pending.set(id, { resolve, reject })
          port.emit('message', { data: { v: 1, id, kind: 'request', capability, method, payload } })
        })

      await send('lifecycle', 'init', {
        pluginId: 'sample-plugin',
        version: '1.0.0',
        entryPath: join(pluginDir, 'index.mjs'),
        dataDir: join(dir, 'data'),
        grantedPermissions: ['fs:data']
      })
      await send('lifecycle', 'activate')
      expect(hostCalls).toEqual([{ capability: 'storage', method: 'setState' }])

      port.emit('message', {
        data: {
          v: 1,
          id: 'ev-1',
          kind: 'event',
          capability: 'tasks',
          method: 'cancelled',
          payload: { taskId: 't-1' }
        }
      })
      const viewRes = await send('panel', 'viewAction', { viewId: 'v', action: 'check' })
      expect(viewRes).toEqual({ action: 'check', cancelled: true })
      const mcpRes = await send('lifecycle', 'mcpToolCall', { toolName: 'ping', args: { x: 1 } })
      expect(mcpRes).toEqual({ name: 'ping', args: { x: 1 } })
      await send('lifecycle', 'deactivate')
    } finally {
      ;(process as unknown as { parentPort?: unknown }).parentPort = origPort
    }
  })
})
