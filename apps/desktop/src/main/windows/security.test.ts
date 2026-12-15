/** security 单元测试：will-frame-navigate 子帧首次挂载/同源校验与 setWindowOpenHandler 插件拦截。 */
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { openExternal, onBeforeRequest, frameFromId } = vi.hoisted(() => ({
  openExternal: vi.fn(async () => undefined),
  onBeforeRequest: vi.fn(),
  frameFromId: vi.fn()
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, on: vi.fn() },
  Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
  session: {
    defaultSession: {
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      webRequest: { onBeforeRequest }
    }
  },
  shell: { openExternal },
  webFrameMain: { fromId: frameFromId }
}))

import {
  hardenWebContents,
  installGlobalSecurity,
  registerTrustedPluginOriginCheck
} from './security'

class FakeWebContents extends EventEmitter {
  readonly mainFrame = {
    url: 'app://renderer/index.html',
    frameTreeNodeId: 1,
    executeJavaScript: vi.fn(async (_code: string) => undefined)
  }
  windowOpenHandler:
    ((details: { url: string; referrer?: { url: string } }) => { action: string }) | null = null

  isDestroyed(): boolean {
    return false
  }

  setWindowOpenHandler(
    handler: (details: { url: string; referrer?: { url: string } }) => { action: string }
  ): void {
    this.windowOpenHandler = handler
  }
}

