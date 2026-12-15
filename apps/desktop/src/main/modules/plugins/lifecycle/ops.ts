/** 插件启用/禁用、手动与自动版本回滚、DLL 占用检测及 Windows 延迟卸载操作。 */
import type { PluginManifest } from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { pathExists } from '../../../infra/fs-probe'
import type { JsonStore } from '../../../infra/json-store'
import { readManifestFromDir } from '../market'
import type { PluginWorkerHostPort, PluginsDeps } from '../plugins.ports'
import type { PanelBridge, TaskRegistry, WorkerManager } from '../runtime'
import {
  pluginDataDir,
  pluginPackageDir,
  pluginVersionDir,
  pruneOldVersions,
  resolvePluginRootDir,
  resolveSafeInside,
  safeDeleteOrDefer,
  type PersistedPluginRecord,
  type PluginStoragePaths,
  type PluginsStateFile
} from '../storage'

interface LifecycleOpsDeps {
  readonly deps: PluginsDeps
  readonly stateStore: JsonStore<PluginsStateFile>
  readonly getPaths: () => Promise<PluginStoragePaths>
  readonly workerHost: PluginWorkerHostPort
  readonly workerManager: WorkerManager
  readonly tasks: TaskRegistry
  readonly panels: PanelBridge
  readonly onRegistryMutated: (pluginId: string, manifest?: PluginManifest) => Promise<void>
}

interface LifecycleOps {
  setEnabled(pluginId: string, enabled: boolean): Promise<Result<PersistedPluginRecord>>
  rollback(pluginId: string, reason?: string): Promise<Result<PersistedPluginRecord>>
  uninstall(pluginId: string, removeData?: boolean): Promise<Result<null>>
}

async function checkDllsNotInUse(
  deps: PluginsDeps,
  manifest: PluginManifest | null,
  rootDir: string
): Promise<Result<null>> {
  const mcdk = manifest?.contributes?.mcdk
  if (!mcdk) return ok(null)
  const paths: string[] = []
  if (mcdk.dllPath) paths.push(mcdk.dllPath)
  for (const v of mcdk.variants ?? []) paths.push(v.dllPath)
  for (const rel of paths) {
    const resolved = await resolveSafeInside(rootDir, rel)
    if (!isOk(resolved)) continue
    if (await deps.testing.isDllInUse(resolved.value)) {
      return fail('invalid', '插件动态库正被运行中的测试实例占用，请先停止测试', {
        code: 'plugin_dll_in_use'
      })
    }
  }
  return ok(null)
}

async function setEnabledImpl(input: {
  readonly ctx: LifecycleOpsDeps
  readonly pluginId: string
  readonly enabled: boolean
  readonly now: () => number
}): Promise<Result<PersistedPluginRecord>> {
  const { ctx, pluginId, enabled, now } = input
  const state = await ctx.stateStore.read()
  const record = state.plugins[pluginId]
  if (!record) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  if (!enabled) {
    ctx.deps.closePluginWindows?.(pluginId)
    await ctx.workerManager.deactivate(pluginId, 'installed_disabled')
    await ctx.onRegistryMutated(pluginId)
    const latest = (await ctx.stateStore.read()).plugins[pluginId]
    return ok(latest ?? { ...record, enabled: false, state: 'installed_disabled' })
  }
  if (record.state === 'incompatible') {
    return fail('invalid', '插件与当前环境不兼容，无法启用', { code: 'plugin_incompatible' })
  }
  ctx.workerHost.resetFault(pluginId)
  const next: PersistedPluginRecord = {
    ...record,
    enabled: true,
    state: 'enabled_dormant',
    faultReason: null,
    crashTimestamps: [],
    updatedAt: now()
  }
  await ctx.stateStore.update((prev) => ({
    ...prev,
    plugins: { ...prev.plugins, [pluginId]: next }
  }))
  const paths = await ctx.getPaths()
  const manifest = await readManifestFromDir(resolvePluginRootDir(paths.baseRoot, next))
  await ctx.onRegistryMutated(pluginId, isOk(manifest) ? manifest.value : undefined)
  if (
    isOk(manifest) &&
    manifest.value.tier !== 'declarative' &&
    (manifest.value.activationEvents.includes('onStartup') || ctx.panels.hasOpenViews(pluginId))
  ) {
    await ctx.workerManager.ensureActive(pluginId, 'onStartup')
  }
  return ok((await ctx.stateStore.read()).plugins[pluginId] ?? next)
}

