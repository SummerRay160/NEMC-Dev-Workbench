/** 插件模块内部运行时上下文装配：存储、任务中心、Worker 编排器与生命周期操作。 */
import { join } from 'node:path'
import type { PluginManifest } from '@workbench/plugin-contract'
import type { LoadedActivePlugin } from './integrations'
import { createInstallManager, createLifecycleOps } from './lifecycle'
import { createMarketCacheStore, readManifestFromDir } from './market'
import { resolveOrFallbackManifest } from './plugins.presenter'
import type { PluginsDeps, PluginWorkerHostPort } from './plugins.ports'
import {
  createHostRpcHandler,
  createPanelBridge,
  createTaskRegistry,
  createWorkerManager,
  type RuntimePluginLookup
} from './runtime'
import {
  createPluginKvStore,
  createPluginsStateStore,
  resolvePluginRootDir,
  resolvePluginStoragePaths,
  type PersistedPluginRecord,
  type PluginStoragePaths
} from './storage'

export interface InternalCore {
  readonly deps: PluginsDeps
  readonly now: () => number
  readonly maxActiveWorkers: number
  readonly stateStore: ReturnType<typeof createPluginsStateStore>
  readonly marketCacheStore: ReturnType<typeof createMarketCacheStore>
  readonly manifestCache: Map<string, PluginManifest>
  readonly tasks: ReturnType<typeof createTaskRegistry>
  readonly panels: ReturnType<typeof createPanelBridge>
  readonly workerHost: PluginWorkerHostPort
  readonly workerManager: ReturnType<typeof createWorkerManager>
  readonly lifecycleOps: ReturnType<typeof createLifecycleOps>
  readonly installManager: ReturnType<typeof createInstallManager>
  readonly getPaths: () => Promise<PluginStoragePaths>
  readonly getPlugin: (pluginId: string) => Promise<RuntimePluginLookup | null>
  readonly syncProtocolRoots: () => Promise<void>
  readonly listLoadedActiveSync: () => readonly LoadedActivePlugin[]
  readonly listActivePlugins: () => Promise<readonly LoadedActivePlugin[]>
}

function createRuntimeStores(deps: PluginsDeps, now: () => number) {
  let cachedPaths: PluginStoragePaths | null = null
  const getPaths = async (): Promise<PluginStoragePaths> => {
    cachedPaths = await resolvePluginStoragePaths({
      storageRoot: deps.storageRoot,
      userDataDir: deps.userDataDir
    })
    return cachedPaths
  }
  const getBaseRoot = (): string => cachedPaths?.baseRoot ?? join(deps.userDataDir, 'plugins')
  const getIconsCacheDir = (): string =>
    cachedPaths?.iconsCacheDir ?? join(deps.userDataDir, 'cache', 'plugins-icons')
  const stateStore = createPluginsStateStore(
    join(deps.userDataDir, 'plugins-state.json'),
    deps.logger
  )
  const marketCacheStore = createMarketCacheStore(
    join(deps.userDataDir, 'cache', 'plugins-registry.json'),
    deps.logger
  )
  const kvStore = createPluginKvStore(getBaseRoot)
  const panels = createPanelBridge(deps.publish, now)
  const emitChanged = (pluginId: string | null): void => {
    deps.publish('plugins:changed', { pluginId })
    deps.onPluginsChanged?.()
  }
  return {
    getPaths,
    getBaseRoot,
    getIconsCacheDir,
    stateStore,
    marketCacheStore,
    kvStore,
    panels,
    emitChanged
  }
}

const isRunnable = (r: PersistedPluginRecord): boolean =>
  r.enabled &&
  r.state !== 'installed_disabled' &&
  r.state !== 'faulted' &&
  r.state !== 'incompatible'

function applyPluginProtocolRoots(
  protocols: PluginsDeps['protocols'],
  paths: { readonly baseRoot: string; readonly iconsCacheDir: string },
  plugins: Readonly<Record<string, PersistedPluginRecord>>
): void {
  const pluginRoots: Record<string, string> = {}
  const iconRoots: Record<string, string> = {}
  for (const r of Object.values(plugins)) {
    const root = resolvePluginRootDir(paths.baseRoot, r)
    iconRoots[r.id] = root
    if (isRunnable(r)) pluginRoots[r.id] = root
  }
  protocols.setPluginRoots(pluginRoots)
  protocols.setIconRoots(iconRoots)
  protocols.setIconCacheDir(paths.iconsCacheDir)
}

