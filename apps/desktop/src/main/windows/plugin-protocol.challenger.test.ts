/** 插件自定义协议与子帧导航安全探针：Range 异常、联接逃逸、SVG 伪装及 iframe 导航拦截。 */
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { openExternal, webFrameMap, beforeRequestHolders } = vi.hoisted(() => ({
  openExternal: vi.fn(async () => undefined),
  webFrameMap: new Map<string, { frameTreeNodeId: number; url: string; parent: unknown }>(),
  beforeRequestHolders: [] as Array<
    (details: Record<string, unknown>, cb: (resp: { cancel?: boolean }) => void) => void
  >
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, on: vi.fn() },
  Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
  protocol: { handle: vi.fn() },
  session: {
    defaultSession: {
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      webRequest: {
        onBeforeRequest: vi.fn((_filter, cb) => {
          beforeRequestHolders.push(cb)
        })
      }
    }
  },
  webFrameMain: {
    fromId: (procId: number, routeId: number) => webFrameMap.get(`${procId}:${routeId}`)
  },
  shell: { openExternal }
}))

import { createPluginProtocols } from './plugin-protocol'
import {
  hardenWebContents,
  installGlobalSecurity,
  registerTrustedPluginOriginCheck
} from './security'

class FakeWebContents extends EventEmitter {
  mainFrame: {
    url: string
    framesInSubtree?: Array<{ frameTreeNodeId: number }>
    executeJavaScript: ReturnType<typeof vi.fn>
  } | null = {
    url: 'app://renderer/index.html',
    framesInSubtree: [],
    executeJavaScript: vi.fn(async () => undefined)
  }

  private destroyed = false
  windowOpenHandler:
    ((details: { url: string; referrer?: { url: string } }) => { action: string }) | null = null

  isDestroyed(): boolean {
    return this.destroyed
  }

  destroy(): void {
    this.destroyed = true
    this.mainFrame = null
    this.emit('destroyed')
  }

  setWindowOpenHandler(
    handler: (details: { url: string; referrer?: { url: string } }) => { action: string }
  ): void {
    this.windowOpenHandler = handler
  }
}

function makeNav(input: { url: string; isMainFrame: boolean; frameUrl: string; parent: unknown }) {
  let prevented = false
  return {
    url: input.url,
    isMainFrame: input.isMainFrame,
    frame: { url: input.frameUrl, parent: input.parent },
    preventDefault: () => {
      prevented = true
    },
    get prevented() {
      return prevented
    }
  }
}

