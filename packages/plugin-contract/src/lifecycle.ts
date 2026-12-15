/** 插件生命周期状态机、运行时层级、信任等级与权限枚举定义。 */

export const PLUGIN_STATES = [
  'discovered',
  'invalid',
  'incompatible',
  'staged',
  'pending_consent',
  'installed_disabled',
  'enabled_dormant',
  'activating',
  'active',
  'deactivating',
  'upgrading',
  'faulted'
] as const

export type PluginState = (typeof PLUGIN_STATES)[number]

export const PLUGIN_TIERS = ['declarative', 'worker', 'sidecar'] as const
export type PluginTier = (typeof PLUGIN_TIERS)[number]

export const PLUGIN_PERMISSIONS = [
  'testing:packs',
  'testing:mcdk-dll',
  'testing:mcdk-bridge',
  'testing:mcdk-execute',
  'testing:window-style',
  'testing:options-txt',
  'sidecar:spawn',
  'network:github',
  'network:http',
  'fs:project-read',
  'fs:data',
  'mcp:tools',
  'editor:slots',
  'ui:webview'
] as const

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number]
export type PluginPermissionRisk = 'low' | 'medium' | 'high'

export interface PluginPermissionMeta {
  readonly permission: PluginPermission
  readonly domain: 'testing' | 'sidecar' | 'network' | 'fs' | 'mcp' | 'editor' | 'ui'
  readonly risk: PluginPermissionRisk
  readonly highRisk: boolean
}

export const PLUGIN_PERMISSION_META: Readonly<Record<PluginPermission, PluginPermissionMeta>> = {
  'testing:packs': {
    permission: 'testing:packs',
    domain: 'testing',
    risk: 'low',
    highRisk: false
  },
  'testing:mcdk-dll': {
    permission: 'testing:mcdk-dll',
    domain: 'testing',
    risk: 'high',
    highRisk: true
  },
  'testing:mcdk-bridge': {
    permission: 'testing:mcdk-bridge',
    domain: 'testing',
    risk: 'medium',
    highRisk: false
  },
  'testing:mcdk-execute': {
    permission: 'testing:mcdk-execute',
    domain: 'testing',
    risk: 'high',
    highRisk: true
  },
  'testing:window-style': {
    permission: 'testing:window-style',
    domain: 'testing',
    risk: 'low',
    highRisk: false
  },
  'testing:options-txt': {
    permission: 'testing:options-txt',
    domain: 'testing',
    risk: 'medium',
    highRisk: false
  },
  'sidecar:spawn': {
    permission: 'sidecar:spawn',
    domain: 'sidecar',
    risk: 'high',
    highRisk: true
  },
  'network:github': {
    permission: 'network:github',
    domain: 'network',
    risk: 'low',
    highRisk: false
  },
  'network:http': {
    permission: 'network:http',
    domain: 'network',
    risk: 'medium',
    highRisk: false
  },
  'fs:project-read': {
    permission: 'fs:project-read',
    domain: 'fs',
    risk: 'low',
    highRisk: false
  },
  'fs:data': {
    permission: 'fs:data',
    domain: 'fs',
    risk: 'low',
    highRisk: false
  },
  'mcp:tools': {
    permission: 'mcp:tools',
    domain: 'mcp',
    risk: 'medium',
    highRisk: false
  },
  'editor:slots': {
    permission: 'editor:slots',
    domain: 'editor',
    risk: 'low',
    highRisk: false
  },
  'ui:webview': {
    permission: 'ui:webview',
    domain: 'ui',
    risk: 'low',
    highRisk: false
  }
}

const PERMISSION_SET: ReadonlySet<string> = new Set(PLUGIN_PERMISSIONS)

export function isValidPluginPermission(value: unknown): value is PluginPermission {
  return typeof value === 'string' && PERMISSION_SET.has(value)
}

export function getPermissionMeta(permission: PluginPermission): PluginPermissionMeta {
  return PLUGIN_PERMISSION_META[permission]
}

export function isHighRiskPermission(permission: PluginPermission): boolean {
  return PLUGIN_PERMISSION_META[permission].highRisk
}
