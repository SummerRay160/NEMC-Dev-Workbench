/** 插件系统跨进程视图模型与市场/运行时 DTO（不含任何平台或账号凭据）。 */
import type {
  DeclarativeNode,
  PluginCommandContribution,
  PluginEditorDockSpec,
  PluginEditorDomainSpec,
  PluginIconSpec,
  PluginManifest,
  PluginPermission,
  PluginState,
  PluginTaskStatus,
  PluginTier,
  PluginTrustLevel,
  PluginViewContribution,
  PluginViewRenderer
} from '@workbench/plugin-contract'

export type PluginInstallSourceKind = 'market' | 'github' | 'archive' | 'dev-dir'

export interface PluginInstallSource {
  readonly kind: PluginInstallSourceKind
  /** 市场插件 ID、owner/repo[@tag]、本地压缩包路径或开发目录路径。 */
  readonly ref: string
  readonly sha256?: string
}

export type PluginInspectSourceInput =
  | { readonly kind: 'market'; readonly pluginId: string }
  | { readonly kind: 'github'; readonly repo: string; readonly tag?: string }
  | { readonly kind: 'archive'; readonly filePath: string }
  | { readonly kind: 'dev-dir'; readonly dirPath: string }

export interface PluginPermissionPromptItem {
  readonly permission: PluginPermission
  readonly domain: string
  readonly risk: 'low' | 'medium' | 'high'
  readonly highRisk: boolean
  readonly newlyAdded: boolean
}

export interface PluginInstallPreview {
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
  readonly permissions: readonly PluginPermissionPromptItem[]
  readonly hasHighRisk: boolean
  readonly hasMcdkDll: boolean
  readonly hasSidecar: boolean
}

export interface PluginInstallConfirmInput {
  readonly previewId: string
  readonly enableNow: boolean
  readonly grantedPermissions: readonly PluginPermission[]
}

export interface PluginSummary {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly previousVersion: string | null
  readonly description: string
  readonly author: string
  readonly tier: PluginTier
  readonly state: PluginState
  readonly enabled: boolean
  readonly trustLevel: PluginTrustLevel
  readonly sourceKind: PluginInstallSourceKind
  readonly devLinkPath: string | null
  readonly icon: PluginIconSpec
  readonly hasHighRisk: boolean
  readonly faultReason: string | null
  readonly crashCount: number
  readonly activeTaskCount: number
  readonly installedAt: number
  readonly updatedAt: number
}

export interface PluginMcpBindingView {
  readonly toolName: string
  readonly rawName: string
  readonly title: string
  readonly description: string
  readonly risk: 'read' | 'local' | 'write'
  readonly permission: 'allow' | 'ask' | 'deny'
}

export interface PluginEditorSlotView {
  readonly domains: readonly PluginEditorDomainSpec[]
  readonly dockTabs: readonly PluginEditorDockSpec[]
}

export interface PluginSidebarPageItem {
  readonly pluginId: string
  readonly pluginName: string
  readonly viewId: string
  readonly title: string
  readonly order: number
  readonly icon: PluginIconSpec
  readonly renderer: PluginViewRenderer
  readonly trustLevel: PluginTrustLevel
  readonly sourceKind: PluginInstallSourceKind
}

export interface PluginDetail extends PluginSummary {
  readonly manifest: PluginManifest
  readonly grantedPermissions: readonly PluginPermission[]
  readonly commands: readonly PluginCommandContribution[]
  readonly views: readonly PluginViewContribution[]
  readonly sidebarPages?: readonly PluginSidebarPageItem[]
  readonly mcpTools: readonly PluginMcpBindingView[]
  readonly editorSlots: PluginEditorSlotView
  readonly memoryLimitMb: number
  readonly workerPid: number | null
  readonly recentLogs: readonly string[]
}

export interface PluginRegistryEntry {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly author: string
  readonly repository: string
  readonly releaseTag: string
  readonly downloadUrl: string
  readonly sha256: string
  readonly iconUrl?: string
  readonly trustLevel: PluginTrustLevel
  readonly signature?: string
  readonly signatureVerified: boolean
  readonly tier: PluginTier
  readonly permissions: readonly PluginPermission[]
  readonly installedVersion: string | null
  readonly updateAvailable: boolean
}

export interface PluginMarketCatalog {
  readonly fetchedAt: number
  readonly sourceUrl: string
  readonly stale: boolean
  readonly entries: readonly PluginRegistryEntry[]
}

export interface PluginTaskView {
  readonly taskId: string
  readonly pluginId: string
  readonly pluginName: string
  readonly title: string
  readonly status: PluginTaskStatus
  readonly progress: number | null
  readonly detail: string
  readonly rateText: string | null
  readonly viewId: string | null
  readonly startedAt: number
  readonly updatedAt: number
}

export interface PluginDeclarativeViewState {
  readonly pluginId: string
  readonly viewId: string
  readonly title: string
  readonly pluginName: string
  readonly trustLevel: PluginTrustLevel
  readonly sourceKind: PluginInstallSourceKind
  readonly renderer: 'declarative' | 'iframe'
  readonly schema: DeclarativeNode | null
  readonly iframeUrl: string | null
  readonly loading: boolean
  readonly error: string | null
  readonly updatedAt: number
}

export interface PluginRuntimeStatus {
  readonly maxActiveWorkers: number
  readonly activeWorkers: number
  readonly activeSidecars: number
  readonly totalRunningTasks: number
}

export interface PluginSharedToolView {
  readonly id: string
  readonly version: string
  readonly sha256: string
  readonly installed: boolean
  readonly path: string | null
  readonly usedByPlugins: readonly string[]
}

export interface PluginListSnapshot {
  readonly plugins: readonly PluginSummary[]
  readonly tasks: readonly PluginTaskView[]
  readonly runtime: PluginRuntimeStatus
}
