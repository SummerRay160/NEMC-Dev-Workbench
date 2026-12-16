/** plugins 模块的 IPC 契约：插件安装、生命周期控制、视图桥与长任务中心。 */
import type {
  PluginProjectAssetEntry,
  ProjectAssetFilter,
  ProjectSnapshot
} from '@workbench/plugin-contract'
import type {
  PluginDeclarativeViewState,
  PluginDetail,
  PluginInspectSourceInput,
  PluginInstallConfirmInput,
  PluginInstallPreview,
  PluginListSnapshot,
  PluginMarketCatalog,
  PluginSharedToolView,
  PluginTaskView
} from '../../dto/plugins'

export interface PluginsContract {
  'plugins:list': { request: null; response: PluginListSnapshot }
  'plugins:get': { request: { pluginId: string }; response: PluginDetail }
  'plugins:market-list': { request: { forceRefresh?: boolean }; response: PluginMarketCatalog }
  'plugins:inspect-source': { request: PluginInspectSourceInput; response: PluginInstallPreview }
  'plugins:pick-archive': { request: null; response: string | null }
  'plugins:pick-dev-dir': { request: null; response: string | null }
  'plugins:install-confirm': { request: PluginInstallConfirmInput; response: PluginDetail }
  'plugins:set-enabled': { request: { pluginId: string; enabled: boolean }; response: PluginDetail }
  'plugins:rollback': { request: { pluginId: string }; response: PluginDetail }
  'plugins:uninstall': { request: { pluginId: string; removeData?: boolean }; response: null }
  'plugins:run-command': {
    request: { pluginId: string; commandId: string; projectId?: string | null }
    response: unknown
  }
  'plugins:open-view': {
    request: {
      pluginId: string
      viewId: string
      mode: 'inline' | 'window'
      projectId?: string | null
    }
    response: { windowId?: string }
  }
  'plugins:panel-state': {
    request: { pluginId: string; viewId: string; projectId?: string | null }
    response: PluginDeclarativeViewState
  }
  'plugins:panel-rpc': {
    request: {
      pluginId: string
      viewId: string
      action: string
      payload?: unknown
      projectId?: string | null
    }
    response: unknown
  }
  'plugins:panel-close': {
    request: { pluginId: string; viewId: string }
    response: null
  }
  'plugins:project-list': {
    request: { pluginId: string }
    response: readonly ProjectSnapshot[]
  }
  'plugins:project-snapshot': {
    request: { pluginId: string; projectId: string }
    response: ProjectSnapshot | null
  }
  'plugins:project-assets': {
    request: { pluginId: string; projectId: string; filter?: ProjectAssetFilter }
    response: readonly PluginProjectAssetEntry[]
  }
  'plugins:project-asset-media': {
    request: { pluginId: string; projectId: string; relativePath: string; viewId?: string }
    response: string | null
  }
  'plugins:cancel-task': { request: { taskId: string }; response: null }
  'plugins:dismiss-task': { request: { taskId: string }; response: null }
  'plugins:clear-failed-tasks': { request: null; response: null }
  'plugins:shared-tools': {
    request:
      | { action: 'list' }
      | {
          action: 'install'
          toolId: string
          version: string
          sha256: string
          archivePath?: string
        }
    response: readonly PluginSharedToolView[]
  }
}

export interface PluginsEvents {
  'plugins:changed': { readonly pluginId: string | null }
  'plugins:task-updated': { readonly tasks: readonly PluginTaskView[] }
  'plugins:view-updated': {
    readonly pluginId: string
    readonly viewId: string
    readonly state: PluginDeclarativeViewState
  }
  'plugins:log-line': { readonly pluginId: string; readonly lines: readonly string[] }
  'plugins:iframe-message': {
    readonly pluginId: string
    readonly viewId: string
    readonly message: unknown
  }
}

export const PLUGINS_CHANNELS = [
  'plugins:list',
  'plugins:get',
  'plugins:market-list',
  'plugins:inspect-source',
  'plugins:pick-archive',
  'plugins:pick-dev-dir',
  'plugins:install-confirm',
  'plugins:set-enabled',
  'plugins:rollback',
  'plugins:uninstall',
  'plugins:run-command',
  'plugins:open-view',
  'plugins:panel-state',
  'plugins:panel-rpc',
  'plugins:panel-close',
  'plugins:project-list',
  'plugins:project-snapshot',
  'plugins:project-assets',
  'plugins:project-asset-media',
  'plugins:cancel-task',
  'plugins:dismiss-task',
  'plugins:clear-failed-tasks',
  'plugins:shared-tools'
] as const satisfies readonly (keyof PluginsContract)[]

export const PLUGINS_EVENT_CHANNELS = [
  'plugins:changed',
  'plugins:task-updated',
  'plugins:view-updated',
  'plugins:log-line',
  'plugins:iframe-message'
] as const satisfies readonly (keyof PluginsEvents)[]
