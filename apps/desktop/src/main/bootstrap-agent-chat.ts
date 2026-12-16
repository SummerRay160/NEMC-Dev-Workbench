/** 组合根的编辑器 Agent 对话部分：把 ACP 子进程、MCP 凭据、项目目录与编辑器检查点注入 agent-chat 模块。 */
import { app } from 'electron'
import { isOk, ok } from '@workbench/shared'
import type { AgentChatDomain, AgentChatStreamEvent } from '../shared/dto/agent-chat'
import type { McpToolGroup } from '../shared/dto/mcp'
import { spawnAcpProcess } from './infra/acp-process'
import type { Logger } from './infra/logger'
import type { AppPaths } from './infra/paths'
import type { Publish } from './ipc/events'
import { createAgentChatModule } from './modules/agent-chat'
import type { McpService } from './modules/mcp'
import type { ProjectsService } from './modules/projects'
import type { StudioEditorService } from './modules/studio-editor'

interface AgentChatBootstrapPorts {
  readonly paths: AppPaths
  readonly mcp: McpService
  readonly projects: ProjectsService
  readonly studioEditor: StudioEditorService
  readonly publish: Publish
  readonly publishToChat?: (chatId: string, event: AgentChatStreamEvent) => void
  readonly activeMcpToken?: () => string
  readonly logger: Logger
}

/** 各编辑域默认直出的 MCP 工具分组；未专设作用域的域仅暴露精简核心入口并按需通过元工具发现。 */
const DOMAIN_MCP_SCOPES: Record<AgentChatDomain, readonly McpToolGroup[]> = {
  jsonui: ['studio_ui'],
  model_anim: ['studio_anim'],
  vfx: [],
  map: [],
  workspace: []
}

export function createAgentChat(p: AgentChatBootstrapPorts) {
  return createAgentChatModule({
    spawnAcp: spawnAcpProcess,
    listAgents: () => p.mcp.agents.list(),
    resolveLaunch: (agentId) => p.mcp.agents.resolveAcpLaunch(agentId),
    mcpConnection: (domain) =>
      p.mcp.mcpConnection({ mode: 'compact', scopes: DOMAIN_MCP_SCOPES[domain] }),
    mcpStatus: () => {
      const o = p.mcp.overview()
      return { enabled: o.enabled, running: o.state === 'running', port: o.port }
    },
    async enableMcp() {
      const o = await p.mcp.setEnabled(true)
      return { enabled: o.enabled, running: o.state === 'running', port: o.port }
    },
    async projectDirOf(projectId) {
      const res = await p.projects.packsOf(projectId)
      return isOk(res) ? ok(res.value.dir) : res
    },
    async createCheckpoint(tabId, label) {
      const res = await p.studioEditor.createCheckpoint({ tabId, label })
      return isOk(res) ? res.value.id : null
    },
    restoreCheckpoint: (tabId, checkpointId) =>
      p.studioEditor.restoreCheckpoint({ tabId, checkpointId, notifyRenderer: true }),
    historyFile: p.paths.agentChatHistoryFile,
    publish: p.publish,
    publishToChat: p.publishToChat,
    activeMcpToken: p.activeMcpToken,
    appVersion: app.getVersion(),
    logger: p.logger
  })
}
