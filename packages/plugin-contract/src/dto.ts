/** 插件契约包与适配器共用的冻结领域数据传输对象。 */

export const PLUGIN_TRUST_LEVELS = ['official', 'verified', 'community', 'local'] as const
export type PluginTrustLevel = (typeof PLUGIN_TRUST_LEVELS)[number]

/** 插件图标解析结果：本地校验后的图片地址或工作台渐变首字母回退。 */
export type PluginIconSpec =
  | {
      readonly kind: 'file'
      readonly url: string
      readonly pixelated?: boolean
    }
  | {
      readonly kind: 'fallback'
      readonly gradientPreset: number
      readonly label: string
    }

export type PluginWindowCorner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'

/** 允许插件声明的强类型游戏窗口覆盖项（由宿主白名单映射写入）。 */
export interface PluginWindowStyleOverride {
  readonly alwaysOnTop?: boolean
  readonly hideTitleBar?: boolean
  readonly hideTaskbarIcon?: boolean
  readonly titleBarColor?: string | null
  readonly opacity?: number | null
  readonly size?: { readonly width: number; readonly height: number } | null
  readonly position?: { readonly x: number; readonly y: number } | null
  readonly corner?: PluginWindowCorner | null
}

export type JsonSchemaPrimitiveType =
  'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array'

/** 用于校验插件 MCP 工具入参的零依赖 JSON Schema 子集。 */
export interface JsonSchemaObject {
  readonly type: 'object'
  readonly properties?: Readonly<Record<string, JsonSchemaProperty>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
}

export interface JsonSchemaProperty {
  readonly type: JsonSchemaPrimitiveType
  readonly description?: string
  readonly enum?: readonly (string | number | boolean)[]
  readonly default?: string | number | boolean
  readonly minimum?: number
  readonly maximum?: number
  readonly minLength?: number
  readonly maxLength?: number
  readonly items?: JsonSchemaProperty
  readonly properties?: Readonly<Record<string, JsonSchemaProperty>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
}

/** 暴露给插件的脱敏项目快照：仅包含工程语义与包路径，不含平台凭据。 */
export interface ProjectSnapshot {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly dir: string
  readonly behaviorPackDirs: readonly string[]
  readonly resourcePackDirs: readonly string[]
  readonly worldDir: string | null
  readonly version?: string
  readonly packKinds?: readonly ('behavior' | 'resource')[]
  readonly coverPreset?: number
  readonly iconUrl?: string
  readonly health?: string
}

export const PLUGIN_PROJECT_ASSET_CATEGORIES = [
  'textures',
  'models',
  'animations',
  'ui',
  'entities',
  'items',
  'blocks',
  'scripts',
  'packs',
  'other'
] as const

export type PluginProjectAssetCategory = (typeof PLUGIN_PROJECT_ASSET_CATEGORIES)[number]

export interface ProjectAssetFilter {
  readonly categories?: readonly PluginProjectAssetCategory[]
  readonly packKinds?: readonly ('behavior' | 'resource' | 'project')[]
  readonly query?: string
  readonly limit?: number
  readonly offset?: number
}

export interface PluginProjectAssetEntry {
  readonly relativePath: string
  readonly dir: string
  readonly name: string
  readonly ext: string
  readonly category: PluginProjectAssetCategory
  readonly packKind: 'behavior' | 'resource' | 'project'
  readonly packName: string
  readonly sizeBytes?: number
}

/** 暴露给插件的测试实例信息，包含游戏进程编号供调试桥接使用。 */
export interface TestInstanceInfo {
  readonly instanceId: string
  readonly saveId: string
  readonly projectId: string
  readonly state: 'starting' | 'ready' | 'unavailable' | 'exited' | 'lost'
  readonly isolation: 'full' | 'worlds' | 'none'
  readonly gamePid: number | null
  readonly debuggerPort: number | null
  readonly startedAt: number
}

export type PluginTaskStatus = 'running' | 'completed' | 'failed' | 'cancelled'

/** 插件长任务进度快照：供宿主任务中心节流聚合并推送至标题栏。 */
export interface TaskUpdate {
  readonly taskId: string
  readonly pluginId: string
  readonly title: string
  readonly status: PluginTaskStatus
  readonly progress: number | null
  readonly detail: string
  readonly rateText?: string
  readonly viewId?: string
  readonly startedAt: number
  readonly updatedAt: number
}