function createPluginLookupHelpers(input: {
  readonly stores: ReturnType<typeof createRuntimeStores>
  readonly manifestCache: Map<string, PluginManifest>
  readonly deps: PluginsDeps
  readonly setStateCache: (s: Readonly<Record<string, PersistedPluginRecord>>) => void
}) {
  const { stores, manifestCache, deps, setStateCache } = input
  const getPlugin = async (pluginId: string): Promise<RuntimePluginLookup | null> => {
    const state = await stores.stateStore.read()
    setStateCache(state.plugins)
    const record = state.plugins[pluginId]
    if (!record) return null
    const paths = await stores.getPaths()
    const rootDir = resolvePluginRootDir(paths.baseRoot, record)
    let manifest = manifestCache.get(pluginId)
    if (!manifest || manifest.version !== record.activeVersion) {
      manifest = await resolveOrFallbackManifest(readManifestFromDir, rootDir, record)
      manifestCache.set(pluginId, manifest)
    }
    return { record, manifest, rootDir }
  }
  const saveRecord = async (
    pluginId: string,
    change: (prev: PersistedPluginRecord) => PersistedPluginRecord
  ): Promise<void> => {
    let updatedPlugins: Readonly<Record<string, PersistedPluginRecord>> | null = null
    await stores.stateStore.update((prev) => {
      const current = prev.plugins[pluginId]
      if (!current) return prev
      const nextPlugins = { ...prev.plugins, [pluginId]: change(current) }
      updatedPlugins = nextPlugins
      setStateCache(nextPlugins)
      return { ...prev, plugins: nextPlugins }
    })
    if (updatedPlugins) {
      applyPluginProtocolRoots(
        deps.protocols,
        { baseRoot: stores.getBaseRoot(), iconsCacheDir: stores.getIconsCacheDir() },
        updatedPlugins
      )
    }
  }
  const syncProtocolRoots = async (): Promise<void> => {
    const [paths, state] = await Promise.all([stores.getPaths(), stores.stateStore.read()])
    setStateCache(state.plugins)
    applyPluginProtocolRoots(deps.protocols, paths, state.plugins)
  }
  return { getPlugin, saveRecord, syncProtocolRoots }
}

interface ManagerRefs {
  workerHost?: PluginWorkerHostPort
  workerManager?: ReturnType<typeof createWorkerManager>
  lifecycleOps?: ReturnType<typeof createLifecycleOps>
}

function createHostBridgeCallbacks(input: {
  readonly deps: PluginsDeps
  readonly stores: ReturnType<typeof createRuntimeStores>
  readonly tasks: ReturnType<typeof createTaskRegistry>
  readonly getPlugin: (id: string) => Promise<RuntimePluginLookup | null>
  readonly refs: ManagerRefs
}): PluginWorkerHostPort {
  const { deps, stores, tasks, getPlugin, refs } = input
  const host = deps.createWorkerHost({
    maxActiveWorkers: deps.maxActiveWorkers ?? 3,
    isIdle: (id) => tasks.activeTaskCount(id) === 0 && !stores.panels.hasOpenViews(id),
    onHostCall: createHostRpcHandler({
      deps,
      tasks,
      panels: stores.panels,
      kvStore: stores.kvStore,
      getBaseRoot: stores.getBaseRoot,
      getPlugin,
      notifySidecarOutput: (pluginId, payload) => {
        if (host.isRunning(pluginId)) {
          host.notifyPlugin(pluginId, { capability: 'sidecar', method: 'output', payload })
        }
      }
    }),
    onFaulted: (info) => void refs.workerManager?.handleFaulted(info),
    onIdleShutdown: (id) => void refs.workerManager?.handleIdleShutdown(id),
    onUnexpectedExit: (id, code) => void refs.workerManager?.handleUnexpectedExit(id, code)
  })
  refs.workerHost = host
  return host
}

