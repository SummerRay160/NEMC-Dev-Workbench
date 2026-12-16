/** plugin-net 单元测试：HTTPS 强校验、精确主机 Token 注入、302 跨源剥离 Authorization 与 401 降级。 */
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ClientRequest, IncomingMessage, Session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  net: { request: vi.fn() },
  session: { fromPartition: vi.fn() }
}))

import { createPluginNet, validatePluginUrl, type PluginNetRequestOptions } from './plugin-net'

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
  aborted = false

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
    this.aborted = true
    this.emit('abort')
  }

  end(): void {
    queueMicrotask(() => this.handler(this))
  }
}

describe('createPluginNet', () => {
  let dir: string
  const fakeSession = {} as Session

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nw-pnet-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('拒绝非 HTTPS、userinfo 与路径穿越地址', () => {
    expect(() => validatePluginUrl('http://github.com/a/b')).toThrow()
    expect(() => validatePluginUrl('https://user:pass@github.com/a/b')).toThrow()
    expect(() => validatePluginUrl('https://github.com/a/../b')).toThrow()
    expect(() => validatePluginUrl('https://github.com/a/%2e%2e/b')).toThrow()
    expect(validatePluginUrl('https://api.github.com/repos/a/b').hostname).toBe('api.github.com')
  })

  it('仅向 api.github.com / github.com 携带 Token，302 跳转至对象存储或镜像站时剥离 Authorization', async () => {
    const seenHeaders: Array<{ url: string; auth?: string }> = []
    const client = createPluginNet({
      getToken: () => 'gho_secret_token',
      getSession: () => fakeSession,
      requestFactory: (opts: PluginNetRequestOptions) =>
        new FakeClientRequest(opts.url, (req) => {
          seenHeaders.push({ url: req.url, auth: req.setHeaders['Authorization'] })
          if (req.url.startsWith('https://github.com/')) {
            req.emit(
              'redirect',
              302,
              'GET',
              'https://objects.githubusercontent.com/github-production-release-asset/plugin.nwplugin',
              {}
            )
            return
          }
          const res = new FakeIncomingMessage(200, { etag: '"v1"' })
          req.emit('response', res as unknown as IncomingMessage)
          queueMicrotask(() => {
            res.emit('data', Buffer.from('ok-payload'))
            res.emit('end')
          })
        }) as unknown as ClientRequest
    })

    const res = await client.fetchText(
      'https://github.com/etrnex-studio/NEMC-Cinema/releases/latest'
    )
    expect(res.text).toBe('ok-payload')
    expect(seenHeaders).toEqual([
      {
        url: 'https://github.com/etrnex-studio/NEMC-Cinema/releases/latest',
        auth: 'Bearer gho_secret_token'
      },
      {
        url: 'https://objects.githubusercontent.com/github-production-release-asset/plugin.nwplugin',
        auth: undefined
      }
    ])
  })

  it('直连 raw.githubusercontent.com 不携带 Authorization；收到 401 时无感降级匿名重试一次', async () => {
    const seen: Array<{ url: string; auth?: string }> = []
    const client = createPluginNet({
      getToken: () => 'expired_token',
      getSession: () => fakeSession,
      requestFactory: (opts: PluginNetRequestOptions) =>
        new FakeClientRequest(opts.url, (req) => {
          seen.push({ url: req.url, auth: req.setHeaders['Authorization'] })
          if (req.url.startsWith('https://api.github.com/') && req.setHeaders['Authorization']) {
            const unauth = new FakeIncomingMessage(401)
            req.emit('response', unauth as unknown as IncomingMessage)
            queueMicrotask(() => unauth.emit('end'))
            return
          }
          const okRes = new FakeIncomingMessage(200)
          req.emit('response', okRes as unknown as IncomingMessage)
          queueMicrotask(() => {
            okRes.emit('data', Buffer.from('{"ok":true}'))
            okRes.emit('end')
          })
        }) as unknown as ClientRequest
    })

    const rawRes = await client.fetchText(
      'https://raw.githubusercontent.com/a/b/main/registry.json'
    )
    expect(rawRes.text).toBe('{"ok":true}')
    expect(seen[0]?.auth).toBeUndefined()

    seen.length = 0
    const apiRes = await client.fetchText('https://api.github.com/repos/a/b/releases/latest')
    expect(apiRes.text).toBe('{"ok":true}')
    expect(seen).toEqual([
      { url: 'https://api.github.com/repos/a/b/releases/latest', auth: 'Bearer expired_token' },
      { url: 'https://api.github.com/repos/a/b/releases/latest', auth: undefined }
    ])
  })

  it('downloadFile 校验 SHA256 并原子落盘；校验失败时不留 .part 或目标文件', async () => {
    const payload = Buffer.from('plugin-zip-bytes')
    const digest = createHash('sha256').update(payload).digest('hex')
    const client = createPluginNet({
      getSession: () => fakeSession,
      requestFactory: (opts: PluginNetRequestOptions) =>
        new FakeClientRequest(opts.url, (req) => {
          const res = new FakeIncomingMessage(200, { 'content-length': String(payload.length) })
          req.emit('response', res as unknown as IncomingMessage)
          queueMicrotask(() => {
            res.emit('data', payload)
            res.emit('end')
          })
        }) as unknown as ClientRequest
    })

    const okDest = join(dir, 'ok.nwplugin')
    const result = await client.downloadFile(
      'https://raw.githubusercontent.com/a/b/ok.nwplugin',
      okDest,
      {
        expectedSha256: digest
      }
    )
    expect(result.sha256).toBe(digest)
    expect(await readFile(okDest)).toEqual(payload)

    const badDest = join(dir, 'bad.nwplugin')
    await expect(
      client.downloadFile('https://raw.githubusercontent.com/a/b/bad.nwplugin', badDest, {
        expectedSha256: '0000'
      })
    ).rejects.toThrow('SHA256')
    await expect(stat(badDest)).rejects.toThrow()
    await expect(stat(`${badDest}.part`)).rejects.toThrow()
  })

  it('响应头到达后若响应体超时或中途被 AbortSignal 取消，均中止流并清理临时文件', async () => {
    const requests: FakeClientRequest[] = []
    const client = createPluginNet({
      getSession: () => fakeSession,
      requestFactory: (opts: PluginNetRequestOptions) => {
        const req = new FakeClientRequest(opts.url, (r) => {
          const res = new FakeIncomingMessage(200, { 'content-length': '1024' })
          r.emit('response', res as unknown as IncomingMessage)
          queueMicrotask(() => {
            res.emit('data', Buffer.from('partial'))
          })
        })
        requests.push(req)
        return req as unknown as ClientRequest
      }
    })

    const timeoutDest = join(dir, 'slow.nwplugin')
    await expect(
      client.downloadFile('https://raw.githubusercontent.com/a/b/slow.nwplugin', timeoutDest, {
        timeoutMs: 40
      })
    ).rejects.toThrow('超时')
    expect(requests.at(-1)?.aborted).toBe(true)
    await expect(stat(`${timeoutDest}.part`)).rejects.toThrow()

    const controller = new AbortController()
    const abortDest = join(dir, 'cancel.nwplugin')
    const pending = client.downloadFile(
      'https://raw.githubusercontent.com/a/b/cancel.nwplugin',
      abortDest,
      { timeoutMs: 5000, signal: controller.signal }
    )
    setTimeout(() => controller.abort(), 20)
    await expect(pending).rejects.toThrow('已取消')
    expect(requests.at(-1)?.aborted).toBe(true)
    await expect(stat(`${abortDest}.part`)).rejects.toThrow()
  })
})
