/** 插件安装预览、单步启用确认与原子升级/回滚协调。 */
import { randomUUID } from 'node:crypto'
import type {
  PluginIconSpec,
  PluginManifest,
  PluginPermission,
  PluginTrustLevel
} from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  PluginInspectSourceInput,
  PluginInstallConfirmInput,
  PluginInstallPreview,
  PluginInstallSource
} from '../../../../shared/dto/plugins'
import { removeTemp } from '../../../infra/fs-tree'
import type { JsonStore } from '../../../infra/json-store'
import { readManifestFromDir, resolveLocalPackageIcon, type MarketCacheFile } from '../market'
import type { PluginWorkerHostPort, PluginsDeps } from '../plugins.ports'
import type { PanelBridge, WorkerManager } from '../runtime'
import {
  backupPluginVersionDir,
  commitVersionDir,
  pluginVersionDir,
  pruneOldVersions,
  resolvePluginRootDir,
  type PersistedPluginRecord,
  type PluginStoragePaths,
  type PluginsStateFile
} from '../storage'
import { checkManifestCompatibility } from './compat'
import {
  buildCommittedRecord,
  previewToDto,
  resolveStageByInput,
  VALID_INSTALL_PERMS
} from './install-sources'

const PREVIEW_TTL_MS = 15 * 60 * 1000

interface PendingPreview {
  readonly previewId: string
  readonly createdAt: number
  readonly source: PluginInstallSource
  readonly manifest: PluginManifest
  readonly rootDir: string
  readonly stagingDir: string | null
  readonly devLinkPath: string | null
  readonly icon: PluginIconSpec
  readonly trustLevel: PluginTrustLevel
  readonly sha256: string | null
  readonly signatureVerified: boolean
  readonly compatible: boolean
  readonly compatibilityReason: string | null
  readonly isUpgrade: boolean
  readonly previousVersion: string | null
}

interface InstallManagerDeps {
  readonly deps: PluginsDeps
  readonly stateStore: JsonStore<PluginsStateFile>
  readonly marketCacheStore: JsonStore<MarketCacheFile | null>
  readonly getPaths: () => Promise<PluginStoragePaths>
  readonly workerHost: PluginWorkerHostPort
  readonly workerManager: WorkerManager
  readonly panels: PanelBridge
  readonly onRegistryMutated: (pluginId: string, manifest?: PluginManifest) => Promise<void>
  readonly onRollbackNeeded: (pluginId: string, reason: string) => Promise<void>
}

interface InstallManager {
  inspectSource(input: PluginInspectSourceInput): Promise<Result<PluginInstallPreview>>
  confirmInstall(input: PluginInstallConfirmInput): Promise<Result<PersistedPluginRecord>>
  trackBusy(delta: number): void
  busyCount(): number
  dispose(): Promise<void>
}

async function finalizeActivation(input: {
  readonly ctx: InstallManagerDeps
  readonly manifest: PluginManifest
  readonly isUpgrade: boolean
  readonly isSameVersion: boolean
  readonly previousVersion: string | null
}): Promise<Result<null>> {
  const { ctx, manifest, isUpgrade, isSameVersion, previousVersion } = input
  if (manifest.tier === 'declarative') return ok(null)
  const needsStartup =
    manifest.activationEvents.includes('onStartup') || ctx.panels.hasOpenViews(manifest.id)
  if (!needsStartup && (!isUpgrade || isSameVersion)) return ok(null)
  ctx.workerManager.markPendingUpgradeActivation(manifest.id, isUpgrade && !isSameVersion)
  const activated = await ctx.workerManager.ensureActive(manifest.id, 'onStartup')
  if (!isOk(activated)) return activated
  if (!isUpgrade || isSameVersion || !previousVersion) return ok(null)
  const migrated = await ctx.workerManager.call(manifest.id, {
    capability: 'lifecycle',
    method: 'migrate',
    payload: { fromVersion: previousVersion, toVersion: manifest.version }
  })
  if (!isOk(migrated)) {
    await ctx.onRollbackNeeded(manifest.id, migrated.message)
    return migrated
  }
  return ok(null)
}

async function restoreSameVersionBackup(input: {
  readonly ctx: InstallManagerDeps
  readonly paths: PluginStoragePaths
  readonly existing: PersistedPluginRecord
  readonly backupDir: string
  readonly reason: string
  readonly ts: number
}): Promise<void> {
  const { ctx, paths, existing, backupDir, reason, ts } = input
  await commitVersionDir({
    baseRoot: paths.baseRoot,
    pluginId: existing.id,
    version: existing.activeVersion,
    stagedDir: backupDir,
    tmpRoot: paths.tmpRoot,
    pendingDeleteRoot: paths.pendingDeleteRoot
  })
  const restored: PersistedPluginRecord = {
    ...existing,
    state: existing.enabled ? 'enabled_dormant' : 'installed_disabled',
    faultReason: `同版本覆盖激活失败，已恢复原版本：${reason}`,
    updatedAt: ts
  }
  await ctx.stateStore.update((prev) => ({
    ...prev,
    plugins: { ...prev.plugins, [existing.id]: restored }
  }))
  const manifest = await readManifestFromDir(
    pluginVersionDir(paths.baseRoot, existing.id, existing.activeVersion)
  )
  await ctx.onRegistryMutated(existing.id, isOk(manifest) ? manifest.value : undefined)
}

