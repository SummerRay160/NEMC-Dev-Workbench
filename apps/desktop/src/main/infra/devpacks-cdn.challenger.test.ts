/** devpacks-cdn 安全探针：URL 控制字符遍历绕过与 Node fetch redirect cause 识别。 */
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  session: { fromPartition: vi.fn() }
}))

import { createDevPacksCdnClient, isAllowedDevpackCdnUrl, type CdnFetchLike } from './devpacks-cdn'

const md5Hex = (data: string | Buffer): string => createHash('md5').update(data).digest('hex')

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nw-cdn-chal-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('devpacks-cdn 安全边界与重定向回归探针', () => {
  it('拒绝含控制字符或编码斜杠与点段组合的 URL 路径穿越绕过', () => {
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a/b/.\n./secret')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a/b/\t../secret')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a/b/.\r./secret')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a/b/..%2fsecret')).toBe(false)
  })

  it('真实 Node fetch redirect:error 抛出带 cause 的 TypeError 时应立即失败不重试', async () => {
    let hits = 0
    const server = createServer((_req, res) => {
      hits += 1
      res.writeHead(302, { Location: 'https://evil.example.com/payload' })
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0

    try {
      const sleep = vi.fn(async () => undefined)
      const fetchImpl: CdnFetchLike = (_url, init) =>
        fetch(`http://127.0.0.1:${port}/file.bin`, init)
      const client = createDevPacksCdnClient({ fetchImpl, sleep })

      const res = await client.downloadFile({
        url: 'https://g79.gdl.netease.com/pack/file.bin',
        dest: join(dir, 'file.bin'),
        expectedMd5: md5Hex('ok')
      })
      expect(res.kind).toBe('unknown')
      expect(hits).toBe(1)
      expect(sleep).not.toHaveBeenCalled()
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
