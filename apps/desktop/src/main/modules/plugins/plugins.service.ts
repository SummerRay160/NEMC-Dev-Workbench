/** 插件模块门面服务与启动/销毁生命周期：向外提供 IPC 服务与跨模块窄适配器。 */
import type {
  PluginProjectAssetEntry,
  ProjectAssetFilter,
  ProjectSnapshot
} from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  PluginDeclarativeViewState,
  PluginDetail,
  PluginInspectSourceInput,
  PluginInstallConfirmInput,
  PluginInstallPreview,
  PluginListSnapshot,
  PluginMarketCatalog,
  PluginSharedToolView
} from '../../../shared/dto/plugins'
import {
  createEditorPluginsAdapter,
  createMcpPluginsAdapter,
  createTestingPluginsAdapter
} from './integrations'
import { loadMarketCatalog, resolveMarketCatalogIcons } from './market'
import { createInternalCore, type InternalCore } from './plugins.core'
import { buildPluginDetail, buildPluginSummary } from './plugins.presenter'
import type {
  EditorPluginsPort,
  McpPluginsPort,
  PluginsDeps,
  QuitPluginsPort,
  TestingPluginsPort
} from './plugins.ports'
import { createPanelActions, createProjectBridgeActions } from './runtime'
import { commitSharedToolArchive, listSharedToolsView, sweepPluginTmp } from './storage'

export interface PluginsService {
  list(): Promise<Result<PluginListSnapshot>>
  get(pluginId: string): Promise<Result<PluginDetail>>
  marketList(forceRefresh?: boolean): Promise<Result<PluginMarketCatalog>>
  inspectSource(input: PluginInspectSourceInput): Promise<Result<PluginInstallPreview>>
  pickArchive(): Promise<Result<string | null>>
  pickDevDir(): Promise<Result<string | null>>
  installConfirm(input: PluginInstallConfirmInput): Promise<Result<PluginDetail>>
  setEnabled(pluginId: string, enabled: boolean): Promise<Result<PluginDetail>>
  rollback(pluginId: string): Promise<Result<PluginDetail>>
  uninstall(pluginId: string, removeData?: boolean): Promise<Result<null>>
  runCommand(input: {
    readonly pluginId: string
    readonly commandId: string
    readonly projectId?: string | null
  }): Promise<Result<unknown>>
  openView(input: {
    readonly pluginId: string
    readonly viewId: string
    readonly mode: 'inline' | 'window'
    readonly projectId?: string | null
  }): Promise<Result<{ readonly windowId?: string }>>
  panelState(input: {
    readonly pluginId: string
    readonly viewId: string
    readonly projectId?: string | null
  }): Promise<Result<PluginDeclarativeViewState>>
  panelRpc(input: {
    readonly pluginId: string
    readonly viewId: string
    readonly action: string
    readonly payload?: unknown
    readonly projectId?: string | null
  }): Promise<Result<unknown>>
  panelClose(input: { readonly pluginId: string; readonly viewId: string }): Promise<Result<null>>
  projectList(pluginId: string): Promise<Result<readonly ProjectSnapshot[]>>
  projectSnapshot(input: {
    readonly pluginId: string
    readonly projectId: string
  }): Promise<Result<ProjectSnapshot | null>>
  projectAssets(input: {
    readonly pluginId: string
    readonly projectId: string
    readonly filter?: ProjectAssetFilter
  }): Promise<Result<readonly PluginProjectAssetEntry[]>>
  projectAssetMedia(input: {
    readonly pluginId: string
    readonly projectId: string
    readonly relativePath: string
    readonly viewId?: string
  }): Promise<Result<string | null>>
  cancelTask(taskId: string): Promise<Result<null>>
  dismissTask(taskId: string): Promise<Result<null>>
  clearFailedTasks(): Promise<Result<null>>
  sharedTools(
    input:
      | { readonly action: 'list' }
      | {
          readonly action: 'install'
          readonly toolId: string
          readonly version: string
          readonly sha256: string
          readonly archivePath?: string
        }
  ): Promise<Result<readonly PluginSharedToolView[]>>
}

export interface PluginsModuleRuntime {
  readonly service: PluginsService
  readonly testingPort: TestingPluginsPort
  readonly mcpPort: McpPluginsPort
  readonly editorPort: EditorPluginsPort
  readonly quitPort: QuitPluginsPort
  readonly storageBusy: () => boolean
  readonly start: () => Promise<void>
  readonly dispose: () => Promise<void>
}

