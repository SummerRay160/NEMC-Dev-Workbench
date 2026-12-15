/** MCP 服务的运行状态与装配：设置在内存里保留一份（改动时写回），令牌按需读取或生成，监听按设置启停。 */
import { randomBytes } from 'node:crypto'
import { createMcpServer, MCP_PATH } from '@workbench/mcp-server'
import type { McpCallView, McpOverview } from '../../../shared/dto/mcp'
import { createApprovals, type Approvals } from './mcp.approval'
import { parseSessionExposure } from './mcp.exposure'
import { createToolHost, type ToolHost } from './mcp.host'
import { instructionsForSession, mcpServerInfo } from './mcp.instructions'
import { permissionOf } from './mcp.permissions'
import { buildPluginMcpTools } from './mcp.plugins'
import type { McpDeps } from './mcp.ports'
import { createRuntime, type McpRuntime } from './mcp.runtime'
import { emptyMcpFile, type McpFile } from './mcp.schema'
import { MCP_TOOLS, type McpTool } from './tools'

const TOKEN_KEY = 'mcp.token'
const APPROVAL_TIMEOUT_MS = 120_000
const APPROVAL_LIMIT = 10
/** 保留的调用记录条数（只在内存里，退出即清空）。 */
const CALL_LOG = 50
/** 会话活动频繁时，界面的刷新合并到这个间隔里。 */
const PUBLISH_DELAY_MS = 300

interface McpState {
  settings: McpFile
  /** 空字符串表示还没读取；此时所有请求都通不过校验。 */
  token: string
  /** 最近的调用，新的在前。 */
  calls: readonly McpCallView[]
}

export interface McpCtx {
  readonly deps: McpDeps
  readonly state: McpState
  readonly approvals: Approvals
  readonly host: ToolHost
  readonly allTools: () => readonly McpTool[]
  readonly runtime: McpRuntime
  readonly stopPublish: () => void
  tokenPromise: Promise<string> | null
  settingsQueue: Promise<void>
}

function coalesce(ms: number, run: () => void): { trigger: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    trigger() {
      timer ??= setTimeout(() => {
        timer = null
        run()
      }, ms)
    },
    cancel() {
      if (!timer) return
      clearTimeout(timer)
      timer = null
    }
  }
}

export function createMcpContext(deps: McpDeps): McpCtx {
  const state: McpState = { settings: emptyMcpFile(), token: '', calls: [] }
  const publisher = coalesce(PUBLISH_DELAY_MS, () => deps.publish('mcp:changed', overviewOf(ctx)))
  const changed = publisher.trigger
  const approvals = createApprovals({
    changed: (views) => deps.publish('mcp:approvals-changed', views),
    focus: deps.focusWindow,
    timeoutMs: APPROVAL_TIMEOUT_MS,
    limit: APPROVAL_LIMIT
  })
  const builtinNames = new Set(MCP_TOOLS.map((t) => t.name))
  const dynamicTools = () => buildPluginMcpTools(deps.plugins, builtinNames)
  const host = createToolHost({
    tools: MCP_TOOLS,
    dynamicTools,
    permission: (tool) =>
      permissionOf(tool, state.settings.permissions, state.settings.unrestricted),
    exposureMode: () => state.settings.exposureMode,
    unrestricted: () => state.settings.unrestricted,
    approvals,
    identity: deps.identity,
    ctx: { call: deps.call },
    record: (call) => {
      state.calls = [call, ...state.calls].slice(0, CALL_LOG)
      changed()
    },
    logger: deps.logger
  })
  const runtime = createRuntime({
    server: createMcpServer({
      info: mcpServerInfo(deps.appVersion),
      instructions: (session) =>
        instructionsForSession(parseSessionExposure(session.query, state.settings.exposureMode)),
      tools: host.list,
      callTool: host.call
    }),
    listen: deps.listen,
    token: () => state.token,
    changed,
    logger: deps.logger
  })
  const ctx: McpCtx = {
    deps,
    state,
    approvals,
    host,
    allTools: () => [...MCP_TOOLS, ...dynamicTools()],
    runtime,
    stopPublish: publisher.cancel,
    tokenPromise: null,
    settingsQueue: Promise.resolve()
  }
  return ctx
}

export const urlOf = (ctx: McpCtx): string =>
  `http://127.0.0.1:${ctx.state.settings.port}${MCP_PATH}`

export const overviewOf = (ctx: McpCtx): McpOverview => ({
  enabled: ctx.state.settings.enabled,
  unrestricted: ctx.state.settings.unrestricted,
  exposureMode: ctx.state.settings.exposureMode,
  port: ctx.state.settings.port,
  url: urlOf(ctx),
  ...ctx.runtime.status(),
  clients: ctx.runtime.clients(),
  calls: ctx.state.calls
})

export async function ensureToken(ctx: McpCtx): Promise<string> {
  if (ctx.state.token) return ctx.state.token
  if (ctx.tokenPromise) return ctx.tokenPromise
  ctx.tokenPromise = (async () => {
    const saved = await ctx.deps.secrets.get(TOKEN_KEY)
    const token = saved ?? randomBytes(32).toString('base64url')
    if (!saved) await ctx.deps.secrets.set(TOKEN_KEY, token)
    ctx.state.token = token
    return token
  })().finally(() => {
    ctx.tokenPromise = null
  })
  return ctx.tokenPromise
}

export async function renewToken(ctx: McpCtx): Promise<void> {
  const next = randomBytes(32).toString('base64url')
  await ctx.deps.secrets.set(TOKEN_KEY, next)
  ctx.state.token = next
}

export async function saveSettings(ctx: McpCtx, change: (file: McpFile) => McpFile): Promise<void> {
  const run = ctx.settingsQueue.then(async () => {
    const next = change(ctx.state.settings)
    await ctx.deps.store.write(next)
    ctx.state.settings = next
  })
  ctx.settingsQueue = run.catch(() => undefined)
  return run
}

/** 按设置启停监听；关闭时回绝全部等待确认的调用。 */
export async function applySettings(ctx: McpCtx): Promise<McpOverview> {
  const { settings } = ctx.state
  if (settings.enabled) await ensureToken(ctx)
  else ctx.approvals.clear()
  await ctx.runtime.apply(settings)
  return overviewOf(ctx)
}