async function markPluginUpgrading(
  ctx: InstallManagerDeps,
  pluginId: string,
  ts: number
): Promise<void> {
  await ctx.stateStore.update((prev) => {
    const cur = prev.plugins[pluginId]
    return cur
      ? {
          ...prev,
          plugins: { ...prev.plugins, [pluginId]: { ...cur, state: 'upgrading', updatedAt: ts } }
        }
      : prev
  })
}

async function writeCommittedPreview(input: {
  readonly ctx: InstallManagerDeps
  readonly paths: PluginStoragePaths
  readonly preview: PendingPreview
  readonly existing: PersistedPluginRecord | undefined
  readonly enableNow: boolean
  readonly granted: readonly PluginPermission[]
  readonly ts: number
}): Promise<PersistedPluginRecord> {
  const { ctx, paths, preview, existing, enableNow, granted, ts } = input
  if (preview.stagingDir) {
    await commitVersionDir({
      baseRoot: paths.baseRoot,
      pluginId: preview.manifest.id,
      version: preview.manifest.version,
      stagedDir: preview.rootDir,
      tmpRoot: paths.tmpRoot,
      pendingDeleteRoot: paths.pendingDeleteRoot
    })
  }
  const record = buildCommittedRecord({ preview, existing, enableNow, granted, ts })
  await ctx.stateStore.update((prev) => ({
    ...prev,
    plugins: { ...prev.plugins, [record.id]: record }
  }))
  if (preview.source.kind !== 'dev-dir') {
    await pruneOldVersions({
      baseRoot: paths.baseRoot,
      pluginId: record.id,
      activeVersion: record.activeVersion,
      previousVersion: record.previousVersion,
      pendingDeleteRoot: paths.pendingDeleteRoot
    })
  }
  await ctx.onRegistryMutated(record.id, preview.manifest)
  return record
}

async function prepareCommitTarget(input: {
  readonly ctx: InstallManagerDeps
  readonly paths: PluginStoragePaths
  readonly preview: PendingPreview
  readonly existing: PersistedPluginRecord | undefined
  readonly ts: number
}): Promise<string | null> {
  const { ctx, paths, preview, existing, ts } = input
  if (!existing) return null
  if (ctx.workerHost.isRunning(existing.id)) {
    await ctx.workerManager.deactivate(existing.id, 'enabled_dormant')
  }
  await markPluginUpgrading(ctx, existing.id, ts)
  const isSameVersion = existing.activeVersion === preview.manifest.version
  if (!preview.stagingDir || !isSameVersion || existing.sourceKind === 'dev-dir') return null
  return backupPluginVersionDir({
    baseRoot: paths.baseRoot,
    tmpRoot: paths.tmpRoot,
    pluginId: existing.id,
    version: existing.activeVersion
  })
}

async function activateAndMaybeRestore(input: {
  readonly ctx: InstallManagerDeps
  readonly paths: PluginStoragePaths
  readonly preview: PendingPreview
  readonly existing: PersistedPluginRecord | undefined
  readonly record: PersistedPluginRecord
  readonly backupDir: string | null
  readonly ts: number
}): Promise<void> {
  const { ctx, paths, preview, existing, record, backupDir, ts } = input
  const activated = await finalizeActivation({
    ctx,
    manifest: preview.manifest,
    isUpgrade: Boolean(existing),
    isSameVersion: existing?.activeVersion === preview.manifest.version,
    previousVersion: record.previousVersion
  })
  if (!isOk(activated) && backupDir && existing) {
    await restoreSameVersionBackup({
      ctx,
      paths,
      existing,
      backupDir,
      reason: activated.message,
      ts
    })
  }
}

