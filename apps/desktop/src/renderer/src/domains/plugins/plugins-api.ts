/** 插件系统渲染进程 IPC 适配器：集中封装 plugins:* 通道与事件订阅。 */
import type {
  PluginProjectAssetEntry,
  ProjectAssetFilter,
  ProjectSnapshot
} from '@workbench/plugin-contract'
import type { Result } from '@workbench/shared'
import type {
  PluginDeclarativeViewState,
  PluginDetail,
  PluginInspectSourceInput,
  PluginInstallConfirmInput,
  PluginInstallPreview,
  PluginListSnapshot,
  PluginMarketCatalog,
  PluginSharedToolView
} from '../../../../shared/dto/plugins'
import type { IpcEventPayload } from '../../../../shared/ipc/contract'
import { subscribe } from '../../ipc/client'
import { invoke } from '../../ipc/invoke'

export const pluginsApi = {
  list: (): Promise<Result<PluginListSnapshot>> => invoke('plugins:list', null),
  get: (pluginId: string): Promise<Result<PluginDetail>> => invoke('plugins:get', { pluginId }),
  marketList: (forceRefresh?: boolean): Promise<Result<PluginMarketCatalog>> =>
    invoke('plugins:market-list', { forceRefresh }),
  inspectSource: (input: PluginInspectSourceInput): Promise<Result<PluginInstallPreview>> =>
    invoke('plugins:inspect-source', input),
  pickArchive: (): Promise<Result<string | null>> => invoke('plugins:pick-archive', null),
  pickDevDir: (): Promise<Result<string | null>> => invoke('plugins:pick-dev-dir', null),
  installConfirm: (input: PluginInstallConfirmInput): Promise<Result<PluginDetail>> =>
    invoke('plugins:install-confirm', input),
  setEnabled: (pluginId: string, enabled: boolean): Promise<Result<PluginDetail>> =>
    invoke('plugins:set-enabled', { pluginId, enabled }),
  rollback: (pluginId: string): Promise<Result<PluginDetail>> =>
    invoke('plugins:rollback', { pluginId }),
  uninstall: (pluginId: string, removeData?: boolean): Promise<Result<null>> =>
    invoke('plugins:uninstall', { pluginId, removeData }),
  runCommand: (
    pluginId: string,
    commandId: string,
    projectId?: string | null
  ): Promise<Result<unknown>> => invoke('plugins:run-command', { pluginId, commandId, projectId }),
  openView: (input: {
    pluginId: string
    viewId: string
    mode: 'inline' | 'window'
    projectId?: string | null
  }): Promise<Result<{ windowId?: string }>> => invoke('plugins:open-view', input),
  panelState: (
    pluginId: string,
    viewId: string,
    projectId?: string | null
  ): Promise<Result<PluginDeclarativeViewState>> =>
    invoke('plugins:panel-state', { pluginId, viewId, projectId }),
  panelRpc: (input: {
    pluginId: string
    viewId: string
    action: string
    payload?: unknown
    projectId?: string | null
  }): Promise<Result<unknown>> => invoke('plugins:panel-rpc', input),
  panelClose: (pluginId: string, viewId: string): Promise<Result<null>> =>
    invoke('plugins:panel-close', { pluginId, viewId }),
  projectList: (pluginId: string): Promise<Result<readonly ProjectSnapshot[]>> =>
    invoke('plugins:project-list', { pluginId }),
  projectSnapshot: (pluginId: string, projectId: string): Promise<Result<ProjectSnapshot | null>> =>
    invoke('plugins:project-snapshot', { pluginId, projectId }),
  projectAssets: (input: {
    pluginId: string
    projectId: string
    filter?: ProjectAssetFilter
  }): Promise<Result<readonly PluginProjectAssetEntry[]>> =>
    invoke('plugins:project-assets', input),
  projectAssetMedia: (input: {
    pluginId: string
    projectId: string
    relativePath: string
    viewId?: string
  }): Promise<Result<string | null>> => invoke('plugins:project-asset-media', input),
  cancelTask: (taskId: string): Promise<Result<null>> => invoke('plugins:cancel-task', { taskId }),
  dismissTask: (taskId: string): Promise<Result<null>> =>
    invoke('plugins:dismiss-task', { taskId }),
  clearFailedTasks: (): Promise<Result<null>> => invoke('plugins:clear-failed-tasks', null),
  listSharedTools: (): Promise<Result<readonly PluginSharedToolView[]>> =>
    invoke('plugins:shared-tools', { action: 'list' }),
  installSharedTool: (
    toolId: string,
    version: string,
    sha256: string
  ): Promise<Result<readonly PluginSharedToolView[]>> =>
    invoke('plugins:shared-tools', { action: 'install', toolId, version, sha256 }),
  onChanged: (listener: (payload: IpcEventPayload<'plugins:changed'>) => void): (() => void) =>
    subscribe('plugins:changed', listener),
  onTaskUpdated: (
    listener: (payload: IpcEventPayload<'plugins:task-updated'>) => void
  ): (() => void) => subscribe('plugins:task-updated', listener),
  onViewUpdated: (
    listener: (payload: IpcEventPayload<'plugins:view-updated'>) => void
  ): (() => void) => subscribe('plugins:view-updated', listener),
  onLogLine: (listener: (payload: IpcEventPayload<'plugins:log-line'>) => void): (() => void) =>
    subscribe('plugins:log-line', listener),
  onIframeMessage: (
    listener: (payload: IpcEventPayload<'plugins:iframe-message'>) => void
  ): (() => void) => subscribe('plugins:iframe-message', listener)
}
