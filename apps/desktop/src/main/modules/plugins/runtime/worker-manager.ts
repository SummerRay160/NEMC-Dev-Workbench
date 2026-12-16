/** Tier 1 Worker 运行时编排器：按需激活、去重并发、空闲回收、崩溃熔断与升级首次激活失败回滚。 */
import { mkdir } from 'node:fs/promises'
import type { PluginManifest } from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  PluginWorkerCallOptions,
  PluginWorkerFaultInfo,
  PluginWorkerHostPort,
  PluginsDeps
} from '../plugins.ports'
import { pluginDataDir, resolveSafeInside, type PersistedPluginRecord } from '../storage'
import type { TaskRegistry } from './tasks'

export interface RuntimePluginLookup {
  readonly record: PersistedPluginRecord
  readonly manifest: PluginManifest
  readonly rootDir: string
}

interface WorkerManagerDeps {
  readonly deps: PluginsDeps
  readonly workerHost: PluginWorkerHostPort
  readonly tasks: TaskRegistry
  readonly getBaseRoot: () => string
  readonly getPlugin: (pluginId: string) => Promise<RuntimePluginLookup | null>
  readonly saveRecord: (
    pluginId: string,
    change: (prev: PersistedPluginRecord) => PersistedPluginRecord
  ) => Promise<void>
  readonly onUpgradeActivationFailed: (pluginId: string, reason: string) => Promise<void>
  readonly syncProtocolRoots: () => Promise<void>
  readonly emitChanged: (pluginId: string) => void
}

export interface WorkerManager {
  ensureActive(pluginId: string, reason: string): Promise<Result<null>>
  call<T = unknown>(
    pluginId: string,
    call: {
      readonly capability: 'lifecycle' | 'panel'
      readonly method: string
      readonly payload?: unknown
    },
    options?: PluginWorkerCallOptions
  ): Promise<Result<T>>
  deactivate(pluginId: string, targetState: 'enabled_dormant' | 'installed_disabled'): Promise<void>
  markPendingUpgradeActivation(pluginId: string, pending: boolean): void
  handleFaulted(info: PluginWorkerFaultInfo): Promise<void>
  handleIdleShutdown(pluginId: string): Promise<void>
  handleUnexpectedExit(pluginId: string, code: number): Promise<void>
}

const ACTIVATE_TIMEOUT_MS = 10_000

function errorCodeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const code = (error as { readonly code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function classifyWorkerError(
  reason: string,
  error?: unknown
): 'plugin_worker_timeout' | 'plugin_worker_busy' | 'plugin_faulted' {
  const code = errorCodeOf(error)
  if (code === 'plugin_worker_timeout' || code === 'plugin_worker_busy') return code
  const lower = reason.toLowerCase()
  if (lower.includes('timeout') || reason.includes('超时')) return 'plugin_worker_timeout'
  if (
    lower.includes('max') ||
    lower.includes('busy') ||
    reason.includes('上限') ||
    reason.includes('已满') ||
    reason.includes('繁忙')
  ) {
    return 'plugin_worker_busy'
  }
  return 'plugin_faulted'
}

async function preflightActivation(
  ctx: WorkerManagerDeps,
  pluginId: string
): Promise<
  Result<{
    readonly loaded: RuntimePluginLookup
    readonly entryPath: string
    readonly skip: boolean
  }>
> {
  const loaded = await ctx.getPlugin(pluginId)
  if (!loaded) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  const { record, manifest, rootDir } = loaded
  if (!record.enabled || record.state === 'installed_disabled') {
    return fail('invalid', '插件未启用', { code: 'plugin_disabled' })
  }
  if (record.state === 'faulted') {
    return fail('invalid', record.faultReason ?? '插件处于熔断故障状态', { code: 'plugin_faulted' })
  }
  if (manifest.tier === 'declarative') return ok({ loaded, entryPath: '', skip: true })
  if (ctx.workerHost.isRunning(pluginId)) {
    ctx.workerHost.touchActivity(pluginId)
    return ok({ loaded, entryPath: '', skip: true })
  }
  if (!manifest.main) {
    return fail('invalid', '插件缺少入口文件声明', { code: 'plugin_manifest_invalid' })
  }
  const entryRes = await resolveSafeInside(rootDir, manifest.main)
  return isOk(entryRes) ? ok({ loaded, entryPath: entryRes.value, skip: false }) : entryRes
}

interface ManagerState {
  readonly ctx: WorkerManagerDeps
  readonly pendingUpgrade: Set<string>
  readonly now: () => number
}

async function handleActivateFailureImpl(
  state: ManagerState,
  pluginId: string,
  error: unknown
): Promise<Result<null>> {
  const { ctx, pendingUpgrade, now } = state
  const reason = error instanceof Error ? error.message : String(error)
  await ctx.workerHost.stopWorker(pluginId).catch(() => undefined)
  await ctx.deps.sidecar.killForPlugin(pluginId).catch(() => undefined)
  const code = classifyWorkerError(reason, error)
  if (code === 'plugin_worker_busy') {
    await ctx.saveRecord(pluginId, (prev) => ({
      ...prev,
      state: 'enabled_dormant',
      updatedAt: now()
    }))
    ctx.emitChanged(pluginId)
    return fail('internal', reason, { code })
  }
  if (pendingUpgrade.delete(pluginId)) {
    await ctx.onUpgradeActivationFailed(pluginId, reason)
    return fail('internal', `升级后首次激活失败，已自动回滚：${reason}`, { code: 'plugin_faulted' })
  }
  await ctx.saveRecord(pluginId, (prev) => ({
    ...prev,
    state: 'faulted',
    faultReason: reason,
    updatedAt: now()
  }))
  await ctx.syncProtocolRoots()
  ctx.emitChanged(pluginId)
  return fail('internal', `插件激活失败：${reason}`, { code })
}

async function runActivateImpl(
  state: ManagerState,
  loaded: RuntimePluginLookup,
  entryPath: string
): Promise<Result<null>> {
  const { ctx, pendingUpgrade, now } = state
  const { record, manifest } = loaded
  const dataDir = pluginDataDir(ctx.getBaseRoot(), record.id)
  await mkdir(dataDir, { recursive: true })
  await ctx.saveRecord(record.id, (prev) => ({ ...prev, state: 'activating', updatedAt: now() }))
  ctx.emitChanged(record.id)
  try {
    await ctx.workerHost.startWorker({
      pluginId: record.id,
      version: record.activeVersion,
      entryPath,
      dataDir,
      grantedPermissions: record.grantedPermissions,
      memoryMb: manifest.resources?.memoryMb
    })
    await ctx.workerHost.callPlugin(
      record.id,
      { capability: 'lifecycle', method: 'activate' },
      { timeoutMs: ACTIVATE_TIMEOUT_MS }
    )
    pendingUpgrade.delete(record.id)
    await ctx.saveRecord(record.id, (prev) => ({
      ...prev,
      state: 'active',
      faultReason: null,
      updatedAt: now()
    }))
    ctx.emitChanged(record.id)
    return ok(null)
  } catch (error) {
    return handleActivateFailureImpl(state, record.id, error)
  }
}

async function deactivateImpl(
  state: ManagerState,
  pluginId: string,
  targetState: 'enabled_dormant' | 'installed_disabled'
): Promise<void> {
  const { ctx, now } = state
  await ctx.saveRecord(pluginId, (prev) => ({ ...prev, state: 'deactivating', updatedAt: now() }))
  ctx.tasks.cancelPluginTasks(pluginId)
  ctx.deps.protocols.revokeMediaArtifacts({ pluginId })
  await ctx.workerHost.stopWorker(pluginId).catch(() => undefined)
  await ctx.deps.sidecar.killForPlugin(pluginId).catch(() => undefined)
  await ctx.saveRecord(pluginId, (prev) => ({
    ...prev,
    state: targetState,
    enabled: targetState === 'enabled_dormant',
    updatedAt: now()
  }))
  ctx.emitChanged(pluginId)
}

async function handleFaultedImpl(state: ManagerState, info: PluginWorkerFaultInfo): Promise<void> {
  const { ctx, pendingUpgrade, now } = state
  ctx.tasks.cancelPluginTasks(info.pluginId)
  ctx.deps.protocols.revokeMediaArtifacts({ pluginId: info.pluginId })
  if (pendingUpgrade.delete(info.pluginId)) {
    await ctx.deps.sidecar.killForPlugin(info.pluginId).catch(() => undefined)
    await ctx.onUpgradeActivationFailed(info.pluginId, info.reason)
    return
  }
  await Promise.all([
    ctx.saveRecord(info.pluginId, (prev) => ({
      ...prev,
      state: 'faulted',
      faultReason: info.reason,
      crashTimestamps: [...prev.crashTimestamps, now()].slice(-10),
      updatedAt: now()
    })),
    ctx.deps.sidecar.killForPlugin(info.pluginId).catch(() => undefined)
  ])
  await ctx.syncProtocolRoots()
  ctx.emitChanged(info.pluginId)
}

async function handleUnexpectedExitImpl(
  state: ManagerState,
  pluginId: string,
  code: number
): Promise<void> {
  const { ctx, now } = state
  ctx.tasks.cancelPluginTasks(pluginId)
  await ctx.deps.sidecar.killForPlugin(pluginId).catch(() => undefined)
  ctx.deps.logger.warn('plugins', `插件工作进程意外退出 ${pluginId}（code=${code}）`)
  await ctx.saveRecord(pluginId, (prev) =>
    prev.enabled && prev.state !== 'faulted'
      ? {
          ...prev,
          state: 'enabled_dormant',
          crashTimestamps: [...prev.crashTimestamps, now()].slice(-10),
          updatedAt: now()
        }
      : prev
  )
  ctx.emitChanged(pluginId)
}

export function createWorkerManager(ctx: WorkerManagerDeps): WorkerManager {
  const inflight = new Map<string, Promise<Result<null>>>()
  const state: ManagerState = {
    ctx,
    pendingUpgrade: new Set<string>(),
    now: ctx.deps.now ?? Date.now
  }

  const ensureActive = async (pluginId: string): Promise<Result<null>> => {
    const existing = inflight.get(pluginId)
    if (existing) return existing
    const task = (async () => {
      const pre = await preflightActivation(ctx, pluginId)
      if (!isOk(pre)) return pre
      return pre.value.skip
        ? ok(null)
        : runActivateImpl(state, pre.value.loaded, pre.value.entryPath)
    })().finally(() => inflight.delete(pluginId))
    inflight.set(pluginId, task)
    return task
  }

  return {
    ensureActive: (pluginId, _reason) => ensureActive(pluginId),
    async call<T = unknown>(
      pluginId: string,
      call: {
        readonly capability: 'lifecycle' | 'panel'
        readonly method: string
        readonly payload?: unknown
      },
      options?: PluginWorkerCallOptions
    ) {
      const active = await ensureActive(pluginId)
      if (!isOk(active)) return active
      try {
        return ok(await ctx.workerHost.callPlugin<T>(pluginId, call, options))
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        return fail('internal', msg, { code: classifyWorkerError(msg, error) })
      }
    },
    deactivate: (pluginId, targetState) => deactivateImpl(state, pluginId, targetState),
    markPendingUpgradeActivation(pluginId, pending) {
      if (pending) state.pendingUpgrade.add(pluginId)
      else state.pendingUpgrade.delete(pluginId)
    },
    handleFaulted: (info) => handleFaultedImpl(state, info),
    async handleIdleShutdown(pluginId) {
      await ctx.deps.sidecar.killForPlugin(pluginId).catch(() => undefined)
      await ctx.saveRecord(pluginId, (prev) =>
        prev.enabled && prev.state === 'active'
          ? { ...prev, state: 'enabled_dormant', updatedAt: state.now() }
          : prev
      )
      ctx.emitChanged(pluginId)
    },
    handleUnexpectedExit: (pluginId, code) => handleUnexpectedExitImpl(state, pluginId, code)
  }
}
