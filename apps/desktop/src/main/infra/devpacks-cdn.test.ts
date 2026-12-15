import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  session: { fromPartition: vi.fn() }
}))

import {
  createDevPacksCdnClient,
  DEVPACK_CHANNELS_URL,
  DEVPACK_LATEST_URL,
  DEVPACK_PATCH_MAX_BYTES,
  isAllowedDevpackCdnUrl,
  type CdnFetchLike
} from './devpacks-cdn'
import type { WebApi } from './web-api'

const md5Hex = (data: string | Buffer): string => createHash('md5').update(data).digest('hex')

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nw-devpacks-cdn-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('isAllowedDevpackCdnUrl', () => {
  it('仅放行 g79 与 x19 官方 HTTPS CDN，拒绝越权主机、凭据、端口与路径穿越', () => {
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a/patch.json')).toBe(true)
    expect(isAllowedDevpackCdnUrl('https://x19.gdl.netease.com/b/c%20d.png')).toBe(true)
    expect(isAllowedDevpackCdnUrl('http://g79.gdl.netease.com/a/patch.json')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://evil.example.com/a/patch.json')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com:8443/a/patch.json')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://user@g79.gdl.netease.com/a/patch.json')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a/../secret')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a\\b')).toBe(false)
  })
})

describe('GitHub 通道元数据适配', () => {
  it('发送指定 GitHub API 请求头与 If-None-Match，并正确处理 304 与 200', async () => {
    const api = vi.fn<WebApi>(async (url, req) => {
      if (url === DEVPACK_CHANNELS_URL && req?.headers?.['If-None-Match'] === '"etag-1"') {
        return { status: 304, text: '', headers: { etag: '"etag-1"' } as Record<string, string> }
      }
      if (url === DEVPACK_CHANNELS_URL) {
        return {
          status: 200,
          text: '{"schema_version":1}',
          headers: { etag: '"etag-2"' } as Record<string, string>
        }
      }
      if (url === DEVPACK_LATEST_URL) {
        return { status: 200, text: '{"entities":{}}', headers: {} as Record<string, string> }
      }
      return { status: 404, text: '', headers: {} as Record<string, string> }
    })

    const client = createDevPacksCdnClient({ api })

    const r304 = await client.fetchChannels('"etag-1"')
    expect(r304).toEqual({ kind: 'ok', value: { status: 304, etag: '"etag-1"' } })
    expect(api).toHaveBeenCalledWith(DEVPACK_CHANNELS_URL, {
      headers: {
        Accept: 'application/vnd.github.raw+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'If-None-Match': '"etag-1"'
      }
    })

    const r200 = await client.fetchChannels()
    expect(r200).toEqual({
      kind: 'ok',
      value: { status: 200, text: '{"schema_version":1}', etag: '"etag-2"' }
    })

    const latest = await client.fetchLatest()
    expect(latest).toEqual({
      kind: 'ok',
      value: { text: '{"entities":{}}', etag: null }
    })
  })

  it('网络异常或非预期状态码转为 Result 失败', async () => {
    const api = vi.fn<WebApi>(async () => {
      throw new Error('network down')
    })
    const client = createDevPacksCdnClient({ api })
    const res = await client.fetchChannels()
    expect(res.kind).toBe('unknown')
    if (res.kind !== 'ok') expect(res.code).toBe('devpack_channels_unavailable')
  })
})

describe('fetchPatch 与 downloadFile', () => {
  it('fetchPatch 强制无 Cookie、拒绝重定向并校验真实字节 MD5（忽略 ETag）', async () => {
    const text = JSON.stringify({ dirs: ['data'], md5: { 'data/a.txt': md5Hex('hello') } })
    const expectedMd5 = md5Hex(text)
    const fetchImpl = vi.fn<CdnFetchLike>(async (_url, init) => {
      expect(init.credentials).toBe('omit')
      expect(init.redirect).toBe('error')
      return new Response(text, {
        status: 200,
        headers: { etag: '"00000000000000000000000000000000"' }
      })
    })
    const client = createDevPacksCdnClient({ fetchImpl })

    const okRes = await client.fetchPatch({
      url: 'https://g79.gdl.netease.com/v1/patch.json',
      expectedMd5
    })
    expect(okRes).toEqual({ kind: 'ok', value: { text, bytes: Buffer.byteLength(text) } })

    const badMd5 = await client.fetchPatch({
      url: 'https://g79.gdl.netease.com/v1/patch.json',
      expectedMd5: 'ffffffffffffffffffffffffffffffff'
    })
    expect(badMd5.kind === 'ok' ? '' : badMd5.code).toBe('digest_mismatch')

    const badUrl = await client.fetchPatch({
      url: 'https://evil.example.com/patch.json',
      expectedMd5
    })
    expect(badUrl.kind === 'ok' ? '' : badUrl.code).toBe('url_not_allowed')
  })

  it('fetchPatch 超过 32MB 上限时立即拒绝', async () => {
    const fetchImpl = vi.fn<CdnFetchLike>(
      async () =>
        new Response(null, {
          status: 200,
          headers: { 'content-length': String(DEVPACK_PATCH_MAX_BYTES + 1) }
        })
    )
    const client = createDevPacksCdnClient({ fetchImpl })
    const res = await client.fetchPatch({
      url: 'https://x19.gdl.netease.com/v1/patch.json',
      expectedMd5: '0123456789abcdef0123456789abcdef'
    })
    expect(res.kind === 'ok' ? '' : res.code).toBe('download_too_large')
  })

  it('downloadFile 流式校验真实内容 MD5（不被假 ETag 欺骗）并先写 .part 再改名', async () => {
    const payload = Buffer.from('minecraft binary chunk')
    const expectedMd5 = md5Hex(payload)
    const dest = join(dir, 'sub', 'Minecraft.Windows.exe')

    // 场景 A：ETag 与 expectedMd5 相同但正文被篡改 -> 必须失败
    const spoofedFetch = vi.fn<CdnFetchLike>(
      async () =>
        new Response('tampered-bytes', {
          status: 200,
          headers: { etag: `"${expectedMd5}"` }
        })
    )
    const clientA = createDevPacksCdnClient({ fetchImpl: spoofedFetch })
    const badRes = await clientA.downloadFile({
      url: 'https://x19.gdl.netease.com/file.exe',
      dest,
      expectedMd5,
      partSuffix: 'job1'
    })
    expect(badRes.kind === 'ok' ? '' : badRes.code).toBe('digest_mismatch')
    await expect(stat(dest)).rejects.toThrow()
    await expect(stat(`${dest}.part.job1`)).rejects.toThrow()

    // 场景 B：ETag 不匹配但正文 MD5 正确 -> 必须成功
    const validFetch = vi.fn<CdnFetchLike>(async (_url, init) => {
      expect(init.credentials).toBe('omit')
      expect(init.redirect).toBe('error')
      return new Response(payload, {
        status: 200,
        headers: { etag: '"wrong-oss-etag"', 'content-length': String(payload.length) }
      })
    })
    const clientB = createDevPacksCdnClient({ fetchImpl: validFetch })
    const okRes = await clientB.downloadFile({
      url: 'https://x19.gdl.netease.com/file.exe',
      dest,
      expectedMd5,
      partSuffix: 'job2'
    })
    expect(okRes).toEqual({ kind: 'ok', value: { bytes: payload.length } })
    expect(await readFile(dest)).toEqual(payload)
    await expect(stat(`${dest}.part.job2`)).rejects.toThrow()
  })

  it('downloadFile 对 5xx/429/网络中断退避重试最多 3 次，对 404 与重定向错误不重试', async () => {
    const payload = Buffer.from('retry-ok')
    const expectedMd5 = md5Hex(payload)
    const sleep = vi.fn(async (_ms: number) => undefined)

    let attempt = 0
    const retryFetch = vi.fn<CdnFetchLike>(async () => {
      attempt += 1
      if (attempt === 1) return new Response(null, { status: 503 })
      if (attempt === 2) return new Response(null, { status: 429 })
      if (attempt === 3) throw new Error('ECONNRESET')
      return new Response(payload, { status: 200 })
    })
    const client = createDevPacksCdnClient({ fetchImpl: retryFetch, sleep })
    const res = await client.downloadFile({
      url: 'https://g79.gdl.netease.com/a.bin',
      dest: join(dir, 'a.bin'),
      expectedMd5
    })
    expect(res.kind).toBe('ok')
    expect(retryFetch).toHaveBeenCalledTimes(4)
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([500, 1500, 3500])

    // 404 不重试
    const notFoundFetch = vi.fn<CdnFetchLike>(async () => new Response(null, { status: 404 }))
    const client404 = createDevPacksCdnClient({ fetchImpl: notFoundFetch, sleep })
    const r404 = await client404.downloadFile({
      url: 'https://g79.gdl.netease.com/missing.bin',
      dest: join(dir, 'missing.bin'),
      expectedMd5
    })
    expect(r404.kind === 'ok' ? '' : r404.code).toBe('download_http')
    expect(notFoundFetch).toHaveBeenCalledTimes(1)

    // 重定向错误不重试
    const redirectFetch = vi.fn<CdnFetchLike>(async () => {
      throw new TypeError('Failed to fetch: redirect mode is set to error')
    })
    const clientRedir = createDevPacksCdnClient({ fetchImpl: redirectFetch, sleep })
    const rRedir = await clientRedir.downloadFile({
      url: 'https://g79.gdl.netease.com/redir.bin',
      dest: join(dir, 'redir.bin'),
      expectedMd5
    })
    expect(rRedir.kind).toBe('unknown')
    expect(redirectFetch).toHaveBeenCalledTimes(1)
  })
})
