/**
 * 窗口与网页内容的安全策略（docs/architecture/overview.md §5）。
 */
import { join } from 'node:path'
import {
  app,
  Menu,
  session,
  shell,
  webFrameMain,
  type Event,
  type OnBeforeRequestListenerDetails,
  type WebContents,
  type WebContentsWillFrameNavigateEventParams,
  type WebFrameMain,
  type WebPreferences
} from 'electron'

export interface HardenWebContentsOptions {
  readonly isTrustedPluginOrigin?: (origin: string) => boolean
}

let registeredPluginOriginCheck: ((origin: string) => boolean) | null = null
const recoveringByContents = new WeakMap<WebContents, Map<number, string>>()

/** 登记全局受信任插件源判定器，供主窗口与工具窗口子帧导航校验使用。 */
export function registerTrustedPluginOriginCheck(
  checker: ((origin: string) => boolean) | null
): void {
  registeredPluginOriginCheck = checker
}

function parseUrlSafe(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

function pluginOriginOf(url: URL): string {
  return `${url.protocol}//${url.host}`
}

function isSameFrame(a: WebFrameMain | null | undefined, b: WebFrameMain): boolean {
  if (!a) return false
  if (typeof a.frameTreeNodeId === 'number' && typeof b.frameTreeNodeId === 'number') {
    return a.frameTreeNodeId === b.frameTreeNodeId
  }
  return a === b
}

function isInitialMountFrame(
  frame: WebFrameMain | null | undefined,
  mainFrame: WebFrameMain
): boolean {
  if (!frame || !isSameFrame(frame.parent, mainFrame)) return false
  return frame.url === '' || frame.url === 'about:blank'
}

function parseTrustedPluginOrigin(
  rawUrl: string,
  isTrustedPluginOrigin: (origin: string) => boolean
): string | null {
  const target = parseUrlSafe(rawUrl)
  if (!target || target.username || target.password || target.protocol !== 'nw-plugin:') {
    return null
  }
  const targetOrigin = pluginOriginOf(target)
  return isTrustedPluginOrigin(targetOrigin) ? targetOrigin : null
}

function isRecoveringSubframe(
  recovering: ReadonlyMap<number, string> | undefined,
  frame: WebFrameMain | null | undefined,
  url: string
): boolean {
  return Boolean(recovering && frame && recovering.get(frame.frameTreeNodeId) === url)
}

function isCurrentSubframeSameOrigin(frameUrl: string, targetOrigin: string): boolean {
  const current = parseUrlSafe(frameUrl)
  return current?.protocol === 'nw-plugin:' && pluginOriginOf(current) === targetOrigin
}

function isAllowedSubframeRequest(
  details: Pick<OnBeforeRequestListenerDetails, 'url' | 'frame' | 'webContents'>,
  isTrustedPluginOrigin: (origin: string) => boolean
): boolean {
  const targetOrigin = parseTrustedPluginOrigin(details.url, isTrustedPluginOrigin)
  const frame = details.frame
  if (!targetOrigin || !frame || !frame.parent || frame.parent.parent) return false
  const recovering = details.webContents ? recoveringByContents.get(details.webContents) : undefined
  if (isRecoveringSubframe(recovering, frame, details.url)) return true
  const frameUrl = frame.url ?? ''
  if (!frameUrl || frameUrl === 'about:blank') return true
  return isCurrentSubframeSameOrigin(frameUrl, targetOrigin)
}

function isAllowedSubframeNavigation(
  details: Event<WebContentsWillFrameNavigateEventParams>,
  ctx: { readonly mainFrame: WebFrameMain; readonly recovering: ReadonlyMap<number, string> },
  isTrustedPluginOrigin: (origin: string) => boolean
): boolean {
  const targetOrigin = parseTrustedPluginOrigin(details.url, isTrustedPluginOrigin)
  if (!targetOrigin || !details.frame || !isSameFrame(details.frame.parent, ctx.mainFrame)) {
    return false
  }
  if (isInitialMountFrame(details.frame, ctx.mainFrame)) return true
  if (isRecoveringSubframe(ctx.recovering, details.frame, details.url)) return true
  return isCurrentSubframeSameOrigin(details.frame.url ?? '', targetOrigin)
}

/**
 * 应用窗口共用的网页偏好：隔离、沙箱、不开放 Node，只经 preload 的白名单通信。
 * spellcheck 是唯一可调的项（日志与代码窗口关闭，否则标识符会被标红）。
 */
export function secureWebPreferences(options: { spellcheck?: boolean } = {}): WebPreferences {
  return {
    preload: join(__dirname, '../preload/index.js'),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    devTools: !app.isPackaged,
    spellcheck: options.spellcheck ?? false
  }
}

/** 只允许用系统浏览器打开 https 外链；返回是否已打开。 */
export function openExternalSafely(url: string): boolean {
  try {
    if (new URL(url).protocol !== 'https:') return false
  } catch {
    return false
  }
  void shell.openExternal(url)
  return true
}

function restoreBlockedSubframe(contents: WebContents, prevUrl: string): void {
  const origin = pluginOriginOf(new URL(prevUrl))
  const script = `(() => {
    for (const el of document.querySelectorAll('iframe')) {
      if (typeof el.src === 'string' && el.src.startsWith(${JSON.stringify(origin)})) {
        el.src = ${JSON.stringify(prevUrl)};
      }
    }
  })()`
  setTimeout(() => {
    if (!contents.isDestroyed()) {
      void contents.mainFrame?.executeJavaScript?.(script).catch(() => undefined)
    }
  }, 0)
}

function attachSubframeNavigationGuards(
  contents: WebContents,
  recovering: Map<number, string>,
  checkOrigin: () => (origin: string) => boolean
): void {
  const trustedSubframeUrls = new Map<number, string>()
  contents.on('did-frame-navigate', (...args: unknown[]) => {
    const [, url, , , isMainFrame, procId, routeId] = args as [
      unknown,
      string,
      number,
      string,
      boolean,
      number,
      number
    ]
    if (isMainFrame) return
    const frame = webFrameMain?.fromId?.(procId, routeId)
    if (!frame) return
    recovering.delete(frame.frameTreeNodeId)
    if (parseTrustedPluginOrigin(url, checkOrigin())) {
      trustedSubframeUrls.set(frame.frameTreeNodeId, url)
    }
  })
  contents.on('did-fail-load', (...args: unknown[]) => {
    const [, errorCode, , validatedURL, isMainFrame, procId, routeId] = args as [
      unknown,
      number,
      string,
      string,
      boolean,
      number,
      number
    ]
    if (isMainFrame || errorCode === -3 || parseTrustedPluginOrigin(validatedURL, checkOrigin())) {
      return
    }
    const frame = webFrameMain?.fromId?.(procId, routeId)
    const prevUrl = frame ? trustedSubframeUrls.get(frame.frameTreeNodeId) : undefined
    if (frame && prevUrl) {
      recovering.set(frame.frameTreeNodeId, prevUrl)
      restoreBlockedSubframe(contents, prevUrl)
    }
  })
  contents.once('destroyed', () => {
    recovering.clear()
    trustedSubframeUrls.clear()
    recoveringByContents.delete(contents)
  })
}

/** 禁止新开窗口与跳转到应用以外的页面；子帧仅允许受信任插件首次挂载与严格同源导航。 */
export function hardenWebContents(
  contents: WebContents,
  isTrusted: (url: string) => boolean,
  options: HardenWebContentsOptions = {}
): void {
  const recovering = recoveringByContents.get(contents) ?? new Map<number, string>()
  recoveringByContents.set(contents, recovering)
  const checkOrigin = () =>
    options.isTrustedPluginOrigin ?? registeredPluginOriginCheck ?? (() => false)
  contents.setWindowOpenHandler((details) => {
    if (details.referrer?.url?.startsWith('nw-plugin://')) {
      return { action: 'deny' }
    }
    openExternalSafely(details.url)
    return { action: 'deny' }
  })
  const blockUntrusted = (event: Electron.Event, url: string): void => {
    if (isTrusted(url)) return
    event.preventDefault()
    openExternalSafely(url)
  }
  contents.on('will-navigate', blockUntrusted)
  contents.on('will-redirect', blockUntrusted)
  contents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame) {
      blockUntrusted(details, details.url)
      return
    }
    if (
      !isAllowedSubframeNavigation(
        details,
        { mainFrame: contents.mainFrame, recovering },
        checkOrigin()
      )
    ) {
      details.preventDefault()
    }
  })
  attachSubframeNavigationGuards(contents, recovering, checkOrigin)
}

/** 页面能用的权限：只有写剪贴板（复制日志、邀请链接）。 */
const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['clipboard-sanitized-write'])

/** 打包后不留默认菜单（其中有打开开发者工具的快捷键）；macOS 保留编辑菜单，复制粘贴才能用。 */
function installMenu(): void {
  if (!app.isPackaged) return
  const mac = Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' }
  ])
  Menu.setApplicationMenu(process.platform === 'darwin' ? mac : null)
}

/** 全局策略：权限请求与检查只放行写剪贴板，拦截非受信任子帧请求并拒绝 webview；平台登录窗口另有自己的策略。 */
export function installGlobalSecurity(): void {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission))
  )
  session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
    ALLOWED_PERMISSIONS.has(permission)
  )
  session.defaultSession.webRequest?.onBeforeRequest({ urls: ['<all_urls>'] }, (details, cb) => {
    if (details.resourceType !== 'subFrame') return void cb({})
    const checkOrigin = registeredPluginOriginCheck ?? (() => false)
    cb(isAllowedSubframeRequest(details, checkOrigin) ? {} : { cancel: true })
  })
  installMenu()
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })
}
