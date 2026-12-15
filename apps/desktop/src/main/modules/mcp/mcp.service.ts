/** MCP 服务的用例：开关与端口、访问令牌、工具权限、调用确认与 Agent 配置。 */
import { fail, ok, type Result } from '@workbench/shared'
import type {
  McpExposureMode,
  McpOverview,
  McpPermission,
  McpToolGroup,
  McpToolView,
  McpTransport
} from '../../../shared/dto/mcp'
import { createAgentsService, genericConfig, type AgentsService } from './agents'
import type { Approvals } from './mcp.approval'
import {
  applySettings,
  createMcpContext,
  ensureToken,
  overviewOf,
  renewToken,
  saveSettings,
  urlOf,
  type McpCtx
} from './mcp.context'
import { buildScopedMcpUrl } from './mcp.exposure'
import { choicesOf, isRestricted, toolViewOf } from './mcp.permissions'
import type { McpDeps } from './mcp.ports'
import type { McpTool } from './tools'

interface McpConnectionOptions {
  readonly mode?: McpExposureMode
  readonly scopes?: readonly McpToolGroup[]
}

export interface McpService {
  start(): Promise<void>
  stop(): Promise<void>
  overview(): McpOverview
  setEnabled(enabled: boolean): Promise<McpOverview>
  setUnrestricted(unrestricted: boolean): Promise<McpOverview>
  setExposureMode(mode: McpExposureMode): Promise<McpOverview>
  setPort(port: number): Promise<McpOverview>
  rotateToken(): Promise<McpOverview>
  copyConfig(transport: McpTransport): Promise<null>
  tools(): readonly McpToolView[]
  setPermission(
    names: readonly string[],
    permission: McpPermission
  ): Promise<Result<readonly McpToolView[]>>
  resetPermissions(): Promise<readonly McpToolView[]>
  /** 插件列表或状态变化后刷新动态 MCP 工具表并通知已连接客户端。 */
  refreshTools(): void
  readonly agents: AgentsService
  readonly approvals: Pick<Approvals, 'pending' | 'answer'>
  /** 返回当前内存中的 MCP 访问令牌（仅主进程内部脱敏器使用）。 */
  activeToken(): string
  /** 供主进程 ACP 运行时在 session/new 中直接注入本机 MCP 连接信息（仅主进程内部使用）。 */
  mcpConnection(opts?: McpConnectionOptions): Promise<{
    readonly running: boolean
    readonly url: string
    readonly token: string
  }>
}

const toolViews = (ctx: McpCtx) =>
  ctx
    .allTools()
    .map((tool) =>
      toolViewOf(tool, ctx.state.settings.permissions, ctx.state.settings.unrestricted)
    )

/** 关闭强制解禁时，把受限工具曾经设过的 allow 收回为默认权限。 */
function clampPermissions(
  saved: Readonly<Record<string, McpPermission>>,
  tools: readonly McpTool[]
): Record<string, McpPermission> {
  const next: Record<string, McpPermission> = { ...saved }
  for (const tool of tools) {
    if (isRestricted(tool) && next[tool.name] === 'allow') delete next[tool.name]
  }
  return next
}

async function setPermission(
  ctx: McpCtx,
  names: readonly string[],
  permission: McpPermission
): Promise<Result<readonly McpToolView[]>> {
  const unrestricted = ctx.state.settings.unrestricted
  const available = ctx.allTools()
  const tools = names.map((name) => available.find((t) => t.name === name))
  if (tools.some((t) => !t || !choicesOf(t, unrestricted).includes(permission))) {
    return fail('invalid', '工具不存在或不支持这个权限', { code: 'mcp_permission_invalid' })
  }
  const changes = Object.fromEntries(names.map((name) => [name, permission]))
  await saveSettings(ctx, (file) => ({ ...file, permissions: { ...file.permissions, ...changes } }))
  if (permission === 'deny') {
    for (const name of names) ctx.approvals.cancelForTool(name)
  }
  ctx.runtime.toolsChanged()
  return ok(toolViews(ctx))
}