async function detailOf(core: InternalCore, pluginId: string): Promise<Result<PluginDetail>> {
  const loaded = await core.getPlugin(pluginId)
  if (!loaded) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  const hasMcpTools = (loaded.manifest.contributes?.mcpTools?.length ?? 0) > 0
  const [paths, mcpPermissions] = await Promise.all([
    core.getPaths(),
    hasMcpTools && core.deps.mcpPermissions
      ? core.deps.mcpPermissions().catch(() => undefined)
      : Promise.resolve(undefined)
  ])
  return ok(
    await buildPluginDetail({
      record: loaded.record,
      manifest: loaded.manifest,
      baseRoot: paths.baseRoot,
      tasks: core.tasks,
      workerHost: core.workerHost,
      mcpPermissions
    })
  )
}

async function marketListAction(
  core: InternalCore,
  forceRefresh: boolean
): Promise<Result<PluginMarketCatalog>> {
  const [paths, state] = await Promise.all([core.getPaths(), core.stateStore.read()])
  core.deps.protocols.setIconCacheDir(paths.iconsCacheDir)
  const installed = new Map(Object.values(state.plugins).map((p) => [p.id, p.activeVersion]))
  const mirrorPrefix = core.deps.marketMirrorPrefix ? await core.deps.marketMirrorPrefix() : null
  const catalog = await loadMarketCatalog({
    forceRefresh,
    net: core.deps.net,
    cacheStore: core.marketCacheStore,
    mirrorPrefix,
    publicKeys: core.deps.marketPublicKeys ?? [],
    installedVersions: installed,
    logger: core.deps.logger,
    now: core.now
  })
  if (!isOk(catalog)) return catalog
  return ok(
    await resolveMarketCatalogIcons(catalog.value, {
      net: core.deps.net,
      iconsCacheDir: paths.iconsCacheDir,
      tmpRoot: paths.tmpRoot
    })
  )
}

function createQueryAndMarketActions(
  core: InternalCore
): Pick<
  PluginsService,
  'list' | 'get' | 'marketList' | 'inspectSource' | 'pickArchive' | 'pickDevDir'
> {
  return {
    async list() {
      const [paths, state] = await Promise.all([core.getPaths(), core.stateStore.read()])
      const plugins = await Promise.all(
        Object.values(state.plugins).map(async (record) => {
          const loaded = await core.getPlugin(record.id)
          return buildPluginSummary({
            record,
            manifest: loaded?.manifest ?? null,
            baseRoot: paths.baseRoot,
            tasks: core.tasks
          })
        })
      )
      return ok({
        plugins,
        tasks: core.tasks.listTasks(),
        runtime: {
          maxActiveWorkers: core.maxActiveWorkers,
          activeWorkers: core.workerHost.activeCount(),
          activeSidecars: core.deps.sidecar.activeCount(),
          totalRunningTasks: core.tasks.activeTaskCount()
        }
      })
    },
    get: (pluginId) => detailOf(core, pluginId),
    marketList: (forceRefresh = false) => marketListAction(core, forceRefresh),
    inspectSource: (input) => core.installManager.inspectSource(input),
    async pickArchive() {
      const picked = await core.deps.dialogs.chooseArchive()
      return isOk(picked) ? ok(picked.value) : picked.code === 'cancelled' ? ok(null) : picked
    },
    async pickDevDir() {
      const picked = await core.deps.dialogs.chooseDevDir()
      return isOk(picked) ? ok(picked.value) : picked.code === 'cancelled' ? ok(null) : picked
    }
  }
}

function createLifecycleActions(
  core: InternalCore
): Pick<
  PluginsService,
  | 'installConfirm'
  | 'setEnabled'
  | 'rollback'
  | 'uninstall'
  | 'cancelTask'
  | 'dismissTask'
  | 'clearFailedTasks'
> {
  return {
    async installConfirm(input) {
      const committed = await core.installManager.confirmInstall(input)
      return isOk(committed) ? detailOf(core, committed.value.id) : committed
    },
    async setEnabled(pluginId, enabled) {
      const updated = await core.lifecycleOps.setEnabled(pluginId, enabled)
      return isOk(updated) ? detailOf(core, pluginId) : updated
    },
    async rollback(pluginId) {
      const restored = await core.lifecycleOps.rollback(pluginId)
      return isOk(restored) ? detailOf(core, pluginId) : restored
    },
    uninstall: (pluginId, removeData) => core.lifecycleOps.uninstall(pluginId, removeData),
    cancelTask: async (taskId) => core.tasks.cancelTask(taskId),
    dismissTask: async (taskId) => core.tasks.dismissTask(taskId),
    clearFailedTasks: async () => core.tasks.clearFailedTasks()
  }
}

