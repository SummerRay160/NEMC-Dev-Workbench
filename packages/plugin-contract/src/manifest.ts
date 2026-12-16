/** 插件清单版本常量、完整清单类型定义与零依赖校验入口。 */
import type { JsonSchemaObject, PluginWindowStyleOverride } from './dto'
import type { PluginPermission, PluginTier } from './lifecycle'
import type { DeclarativeNode } from './ui-schema'

export const PLUGIN_CONTRACT_VERSION = '1.0.0'
export const PLUGIN_SCHEMA_VERSION = 1
export const PLUGIN_DEFAULT_MEMORY_MB = 96
export const PLUGIN_MIN_MEMORY_MB = 64
export const PLUGIN_MAX_MEMORY_MB = 256

export const PLUGIN_VIEW_SLOTS = [
  'plugins-hub',
  'project-tab',
  'tool-window',
  'editor-dock',
  'editor-domain',
  'sidebar-page'
] as const
export type PluginViewSlot = (typeof PLUGIN_VIEW_SLOTS)[number]

export const PLUGIN_VIEW_RENDERERS = ['declarative', 'iframe'] as const
export type PluginViewRenderer = (typeof PLUGIN_VIEW_RENDERERS)[number]

export const PLUGIN_EDITOR_DOCK_SLOTS = ['leftTop', 'leftBottom', 'bottom', 'right'] as const
export type PluginEditorDockSlot = (typeof PLUGIN_EDITOR_DOCK_SLOTS)[number]

export type PluginActivationEvent =
  | 'onStartup'
  | 'onProjectOpen'
  | 'onBeforeTestLaunch'
  | `onCommand:${string}`
  | `onView:${string}`
  | `onMcpTool:${string}`
  | `onEditorDomain:${string}`

export interface PluginIconManifest {
  readonly path?: string
  readonly gradientPreset?: number
  readonly label?: string
  readonly pixelated?: boolean
}

export interface PluginEnginesSpec {
  readonly workbench?: string
  readonly pluginApi: string
  readonly mcdk?: string
  readonly devpack?: string
}

export interface PluginCommandContribution {
  readonly id: string
  readonly title: string
  readonly icon?: string
  readonly shortcut?: string
}

export interface PluginViewContribution {
  readonly id: string
  readonly title: string
  readonly slot: PluginViewSlot
  readonly renderer: PluginViewRenderer
  readonly entry?: string
  readonly schema?: DeclarativeNode
  readonly schemaPath?: string
  readonly preferredSize?: { readonly width: number; readonly height: number }
  readonly dockSlot?: PluginEditorDockSlot
  readonly order?: number
  readonly icon?: string
}

export interface PluginAuxPackSpec {
  readonly id: string
  readonly kind: 'behavior' | 'resource'
  readonly path: string
  readonly worldStateImpact: 'none' | 'ephemeral' | 'mutating'
  readonly hotReload?: boolean
}

export interface PluginMcdkVariant {
  readonly arch: 'x64' | 'x86' | 'arm64'
  readonly dllPath: string
  readonly sha256?: string
  readonly mcdkVersionRange?: string
  readonly devpackVersionRange?: string
}

export interface PluginMcdkContribution {
  readonly dllPath?: string
  readonly id?: string
  readonly priority?: number
  readonly injectionMode?: 'config' | 'env'
  readonly sha256?: string
  readonly mcdkVersionRange?: string
  readonly devpackVersionRange?: string
  readonly variants?: readonly PluginMcdkVariant[]
  readonly defaultConfig?: Readonly<Record<string, unknown>>
  readonly windowStyle?: PluginWindowStyleOverride
  readonly optionsTxt?: Readonly<Record<string, string | number | boolean>>
}

export interface PluginSidecarSpec {
  readonly id: string
  readonly executable: string
  readonly argsTemplate?: readonly string[]
  readonly sha256?: string
  readonly platforms?: readonly 'win32'[]
}

export interface PluginSharedToolRef {
  readonly id: string
  readonly version: string
  readonly sha256: string
}

export interface PluginMcpToolSpec {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly risk: 'read' | 'local' | 'write'
  readonly inputSchema: JsonSchemaObject
}

export interface PluginEditorDomainSpec {
  readonly id: string
  readonly title: string
  readonly viewId: string
  readonly iconName?: string
}

export interface PluginEditorDockSpec {
  readonly id: string
  readonly title: string
  readonly viewId: string
  readonly dockSlot: PluginEditorDockSlot
  readonly domains: readonly ('jsonui' | 'model_anim' | '*')[]
}

export interface PluginEditorContribution {
  readonly domains?: readonly PluginEditorDomainSpec[]
  readonly dockTabs?: readonly PluginEditorDockSpec[]
}

export interface PluginContributes {
  readonly commands?: readonly PluginCommandContribution[]
  readonly views?: readonly PluginViewContribution[]
  readonly packs?: readonly PluginAuxPackSpec[]
  readonly mcdk?: PluginMcdkContribution
  readonly sidecar?: readonly PluginSidecarSpec[]
  readonly sharedTools?: readonly PluginSharedToolRef[]
  readonly mcpTools?: readonly PluginMcpToolSpec[]
  readonly editor?: PluginEditorContribution
}

export interface PluginResourcesSpec {
  readonly memoryMb?: number
}

export interface PluginManifest {
  readonly schemaVersion: 1
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description?: string
  readonly author?: string
  readonly license?: string
  readonly homepage?: string
  readonly repository?: string
  readonly icon?: PluginIconManifest
  readonly tier: PluginTier
  readonly engines: PluginEnginesSpec
  readonly main?: string
  readonly activationEvents: readonly PluginActivationEvent[]
  readonly permissions: readonly PluginPermission[]
  readonly contributes?: PluginContributes
  readonly resources?: PluginResourcesSpec
}