const createCliPrefsPort = (ctx: McpCtx) => ({
  read: () => ctx.state.settings.cli,
  update: (
    change: (prev: McpCtx['state']['settings']['cli']) => McpCtx['state']['settings']['cli']
  ) => saveSettings(ctx, (file) => ({ ...file, cli: change(file.cli) }))
})

async function setUnrestrictedOp(ctx: McpCtx, unrestricted: boolean): Promise<McpOverview> {
  const available = ctx.allTools()
  await saveSettings(ctx, (file) => ({
    ...file,
    unrestricted,
    permissions: unrestricted ? file.permissions : clampPermissions(file.permissions, available)
  }))
  if (unrestricted) ctx.approvals.clear()
  ctx.runtime.toolsChanged()
  const next = overviewOf(ctx)
  ctx.deps.publish('mcp:changed', next)
  ctx.deps.logger.warn('mcp', unrestricted ? '已开启强制解禁权限' : '已关闭强制解禁权限')
  return next
}

async function setExposureModeOp(ctx: McpCtx, exposureMode: McpExposureMode): Promise<McpOverview> {
  await saveSettings(ctx, (file) => ({ ...file, exposureMode }))
  ctx.runtime.toolsChanged()
  const next = overviewOf(ctx)
  ctx.deps.publish('mcp:changed', next)
  ctx.deps.logger.info('mcp', `工具暴露模式已切换为 ${exposureMode}`)
  return next
}

async function readMcpConnectionInfo(ctx: McpCtx, opts?: McpConnectionOptions) {
  const status = ctx.runtime.status()
  const token = status.state === 'running' ? await ensureToken(ctx) : ''
  return {
    running: status.state === 'running',
    url: buildScopedMcpUrl(urlOf(ctx), opts),
    token
  }
}

export function createMcpService(deps: McpDeps): McpService {
  const ctx = createMcpContext(deps)
  return {
    async start() {
      ctx.state.settings = await deps.store.read()
      if (ctx.state.settings.enabled) await applySettings(ctx)
    },
    async stop() {
      ctx.stopPublish()
      ctx.approvals.clear()
      await ctx.runtime.stop()
    },
    overview: () => overviewOf(ctx),
    async setEnabled(enabled) {
      await saveSettings(ctx, (file) => ({ ...file, enabled }))
      return applySettings(ctx)
    },
    setUnrestricted: (unrestricted) => setUnrestrictedOp(ctx, unrestricted),
    setExposureMode: (mode) => setExposureModeOp(ctx, mode),
    async setPort(port) {
      await saveSettings(ctx, (file) => ({ ...file, port }))
      return applySettings(ctx)
    },
    async rotateToken() {
      await renewToken(ctx)
      ctx.approvals.clear()
      ctx.runtime.dropSessions()
      deps.logger.info('mcp', '已更换访问令牌')
      return overviewOf(ctx)
    },
    async copyConfig(transport) {
      const server = { url: urlOf(ctx), token: await ensureToken(ctx), bridge: deps.bridge }
      deps.writeClipboard(genericConfig(server, transport))
      return null
    },
    tools: () => toolViews(ctx),
    setPermission: (names, permission) => setPermission(ctx, names, permission),
    async resetPermissions() {
      await saveSettings(ctx, (file) => ({ ...file, permissions: {} }))
      ctx.runtime.toolsChanged()
      return toolViews(ctx)
    },
    refreshTools() {
      ctx.host.refresh()
      ctx.runtime.toolsChanged()
      ctx.deps.publish('mcp:changed', overviewOf(ctx))
    },
    agents: createAgentsService({
      dirs: deps.dirs,
      server: async () => ({ url: urlOf(ctx), token: await ensureToken(ctx), bridge: deps.bridge }),
      cliProber: deps.cliProber,
      cliPrefs: createCliPrefsPort(ctx)
    }),
    approvals: ctx.approvals,
    activeToken: () => ctx.state.token,
    mcpConnection: (opts) => readMcpConnectionInfo(ctx, opts)
  }
}