async function installSharedToolAction(params: {
  readonly core: InternalCore
  readonly input: {
    readonly toolId: string
    readonly version: string
    readonly sha256: string
    readonly archivePath?: string
  }
  readonly paths: { readonly baseRoot: string; readonly tmpRoot: string }
  readonly refs: readonly { id: string; version: string; sha256: string; pluginId: string }[]
}): Promise<Result<readonly PluginSharedToolView[]>> {
  const { core, input, paths, refs } = params
  let archivePath = input.archivePath?.trim()
  if (!archivePath) {
    const picked = await core.deps.dialogs.chooseArchive()
    if (!isOk(picked) || !picked.value.trim()) {
      return fail('invalid', '未找到可用的共享工具安装包', { code: 'shared_tool_not_found' })
    }
    archivePath = picked.value
  }
  const committed = await commitSharedToolArchive({
    baseRoot: paths.baseRoot,
    tmpRoot: paths.tmpRoot,
    toolId: input.toolId,
    version: input.version,
    expectedSha256: input.sha256,
    archivePath,
    reuseIfVerified: true,
    now: core.now
  })
  return isOk(committed) ? ok(await listSharedToolsView(paths.baseRoot, refs)) : committed
}

function createSharedToolsAction(core: InternalCore): Pick<PluginsService, 'sharedTools'> {
  return {
    async sharedTools(input) {
      const [paths, state] = await Promise.all([core.getPaths(), core.stateStore.read()])
      const refs: { id: string; version: string; sha256: string; pluginId: string }[] = []
      for (const record of Object.values(state.plugins)) {
        const loaded = await core.getPlugin(record.id)
        for (const tool of loaded?.manifest.contributes?.sharedTools ?? []) {
          refs.push({ ...tool, pluginId: record.id })
        }
      }
      const list = await listSharedToolsView(paths.baseRoot, refs)
      if (input.action === 'list') return ok(list)
      const hit = list.find(
        (t) =>
          t.id === input.toolId &&
          t.version === input.version &&
          t.sha256 === input.sha256.toLowerCase() &&
          t.installed
      )
      return hit ? ok(list) : installSharedToolAction({ core, input, paths, refs })
    }
  }
}

function createServiceFacade(core: InternalCore): PluginsService {
  const panelActions = createPanelActions({
    getPlugin: core.getPlugin,
    workerHost: core.workerHost,
    workerManager: core.workerManager,
    panels: core.panels,
    openToolWindow: core.deps.openToolWindow,
    revokeViewMedia: (pluginId, viewId) =>
      core.deps.protocols.revokeMediaArtifacts({ pluginId, viewId })
  })
  const projectActions = createProjectBridgeActions({
    getPlugin: core.getPlugin,
    projects: core.deps.projects,
    protocols: core.deps.protocols
  })
  return {
    ...createQueryAndMarketActions(core),
    ...createLifecycleActions(core),
    ...panelActions,
    ...projectActions,
    ...createSharedToolsAction(core)
  }
}

export function createPluginsRuntime(deps: PluginsDeps): PluginsModuleRuntime {
  const core = createInternalCore(deps)
  return {
    service: createServiceFacade(core),
    testingPort: createTestingPluginsAdapter({
      deps,
      workerManager: core.workerManager,
      listActivePlugins: core.listActivePlugins
    }),
    mcpPort: createMcpPluginsAdapter({
      listLoadedActiveSync: core.listLoadedActiveSync,
      workerManager: core.workerManager
    }),
    editorPort: createEditorPluginsAdapter(core.listLoadedActiveSync),
    quitPort: {
      activeTaskCount: () => core.tasks.activeTaskCount() + deps.sidecar.activeCount(),
      stopAllTasks: async () => {
        await Promise.all([core.tasks.stopAllTasks(), deps.sidecar.killAll()])
      }
    },
    storageBusy: () =>
      core.workerHost.activeCount() > 0 ||
      deps.sidecar.activeCount() > 0 ||
      core.tasks.activeTaskCount() > 0 ||
      core.installManager.busyCount() > 0,
    async start() {
      const paths = await core.getPaths()
      await sweepPluginTmp(paths.tmpRoot, paths.pendingDeleteRoot)
      await core.syncProtocolRoots()
      const state = await core.stateStore.read()
      for (const record of Object.values(state.plugins)) {
        const loaded = await core.getPlugin(record.id)
        if (
          loaded &&
          loaded.record.enabled &&
          loaded.record.state !== 'faulted' &&
          loaded.record.state !== 'installed_disabled' &&
          loaded.manifest.tier !== 'declarative' &&
          loaded.manifest.activationEvents.includes('onStartup')
        ) {
          await core.workerManager.ensureActive(record.id, 'onStartup')
        }
      }
      // 冷启动加载完插件清单缓存后同步刷新 MCP 动态工具表与编辑器插件槽位
      deps.onPluginsChanged?.()
    },
    async dispose() {
      await Promise.allSettled([
        deps.sidecar.killAll(),
        core.workerHost.killAll(),
        core.tasks.stopAllTasks(),
        core.installManager.dispose()
      ])
      core.tasks.dispose()
      core.workerHost.dispose()
      deps.protocols.revokeMediaArtifacts()
    }
  }
}
