/** editor-windows 单元测试：多 onClosed 监听与退订、closeAll 竞态防护与未保存关闭拦截。 */
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

class FakeWebContents extends EventEmitter {
  destroyed = false
  readonly sent: Array<{ channel: string; payload: unknown }> = []
  isDestroyed(): boolean {
    return this.destroyed
  }
  send(channel: string, payload: unknown): void {
    this.sent.push({ channel, payload })
  }
}

class FakeBrowserWindow extends EventEmitter {
  readonly webContents = new FakeWebContents()
  destroyed = false
  minimized = false
  focused = false
  closedCalled = 0
  loadedUrl = ''
  isDestroyed(): boolean {
    return this.destroyed
  }
  isMinimized(): boolean {
    return this.minimized
  }
  restore(): void {
    this.minimized = false
  }
  focus(): void {
    this.focused = true
  }
  show(): void {
    return undefined
  }
  close(): void {
    this.closedCalled += 1
    let prevented = false
    this.emit('close', { preventDefault: () => (prevented = true) })
    if (!prevented) {
      this.destroyed = true
      this.webContents.destroyed = true
    }
  }
  loadURL(url: string): Promise<void> {
    this.loadedUrl = url
    return Promise.resolve()
  }
}

const windows: FakeBrowserWindow[] = []

vi.mock('electron', () => ({
  BrowserWindow: class {
    constructor() {
      const w = new FakeBrowserWindow()
      windows.push(w)
      return w
    }
  }
}))
vi.mock('./main-window', () => ({
  appIcon: () => undefined,
  isTrustedRendererUrl: () => true,
  pageUrl: (_entry: unknown, route: string) => `app://renderer${route}`
}))
vi.mock('./security', () => ({
  hardenWebContents: vi.fn(),
  secureWebPreferences: (extra: Record<string, unknown>) => extra
}))
vi.mock('./tool-window', () => ({
  focusExisting: (win: FakeBrowserWindow | null) => {
    if (!win || win.isDestroyed()) return false
    win.focus()
    return true
  }
}))
vi.mock('./window-theme', () => ({
  chromeOptions: () => ({}),
  trackChrome: vi.fn()
}))

import { createEditorWindows } from './editor-windows'

const testEntry = {
  devUrl: 'http://localhost:5173',
  url: 'http://localhost:5173',
  dir: '/renderer'
}

