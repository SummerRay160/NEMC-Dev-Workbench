/** MCP 模块的外部依赖：都由组合根注入，模块本身不直接监听端口、不碰剪贴板与窗口。 */
import type { Result } from '@workbench/shared'
import type { ListenLocal } from '../../infra/http-listener'
import type { JsonStore } from '../../infra/json-store'
import type { Logger } from '../../infra/logger'
import type { SecretStore } from '../../infra/secret-store'
import type { Publish } from '../../ipc/events'
import type { CallRoute } from '../../ipc/router'
import type { AgentDirs, BridgeCommand, CliProber } from './agents'
import type { McpFile } from './mcp.schema'

export interface McpPluginToolDescriptor {
  readonly name: string
  readonly pluginId: string
  readonly title: string
  readonly description: string
  readonly risk: 'read' | 'local' | 'write'
  readonly inputSchema: Record<string, unknown>
}

export interface McpPluginsPort {
  listDynamicTools(): readonly McpPluginToolDescriptor[]
  callDynamicTool(pluginId: string, toolName: string, args: unknown): Promise<Result<unknown>>
}

export interface McpDeps {
  /** 进程内调用其他模块的 IPC 路由：工具复用它们的参数校验与实现，输出与界面看到的相同。 */
  readonly call: CallRoute
  readonly listen: ListenLocal
  readonly store: JsonStore<McpFile>
  /** 访问令牌加密保存在这里。 */
  readonly secrets: Pick<SecretStore, 'get' | 'set'>
  readonly publish: Publish
  /** 有调用等待确认时把主窗口带到前台（没有主窗口时打开它）。 */
  readonly focusWindow: () => void
  /** 当前开发者账号；确认框显示它，确认期间切换了账号时不执行。 */
  readonly identity: () => Promise<{ platformKey: string; name: string } | null>
  readonly writeClipboard: (text: string) => void
  /** 各 Agent 配置文件所在的用户目录。 */
  readonly dirs: AgentDirs
  /** 本机 CLI 路径与版本探测端口（测试可注入假实现）。 */
  readonly cliProber?: CliProber
  /** 启动 stdio 桥的命令，写进只支持 stdio 的 Agent 的配置。 */
  readonly bridge: BridgeCommand
  /** 插件动态 MCP 工具适配器（测试可省略）。 */
  readonly plugins?: McpPluginsPort
  readonly appVersion: string
  readonly logger: Logger
}
