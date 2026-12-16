/**
 * 组合根：创建 infra → 创建各模块并注入依赖 → 注册 IPC → 打开窗口。
 * 这是主进程中唯一知道“谁依赖谁”的地方；模块之间不互相导入（docs/architecture/source-layout.md §3.2）。
 */
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { createAgentChat } from './bootstrap-agent-chat'
import { createStudioEditor } from './bootstrap-editor'
import { createVcsModules, createLocalModules } from './bootstrap-local'
import { createMcp } from './bootstrap-mcp'
import { createPlatformModules, createSession } from './bootstrap-platform'
import { readAppInfo } from './infra/app-info'
import { createAppUpdater, updaterUnsupported } from './infra/app-updater'
import { createFileDialogs, createSavePathChooser } from './infra/file-dialogs'
import { createJsonStore } from './infra/json-store'
import { loadLicenseReport } from './infra/license-report'
import { createLogger, type Logger } from './infra/logger'
import { resolvePaths, type AppPaths } from './infra/paths'
import { createPublicFetch } from './infra/public-fetch'
import { createSecretStore } from './infra/secret-store'
import { createVsCodeLauncher } from './infra/vscode-launcher'
import { createPublisher, type Publish } from './ipc/events'
import { createIpcRouter, type AnyRoute } from './ipc/router'
import { lateBound } from './late-bound'
import type { QuitAction } from '../shared/dto/app'
import { editorChatId, type AgentChatStreamEvent } from '../shared/dto/agent-chat'
import { createAppModule } from './modules/app'
import {
  createDevDocsModule,
  DEVDOCS_FETCH_PREFIXES,
  emptyFavorites,
  favoritesFileSchema
} from './modules/devdocs'
import type { ProjectsService } from './modules/projects'
import {
  appSettingsSchema,
  createSettingsModule,
  defaultSettings,
  type SettingsService
} from './modules/settings'
import { createUpdaterModule } from './modules/updater'
import { registerAppScheme, serveRenderer } from './windows/app-protocol'
import {
  bringToFront,
  createMainWindow,
  isTrustedRendererUrl,
  resolveRendererEntry,
  type RendererEntry
} from './windows/main-window'
import { createQuitGuard } from './windows/quit-guard'
import { installGlobalSecurity, openExternalSafely } from './windows/security'
import { initWindowTheme, setWindowTheme } from './windows/window-theme'

/** 与 electron-builder.yml 的 appId 一致：任务栏分组与通知按它识别应用。 */
const APP_USER_MODEL_ID = 'land.eternia.etrnex-studio.nemc-dev-workbench'

/** 构建时由 scripts/license-collector.ts 生成的许可清单（主进程与渲染进程各一份）。 */
const LICENSE_FILES = [
  join(__dirname, 'third-party-licenses.json'),
  join(__dirname, '../renderer/third-party-licenses.json')
]

const appWindows = (entry: RendererEntry): BrowserWindow[] =>
  BrowserWindow.getAllWindows().filter((w) => isTrustedRendererUrl(w.webContents.getURL(), entry))

function targetsForChannel(entry: RendererEntry, channel: string) {
  const all = appWindows(entry).map((w) => w.webContents)
  if (channel === 'logs:appended') {
    return all.filter((wc) => wc.getURL().includes('#/tools/logs'))
  }
  if (channel.startsWith('studio-editor:') || channel.startsWith('agent-chat:')) {
    return all.filter((wc) => wc.getURL().includes('#/tools/editor'))
  }
  return all
}

/** 应用设置：保存后给原生窗口换色，并通知各窗口同步语言与主题。 */
function createSettings(paths: AppPaths, logger: Logger, publish: Publish) {
  return createSettingsModule({
    store: createJsonStore({
      file: paths.settingsFile,
      schema: appSettingsSchema,
      defaults: () => defaultSettings(app.getLocale()),
      logger
    }),
    changed: (next) => {
      setWindowTheme(next.theme)
      publish('settings:changed', next)
    }
  })
}

/** 开发文档：只读官网公开页面与搜索接口（不带 Cookie 的分区），收藏保存在 userData。 */
const createDevDocs = (paths: AppPaths, logger: Logger) =>
  createDevDocsModule({
    fetch: createPublicFetch(DEVDOCS_FETCH_PREFIXES),
    cacheDir: paths.docsCacheDir,
    favorites: createJsonStore({
      file: paths.docsFavoritesFile,
      schema: favoritesFileSchema,
      defaults: emptyFavorites,
      logger
    }),
    logger
  })

/** 应用内更新：只在 Windows 的安装版中可用；启动后按设置检查一次，状态推送给各窗口。 */
function createUpdater(settings: SettingsService, logger: Logger, publish: Publish) {
  const unsupported = updaterUnsupported()
  return createUpdaterModule({
    backend: unsupported ? { unsupported } : { port: createAppUpdater(logger) },
    autoCheck: async () => (await settings.get()).updates.autoCheck,
    allowPrerelease: async () => (await settings.get()).updates.prerelease,
    changed: (status) => publish('updater:changed', status),
    schedule: (task, ms) => void setTimeout(task, ms),
    logger
  })
}

