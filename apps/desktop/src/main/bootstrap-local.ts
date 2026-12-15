/** 组合根的本地资源部分：Git 与 GitHub、资源库、项目、开发包、开发测试、模拟审查与存储；模块之间只经这里的端口协作。 */
import { join } from 'node:path'
import { isOk, mapOk, type Result } from '@workbench/shared'
import { app, session } from 'electron'
import { createDevTestModules } from './bootstrap-devtest'
import { createPluginsBootstrap } from './bootstrap-plugins'
import { TOOLKITS_DIR } from './bootstrap-toolkits'
import { createDevPacksCdnClient } from './infra/devpacks-cdn'
import { createDevPacksWorkerHost } from './infra/devpacks-worker-host'
import { findExecutable, hostInfo } from './infra/executables'
import type { DialogTitle, FileDialogs } from './infra/file-dialogs'
import { encodeImage } from './infra/image-codec'
import { createJsonStore } from './infra/json-store'
import { launchDetached } from './infra/launch-detached'
import { currentLogFile, type Logger } from './infra/logger'
import { createMcStudioLocator, type McStudioLocator } from './infra/mcstudio-locator'
import type { AppPaths } from './infra/paths'
import { runProcess, runStreaming } from './infra/process-runner'
import type { SecretStore } from './infra/secret-store'
import { openPath, trashPath } from './infra/shell-paths'
import type { VsCodeLauncher } from './infra/vscode-launcher'
import { createWebApi } from './infra/web-api'
import type { Publish } from './ipc/events'
import { lateBound } from './late-bound'
import {
  createDevPacksModule,
  devPacksChannelsCacheSchema,
  devPacksScanCacheSchema,
  emptyScanCache,
  type DevPacksDeps
} from './modules/devpacks'
import { createGitModule } from './modules/git'
import { createGithubModule, GITHUB_PREFIXES } from './modules/github'
import { createLibraryModule } from './modules/library'
import { PLUGINS_DIR, type TestingPluginsPort } from './modules/plugins'
import {
  createProjectsModule,
  emptyProjectIndex,
  projectIndexSchema,
  type ProjectsDeps,
  type ProjectsService
} from './modules/projects'
import type { PythonEnvService } from './modules/python-env'
import { createReviewModule, REVIEW_DIR } from './modules/review'
import type { SettingsService } from './modules/settings'
import { createStorageModule, storageRootOf } from './modules/storage'
import { TESTING_DIR, type TestData, type TestingControl } from './modules/testing'
import type { RendererEntry } from './windows/main-window'
import { openExternalSafely } from './windows/security'

type ChooseDir = (title: DialogTitle) => ReturnType<FileDialogs['choosePath']>

/** Git 与 GitHub：Git 路径保存在设置里，GitHub 令牌经 safeStorage 加密保存。 */
export function createVcsModules(
  paths: AppPaths,
  logger: Logger,
  deps: { settings: SettingsService; dialogs: FileDialogs; secrets: SecretStore }
) {
  const git = createGitModule({
    run: runProcess,
    stream: runStreaming,
    find: findExecutable,
    host: hostInfo(),
    customPath: {
      get: async () => (await deps.settings.get()).gitPath,
      set: async (gitPath) => void (await deps.settings.update({ gitPath }))
    },
    choose: () =>
      deps.dialogs.choosePath({
        title: 'gitExecutable',
        kind: 'file',
        extensions: process.platform === 'win32' ? ['exe'] : []
      })
  })
  const github = createGithubModule({
    clientId: __NW_GITHUB_CLIENT_ID__.trim(),
    api: createWebApi(GITHUB_PREFIXES),
    secrets: deps.secrets,
    openExternal: (url) => void openExternalSafely(url),
    logger
  })
  return { git, github }
}

interface LocalPorts {
  readonly paths: AppPaths
  readonly entry: RendererEntry
  readonly settings: SettingsService
  readonly dialogs: FileDialogs
  readonly editor: VsCodeLauncher
  readonly vcs: ReturnType<typeof createVcsModules>
  readonly identity: () => Promise<{ platformKey: string; name: string } | null>
  readonly publish: Publish
  readonly platform: ProjectsDeps['platform']
  readonly chooseSave: ProjectsDeps['chooseSave']
  readonly mcpPermissions?: () => Promise<Readonly<Record<string, 'allow' | 'ask' | 'deny'>>>
  readonly onPluginsChanged?: () => void
}

