/** 插件摘要、详情与运行时快照 DTO 组装器（不含任何敏感凭据）。 */
import {
  getPermissionMeta,
  PLUGIN_DEFAULT_MEMORY_MB,
  type PluginManifest
} from '@workbench/plugin-contract'
import { isOk, type Result } from '@workbench/shared'
import type {
  PluginDetail,
  PluginEditorSlotView,
  PluginMcpBindingView,
  PluginSidebarPageItem,
  PluginSummary
} from '../../../shared/dto/plugins'
import { normalizePluginMcpToolName } from './integrations'
import { fallbackIconSpec, resolveLocalPackageIcon, resolveLocalViewIcon } from './market'
import type { PluginWorkerHostPort } from './plugins.ports'
import type { TaskRegistry } from './runtime'
import { resolvePluginRootDir, type PersistedPluginRecord } from './storage'

export async function buildPluginSummary(input: {
  readonly record: PersistedPluginRecord
  readonly manifest: PluginManifest | null
  readonly baseRoot: string
  readonly tasks: TaskRegistry
}): Promise<PluginSummary> {
  const { record, manifest, baseRoot, tasks } = input
  const rootDir = resolvePluginRootDir(baseRoot, record)
  const icon = manifest
    ? await resolveLocalPackageIcon({ manifest, rootDir })
    : fallbackIconSpec({ id: record.id, name: record.name })
  return {
    id: record.id,
    name: manifest?.name ?? record.name,
    version: record.activeVersion,
    previousVersion: record.previousVersion,
    description: manifest?.description ?? '',
    author: manifest?.author ?? '',
    tier: manifest?.tier ?? 'declarative',
    state: record.state,
    enabled: record.enabled,
    trustLevel: record.trustLevel,
    sourceKind: record.sourceKind,
    devLinkPath: record.devLinkPath,
    icon,
    hasHighRisk: record.grantedPermissions.some((p) => getPermissionMeta(p).highRisk),
    faultReason: record.faultReason,
    crashCount: record.crashTimestamps.length,
    activeTaskCount: tasks.activeTaskCount(record.id),
    installedAt: record.installedAt,
    updatedAt: record.updatedAt
  }
}

function buildMcpBindingViews(
  pluginId: string,
  manifest: PluginManifest,
  permissions: Readonly<Record<string, 'allow' | 'ask' | 'deny'>> = {}
): PluginMcpBindingView[] {
  return (manifest.contributes?.mcpTools ?? []).map((t) => {
    const toolName = normalizePluginMcpToolName(pluginId, t.name)
    return {
      toolName,
      rawName: t.name,
      title: t.title,
      description: t.description,
      risk: t.risk,
      permission: permissions[toolName] ?? 'deny'
    }
  })
}

function buildEditorSlotView(manifest: PluginManifest): PluginEditorSlotView {
  const views = manifest.contributes?.views ?? []
  const viewById = new Map(views.map((v) => [v.id, v]))
  return {
    domains: (manifest.contributes?.editor?.domains ?? []).filter((d) => viewById.has(d.viewId)),
    dockTabs: (manifest.contributes?.editor?.dockTabs ?? []).filter((tab) =>
      viewById.has(tab.viewId)
    )
  }
}

async function buildSidebarPages(input: {
  readonly record: PersistedPluginRecord
  readonly manifest: PluginManifest
  readonly rootDir: string
  readonly pluginName: string
  readonly pluginIcon: PluginSummary['icon']
}): Promise<readonly PluginSidebarPageItem[]> {
  const { record, manifest, rootDir, pluginName, pluginIcon } = input
  const views = (manifest.contributes?.views ?? []).filter((v) => v.slot === 'sidebar-page')
  const items = await Promise.all(
    views.map(async (v) => ({
      pluginId: record.id,
      pluginName,
      viewId: v.id,
      title: v.title,
      order: typeof v.order === 'number' && Number.isFinite(v.order) ? v.order : 100,
      icon: await resolveLocalViewIcon({
        manifest,
        rootDir,
        iconRelPath: v.icon,
        pluginIcon
      }),
      renderer: v.renderer,
      trustLevel: record.trustLevel,
      sourceKind: record.sourceKind
    }))
  )
  return items.sort(
    (a, b) =>
      a.order - b.order ||
      a.pluginName.localeCompare(b.pluginName) ||
      a.title.localeCompare(b.title) ||
      a.viewId.localeCompare(b.viewId)
  )
}

export async function buildPluginDetail(input: {
  readonly record: PersistedPluginRecord
  readonly manifest: PluginManifest
  readonly baseRoot: string
  readonly tasks: TaskRegistry
  readonly workerHost: PluginWorkerHostPort
  readonly mcpPermissions?: Readonly<Record<string, 'allow' | 'ask' | 'deny'>>
}): Promise<PluginDetail> {
  const { record, manifest, baseRoot, tasks, workerHost, mcpPermissions } = input
  const summary = await buildPluginSummary({ record, manifest, baseRoot, tasks })
  const rootDir = resolvePluginRootDir(baseRoot, record)
  const contributes = manifest.contributes
  const sidebarPages = await buildSidebarPages({
    record,
    manifest,
    rootDir,
    pluginName: summary.name,
    pluginIcon: summary.icon
  })
  return {
    ...summary,
    manifest,
    grantedPermissions: record.grantedPermissions,
    commands: contributes?.commands ?? [],
    views: contributes?.views ?? [],
    sidebarPages,
    mcpTools: buildMcpBindingViews(record.id, manifest, mcpPermissions),
    editorSlots: buildEditorSlotView(manifest),
    memoryLimitMb: manifest.resources?.memoryMb ?? PLUGIN_DEFAULT_MEMORY_MB,
    workerPid: workerHost.workerPid(record.id),
    recentLogs: tasks.recentLogs(record.id)
  }
}

function fallbackManifestForRecord(record: PersistedPluginRecord): PluginManifest {
  return {
    schemaVersion: 1,
    id: record.id,
    name: record.name,
    version: record.activeVersion,
    tier: 'declarative',
    engines: { pluginApi: '^1.0.0' },
    activationEvents: [],
    permissions: record.grantedPermissions
  }
}

export async function resolveOrFallbackManifest(
  readFn: (dir: string) => Promise<Result<PluginManifest>>,
  rootDir: string,
  record: PersistedPluginRecord
): Promise<PluginManifest> {
  const res = await readFn(rootDir)
  return isOk(res) ? res.value : fallbackManifestForRecord(record)
}