async function commitPreviewImpl(input: {
  readonly ctx: InstallManagerDeps
  readonly preview: PendingPreview
  readonly enableNow: boolean
  readonly granted: readonly PluginPermission[]
  readonly now: () => number
}): Promise<Result<PersistedPluginRecord>> {
  const { ctx, preview, enableNow, granted, now } = input
  const paths = await ctx.getPaths()
  const existing = (await ctx.stateStore.read()).plugins[preview.manifest.id]
  const backupDir = await prepareCommitTarget({ ctx, paths, preview, existing, ts: now() })
  try {
    const record = await writeCommittedPreview({
      ctx,
      paths,
      preview,
      existing,
      enableNow,
      granted,
      ts: now()
    })
    if (enableNow) {
      await activateAndMaybeRestore({
        ctx,
        paths,
        preview,
        existing,
        record,
        backupDir,
        ts: now()
      })
    }
    const latest = (await ctx.stateStore.read()).plugins[record.id] ?? record
    void resolvePluginRootDir(paths.baseRoot, latest)
    return ok(latest)
  } finally {
    if (backupDir) await removeTemp(backupDir)
  }
}

async function inspectSourceImpl(params: {
  readonly ctx: InstallManagerDeps
  readonly input: PluginInspectSourceInput
  readonly previews: Map<string, PendingPreview>
  readonly now: () => number
}): Promise<Result<PluginInstallPreview>> {
  const { ctx, input, previews, now } = params
  const paths = await ctx.getPaths()
  const stage = await resolveStageByInput(ctx, input, paths)
  if (!isOk(stage)) return stage
  const [mcdkVer, devpackVer, state] = await Promise.all([
    ctx.deps.mcdkVersion?.() ?? Promise.resolve(null),
    ctx.deps.devpackVersion?.() ?? Promise.resolve(null),
    ctx.stateStore.read()
  ])
  const compat = checkManifestCompatibility(stage.value.manifest, {
    platform: ctx.deps.platform ?? process.platform,
    mcdkVersion: mcdkVer,
    devpackVersion: devpackVer
  })
  const previewId = randomUUID()
  const icon = await resolveLocalPackageIcon({
    manifest: stage.value.manifest,
    rootDir: stage.value.rootDir,
    previewId
  })
  const existing = state.plugins[stage.value.manifest.id]
  const preview: PendingPreview = {
    previewId,
    createdAt: now(),
    ...stage.value,
    icon,
    compatible: compat.compatible,
    compatibilityReason: compat.reason,
    isUpgrade: existing !== undefined,
    previousVersion: existing?.activeVersion ?? null
  }
  previews.set(preview.previewId, preview)
  ctx.deps.protocols.setPreviewIconRoot(previewId, stage.value.rootDir)
  return ok(previewToDto(preview, existing))
}

async function sweepExpiredPreviews(
  previews: Map<string, PendingPreview>,
  now: () => number,
  clearPreviewIconRoot: (id: string) => void
): Promise<void> {
  const ts = now()
  for (const [id, item] of [...previews.entries()]) {
    if (ts - item.createdAt < PREVIEW_TTL_MS) continue
    previews.delete(id)
    clearPreviewIconRoot(id)
    if (item.stagingDir) await removeTemp(item.stagingDir)
  }
}

export function createInstallManager(ctx: InstallManagerDeps): InstallManager {
  const previews = new Map<string, PendingPreview>()
  const now = ctx.deps.now ?? Date.now
  const clearPreviewRoot = (id: string) => ctx.deps.protocols.setPreviewIconRoot(id, null)
  let activeBusy = 0

  return {
    trackBusy: (delta) => void (activeBusy = Math.max(0, activeBusy + delta)),
    busyCount: () => activeBusy,
    async inspectSource(input) {
      await sweepExpiredPreviews(previews, now, clearPreviewRoot)
      activeBusy += 1
      try {
        return await inspectSourceImpl({ ctx, input, previews, now })
      } finally {
        activeBusy = Math.max(0, activeBusy - 1)
      }
    },
    async confirmInstall(input) {
      await sweepExpiredPreviews(previews, now, clearPreviewRoot)
      const preview = previews.get(input.previewId)
      if (!preview) {
        return fail('invalid', '安装预览已过期，请重新检查安装源', {
          code: 'plugin_preview_expired'
        })
      }
      if (!preview.compatible) {
        return fail('invalid', preview.compatibilityReason ?? '插件与当前环境不兼容', {
          code: 'plugin_incompatible'
        })
      }
      previews.delete(input.previewId)
      activeBusy += 1
      try {
        const allowed = new Set(preview.manifest.permissions)
        const granted = input.grantedPermissions.filter(
          (p): p is PluginPermission => VALID_INSTALL_PERMS.has(p) && allowed.has(p)
        )
        return await commitPreviewImpl({ ctx, preview, enableNow: input.enableNow, granted, now })
      } finally {
        activeBusy = Math.max(0, activeBusy - 1)
        clearPreviewRoot(input.previewId)
        if (preview.stagingDir) await removeTemp(preview.stagingDir)
      }
    },
    async dispose() {
      for (const [id, item] of previews.entries()) {
        clearPreviewRoot(id)
        if (item.stagingDir) await removeTemp(item.stagingDir)
      }
      previews.clear()
    }
  }
}
