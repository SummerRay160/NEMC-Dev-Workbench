/** 独立插件工具窗口：加载 #/tools/plugin/:pluginId/:viewId 路由，复用自绘标题栏与子帧安全策略。 */
import { BrowserWindow } from 'electron'
import { TOOL_ROUTES } from '../../shared/tool-routes'
import { appIcon, isTrustedRendererUrl, pageUrl, type RendererEntry } from './main-window'
import { hardenWebContents, secureWebPreferences } from './security'
import { focusExisting } from './tool-window'
import { chromeOptions, trackChrome } from './window-theme'

interface OpenPluginWindowOptions {
  readonly pluginId: string
  readonly viewId: string
  readonly projectId?: string | null
  readonly width?: number
  readonly height?: number
}

export interface PluginWindowsDeps {
  readonly isTrustedPluginOrigin?: (origin: string) => boolean
  readonly onWindowClosed?: (pluginId: string, viewId: string) => void
}

export interface PluginWindows {
  open(options: OpenPluginWindowOptions): string
  focus(windowId: string): boolean
  closeForPlugin(pluginId: string): void
  closeAll(): void
}

function pluginWindowId(pluginId: string, viewId: string): string {
  return `${pluginId}:${viewId}`
}

function pluginWindowHash(options: OpenPluginWindowOptions): string {
  const base = `${TOOL_ROUTES.plugin}/${encodeURIComponent(options.pluginId)}/${encodeURIComponent(options.viewId)}`
  if (!options.projectId) return base
  return `${base}?projectId=${encodeURIComponent(options.projectId)}`
}

export function createPluginWindows(
  entry: RendererEntry,
  deps: PluginWindowsDeps = {}
): PluginWindows {
  const windows = new Map<
    string,
    { readonly pluginId: string; readonly viewId: string; readonly win: BrowserWindow }
  >()

  return {
    open(options) {
      const id = pluginWindowId(options.pluginId, options.viewId)
      const existing = windows.get(id)?.win ?? null
      if (focusExisting(existing)) return id
      const win = new BrowserWindow({
        width: options.width ?? 980,
        height: options.height ?? 680,
        minWidth: 720,
        minHeight: 520,
        show: false,
        ...chromeOptions(),
        icon: appIcon(),
        webPreferences: secureWebPreferences({ spellcheck: false })
      })
      hardenWebContents(win.webContents, (url) => isTrustedRendererUrl(url, entry), {
        isTrustedPluginOrigin: deps.isTrustedPluginOrigin
      })
      trackChrome(win)
      win.once('ready-to-show', () => win.show())
      win.on('closed', () => {
        if (windows.get(id)?.win === win) {
          windows.delete(id)
          deps.onWindowClosed?.(options.pluginId, options.viewId)
        }
      })
      windows.set(id, { pluginId: options.pluginId, viewId: options.viewId, win })
      void win.loadURL(pageUrl(entry, pluginWindowHash(options)))
      return id
    },
    focus: (windowId) => focusExisting(windows.get(windowId)?.win ?? null),
    closeForPlugin(pluginId) {
      for (const [id, item] of [...windows.entries()]) {
        if (item.pluginId !== pluginId) continue
        windows.delete(id)
        deps.onWindowClosed?.(item.pluginId, item.viewId)
        if (!item.win.isDestroyed()) item.win.close()
      }
    },
    closeAll() {
      for (const item of windows.values()) {
        if (!item.win.isDestroyed()) item.win.close()
      }
      windows.clear()
    }
  }
}