describe('nw-media / nw-plugin / nw-plugin-icon 协议安全与边界探针', () => {
  let root = ''
  let pluginDir = ''
  let outsideDir = ''

  beforeEach(async () => {
    openExternal.mockClear()
    root = await mkdtemp(join(tmpdir(), 'nw-proto-chal-'))
    pluginDir = join(root, 'plugin-a')
    outsideDir = join(root, 'outside')
    await mkdir(join(pluginDir, 'ui'), { recursive: true })
    await mkdir(outsideDir, { recursive: true })
    await writeFile(join(pluginDir, 'ui', 'index.html'), '<h1>ok</h1>', 'utf8')
    await writeFile(join(pluginDir, 'fake.png'), '<svg onload="alert(1)"></svg>', 'utf8')
    await writeFile(join(pluginDir, 'media.bin'), Buffer.from('0123456789abcdef', 'utf8'))
    await writeFile(join(pluginDir, 'empty.bin'), Buffer.alloc(0))
    await writeFile(join(outsideDir, 'secret.txt'), 'SECRET', 'utf8')
    await writeFile(
      join(outsideDir, 'outside.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    )
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('nw-media:// 拦截多段/倒置/空文件 Range，并支持并发流与路径越界拒绝', async () => {
    const protos = createPluginProtocols()
    await expect(
      protos.registerMediaArtifact({
        pluginId: 'plugin-a',
        filePath: join(outsideDir, 'secret.txt'),
        mimeType: 'text/plain',
        allowedRoots: [pluginDir]
      })
    ).rejects.toThrow('越出')

    const url = await protos.registerMediaArtifact({
      pluginId: 'plugin-a',
      viewId: 'v1',
      filePath: join(pluginDir, 'media.bin'),
      mimeType: 'video/mp4',
      allowedRoots: [pluginDir]
    })
    const emptyUrl = await protos.registerMediaArtifact({
      pluginId: 'plugin-a',
      filePath: join(pluginDir, 'empty.bin'),
      mimeType: 'video/mp4',
      allowedRoots: [pluginDir]
    })

    const multi = await protos.handleMediaRequest(
      new Request(url, { headers: { Range: 'bytes=0-1, 4-5' } })
    )
    expect(multi.status).toBe(416)
    expect(multi.headers.get('content-range')).toBe('bytes */16')

    const inverted = await protos.handleMediaRequest(
      new Request(url, { headers: { Range: 'bytes=50-10' } })
    )
    expect(inverted.status).toBe(416)

    const emptyRange = await protos.handleMediaRequest(
      new Request(emptyUrl, { headers: { Range: 'bytes=0-0' } })
    )
    expect(emptyRange.status).toBe(416)
    expect(emptyRange.headers.get('content-range')).toBe('bytes */0')

    const concurrent = await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        protos
          .handleMediaRequest(new Request(url, { headers: { Range: `bytes=${i}-${i}` } }))
          .then(async (r) => ({ status: r.status, body: await r.text() }))
      )
    )
    expect(concurrent.every((r) => r.status === 206)).toBe(true)
    expect(concurrent.map((r) => r.body).join('')).toBe('0123456789abcdef')
  })

  it('nw-plugin:// 与 nw-plugin-icon:// 拒绝联接逃逸与 SVG 伪装 .png 扩展名', async () => {
    const protos = createPluginProtocols()
    protos.setPluginRoots({ 'plugin-a': pluginDir })

    const fakePng = await protos.handleIconRequest(
      new Request('nw-plugin-icon://pkg/plugin-a/fake.png')
    )
    expect(fakePng.status).toBe(415)

    let linked = true
    try {
      await symlink(outsideDir, join(pluginDir, 'escaped'), 'junction')
    } catch {
      linked = false
    }
    if (linked) {
      const symPage = await protos.handlePluginRequest(
        new Request('nw-plugin://plugin-a/escaped/secret.txt')
      )
      expect(symPage.status).toBe(403)
      const symIcon = await protos.handleIconRequest(
        new Request('nw-plugin-icon://pkg/plugin-a/escaped/outside.png')
      )
      expect(symIcon.status).toBe(404)
    }

    const slashEncoded = await protos.handlePluginRequest(
      new Request('nw-plugin://plugin-a/ui/..%2f..%2foutside/secret.txt')
    )
    expect(slashEncoded.status).toBe(403)

    const dotEncoded = await protos.handlePluginRequest(
      new Request('nw-plugin://plugin-a/%2e%2e%2foutside/secret.txt')
    )
    expect(dotEncoded.status).toBe(403)

    const dotNormalized = await protos.handlePluginRequest(
      new Request('nw-plugin://plugin-a/%2e%2e/outside/secret.txt')
    )
    expect([403, 404]).toContain(dotNormalized.status)

    const backslashEncoded = await protos.handlePluginRequest(
      new Request('nw-plugin://plugin-a/ui/%2e%2e%5c%2e%2e%5coutside%5csecret.txt')
    )
    expect(backslashEncoded.status).toBe(403)
  })

  it('nw-media:// 全局上限按 LRU 淘汰并保留热点条目，支持按 viewId 精确撤销与 .tga MIME', async () => {
    const protos = createPluginProtocols({ maxGlobalArtifacts: 16, maxPluginArtifacts: 16 })
    const tgaPath = join(pluginDir, 'tex.tga')
    await writeFile(tgaPath, Buffer.from([0, 0, 2, 0, 0, 0, 0, 0]))
    const tgaUrl = await protos.registerMediaArtifact({
      pluginId: 'plugin-tga',
      viewId: 'view-1',
      filePath: tgaPath,
      mimeType: 'image/x-tga',
      allowedRoots: [pluginDir]
    })
    const tgaOtherViewUrl = await protos.registerMediaArtifact({
      pluginId: 'plugin-tga',
      viewId: 'view-2',
      filePath: tgaPath,
      mimeType: 'image/x-tga',
      allowedRoots: [pluginDir]
    })
    const tgaResp = await protos.handleMediaRequest(new Request(tgaUrl))
    expect(tgaResp.status).toBe(200)
    expect(tgaResp.headers.get('content-type')).toBe('image/x-tga')

    protos.revokeMediaArtifacts({ pluginId: 'plugin-tga', viewId: 'view-1' })
    expect((await protos.handleMediaRequest(new Request(tgaUrl))).status).toBe(404)
    expect((await protos.handleMediaRequest(new Request(tgaOtherViewUrl))).status).toBe(200)
    protos.revokeMediaArtifacts({ pluginId: 'plugin-tga' })

    const registered: string[] = []
    for (let i = 0; i < 16; i++) {
      const f = join(pluginDir, `f-${i}.png`)
      if (i < 6) await writeFile(f, Buffer.from([0x89, 0x50, 0x4e, 0x47, i]))
      const target = i < 6 ? f : join(pluginDir, 'media.bin')
      const u = await protos.registerMediaArtifact({
        pluginId: `p-${i % 5}`,
        viewId: `v-${i}`,
        filePath: target,
        mimeType: 'image/png',
        allowedRoots: [pluginDir]
      })
      registered.push(u)
    }

    const urlAt = (idx: number): string => {
      const u = registered[idx]
      if (!u) throw new Error(`missing url at ${idx}`)
      return u
    }

    // 命中第 0、1 条以刷新 LRU 顺序，随后再写入 4 条触发全局上限淘汰
    expect((await protos.handleMediaRequest(new Request(urlAt(0)))).status).toBe(200)
    expect((await protos.handleMediaRequest(new Request(urlAt(1)))).status).toBe(200)

    for (let j = 0; j < 4; j++) {
      await protos.registerMediaArtifact({
        pluginId: 'p-extra',
        viewId: `extra-${j}`,
        filePath: join(pluginDir, 'media.bin'),
        mimeType: 'image/png',
        allowedRoots: [pluginDir]
      })
    }

    expect((await protos.handleMediaRequest(new Request(urlAt(0)))).status).toBe(200)
    expect((await protos.handleMediaRequest(new Request(urlAt(1)))).status).toBe(200)
    expect((await protos.handleMediaRequest(new Request(urlAt(2)))).status).toBe(404)
    expect((await protos.handleMediaRequest(new Request(urlAt(5)))).status).toBe(404)
  })
})

describe('will-frame-navigate 与 setWindowOpenHandler 插件沙箱隔离探针', () => {
  beforeEach(() => {
    openExternal.mockClear()
  })

  it('拦截跨插件、外链、app://、javascript:、嵌套子帧与带 userinfo/已停用插件导航', () => {
    const wc = new FakeWebContents()
    let trusted = true
    hardenWebContents(wc as never, (u) => u.startsWith('app://renderer/'), {
      isTrustedPluginOrigin: (origin) => trusted && origin === 'nw-plugin://plugin-a'
    })

    const evilTargets = [
      {
        url: 'nw-plugin://plugin-b/index.html',
        frameUrl: 'nw-plugin://plugin-a/index.html',
        parent: wc.mainFrame
      },
      {
        url: 'https://evil.com',
        frameUrl: 'nw-plugin://plugin-a/index.html',
        parent: wc.mainFrame
      },
      {
        url: 'app://renderer/index.html',
        frameUrl: 'nw-plugin://plugin-a/index.html',
        parent: wc.mainFrame
      },
      {
        url: 'javascript:alert(1)',
        frameUrl: 'nw-plugin://plugin-a/index.html',
        parent: wc.mainFrame
      },
      {
        url: 'nw-plugin://plugin-a/index.html',
        frameUrl: 'about:blank',
        parent: { url: 'nw-plugin://plugin-a/index.html' }
      },
      {
        url: 'nw-plugin://plugin-a/nested.html',
        frameUrl: 'nw-plugin://plugin-a/child.html',
        parent: { url: 'nw-plugin://plugin-a/child.html', parent: wc.mainFrame }
      },
      {
        url: 'nw-plugin://user@plugin-a/index.html',
        frameUrl: 'about:blank',
        parent: wc.mainFrame
      },
      {
        url: 'nw-plugin://plugin-a@evil.com/index.html',
        frameUrl: 'about:blank',
        parent: wc.mainFrame
      }
    ]
    for (const c of evilTargets) {
      const ev = makeNav({ ...c, isMainFrame: false })
      wc.emit('will-frame-navigate', ev)
      expect(ev.prevented, `Expected blocked: ${c.url}`).toBe(true)
    }

    // 插件停用或熔断后，同源子帧后续跳转也应被拦截
    trusted = false
    const afterDisable = makeNav({
      url: 'nw-plugin://plugin-a/next.html',
      isMainFrame: false,
      frameUrl: 'nw-plugin://plugin-a/index.html',
      parent: wc.mainFrame
    })
    wc.emit('will-frame-navigate', afterDisable)
    expect(afterDisable.prevented).toBe(true)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('did-fail-load 区分 -3 中止与真实失败恢复，并在销毁时清理恢复状态与跳过脚本', async () => {
    const wc = new FakeWebContents()
    const mainExec = wc.mainFrame?.executeJavaScript
    webFrameMap.clear()
    webFrameMap.set('1:10', {
      frameTreeNodeId: 901,
      url: 'nw-plugin://plugin-a/index.html',
      parent: wc.mainFrame
    })
    hardenWebContents(wc as never, (u) => u.startsWith('app://renderer/'), {
      isTrustedPluginOrigin: (origin) => origin === 'nw-plugin://plugin-a'
    })

    // 未建立受信任前置记录时，失败不触发恢复脚本
    wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://evil.com', false, 1, 10)
    await new Promise((r) => setTimeout(r, 10))
    expect(mainExec).not.toHaveBeenCalled()

    // 记录可信子帧后，-3 中止不触发恢复，真实错误码则恢复前址
    wc.emit('did-frame-navigate', {}, 'nw-plugin://plugin-a/index.html', 200, 'OK', false, 1, 10)
    wc.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'https://evil.com', false, 1, 10)
    await new Promise((r) => setTimeout(r, 10))
    expect(mainExec).not.toHaveBeenCalled()

    wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://evil.com', false, 1, 10)
    await new Promise((r) => setTimeout(r, 10))
    expect(mainExec).toHaveBeenCalledTimes(1)

    // 恢复期间 WebContents 销毁（mainFrame 置空）后，既不执行脚本也不得遗留跨插件恢复状态
    wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://evil.com', false, 1, 10)
    wc.destroy()
    await new Promise((r) => setTimeout(r, 10))
    expect(mainExec).toHaveBeenCalledTimes(1)

    const wc2 = new FakeWebContents()
    hardenWebContents(wc2 as never, (u) => u.startsWith('app://renderer/'), {
      isTrustedPluginOrigin: (origin) =>
        origin === 'nw-plugin://plugin-a' || origin === 'nw-plugin://plugin-b'
    })
    const crossEv = makeNav({
      url: 'nw-plugin://plugin-a/index.html',
      isMainFrame: false,
      frameUrl: 'nw-plugin://plugin-b/index.html',
      parent: wc2.mainFrame
    })
    ;(crossEv.frame as { frameTreeNodeId?: number }).frameTreeNodeId = 901
    wc2.emit('will-frame-navigate', crossEv)
    expect(crossEv.prevented).toBe(true)
  })

  it('webRequest.onBeforeRequest 校验嵌套子帧层级与缺失 frame 的 subFrame 请求', () => {
    beforeRequestHolders.length = 0
    registerTrustedPluginOriginCheck((origin) => origin === 'nw-plugin://plugin-a')
    try {
      installGlobalSecurity()
      const onBeforeRequest = beforeRequestHolders[0]
      expect(onBeforeRequest).toBeTypeOf('function')

      const runCheck = (details: Record<string, unknown>): { cancel?: boolean } => {
        let out: { cancel?: boolean } = {}
        onBeforeRequest?.(details, (resp) => {
          out = resp
        })
        return out
      }

      expect(
        runCheck({
          url: 'nw-plugin://plugin-a/nested.html',
          resourceType: 'subFrame',
          frame: {
            url: 'nw-plugin://plugin-a/child.html',
            parent: { url: 'nw-plugin://plugin-a/mid.html', parent: { url: 'app://renderer/' } }
          }
        }).cancel
      ).toBe(true)

      expect(
        runCheck({
          url: 'nw-plugin://plugin-a/sub.html',
          resourceType: 'subFrame',
          frame: undefined
        }).cancel
      ).toBe(true)
    } finally {
      registerTrustedPluginOriginCheck(null)
    }
  })
})
