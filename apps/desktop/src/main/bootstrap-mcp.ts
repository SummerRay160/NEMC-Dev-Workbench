/** 组合根的 MCP 部分：工具经进程内的路由调用其他模块，本机监听、剪贴板与窗口由这里接上。 */
import { app, clipboard } from 'electron'
import { listenLocal } from './infra/http-listener'
import { createJsonStore } from './infra/json-store'
import type { Logger } from './infra/logger'
import type { AppPaths } from './infra/paths'
import { runProcess } from './infra/process-runner'
import type { SecretStore } from './infra/secret-store'
import type { Publish } from './ipc/events'
import { createRouteCaller, type AnyRoute } from './ipc/router'
import {
  createCliProber,
  createMcpModule,
  emptyMcpFile,
  mcpFileSchema,
  type McpDeps
} from './modules/mcp'
import type { McpPluginsPort } from './modules/plugins'

interface McpPorts {
  readonly paths: AppPaths
  readonly logger: Logger
  /** 其他模块的路由：MCP 工具只能调用这些。 */
  readonly routes: readonly AnyRoute[]
  readonly publish: Publish
  readonly secrets: SecretStore
  readonly focusWindow: () => void
  readonly identity: McpDeps['identity']
  readonly plugins?: McpPluginsPort
}

function adaptPluginsPort(port: McpPluginsPort | undefined): McpDeps['plugins'] {
  if (!port) return undefined
  return {
    listDynamicTools: () =>
      port.listDynamicMcpTools().map((t) => ({
        name: t.toolName,
        pluginId: t.pluginId,
        title: t.title,
        description: t.description,
        risk: t.risk,
        inputSchema: { ...t.inputSchema }
      })),
    callDynamicTool: (pluginId, toolName, args) => port.callDynamicMcpTool(pluginId, toolName, args)
  }
}

export function createMcp(p: McpPorts) {
  return createMcpModule({
    call: createRouteCaller(p.routes, p.logger),
    listen: listenLocal,
    store: createJsonStore({
      file: p.paths.mcpFile,
      schema: mcpFileSchema,
      defaults: emptyMcpFile,
      logger: p.logger
    }),
    secrets: p.secrets,
    publish: p.publish,
    focusWindow: p.focusWindow,
    identity: p.identity,
    writeClipboard: (text) => clipboard.writeText(text),
    dirs: {
      home: app.getPath('home'),
      appData: app.getPath('appData'),
      localAppData: process.env['LOCALAPPDATA']
    },
    cliProber: createCliProber({ run: runProcess }),
    // 开发时的程序是 Electron 本身，要带上应用目录
    bridge: { command: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] },
    plugins: adaptPluginsPort(p.plugins),
    appVersion: app.getVersion(),
    logger: p.logger
  })
}
