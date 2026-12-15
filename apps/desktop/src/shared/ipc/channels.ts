import type { IpcChannel, IpcEventChannel } from './contract'
import { AGENT_CHAT_CHANNELS, AGENT_CHAT_EVENT_CHANNELS } from './areas/agent-chat'
import { APP_CHANNELS, APP_EVENT_CHANNELS } from './areas/app'
import { MARKETING_CHANNELS } from './areas/marketing'
import { MCP_CHANNELS, MCP_EVENT_CHANNELS } from './areas/mcp'
import { SESSION_CHANNELS, SESSION_EVENT_CHANNELS } from './areas/session'
import { SETTINGS_CHANNELS, SETTINGS_EVENT_CHANNELS } from './areas/settings'
import { STORAGE_CHANNELS } from './areas/storage'
import { STUDIO_EDITOR_CHANNELS, STUDIO_EDITOR_EVENT_CHANNELS } from './areas/studio-editor'
import { EDITOR_CHANNELS } from './areas/editor'
import { SHELL_CHANNELS } from './areas/shell'
import { LISTING_CHANNELS } from './areas/listing'
import { RESOURCES_CHANNELS } from './areas/resources'
import { ANALYTICS_CHANNELS } from './areas/analytics'
import { INCOME_CHANNELS } from './areas/income'
import { COMMUNITY_CHANNELS } from './areas/community'
import { DEVELOPER_CHANNELS } from './areas/developer'
import { INCENTIVE_CHANNELS } from './areas/incentive'
import { DEVDOCS_CHANNELS } from './areas/devdocs'
import { VCS_CHANNELS } from './areas/vcs'
import { DEVPACKS_CHANNELS, DEVPACKS_EVENT_CHANNELS } from './areas/devpacks'
import { PROJECTS_CHANNELS, PROJECTS_EVENT_CHANNELS } from './areas/projects'
import { REVIEW_CHANNELS, REVIEW_EVENT_CHANNELS } from './areas/review'
import { TESTING_CHANNELS, TESTING_EVENT_CHANNELS } from './areas/testing'
import { PLUGINS_CHANNELS, PLUGINS_EVENT_CHANNELS } from './areas/plugins'
import { TOOLS_CHANNELS, TOOLS_EVENT_CHANNELS } from './areas/tools'
import { UPDATER_CHANNELS, UPDATER_EVENT_CHANNELS } from './areas/updater'

/** preload 放行的通道白名单；必须与契约表完全一致，由下方的类型断言在编译期保证。 */
const IPC_CHANNELS = [
  ...APP_CHANNELS,
  ...SETTINGS_CHANNELS,
  ...SESSION_CHANNELS,
  ...MARKETING_CHANNELS,
  ...LISTING_CHANNELS,
  ...EDITOR_CHANNELS,
  ...SHELL_CHANNELS,
  ...RESOURCES_CHANNELS,
  ...ANALYTICS_CHANNELS,
  ...INCOME_CHANNELS,
  ...COMMUNITY_CHANNELS,
  ...DEVELOPER_CHANNELS,
  ...INCENTIVE_CHANNELS,
  ...DEVDOCS_CHANNELS,
  ...VCS_CHANNELS,
  ...DEVPACKS_CHANNELS,
  ...PROJECTS_CHANNELS,
  ...TESTING_CHANNELS,
  ...REVIEW_CHANNELS,
  ...TOOLS_CHANNELS,
  ...STORAGE_CHANNELS,
  ...STUDIO_EDITOR_CHANNELS,
  ...AGENT_CHAT_CHANNELS,
  ...MCP_CHANNELS,
  ...UPDATER_CHANNELS,
  ...PLUGINS_CHANNELS
] as const satisfies readonly IpcChannel[]

const IPC_EVENT_CHANNELS = [
  ...APP_EVENT_CHANNELS,
  ...SETTINGS_EVENT_CHANNELS,
  ...SESSION_EVENT_CHANNELS,
  ...DEVPACKS_EVENT_CHANNELS,
  ...PROJECTS_EVENT_CHANNELS,
  ...TESTING_EVENT_CHANNELS,
  ...REVIEW_EVENT_CHANNELS,
  ...TOOLS_EVENT_CHANNELS,
  ...STUDIO_EDITOR_EVENT_CHANNELS,
  ...AGENT_CHAT_EVENT_CHANNELS,
  ...MCP_EVENT_CHANNELS,
  ...UPDATER_EVENT_CHANNELS,
  ...PLUGINS_EVENT_CHANNELS
] as const satisfies readonly IpcEventChannel[]

type AssertNever<T extends never> = T
/** 契约表中有通道或事件未加入白名单时，这里会出现编译错误。 */
type _ChannelsComplete = AssertNever<Exclude<IpcChannel, (typeof IPC_CHANNELS)[number]>>
type _EventsComplete = AssertNever<Exclude<IpcEventChannel, (typeof IPC_EVENT_CHANNELS)[number]>>

export function isIpcChannel(value: string): value is IpcChannel {
  return (IPC_CHANNELS as readonly string[]).includes(value)
}

export function isIpcEventChannel(value: string): value is IpcEventChannel {
  return (IPC_EVENT_CHANNELS as readonly string[]).includes(value)
}