function makeFrameNavEvent(input: {
  url: string
  isMainFrame: boolean
  frameUrl: string
  parent: unknown
}) {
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

describe('hardenWebContents', () => {
  beforeEach(() => {
    openExternal.mockClear()
  })

  it('允许受信任插件从空白子帧首次挂载并仅允许同源子帧跳转，拦截跨源与外链', () => {
    const wc = new FakeWebContents()
    hardenWebContents(wc as never, (u) => u.startsWith('app://renderer/'), {
      isTrustedPluginOrigin: (origin) => origin === 'nw-plugin://demo-plugin'
    })

    const initialOk = makeFrameNavEvent({
      url: 'nw-plugin://demo-plugin/index.html',
      isMainFrame: false,
      frameUrl: 'about:blank',
      parent: wc.mainFrame
    })
    wc.emit('will-frame-navigate', initialOk)
    expect(initialOk.prevented).toBe(false)

    const untrustedInitial = makeFrameNavEvent({
      url: 'nw-plugin://evil-plugin/index.html',
      isMainFrame: false,
      frameUrl: '',
      parent: wc.mainFrame
    })
    wc.emit('will-frame-navigate', untrustedInitial)
    expect(untrustedInitial.prevented).toBe(true)

    const sameOrigin = makeFrameNavEvent({
      url: 'nw-plugin://demo-plugin/sub.html',
      isMainFrame: false,
      frameUrl: 'nw-plugin://demo-plugin/index.html',
      parent: wc.mainFrame
    })
    wc.emit('will-frame-navigate', sameOrigin)
    expect(sameOrigin.prevented).toBe(false)

    const crossPlugin = makeFrameNavEvent({
      url: 'nw-plugin://other-plugin/index.html',
      isMainFrame: false,
      frameUrl: 'nw-plugin://demo-plugin/index.html',
      parent: wc.mainFrame
    })
    wc.emit('will-frame-navigate', crossPlugin)
    expect(crossPlugin.prevented).toBe(true)

    const externalFromFrame = makeFrameNavEvent({
      url: 'https://example.com',
      isMainFrame: false,
      frameUrl: 'nw-plugin://demo-plugin/index.html',
      parent: wc.mainFrame
    })
    wc.emit('will-frame-navigate', externalFromFrame)
    expect(externalFromFrame.prevented).toBe(true)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('插件 iframe 调用 window.open 时静默拒绝且不打开系统浏览器', () => {
    const wc = new FakeWebContents()
    hardenWebContents(wc as never, (u) => u.startsWith('app://renderer/'))

    const pluginOpen = wc.windowOpenHandler?.({
      url: 'https://example.com',
      referrer: { url: 'nw-plugin://demo-plugin/index.html' }
    })
    expect(pluginOpen).toEqual({ action: 'deny' })
    expect(openExternal).not.toHaveBeenCalled()

    const hostOpen = wc.windowOpenHandler?.({
      url: 'https://example.com',
      referrer: { url: 'app://renderer/index.html' }
    })
    expect(hostOpen).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledWith('https://example.com')
  })

  it('支持通过 frameTreeNodeId 识别独立 WebFrameMain 包装对象并在 webRequest 层拦截非法子帧导航', () => {
    onBeforeRequest.mockClear()
    registerTrustedPluginOriginCheck((origin) => origin === 'nw-plugin://demo-plugin')
    installGlobalSecurity()

    const wc = new FakeWebContents()
    hardenWebContents(wc as never, (u) => u.startsWith('app://renderer/'))
    const wrapperParentNav = {
      url: 'nw-plugin://demo-plugin/index.html',
      isMainFrame: false,
      frame: {
        url: 'about:blank',
        parent: { url: 'app://renderer/index.html', frameTreeNodeId: 1 }
      },
      prevented: false,
      preventDefault() {
        this.prevented = true
      }
    }
    wc.emit('will-frame-navigate', wrapperParentNav)
    expect(wrapperParentNav.prevented).toBe(false)

    const listener = onBeforeRequest.mock.calls[0]?.[1] as
      ((details: unknown, cb: (r: { cancel?: boolean }) => void) => void) | undefined
    expect(listener).toBeDefined()
    const runReq = (details: Record<string, unknown>) => {
      let res: { cancel?: boolean } = {}
      listener?.(details, (r) => void (res = r))
      return res
    }

    // 主文档请求与受信任子帧同源/首次挂载放行
    expect(runReq({ resourceType: 'mainFrame', url: 'https://example.com' })).toEqual({})
    expect(
      runReq({
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/index.html',
        frame: { url: 'about:blank', parent: { parent: null } }
      })
    ).toEqual({})
    expect(
      runReq({
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/next.html',
        frame: { url: 'nw-plugin://demo-plugin/ui/index.html', parent: { parent: null } }
      })
    ).toEqual({})

    // 外链、跨插件、userinfo、嵌套子帧一律 cancel
    expect(
      runReq({
        resourceType: 'subFrame',
        url: 'https://example.com/',
        frame: { url: 'nw-plugin://demo-plugin/ui/index.html', parent: { parent: null } }
      })
    ).toEqual({ cancel: true })
    expect(
      runReq({
        resourceType: 'subFrame',
        url: 'nw-plugin://other-plugin/ui/index.html',
        frame: { url: 'nw-plugin://demo-plugin/ui/index.html', parent: { parent: null } }
      })
    ).toEqual({ cancel: true })
    expect(
      runReq({
        resourceType: 'subFrame',
        url: 'nw-plugin://user@demo-plugin/ui/index.html',
        frame: { url: 'about:blank', parent: { parent: null } }
      })
    ).toEqual({ cancel: true })
    expect(
      runReq({
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/nested.html',
        frame: {
          url: 'about:blank',
          parent: {
            url: 'nw-plugin://demo-plugin/ui/index.html',
            parent: { url: 'app://renderer' }
          }
        }
      })
    ).toEqual({ cancel: true })

    // 缺 frame 或缺 frame.parent 的 subFrame 请求必须默认拒绝（fail-closed）
    expect(
      runReq({ resourceType: 'subFrame', url: 'nw-plugin://demo-plugin/ui/index.html' })
    ).toEqual({ cancel: true })
    expect(
      runReq({
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/index.html',
        frame: null
      })
    ).toEqual({ cancel: true })
    expect(
      runReq({
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/index.html',
        frame: { url: 'about:blank', parent: null }
      })
    ).toEqual({ cancel: true })

    registerTrustedPluginOriginCheck(null)
  })

  it('子帧外链被 CSP 拦截触发 did-fail-load 时恢复先前受信任插件 URL', async () => {
    vi.useFakeTimers()
    frameFromId.mockReset()
    const subframe = {
      frameTreeNodeId: 42,
      url: 'nw-plugin://demo-plugin/ui/index.html',
      parent: { url: 'app://renderer/index.html', frameTreeNodeId: 1, parent: null }
    }
    frameFromId.mockReturnValue(subframe)
    registerTrustedPluginOriginCheck((origin) => origin === 'nw-plugin://demo-plugin')
    installGlobalSecurity()
    const listener = onBeforeRequest.mock.calls.at(-1)?.[1] as
      ((details: unknown, cb: (r: { cancel?: boolean }) => void) => void) | undefined

    const wc = new FakeWebContents()
    hardenWebContents(wc as never, (u) => u.startsWith('app://renderer/'))

    // 记录已加载的受信任插件子帧地址
    wc.emit(
      'did-frame-navigate',
      {},
      'nw-plugin://demo-plugin/ui/index.html',
      200,
      'OK',
      false,
      1,
      2
    )

    // 模拟 Blink CSP 拦截外链并停留在错误页地址 https://example.com/
    subframe.url = 'https://example.com/'
    wc.emit('did-fail-load', {}, -30, 'ERR_BLOCKED_BY_CSP', 'https://example.com/', false, 1, 2)

    await vi.runAllTimersAsync()
    expect(wc.mainFrame.executeJavaScript).toHaveBeenCalledTimes(1)
    expect(wc.mainFrame.executeJavaScript.mock.calls[0]?.[0]).toContain(
      'nw-plugin://demo-plugin/ui/index.html'
    )

    // 恢复期间只放行所属 WebContents 的先前受信任 URL，仍拦截跨插件地址与其它 WebContents 复用同一 frameTreeNodeId
    const otherWc = new FakeWebContents()
    hardenWebContents(otherWc as never, (u) => u.startsWith('app://renderer/'))

    let reqRes: { cancel?: boolean } = {}
    listener?.(
      {
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/index.html',
        frame: subframe,
        webContents: wc
      },
      (r) => void (reqRes = r)
    )
    expect(reqRes).toEqual({})

    let otherWcRes: { cancel?: boolean } = {}
    listener?.(
      {
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/index.html',
        frame: subframe,
        webContents: otherWc
      },
      (r) => void (otherWcRes = r)
    )
    expect(otherWcRes).toEqual({ cancel: true })

    let crossRes: { cancel?: boolean } = {}
    listener?.(
      {
        resourceType: 'subFrame',
        url: 'nw-plugin://other-plugin/ui/index.html',
        frame: subframe,
        webContents: wc
      },
      (r) => void (crossRes = r)
    )
    expect(crossRes).toEqual({ cancel: true })

    // 即使 destroyed 时 mainFrame 已为 null，也应彻底清空该 WebContents 的恢复映射
    ;(wc as unknown as { mainFrame: unknown }).mainFrame = null
    wc.emit('destroyed')
    let afterDestroyRes: { cancel?: boolean } = {}
    listener?.(
      {
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/index.html',
        frame: subframe,
        webContents: wc
      },
      (r) => void (afterDestroyRes = r)
    )
    expect(afterDestroyRes).toEqual({ cancel: true })

    // 重新进入恢复态并验证正常 did-frame-navigate 完成后清除恢复态
    ;(wc as unknown as { mainFrame: typeof otherWc.mainFrame }).mainFrame = otherWc.mainFrame
    hardenWebContents(wc as never, (u) => u.startsWith('app://renderer/'))
    subframe.url = 'nw-plugin://demo-plugin/ui/index.html'
    wc.emit(
      'did-frame-navigate',
      {},
      'nw-plugin://demo-plugin/ui/index.html',
      200,
      'OK',
      false,
      1,
      2
    )
    subframe.url = 'https://example.com/'
    wc.emit('did-fail-load', {}, -30, 'ERR_BLOCKED_BY_CSP', 'https://example.com/', false, 1, 2)
    await vi.runAllTimersAsync()

    subframe.url = 'nw-plugin://demo-plugin/ui/index.html'
    wc.emit(
      'did-frame-navigate',
      {},
      'nw-plugin://demo-plugin/ui/index.html',
      200,
      'OK',
      false,
      1,
      2
    )
    subframe.url = 'https://example.com/'
    let afterRes: { cancel?: boolean } = {}
    listener?.(
      {
        resourceType: 'subFrame',
        url: 'nw-plugin://demo-plugin/ui/index.html',
        frame: subframe,
        webContents: wc
      },
      (r) => void (afterRes = r)
    )
    expect(afterRes).toEqual({ cancel: true })

    vi.useRealTimers()
    registerTrustedPluginOriginCheck(null)
  })
})
