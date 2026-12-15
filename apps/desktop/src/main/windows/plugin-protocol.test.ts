/** plugin-protocol 单元测试：nw-plugin CSP 与防穿越、光栅图标魔数校验与 SVG 拦截、nw-media 206 Range。 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  protocol: { handle: vi.fn() }
}))

import { createPluginProtocols } from './plugin-protocol'

describe('createPluginProtocols', () => {
  let root: string
  let pluginDir: string
  let cacheDir: string
  let mediaFile: string
  let emptyMediaFile: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-pproto-'))
    pluginDir = join(root, 'plugin-a')
    cacheDir = join(root, 'icon-cache')
    await mkdir(join(pluginDir, 'ui'), { recursive: true })
    await mkdir(cacheDir, { recursive: true })
    await writeFile(join(pluginDir, 'ui', 'index.html'), '<h1>hello</h1>', 'utf8')
    await writeFile(
      join(pluginDir, 'icon.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    )
    await writeFile(
      join(pluginDir, 'bad.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      'utf8'
    )
    await writeFile(
      join(cacheDir, 'cached.webp'),
      Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'latin1')
    )
    mediaFile = join(pluginDir, 'sample.bin')
    await writeFile(mediaFile, Buffer.from('0123456789abcdef', 'utf8'))
    emptyMediaFile = join(pluginDir, 'empty.bin')
    await writeFile(emptyMediaFile, Buffer.alloc(0))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('nw-plugin:// 注入严格 CSP 并拒绝未启用插件与目录穿越', async () => {
    const protos = createPluginProtocols()
    protos.setPluginRoots({ 'plugin-a': pluginDir })

    const okRes = await protos.handlePluginRequest(
      new Request('nw-plugin://plugin-a/ui/index.html')
    )
    expect(okRes.status).toBe(200)
    expect(await okRes.text()).toBe('<h1>hello</h1>')
    expect(okRes.headers.get('content-security-policy')).toContain("connect-src 'none'")
    expect(okRes.headers.get('content-security-policy')).toContain('frame-ancestors app://renderer')

    const missing = await protos.handlePluginRequest(
      new Request('nw-plugin://disabled/ui/index.html')
    )
    expect(missing.status).toBe(404)

    const traversal = await protos.handlePluginRequest(
      new Request('nw-plugin://plugin-a/ui/..%5c..%5csecret.txt')
    )
    expect(traversal.status).toBe(403)

    const encodedDot = await protos.handlePluginRequest({
      url: 'nw-plugin://plugin-a/ui/%2e%2e/secret.txt'
    } as Request)
    expect(encodedDot.status).toBe(403)
  })

  it('nw-plugin-icon:// 仅允许光栅魔数并拒绝 SVG', async () => {
    const protos = createPluginProtocols()
    protos.setPluginRoots({ 'plugin-a': pluginDir })
    protos.setIconCacheDir(cacheDir)

    const pkgPng = await protos.handleIconRequest(
      new Request('nw-plugin-icon://pkg/plugin-a/icon.png')
    )
    expect(pkgPng.status).toBe(200)
    expect(pkgPng.headers.get('content-type')).toBe('image/png')

    const cachedWebp = await protos.handleIconRequest(
      new Request('nw-plugin-icon://cache/cached.webp')
    )
    expect(cachedWebp.status).toBe(200)
    expect(cachedWebp.headers.get('content-type')).toBe('image/webp')

    const svgRes = await protos.handleIconRequest(
      new Request('nw-plugin-icon://pkg/plugin-a/bad.svg')
    )
    expect(svgRes.status).toBe(415)

    // 禁用插件仅加入 iconRoots：允许读图标，但 nw-plugin:// 仍拒绝访问
    protos.setPluginRoots({})
    protos.setIconRoots({ 'plugin-disabled': pluginDir })
    const disabledPage = await protos.handlePluginRequest(
      new Request('nw-plugin://plugin-disabled/ui/index.html')
    )
    expect(disabledPage.status).toBe(404)
    const disabledIcon = await protos.handleIconRequest(
      new Request('nw-plugin-icon://pkg/plugin-disabled/icon.png')
    )
    expect(disabledIcon.status).toBe(200)

    // 安装预览临时根目录：注册后可读，清除后返回 404
    protos.setPreviewIconRoot('prev-123', pluginDir)
    const previewIcon = await protos.handleIconRequest(
      new Request('nw-plugin-icon://preview/prev-123/icon.png')
    )
    expect(previewIcon.status).toBe(200)
    protos.setPreviewIconRoot('prev-123', null)
    const clearedPreview = await protos.handleIconRequest(
      new Request('nw-plugin-icon://preview/prev-123/icon.png')
    )
    expect(clearedPreview.status).toBe(404)
  })

  it('nw-media:// 完整支持 RFC 9110 GET/HEAD、206 Range 切片、0 字节文件与 416', async () => {
    const protos = createPluginProtocols()
    const mediaUrl = await protos.registerMediaArtifact({
      pluginId: 'plugin-a',
      viewId: 'panel',
      filePath: mediaFile,
      mimeType: 'video/mp4',
      allowedRoots: [pluginDir]
    })
    const emptyUrl = await protos.registerMediaArtifact({
      pluginId: 'plugin-a',
      filePath: emptyMediaFile,
      mimeType: 'video/mp4',
      allowedRoots: [pluginDir]
    })

    const full = await protos.handleMediaRequest(new Request(mediaUrl))
    expect(full.status).toBe(200)
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    expect(full.headers.get('content-length')).toBe('16')
    expect(await full.text()).toBe('0123456789abcdef')

    const head = await protos.handleMediaRequest(
      new Request(mediaUrl, { method: 'HEAD', headers: { Range: 'bytes=2-5' } })
    )
    expect(head.status).toBe(206)
    expect(head.headers.get('content-range')).toBe('bytes 2-5/16')
    expect(head.headers.get('content-length')).toBe('4')
    expect(await head.text()).toBe('')

    const closed = await protos.handleMediaRequest(
      new Request(mediaUrl, { headers: { Range: 'bytes=2-5' } })
    )
    expect(closed.status).toBe(206)
    expect(await closed.text()).toBe('2345')

    const openEnd = await protos.handleMediaRequest(
      new Request(mediaUrl, { headers: { Range: 'bytes=12-' } })
    )
    expect(openEnd.status).toBe(206)
    expect(openEnd.headers.get('content-range')).toBe('bytes 12-15/16')
    expect(await openEnd.text()).toBe('cdef')

    const suffix = await protos.handleMediaRequest(
      new Request(mediaUrl, { headers: { Range: 'bytes=-3' } })
    )
    expect(suffix.status).toBe(206)
    expect(suffix.headers.get('content-range')).toBe('bytes 13-15/16')
    expect(await suffix.text()).toBe('def')

    const oob = await protos.handleMediaRequest(
      new Request(mediaUrl, { headers: { Range: 'bytes=100-120' } })
    )
    expect(oob.status).toBe(416)
    expect(oob.headers.get('content-range')).toBe('bytes */16')

    const emptyOk = await protos.handleMediaRequest(new Request(emptyUrl))
    expect(emptyOk.status).toBe(200)
    expect(emptyOk.headers.get('content-length')).toBe('0')

    const emptyRange = await protos.handleMediaRequest(
      new Request(emptyUrl, { headers: { Range: 'bytes=0-0' } })
    )
    expect(emptyRange.status).toBe(416)
    expect(emptyRange.headers.get('content-range')).toBe('bytes */0')

    protos.revokeMediaArtifacts({ pluginId: 'plugin-a', viewId: 'panel' })
    const revoked = await protos.handleMediaRequest(new Request(mediaUrl))
    expect(revoked.status).toBe(404)
  })
})