function wireLifecycleAndWorkers(input: {
  readonly deps: PluginsDeps
  readonly stores: ReturnType<typeof createRuntimeStores>
  readonly tasks: ReturnType<typeof createTaskRegistry>
  readonly manifestCache: Map<string, PluginManifest>
  readonly getPlugin: (id: string) => Promise<RuntimePluginLookup | null>
  readonly saveRecord: (
    id: string,
    change: (p: PersistedPluginRecord) => PersistedPluginRecord
  ) => Promise<void>
  readonly syncProtocolRoots: () => Promise<void>
  readonly refs: ManagerRefs
}) {
  const { deps, stores, tasks, manifestCache, getPlugin, saveRecord, syncProtocolRoots, refs } =
    input
  const workerHost = createHostBridgeCallbacks({ deps, stores, tasks, getPlugin, refs })
  const onRegistryMutated = async (pluginId: string, manifest?: PluginManifest): Promise<void> => {
    if (manifest) manifestCache.set(pluginId, manifest)
    else manifestCache.delete(pluginId)
    await syncProtocolRoots()
    stores.emitChanged(pluginId)
  }
  const onUpgradeFail = (prefix: string) => async (id: string, reason: string) => {
    await refs.lifecycleOps?.rollback(id, `${prefix}${reason}`)
  }
  const workerManager = createWorkerManager({
    deps,
    workerHost,
    tasks,
    getBaseRoot: stores.getBaseRoot,
    getPlugin,
    saveRecord,
    onUpgradeActivationFailed: onUpgradeFail('升级后首次激活失败，已自动回滚：'),
    syncProtocolRoots,
    emitChanged: stores.emitChanged
  })
  refs.workerManager = workerManager
  const baseDeps = {
    deps,
    stateStore: stores.stateStore,
    getPaths: stores.getPaths,
    workerHost,
    workerManager,
    panels: stores.panels,
    onRegistryMutated
  }
  const lifecycleOps = createLifecycleOps({ ...baseDeps, tasks })
  refs.lifecycleOps = lifecycleOps
  const installManager = createInstallManager({
    ...baseDeps,
    marketCacheStore: stores.marketCacheStore,
    onRollbackNeeded: onUpgradeFail('升级迁移失败，已自动回滚：')
  })
  return { workerHost, workerManager, lifecycleOps, installManager }
}

function createActiveReaders(input: {
  readonly stores: ReturnType<typeof createRuntimeStores>
  readonly manifestCache: Map<string, PluginManifest>
  readonly getPlugin: (id: string) => Promise<RuntimePluginLookup | null>
  readonly getStateCache: () => Readonly<Record<string, PersistedPluginRecord>>
  readonly setStateCache: (s: Readonly<Record<string, PersistedPluginRecord>>) => void
}) {
  return {
    listLoadedActiveSync(): readonly LoadedActivePlugin[] {
      const base = input.stores.getBaseRoot()
      return Object.values(input.getStateCache()).flatMap((record) => {
        const manifest = isRunnable(record) ? input.manifestCache.get(record.id) : undefined
        return manifest ? [{ record, manifest, rootDir: resolvePluginRootDir(base, record) }] : []
      })
    },
    async listActivePlugins(): Promise<readonly LoadedActivePlugin[]> {
      const state = await input.stores.stateStore.read()
      input.setStateCache(state.plugins)
      const out: LoadedActivePlugin[] = []
      for (const record of Object.values(state.plugins)) {
        if (!isRunnable(record)) continue
        const loaded = await input.getPlugin(record.id)
        if (loaded) out.push(loaded)
      }
      return out
    }
  }
}

export function createInternalCore(deps: PluginsDeps): InternalCore {
  const now = deps.now ?? Date.now
  const maxActiveWorkers = deps.maxActiveWorkers ?? 3
  const stores = createRuntimeStores(deps, now)
  const manifestCache = new Map<string, PluginManifest>()
  let stateCache: Readonly<Record<string, PersistedPluginRecord>> = {}
  const refs: ManagerRefs = {}
  const tasks = createTaskRegistry({
    publish: deps.publish,
    onCancelToWorker: (pluginId, taskId) => {
      if (refs.workerHost?.isRunning(pluginId)) {
        refs.workerHost.notifyPlugin(pluginId, {
          capability: 'tasks',
          method: 'cancelled',
          payload: { taskId }
        })
      }
    },
    now
  })
  const helpers = createPluginLookupHelpers({
    stores,
    manifestCache,
    deps,
    setStateCache: (s) => void (stateCache = s)
  })
  const wired = wireLifecycleAndWorkers({ deps, stores, tasks, manifestCache, ...helpers, refs })
  const readers = createActiveReaders({
    stores,
    manifestCache,
    getPlugin: helpers.getPlugin,
    getStateCache: () => stateCache,
    setStateCache: (s) => void (stateCache = s)
  })
  return {
    deps,
    now,
    maxActiveWorkers,
    stateStore: stores.stateStore,
    marketCacheStore: stores.marketCacheStore,
    manifestCache,
    tasks,
    panels: stores.panels,
    ...wired,
    getPaths: stores.getPaths,
    getPlugin: helpers.getPlugin,
    syncProtocolRoots: helpers.syncProtocolRoots,
    ...readers
  }
}
