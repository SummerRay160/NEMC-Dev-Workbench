/** IPC 契约表：三端共用的唯一定义，约定见 docs/architecture/source-layout.md §3.1。 */
import type { Result } from '@workbench/shared'
import type { AgentChatContract, AgentChatEvents } from './areas/agent-chat'
import type { AppContract, AppEvents } from './areas/app'
import type { MarketingContract } from './areas/marketing'
import type { McpContract, McpEvents } from './areas/mcp'
import type { SessionContract, SessionEvents } from './areas/session'
import type { SettingsContract, SettingsEvents } from './areas/settings'
import type { StorageContract } from './areas/storage'
import type { StudioEditorContract, StudioEditorEvents } from './areas/studio-editor'
import type { EditorContract } from './areas/editor'
import type { ShellContract } from './areas/shell'
import type { ListingContract } from './areas/listing'
import type { ResourcesContract } from './areas/resources'
import type { AnalyticsContract } from './areas/analytics'
import type { IncomeContract } from './areas/income'
import type { CommunityContract } from './areas/community'
import type { DeveloperContract } from './areas/developer'
import type { IncentiveContract } from './areas/incentive'
import type { DevDocsContract } from './areas/devdocs'
import type { VcsContract } from './areas/vcs'
import type { DevPacksContract, DevPacksEvents } from './areas/devpacks'
import type { ProjectsContract, ProjectsEvents } from './areas/projects'
import type { ReviewContract, ReviewEvents } from './areas/review'
import type { TestingContract, TestingEvents } from './areas/testing'
import type { PluginsContract, PluginsEvents } from './areas/plugins'
import type { ToolsContract, ToolsEvents } from './areas/tools'
import type { UpdaterContract, UpdaterEvents } from './areas/updater'

/** 各功能区的契约分文件维护（areas/，一个区对应一个实现模块），在这里合并。 */
interface IpcContract
  extends
    AppContract,
    SettingsContract,
    SessionContract,
    MarketingContract,
    ListingContract,
    EditorContract,
    ShellContract,
    ResourcesContract,
    AnalyticsContract,
    IncomeContract,
    CommunityContract,
    DeveloperContract,
    IncentiveContract,
    DevDocsContract,
    VcsContract,
    DevPacksContract,
    ProjectsContract,
    TestingContract,
    ReviewContract,
    ToolsContract,
    StorageContract,
    StudioEditorContract,
    AgentChatContract,
    McpContract,
    UpdaterContract,
    PluginsContract {}

/** 主进程推送给渲染进程的事件。 */
interface IpcEvents
  extends
    AppEvents,
    SettingsEvents,
    SessionEvents,
    DevPacksEvents,
    ProjectsEvents,
    TestingEvents,
    ReviewEvents,
    ToolsEvents,
    StudioEditorEvents,
    AgentChatEvents,
    McpEvents,
    UpdaterEvents,
    PluginsEvents {}

export type IpcChannel = keyof IpcContract
export type IpcRequest<C extends IpcChannel> = IpcContract[C]['request']
export type IpcResponse<C extends IpcChannel> = IpcContract[C]['response']

export type IpcEventChannel = keyof IpcEvents
export type IpcEventPayload<E extends IpcEventChannel> = IpcEvents[E]

/** preload 通过 contextBridge 暴露给渲染进程的接口。 */
export interface WorkbenchBridge {
  invoke<C extends IpcChannel>(channel: C, request: IpcRequest<C>): Promise<Result<IpcResponse<C>>>
  /** 订阅事件，返回取消订阅的函数。 */
  on<E extends IpcEventChannel>(
    channel: E,
    listener: (payload: IpcEventPayload<E>) => void
  ): () => void
}