function createProjects(
  logger: Logger,
  p: LocalPorts & {
    chooseDir: ChooseDir
    locateMcStudio: McStudioLocator
    library: ProjectsDeps['library']
    testing: ProjectsDeps['testing']
  }
) {
  return createProjectsModule({
    library: p.library,
    openIndex: (file) =>
      createJsonStore({ file, schema: projectIndexSchema, defaults: emptyProjectIndex, logger }),
    repo: () => p.vcs.git.service.repo(),
    github: p.vcs.github.service,
    identity: p.identity,
    locateMcStudio: p.locateMcStudio,
    chooseDir: p.chooseDir,
    chooseFile: (title, extensions) =>
      p.dialogs.choosePath({ title, kind: 'file', extensions: [...extensions] }),
    chooseSave: p.chooseSave,
    platform: p.platform,
    images: { encode: encodeImage },
    openPath,
    editor: p.editor,
    trash: trashPath,
    testing: p.testing,
    publish: (progress) => p.publish('projects:import-progress', progress),
    publishClone: (progress) => p.publish('projects:clone-progress', progress),
    publishChanged: (change) => p.publish('projects:changed', change),
    appVersion: app.getVersion(),
    logger
  })
}

function createDevPacks(
  logger: Logger,
  p: LocalPorts & {
    chooseDir: ChooseDir
    locateMcStudio: McStudioLocator
    storageRoot: () => Promise<Result<string>>
    runningDevpacks: DevPacksDeps['runningDevpacks']
  }
) {
  return createDevPacksModule({
    platform: process.platform,
    locate: p.locateMcStudio,
    settings: p.settings,
    chooseDir: () => p.chooseDir('devpackDir'),
    chooseDownloadDir: () => p.chooseDir('devpackDownloadDir'),
    openPath,
    launch: launchDetached,
    publish: (progress) => p.publish('devpacks:verify-progress', progress),
    publishDownload: (progress) => p.publish('devpacks:download-progress', progress),
    publishSizes: (sizes) => p.publish('devpacks:sizes-updated', sizes),
    publishChanged: (overview) => p.publish('devpacks:changed', overview),
    workerHost: createDevPacksWorkerHost(logger),
    cdn: createDevPacksCdnClient(),
    channelsStore: createJsonStore({
      file: p.paths.devpacksChannelsFile,
      schema: devPacksChannelsCacheSchema.nullable(),
      defaults: () => null,
      logger
    }),
    scanStore: createJsonStore({
      file: p.paths.devpacksScanFile,
      schema: devPacksScanCacheSchema,
      defaults: emptyScanCache,
      logger
    }),
    defaultDownloadDir: async () => {
      const root = await p.storageRoot()
      return isOk(root) ? join(root.value, 'devpacks') : join(p.paths.userDataDir, 'devpacks')
    },
    storageRootDir: async () => {
      const root = await p.storageRoot()
      return isOk(root) ? root.value : null
    },
    userDataDir: p.paths.userDataDir,
    runningDevpacks: p.runningDevpacks,
    logger
  })
}

function createCoreLocal(logger: Logger, p: LocalPorts, chooseDir: ChooseDir) {
  const library = createLibraryModule({
    host: hostInfo(),
    execPath: process.execPath,
    settings: p.settings,
    chooseDir: () => chooseDir('libraryDir'),
    openPath
  })
  const ports = { ...p, chooseDir }
  const locateMcStudio = createMcStudioLocator(runProcess)
  const storageRoot = storageRootOf({ settings: p.settings, libraryRoot: library.root })
  const testingControl = lateBound<TestingControl>('开发测试模块')
  const projects = createProjects(logger, {
    ...ports,
    locateMcStudio,
    library: library.service,
    testing: {
      hasRunning: (id) => testingControl.get().hasRunning(id),
      stopForProject: (id) => testingControl.get().stopAll(id)
    }
  })
  const devpacks = createDevPacks(logger, {
    ...ports,
    locateMcStudio,
    storageRoot,
    runningDevpacks: () => testingControl.get().runningDevpacks()
  })
  return { library, ports, storageRoot, testingControl, projects, devpacks }
}

/** 存储总览：测试数据由开发测试模块统计与清理，开发套件与测试数据随存储位置一起迁移。 */
function createStorage(
  p: LocalPorts & { chooseDir: ChooseDir },
  input: {
    libraryRoot: () => ReturnType<ReturnType<typeof createLibraryModule>['root']>
    testData: TestData
    pluginsBusy: () => boolean
  }
) {
  return createStorageModule({
    settings: p.settings,
    libraryRoot: input.libraryRoot,
    chooseDir: () => p.chooseDir('storageRoot'),
    openPath,
    testData: input.testData,
    pluginsBusy: input.pluginsBusy,
    movable: [TESTING_DIR, TOOLKITS_DIR, REVIEW_DIR, PLUGINS_DIR],
    toolkitsDir: TOOLKITS_DIR,
    appLogsDir: p.paths.logsDir,
    cacheDirs: async () => [p.paths.docsCacheDir],
    chromiumCache: {
      size: () => session.defaultSession.getCacheSize(),
      clear: () => session.defaultSession.clearCache()
    },
    currentAppLog: currentLogFile
  })
}