interface BootstrapUi {
  readonly entry: RendererEntry
  readonly focusMain: () => void
  readonly decideQuit: (action: QuitAction) => Promise<void>
}

const createApp = (decideQuit: (action: QuitAction) => Promise<void>) =>
  createAppModule({
    readInfo: readAppInfo,
    loadLicenses: () => loadLicenseReport(LICENSE_FILES),
    openExternal: openExternalSafely,
    decideQuit
  })

function createBootstrapEditor(input: {
  readonly entry: RendererEntry
  readonly local: ReturnType<typeof createLocalModules>
  readonly locale: () => Promise<string>
  readonly onWindowClosed: (windowId: string) => void
  readonly logger: Logger
}) {
  return createStudioEditor({
    entry: input.entry,
    projects: input.local.projects,
    currentDevPackPath: async () => (await input.local.devpacks.current())?.path ?? null,
    locale: input.locale,
    onWindowClosed: input.onWindowClosed,
    logger: input.logger
  })
}

function createChatPublisher(
  studioEditor: ReturnType<typeof createStudioEditor>,
  publish: Publish
): (chatId: string, event: AgentChatStreamEvent) => void {
  return (chatId, event) => {
    const prefix = 'editor_'
    if (chatId.startsWith(prefix)) {
      const windowId = chatId.slice(prefix.length)
      if (studioEditor.sendToWindow(windowId, 'agent-chat:event', event)) return
    }
    publish('agent-chat:event', event)
  }
}

function createBootstrapMcpAndAgent(input: {
  readonly paths: AppPaths
  readonly logger: Logger
  readonly decideQuit: BootstrapUi['decideQuit']
  readonly focusMain: () => void
  readonly publish: Publish
  readonly secrets: ReturnType<typeof createSecretStore>
  readonly settings: ReturnType<typeof createSettings>
  readonly vcs: ReturnType<typeof createVcsModules>
  readonly local: ReturnType<typeof createLocalModules>
  readonly studioEditor: ReturnType<typeof createStudioEditor>
  readonly bindEditorClosed: (handler: (windowId: string) => void) => void
  readonly session: ReturnType<typeof createSession>
  readonly marketing: ReturnType<typeof createPlatformModules>['marketing']
  readonly webapp: ReturnType<typeof createPlatformModules>['webapp']
  readonly updater: ReturnType<typeof createUpdater>
}) {
  const routes = collectCoreRoutes(input)
  const mcp = createMcp({
    paths: input.paths,
    logger: input.logger,
    routes,
    publish: input.publish,
    secrets: input.secrets,
    focusWindow: input.focusMain,
    identity: input.session.activeIdentity
  })
  const agentChat = createAgentChat({
    paths: input.paths,
    mcp: mcp.service,
    projects: input.local.projects,
    studioEditor: input.studioEditor.service,
    publish: input.publish,
    publishToChat: createChatPublisher(input.studioEditor, input.publish),
    activeMcpToken: () => mcp.service.activeToken(),
    logger: input.logger
  })
  input.bindEditorClosed((windowId) => {
    void agentChat.service.reset(editorChatId(windowId))
  })
  return {
    routes: [...routes, ...mcp.routes, ...agentChat.routes],
    settings: input.settings.service,
    testingControl: input.local.testingControl,
    publish: input.publish,
    start: () =>
      Promise.all([
        input.session.start(),
        mcp.start(),
        input.updater.service.start(),
        input.local.start()
      ]),
    stop: () => {
      agentChat.dispose()
      input.studioEditor.dispose()
      input.local.stop()
      void mcp.stop()
    }
  }
}

function collectCoreRoutes(input: {
  readonly paths: AppPaths
  readonly logger: Logger
  readonly decideQuit: BootstrapUi['decideQuit']
  readonly settings: ReturnType<typeof createSettings>
  readonly vcs: ReturnType<typeof createVcsModules>
  readonly local: ReturnType<typeof createLocalModules>
  readonly studioEditor: ReturnType<typeof createStudioEditor>
  readonly session: ReturnType<typeof createSession>
  readonly marketing: ReturnType<typeof createPlatformModules>['marketing']
  readonly webapp: ReturnType<typeof createPlatformModules>['webapp']
  readonly updater: ReturnType<typeof createUpdater>
}): AnyRoute[] {
  return [
    createApp(input.decideQuit),
    input.settings,
    input.vcs.git,
    input.vcs.github,
    ...input.local.list,
    input.studioEditor,
    createDevDocs(input.paths, input.logger),
    input.session,
    input.marketing,
    input.webapp,
    input.updater
  ].flatMap((m) => m.routes)
}

