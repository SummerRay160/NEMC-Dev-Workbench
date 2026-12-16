/** 插件安装源解析器：从市场、GitHub Release、本地压缩包或开发目录解析暂存包与清单。 */
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  getPermissionMeta,
  PLUGIN_PERMISSIONS,
  type PluginIconSpec,
  type PluginManifest,
  type PluginPermission,
  type PluginTrustLevel
} from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  PluginInspectSourceInput,
  PluginInstallPreview,
  PluginInstallSource,
  PluginPermissionPromptItem
} from '../../../../shared/dto/plugins'
import type { JsonStore } from '../../../infra/json-store'
import {
  downloadAndVerifyPackage,
  extractPluginArchiveToStage,
  inspectDevPluginDir,
  loadMarketCatalog,
  resolveGithubReleasePackage,
  type MarketCacheFile
} from '../market'
import type { PluginsDeps } from '../plugins.ports'
import type { PersistedPluginRecord, PluginStoragePaths, PluginsStateFile } from '../storage'

export interface ResolvedStage {
  readonly source: PluginInstallSource
  readonly manifest: PluginManifest
  readonly rootDir: string
  readonly stagingDir: string | null
  readonly devLinkPath: string | null
  readonly trustLevel: PluginTrustLevel
  readonly sha256: string | null
  readonly signatureVerified: boolean
}

export interface StageResolveDeps {
  readonly deps: PluginsDeps
  readonly stateStore: JsonStore<PluginsStateFile>
  readonly marketCacheStore: JsonStore<MarketCacheFile | null>
}

async function resolveMarketStage(
  ctx: StageResolveDeps,
  pluginId: string,
  paths: PluginStoragePaths
): Promise<Result<ResolvedStage>> {
  const now = ctx.deps.now ?? Date.now
  const mirrorPrefix = ctx.deps.marketMirrorPrefix ? await ctx.deps.marketMirrorPrefix() : null
  const state = await ctx.stateStore.read()
  const installed = new Map(Object.values(state.plugins).map((p) => [p.id, p.activeVersion]))
  const catalog = await loadMarketCatalog({
    forceRefresh: false,
    net: ctx.deps.net,
    cacheStore: ctx.marketCacheStore,
    mirrorPrefix,
    publicKeys: ctx.deps.marketPublicKeys ?? [],
    installedVersions: installed,
    logger: ctx.deps.logger,
    now
  })
  if (!isOk(catalog)) return catalog
  const entry = catalog.value.entries.find((e) => e.id === pluginId)
  if (!entry) {
    return fail('invalid', `在插件市场中找不到 ${pluginId}`, {
      code: 'plugin_market_entry_not_found'
    })
  }
  const id = randomUUID()
  const tmpArchive = join(paths.tmpRoot, `.dl-${id}.nwplugin`)
  const stageDir = join(paths.tmpRoot, `.preview-${id}`)
  const dl = await downloadAndVerifyPackage({
    net: ctx.deps.net,
    url: entry.downloadUrl,
    destFile: tmpArchive,
    expectedSha256: entry.sha256
  })
  try {
    if (!isOk(dl)) return dl
    const extracted = await extractPluginArchiveToStage(tmpArchive, stageDir)
    if (!isOk(extracted)) return extracted
    return ok({
      source: { kind: 'market', ref: entry.id, sha256: entry.sha256 },
      manifest: extracted.value.manifest,
      rootDir: extracted.value.contentDir,
      stagingDir: stageDir,
      devLinkPath: null,
      trustLevel: entry.trustLevel,
      sha256: extracted.value.sha256,
      signatureVerified: entry.signatureVerified
    })
  } finally {
    await rm(tmpArchive, { force: true }).catch(() => undefined)
  }
}

async function resolveGithubStage(input: {
  readonly ctx: StageResolveDeps
  readonly repo: string
  readonly tag?: string
  readonly paths: PluginStoragePaths
}): Promise<Result<ResolvedStage>> {
  const resolved = await resolveGithubReleasePackage({
    net: input.ctx.deps.net,
    repo: input.repo,
    tag: input.tag
  })
  if (!isOk(resolved)) return resolved
  const id = randomUUID()
  const tmpArchive = join(input.paths.tmpRoot, `.dl-${id}.nwplugin`)
  const stageDir = join(input.paths.tmpRoot, `.preview-${id}`)
  const dl = await downloadAndVerifyPackage({
    net: input.ctx.deps.net,
    url: resolved.value.downloadUrl,
    destFile: tmpArchive,
    expectedSha256: resolved.value.sha256
  })
  try {
    if (!isOk(dl)) return dl
    const extracted = await extractPluginArchiveToStage(tmpArchive, stageDir)
    if (!isOk(extracted)) return extracted
    return ok({
      source: {
        kind: 'github',
        ref: `${resolved.value.repoFullName}@${resolved.value.tag}`,
        sha256: resolved.value.sha256
      },
      manifest: extracted.value.manifest,
      rootDir: extracted.value.contentDir,
      stagingDir: stageDir,
      devLinkPath: null,
      trustLevel: 'community',
      sha256: extracted.value.sha256,
      signatureVerified: false
    })
  } finally {
    await rm(tmpArchive, { force: true }).catch(() => undefined)
  }
}

