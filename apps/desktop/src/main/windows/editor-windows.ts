/** 多编辑器窗口池：按 windowId 创建、聚焦、定向推送、RPC 就绪门禁与 App 风格未保存关闭拦截。 */
import { BrowserWindow } from 'electron'
import { TOOL_ROUTES } from '../../shared/tool-routes'
import type { EditorWindowsPort } from '../modules/studio-editor/studio-editor.ports'
import { appIcon, isTrustedRendererUrl, pageUrl, type RendererEntry } from './main-window'
import { hardenWebContents, secureWebPreferences } from './security'
import { focusExisting } from './tool-window'
import { chromeOptions, trackChrome } from './window-theme'

export type { EditorWindowsPort }

interface PoolState {
  readonly entry: RendererEntry
  readonly pool: Map<string, BrowserWindow>
  readonly forcing: WeakSet<BrowserWindow>
  readonly loadedWindows: WeakSet<BrowserWindow>
  readonly rpcReadyWindows: WeakSet<BrowserWindow>
  readonly sameDocumentLoading: WeakSet<BrowserWindow>
  readonly closedHandlers: Set<(windowId: string) => void>
  readonly unavailableHandlers: Set<(windowId: string) => void>
  dirtyCountOf: (windowId: string) => number
}

function clearWindowReadiness(state: PoolState, win: BrowserWindow): void {
  state.loadedWindows.delete(win)
  state.rpcReadyWindows.delete(win)
  state.sameDocumentLoading.delete(win)
}

function notifyUnavailable(state: PoolState, windowId: string, win: BrowserWindow): void {
  clearWindowReadiness(state, win)
  if (state.pool.get(windowId) !== win) return
  for (const handler of [...state.unavailableHandlers]) handler(windowId)
}

function isWindowRpcReady(state: PoolState, windowId: string): boolean {
  const win = state.pool.get(windowId)
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return false
  if (win.webContents.isLoading?.()) return false
  return state.loadedWindows.has(win) && state.rpcReadyWindows.has(win)
}

function attachWebContentsLifecycle(state: PoolState, windowId: string, win: BrowserWindow): void {
  const wc = win.webContents
  wc.on?.('did-start-navigation', (details) => {
    if (!details?.isMainFrame) return
    if (details.isSameDocument) state.sameDocumentLoading.add(win)
    else state.sameDocumentLoading.delete(win)
  })
  wc.on?.('did-finish-load', () => {
    state.sameDocumentLoading.delete(win)
    if (state.pool.get(windowId) === win) state.loadedWindows.add(win)
  })
  wc.on?.('did-start-loading', () => {
    if (!state.sameDocumentLoading.has(win)) notifyUnavailable(state, windowId, win)
  })
  wc.on?.('did-stop-loading', () => {
    state.sameDocumentLoading.delete(win)
  })
  wc.on?.('did-navigate-in-page', (_ev, _url, isMainFrame) => {
    state.sameDocumentLoading.delete(win)
    if (isMainFrame && state.pool.get(windowId) === win) state.loadedWindows.add(win)
  })
  wc.on?.('render-process-gone', () => notifyUnavailable(state, windowId, win))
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
  attachWebContentsLifecycle(state, windowId, win)
  win.on('closed', () => {
    clearWindowReadiness(state, win)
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

function createPoolState(entry: RendererEntry): PoolState {
  return {
    entry,
    pool: new Map(),
    forcing: new WeakSet(),
    loadedWindows: new WeakSet(),
    rpcReadyWindows: new WeakSet(),
    sameDocumentLoading: new WeakSet(),
    closedHandlers: new Set(),
    unavailableHandlers: new Set(),
    dirtyCountOf: () => 0
  }
}

export function createEditorWindows(entry: RendererEntry): EditorWindowsPort & {
  send(windowId: string, channel: string, payload: unknown): boolean
  getWindow(windowId: string): BrowserWindow | undefined
} {
  const state = createPoolState(entry)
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
      if (channel === 'studio-editor:renderer-rpc-request' && !isWindowRpcReady(state, windowId)) {
        return false
      }
      win.webContents.send(channel, payload)
      return true
    },
    markRpcReady(windowId) {
      const win = state.pool.get(windowId)
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
      state.rpcReadyWindows.add(win)
    },
    isRpcReady: (windowId) => isWindowRpcReady(state, windowId),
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
        clearWindowReadiness(state, win)
        if (!win.isDestroyed()) win.close()
      }
      state.pool.clear()
    }
  }
}