/** focusMain：把主窗口带到前台（没有时打开），MCP 调用或退出确认时使用。 */
function createModules(paths: AppPaths, logger: Logger, ui: BootstrapUi) {
  const { entry } = ui
  const windows = () => appWindows(entry)
  const session = createSession(paths, logger, windows)
  const publish = createPublisher((channel) => targetsForChannel(entry, channel))
  const settings = createSettings(paths, logger, publish)
  const locale = async () => (await settings.service.get()).locale
  const dialogs = createFileDialogs(() => windows()[0], locale)
  const projects = lateBound<ProjectsService>('项目模块')
  const { marketing, webapp } = createPlatformModules(session, { dialogs, logger, projects })
  const secrets = createSecretStore({ file: paths.secretsFile, logger })
  const vcs = createVcsModules(paths, logger, { settings: settings.service, dialogs, secrets })
  const platform = { download: webapp.downloadPackage, coverImage: webapp.coverImage }
  const chooseSave = createSavePathChooser(() => windows()[0], locale)
  const local = createLocalModules(logger, {
    paths,
    entry,
    settings: settings.service,
    dialogs,
    editor: createVsCodeLauncher(),
    vcs,
    identity: session.activeIdentity,
    publish,
    platform,
    chooseSave
  })
  projects.set(local.projects)
  const editorClosed = lateBound<(windowId: string) => void>('编辑器窗口关闭回调')
  const studioEditor = createBootstrapEditor({
    entry,
    local,
    locale,
    onWindowClosed: (windowId) => editorClosed.get()(windowId),
    logger
  })
  const updater = createUpdater(settings.service, logger, publish)
  return createBootstrapMcpAndAgent({
    paths,
    logger,
    decideQuit: ui.decideQuit,
    focusMain: ui.focusMain,
    publish,
    secrets,
    settings,
    vcs,
    local,
    studioEditor,
    bindEditorClosed: (handler) => editorClosed.set(handler),
    session,
    marketing,
    webapp,
    updater
  })
}

function registerLifecycle(openWindow: () => BrowserWindow, focusMain: () => void): void {
  app.on('second-instance', focusMain)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

function applyChromiumSwitches(): void {
  app.commandLine.appendSwitch('js-flags', '--max-old-space-size=384')
  app.commandLine.appendSwitch('disk-cache-size', String(64 * 1024 * 1024))
  app.commandLine.appendSwitch('media-cache-size', String(16 * 1024 * 1024))
  app.commandLine.appendSwitch(
    'disable-features',
    'SpareRendererForSitePerProcess,MediaRouter,AutofillServerCommunication,OptimizationHints,Translate'
  )
}

export async function bootstrap(): Promise<void> {
  if (!app.requestSingleInstanceLock()) return void app.quit()
  applyChromiumSwitches()
  registerAppScheme()
  await app.whenReady()
  // 只有 Windows 版的 Electron 提供这个方法
  if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID)
  installGlobalSecurity()

  const paths = resolvePaths(app.getPath('userData'))
  const logger = createLogger({ dir: paths.logsDir, console: !app.isPackaged })
  const entry = resolveRendererEntry()
  serveRenderer(entry.dir)
  const router = createIpcRouter({
    ipcMain,
    logger,
    isTrustedSender: (url) => isTrustedRendererUrl(url, entry)
  })
  // 主窗口在组合根里持有一个引用：日志等工具窗口也是应用窗口，不能按“第一个窗口”找主窗口
  let main: BrowserWindow | null = null
  let attachQuit: (window: BrowserWindow) => void = () => undefined
  const openWindow = (): BrowserWindow => {
    const window = createMainWindow(entry)
    attachQuit(window)
    window.on('closed', () => (main = null))
    main = window
    return window
  }
  const focusMain = () => (main && !main.isDestroyed() ? bringToFront(main) : void openWindow())
  const quitTarget = lateBound<{ decide: (action: QuitAction) => Promise<void> }>('退出确认')
  const modules = createModules(paths, logger, {
    entry,
    focusMain,
    decideQuit: (action) => quitTarget.get().decide(action)
  })
  const quitGuard = createQuitGuard({
    runningCount: () => modules.testingControl.runningCount(),
    stopAll: () => modules.testingControl.stopAll(),
    locale: async () => (await modules.settings.get()).locale,
    mainWindow: () => main,
    focusMain,
    publish: modules.publish,
    logger
  })
  quitTarget.set(quitGuard)
  attachQuit = quitGuard.attachWindow
  router.register(modules.routes)
  // 窗口创建前读出保存的主题，新窗口一开始就是对应的底色与标题栏
  initWindowTheme((await modules.settings.get()).theme)

  registerLifecycle(openWindow, focusMain)
  quitGuard.attachApp()
  // 真正退出前结束子进程、停掉 MCP 监听并关闭主日志流
  app.on('will-quit', () => {
    modules.stop()
    logger.close()
  })
  openWindow()
  logger.info('app', `启动完成，版本 ${app.getVersion()}`)
  modules.start().catch((error: unknown) => logger.error('app', `启动检查失败：${String(error)}`))
}