describe('createEditorWindows', () => {
  beforeEach(() => {
    windows.length = 0
  })

  it('支持多个 onClosed 订阅者并可通过返回函数退订', () => {
    const pool = createEditorWindows(testEntry)
    const h1 = vi.fn()
    const h2 = vi.fn()
    const off1 = pool.onClosed(h1)
    pool.onClosed(h2)

    pool.open('win_1')
    off1()
    windows[0]?.emit('closed')

    expect(h1).not.toHaveBeenCalled()
    expect(h2).toHaveBeenCalledWith('win_1')
  })

  it('closeAll 后立刻以同 windowId 重开时，旧窗口延迟触发的 closed 不会删掉新窗口', () => {
    const pool = createEditorWindows(testEntry)
    const onClosed = vi.fn()
    pool.onClosed(onClosed)

    pool.open('win_a')
    const oldWin = windows[0]
    pool.closeAll()

    // 在旧窗口异步发出 closed 前，立刻同 ID 重开新窗口。
    pool.open('win_a')
    const newWin = windows[1]
    oldWin?.emit('closed')

    // 新窗口仍留在池中并可被聚焦和推送消息，且未误报 closed。
    expect(pool.focus('win_a')).toBe(true)
    expect(newWin?.focused).toBe(true)
    pool.send('win_a', 'test:ch', { ok: true })
    expect(newWin?.webContents.sent).toEqual([{ channel: 'test:ch', payload: { ok: true } }])
    expect(onClosed).not.toHaveBeenCalled()
  })

  it('存在未保存修改时拦截普通关闭并通知渲染层，force=true 时强制关闭', () => {
    const pool = createEditorWindows(testEntry)
    pool.setDirtyChecker(() => 2)
    pool.open('win_dirty')
    const win = windows[0]

    pool.close('win_dirty', false)
    expect(win?.isDestroyed()).toBe(false)
    expect(win?.webContents.sent).toEqual([
      {
        channel: 'studio-editor:close-requested',
        payload: { windowId: 'win_dirty', dirtyCount: 2 }
      }
    ])

    pool.close('win_dirty', true)
    expect(win?.isDestroyed()).toBe(true)
  })

  it('send 返回精确投递布尔值，并在 did-start-loading / render-process-gone 时触发 onUnavailable', () => {
    const pool = createEditorWindows(testEntry)
    const unavailable = vi.fn()
    pool.onUnavailable?.(unavailable)

    expect(pool.send('missing_win', 'test:ch', {})).toBe(false)

    pool.open('win_u')
    const win = windows[0]
    expect(pool.send('win_u', 'test:ch', { ok: true })).toBe(true)

    win?.webContents.emit('did-start-loading')
    win?.webContents.emit('render-process-gone')
    expect(unavailable).toHaveBeenCalledTimes(2)
    expect(unavailable).toHaveBeenCalledWith('win_u')

    pool.close('win_u', true)
    expect(pool.send('win_u', 'test:ch', {})).toBe(false)
  })

  it('RPC 请求通道必须等待 did-finish-load 与渲染器监听器就绪后才允许发送', () => {
    const pool = createEditorWindows(testEntry)
    pool.open('win_rpc')
    const win = windows[0]

    expect(pool.isRpcReady?.('win_rpc')).toBe(false)
    expect(pool.send('win_rpc', 'studio-editor:renderer-rpc-request', { id: 1 })).toBe(false)

    // 仅触发 did-finish-load 但未登记渲染器监听时仍拒绝 RPC
    win?.webContents.emit('did-finish-load')
    expect(pool.isRpcReady?.('win_rpc')).toBe(false)
    expect(pool.send('win_rpc', 'studio-editor:renderer-rpc-request', { id: 2 })).toBe(false)

    // 两者均就绪后放行 RPC
    pool.markRpcReady?.('win_rpc')
    expect(pool.isRpcReady?.('win_rpc')).toBe(true)
    expect(pool.send('win_rpc', 'studio-editor:renderer-rpc-request', { id: 3 })).toBe(true)
    expect(win?.webContents.sent).toEqual([
      { channel: 'studio-editor:renderer-rpc-request', payload: { id: 3 } }
    ])

    // 重载或进程崩溃时清除就绪标记
    win?.webContents.emit('did-start-loading')
    expect(pool.isRpcReady?.('win_rpc')).toBe(false)
    expect(pool.send('win_rpc', 'studio-editor:renderer-rpc-request', { id: 4 })).toBe(false)

    win?.webContents.emit('did-finish-load')
    pool.markRpcReady?.('win_rpc')
    expect(pool.isRpcReady?.('win_rpc')).toBe(true)
    win?.webContents.emit('render-process-gone')
    expect(pool.isRpcReady?.('win_rpc')).toBe(false)
  })

  it('同文档路由导航（hash/replaceState）保留 RPC 就绪状态且不触发 onUnavailable，跨文档导航仍清空就绪', () => {
    const pool = createEditorWindows(testEntry)
    const unavailable = vi.fn()
    pool.onUnavailable?.(unavailable)

    pool.open('win_spa')
    const win = windows[0]
    win?.webContents.emit('did-finish-load')
    pool.markRpcReady?.('win_spa')
    expect(pool.isRpcReady?.('win_spa')).toBe(true)

    win?.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    win?.webContents.emit('did-start-loading')
    win?.webContents.emit('did-navigate-in-page', {}, 'app://renderer/#/editor?tab=1', true)
    win?.webContents.emit('did-stop-loading')

    expect(unavailable).not.toHaveBeenCalled()
    expect(pool.isRpcReady?.('win_spa')).toBe(true)
    expect(pool.send('win_spa', 'studio-editor:renderer-rpc-request', { id: 10 })).toBe(true)

    // 真实跨文档导航必须清除就绪标记并通知 onUnavailable
    win?.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    win?.webContents.emit('did-start-loading')
    expect(unavailable).toHaveBeenCalledTimes(1)
    expect(unavailable).toHaveBeenCalledWith('win_spa')
    expect(pool.isRpcReady?.('win_spa')).toBe(false)
  })
})