async function rollbackImpl(input: {
  readonly ctx: LifecycleOpsDeps
  readonly pluginId: string
  readonly reason: string | undefined
  readonly now: () => number
}): Promise<Result<PersistedPluginRecord>> {
  const { ctx, pluginId, reason, now } = input
  const state = await ctx.stateStore.read()
  const record = state.plugins[pluginId]
  if (!record) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  if (!record.previousVersion) {
    return fail('invalid', '该插件没有可回滚的上一版本', { code: 'plugin_no_previous_version' })
  }
  const paths = await ctx.getPaths()
  const targetDir = pluginVersionDir(paths.baseRoot, pluginId, record.previousVersion)
  if (!(await pathExists(targetDir))) {
    return fail('invalid', '上一版本目录已缺失，无法回滚', {
      code: 'plugin_previous_version_missing'
    })
  }
  await ctx.workerManager.deactivate(
    pluginId,
    record.enabled ? 'enabled_dormant' : 'installed_disabled'
  )
  const manifest = await readManifestFromDir(targetDir)
  if (!isOk(manifest)) return manifest
  const restored: PersistedPluginRecord = {
    ...record,
    name: manifest.value.name,
    activeVersion: record.previousVersion,
    previousVersion: null,
    grantedPermissions: record.previousPermissions ?? manifest.value.permissions,
    previousPermissions: undefined,
    state: record.enabled ? 'enabled_dormant' : 'installed_disabled',
    faultReason: reason ?? null,
    crashTimestamps: [],
    updatedAt: now()
  }
  await ctx.stateStore.update((prev) => ({
    ...prev,
    plugins: { ...prev.plugins, [pluginId]: restored }
  }))
  await pruneOldVersions({
    baseRoot: paths.baseRoot,
    pluginId,
    activeVersion: restored.activeVersion,
    previousVersion: null,
    pendingDeleteRoot: paths.pendingDeleteRoot
  })
  await ctx.onRegistryMutated(pluginId, manifest.value)
  return ok(restored)
}

async function uninstallImpl(
  ctx: LifecycleOpsDeps,
  pluginId: string,
  removeData: boolean
): Promise<Result<null>> {
  const state = await ctx.stateStore.read()
  const record = state.plugins[pluginId]
  if (!record) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  const paths = await ctx.getPaths()
  const rootDir = resolvePluginRootDir(paths.baseRoot, record)
  const manifestRes = await readManifestFromDir(rootDir)
  const dllCheck = await checkDllsNotInUse(
    ctx.deps,
    isOk(manifestRes) ? manifestRes.value : null,
    rootDir
  )
  if (!isOk(dllCheck)) return dllCheck

  ctx.deps.closePluginWindows?.(pluginId)
  await ctx.workerManager.deactivate(pluginId, 'installed_disabled')
  ctx.panels.clearPlugin(pluginId)
  ctx.tasks.clearPluginLogs(pluginId)
  if (record.sourceKind !== 'dev-dir') {
    await safeDeleteOrDefer(pluginPackageDir(paths.baseRoot, pluginId), paths.pendingDeleteRoot)
  }
  if (removeData) {
    await safeDeleteOrDefer(pluginDataDir(paths.baseRoot, pluginId), paths.pendingDeleteRoot)
  }
  await ctx.stateStore.update((prev) => {
    const rest = { ...prev.plugins }
    delete rest[pluginId]
    return { ...prev, plugins: rest }
  })
  await ctx.onRegistryMutated(pluginId)
  return ok(null)
}

export function createLifecycleOps(ctx: LifecycleOpsDeps): LifecycleOps {
  const now = ctx.deps.now ?? Date.now
  return {
    setEnabled: (pluginId, enabled) => setEnabledImpl({ ctx, pluginId, enabled, now }),
    rollback: (pluginId, reason) => rollbackImpl({ ctx, pluginId, reason, now }),
    uninstall: (pluginId, removeData = false) => uninstallImpl(ctx, pluginId, removeData)
  }
}