export async function resolveStageByInput(
  ctx: StageResolveDeps,
  input: PluginInspectSourceInput,
  paths: PluginStoragePaths
): Promise<Result<ResolvedStage>> {
  if (input.kind === 'market') return resolveMarketStage(ctx, input.pluginId, paths)
  if (input.kind === 'github')
    return resolveGithubStage({ ctx, repo: input.repo, tag: input.tag, paths })
  if (input.kind === 'archive') {
    const stageDir = join(paths.tmpRoot, `.preview-${randomUUID()}`)
    const extracted = await extractPluginArchiveToStage(input.filePath, stageDir)
    if (!isOk(extracted)) return extracted
    return ok({
      source: { kind: 'archive', ref: input.filePath, sha256: extracted.value.sha256 },
      manifest: extracted.value.manifest,
      rootDir: extracted.value.contentDir,
      stagingDir: stageDir,
      devLinkPath: null,
      trustLevel: 'local',
      sha256: extracted.value.sha256,
      signatureVerified: false
    })
  }
  const manifest = await inspectDevPluginDir(input.dirPath)
  if (!isOk(manifest)) return manifest
  return ok({
    source: { kind: 'dev-dir', ref: input.dirPath },
    manifest: manifest.value,
    rootDir: input.dirPath,
    stagingDir: null,
    devLinkPath: input.dirPath,
    trustLevel: 'local',
    sha256: null,
    signatureVerified: false
  })
}

function buildPermissionPrompts(
  manifest: PluginManifest,
  existing: PersistedPluginRecord | undefined
): readonly PluginPermissionPromptItem[] {
  const prev = new Set(existing?.grantedPermissions ?? [])
  return manifest.permissions.map((perm) => {
    const meta = getPermissionMeta(perm)
    return {
      permission: perm,
      domain: meta.domain,
      risk: meta.risk,
      highRisk: meta.highRisk,
      newlyAdded: existing ? !prev.has(perm) : true
    }
  })
}

export function buildCommittedRecord(input: {
  readonly preview: {
    readonly manifest: PluginManifest
    readonly source: PluginInstallSource
    readonly devLinkPath: string | null
    readonly trustLevel: PluginTrustLevel
    readonly signatureVerified: boolean
    readonly sha256: string | null
  }
  readonly existing: PersistedPluginRecord | undefined
  readonly enableNow: boolean
  readonly granted: readonly PluginPermission[]
  readonly ts: number
}): PersistedPluginRecord {
  const { preview, existing, enableNow, granted, ts } = input
  const sameVersion = existing !== undefined && existing.activeVersion === preview.manifest.version
  const prevPerms = existing
    ? sameVersion
      ? existing.previousPermissions
      : existing.grantedPermissions
    : undefined
  return {
    id: preview.manifest.id,
    name: preview.manifest.name,
    activeVersion: preview.manifest.version,
    previousVersion: existing
      ? sameVersion
        ? existing.previousVersion
        : existing.activeVersion
      : null,
    state: enableNow ? 'enabled_dormant' : 'installed_disabled',
    enabled: enableNow,
    grantedPermissions: granted,
    ...(prevPerms ? { previousPermissions: prevPerms } : {}),
    sourceKind: preview.source.kind,
    sourceRef: preview.source.ref,
    devLinkPath: preview.devLinkPath,
    trustLevel: preview.trustLevel,
    signatureVerified: preview.signatureVerified,
    sha256: preview.sha256,
    faultReason: null,
    crashTimestamps: [],
    installedAt: existing?.installedAt ?? ts,
    updatedAt: ts
  }
}

export const VALID_INSTALL_PERMS: ReadonlySet<string> = new Set(PLUGIN_PERMISSIONS)

export function previewToDto(
  p: {
    readonly previewId: string
    readonly source: PluginInstallSource
    readonly manifest: PluginManifest
    readonly icon: PluginIconSpec
    readonly trustLevel: PluginTrustLevel
    readonly sha256: string | null
    readonly signatureVerified: boolean
    readonly compatible: boolean
    readonly compatibilityReason: string | null
    readonly isUpgrade: boolean
    readonly previousVersion: string | null
  },
  existing: PersistedPluginRecord | undefined
): PluginInstallPreview {
  const perms = buildPermissionPrompts(p.manifest, existing)
  return {
    previewId: p.previewId,
    source: p.source,
    manifest: p.manifest,
    icon: p.icon,
    trustLevel: p.trustLevel,
    sha256: p.sha256,
    signatureVerified: p.signatureVerified,
    compatible: p.compatible,
    compatibilityReason: p.compatibilityReason,
    isUpgrade: p.isUpgrade,
    previousVersion: p.previousVersion,
    permissions: perms,
    hasHighRisk: perms.some((item) => item.highRisk),
    hasMcdkDll: Boolean(
      p.manifest.contributes?.mcdk?.dllPath || p.manifest.contributes?.mcdk?.variants?.length
    ),
    hasSidecar: Boolean(p.manifest.contributes?.sidecar?.length)
  }
}