/** 启动脚本随应用发布在 resources/review/；打包后位于 app.asar.unpacked 中，Python 才能直接读取。 */
const REVIEW_LAUNCHER = join(__dirname, '../../resources/review/review_launcher.py').replace(
  /app\.asar([\\/])/,
  'app.asar.unpacked$1'
)

/** 模拟审查：经端口使用项目的打包、资源库的 tmp/、存储根目录与 Python 环境。 */
function createReview(
  logger: Logger,
  p: LocalPorts,
  input: {
    projects: ProjectsService
    tmpRoot: () => Promise<Result<string>>
    storageRoot: () => Promise<Result<string>>
    python: PythonEnvService
  }
) {
  return createReviewModule({
    projects: {
      prepareReviewPlan: (id, signal) => input.projects.prepareReviewPlan(id, signal),
      dirOf: async (id) => mapOk(await input.projects.packsOf(id), (v) => v.dir)
    },
    tmpRoot: input.tmpRoot,
    storageRoot: input.storageRoot,
    python: input.python,
    launcher: REVIEW_LAUNCHER,
    publish: (progress) => p.publish('review:progress', progress),
    openInEditor: p.editor.goto,
    openPath,
    logger
  })
}

function wireTestingAndPlugins(
  logger: Logger,
  p: LocalPorts,
  core: ReturnType<typeof createCoreLocal>
) {
  const { storageRoot, testingControl, projects, devpacks } = core
  const testingPlugins = lateBound<TestingPluginsPort>('开发测试插件端口')
  const devTest = createDevTestModules({
    ...p,
    logger,
    openInEditor: p.editor.goto,
    storageRoot,
    projects: projects.service,
    devpacks: devpacks.service,
    plugins: {
      getLaunchContributions: (ctx) => testingPlugins.get().getLaunchContributions(ctx),
      notifyTestEnded: (event) => testingPlugins.get().notifyTestEnded(event),
      notifyBeforeWriteBack: (ctx) => testingPlugins.get().notifyBeforeWriteBack(ctx)
    }
  })
  testingControl.set(devTest.testing.control)
  const pluginsBootstrap = createPluginsBootstrap({
    entry: p.entry,
    storageRoot,
    userDataDir: p.paths.userDataDir,
    dialogs: p.dialogs,
    projects: () => projects.service,
    testing: () => devTest.testing.control,
    githubToken: () => p.vcs.github.service.token(),
    mcdkVersion: async () => (await devTest.mcdk.service.status()).version,
    devpackVersion: async () => (await devpacks.service.current())?.version ?? null,
    mcpPermissions: p.mcpPermissions,
    publish: p.publish,
    onPluginsChanged: () => p.onPluginsChanged?.(),
    logger
  })
  testingPlugins.set(pluginsBootstrap.plugins.testingPort)
  return { ...devTest, pluginsBootstrap }
}

/** 本地资源：创建顺序即依赖顺序（资源库 → 项目、开发包 → 开发测试与插件 → 模拟审查、存储总览）。 */
export function createLocalModules(logger: Logger, p: LocalPorts) {
  const chooseDir: ChooseDir = (title) => p.dialogs.choosePath({ title, kind: 'directory' })
  const core = createCoreLocal(logger, p, chooseDir)
  const { library, ports, storageRoot, projects, devpacks } = core
  const { mcdk, tracy, pythonEnv, testing, pluginsBootstrap } = wireTestingAndPlugins(
    logger,
    p,
    core
  )
  const review = createReview(logger, p, {
    projects: projects.service,
    tmpRoot: async () => mapOk(await library.service.paths(), (v) => v.tmp),
    storageRoot,
    python: pythonEnv.service
  })
  const storage = createStorage(ports, {
    libraryRoot: library.root,
    testData: testing.testData,
    pluginsBusy: pluginsBootstrap.plugins.storageBusy
  })
  return {
    list: [
      library,
      projects,
      devpacks,
      mcdk,
      tracy,
      pythonEnv,
      testing,
      review,
      storage,
      pluginsBootstrap.plugins
    ],
    projects: projects.service,
    devpacks: devpacks.service,
    testingControl: testing.control,
    pluginsQuit: pluginsBootstrap.plugins.quitPort,
    mcpPlugins: pluginsBootstrap.plugins.mcpPort,
    editorPlugins: pluginsBootstrap.plugins.editorPort,
    registerPluginHandlers: pluginsBootstrap.registerHandlers,
    isTrustedPluginOrigin: pluginsBootstrap.isTrustedPluginOrigin,
    start: () => {
      devpacks.service.startAutoCheck()
      return Promise.all([
        review.service.sweep(),
        pythonEnv.service.sweep(),
        pluginsBootstrap.plugins.start()
      ])
    },
    stop: async () => {
      devpacks.service.dispose()
      review.service.stopAll()
      pythonEnv.service.cancelInstall()
      pluginsBootstrap.closeWindows()
      await pluginsBootstrap.plugins.dispose()
    }
  }
}
