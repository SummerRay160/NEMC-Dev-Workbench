/** 多编辑器窗口池：按 windowId 创建、聚焦、定向推送与 App 风格未保存关闭拦截。 */
import { BrowserWindow } from 'electron'
import { TOOL_ROUTES } from '../../shared/tool-routes'
import { appIcon, isTrustedRendererUrl, pageUrl, type RendererEntry } from './main-window'
import { hardenWebContents, secureWebPreferences } from './security'
import { focusExisting } from './tool-window'
import { chromeOptions, trackChrome } from './window-theme'

export interface EditorWindowsPort {
  open(windowId: string): void
  focus(windowId: string): boolean
  close(windowId: string, force?: boolean): void
  send(windowId: string, channel: string, payload: unknown): boolean | void
  getWindow?(windowId: string): BrowserWindow | undefined
  onClosed(handler: (windowId: string) => void): () => void
  onUnavailable?(handler: (windowId: string) => void): () => void
  setDirtyChecker(checker: (windowId: string) => number): void
  closeAll(): void
}

interface PoolState {
  readonly entry: RendererEntry
  readonly pool: Map<string, BrowserWindow>
  readonly forcing: WeakSet<BrowserWindow>
  readonly closedHandlers: Set<(windowId: string) => void>
  readonly unavailableHandlers: Set<(windowId: string) => void>
  dirtyCountOf: (windowId: string) => number
}

function notifyUnavailable(state: PoolState, windowId: string, win: BrowserWindow): void {
  if (state.pool.get(windowId) !== win) return
  for (const handler of [...state.unavailableHandlers]) handler(windowId)
}

function openWindowInPool(state: PoolState, windowId: string): void {
  const existing = state.pool.get(windowId) ?? null
  if (focusExisting(existing)) return
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    show: false,
    ...chromeOptions(),
    icon: appIcon(),
    webPreferences: secureWebPreferences({ spellcheck: false })
  })
  hardenWebContents(win.webContents, (url) => isTrustedRendererUrl(url, state.entry))
  trackChrome(win)
  win.once('ready-to-show', () => win.show())
  win.on('close', (event) => {
    if (state.forcing.has(win)) return
    const dirtyCount = state.dirtyCountOf(windowId)
    if (dirtyCount <= 0) return
    event.preventDefault()
    if (win.isMinimized()) win.restore()
    win.focus()
    if (!win.webContents.isDestroyed()) {
      win.webContents.send('studio-editor:close-requested', { windowId, dirtyCount })
    }
  })
  win.webContents.on?.('did-start-loading', () => notifyUnavailable(state, windowId, win))
  win.webContents.on?.('render-process-gone', () => notifyUnavailable(state, windowId, win))
  win.on('closed', () => {
    const current = state.pool.get(windowId)
    if (current === win) state.pool.delete(windowId)
    if (current === undefined || current === win) {
      for (const handler of [...state.closedHandlers]) handler(windowId)
    }
  })
  state.pool.set(windowId, win)
  void win.loadURL(
    pageUrl(state.entry, `${TOOL_ROUTES.editor}?window=${encodeURIComponent(windowId)}`)
  )
}

export function createEditorWindows(entry: RendererEntry): EditorWindowsPort & {
  send(windowId: string, channel: string, payload: unknown): boolean
} {
  const state: PoolState = {
    entry,
    pool: new Map(),
    forcing: new WeakSet(),
    closedHandlers: new Set(),
    unavailableHandlers: new Set(),
    dirtyCountOf: () => 0
  }
  return {
    open: (windowId) => openWindowInPool(state, windowId),
    focus: (windowId) => focusExisting(state.pool.get(windowId) ?? null),
    close(windowId, force = false) {
      const win = state.pool.get(windowId)
      if (!win || win.isDestroyed()) return
      if (force) state.forcing.add(win)
      win.close()
    },
    send(windowId, channel, payload) {
      const win = state.pool.get(windowId)
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return false
      win.webContents.send(channel, payload)
      return true
    },
    getWindow(windowId) {
      const win = state.pool.get(windowId)
      return win && !win.isDestroyed() ? win : undefined
    },
    onClosed(handler) {
      state.closedHandlers.add(handler)
      return () => {
        state.closedHandlers.delete(handler)
      }
    },
    onUnavailable(handler) {
      state.unavailableHandlers.add(handler)
      return () => {
        state.unavailableHandlers.delete(handler)
      }
    },
    setDirtyChecker(checker) {
      state.dirtyCountOf = checker
    },
    closeAll() {
      for (const win of state.pool.values()) {
        state.forcing.add(win)
        if (!win.isDestroyed()) win.close()
      }
      state.pool.clear()
    }
  }
}
