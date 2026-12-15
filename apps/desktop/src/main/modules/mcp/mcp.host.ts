/** 工具的执行与分面暴露：按会话模式/作用域裁剪 tools/list，直出调用与元工具代理共用同一套权限、校验、审批与审计管线。 */
import { fail, isOk } from '@workbench/shared'
import {
  errorResult,
  type McpClient,
  type McpSessionState,
  type ToolDescriptor,
  type ToolResult
} from '@workbench/mcp-server'
import type { McpCallView, McpExposureMode, McpPermission } from '../../../shared/dto/mcp'
import type { Logger } from '../../infra/logger'
import { argsOf, type ApprovalAnswer, type Approvals } from './mcp.approval'
import { isToolExposedDirectly, parseSessionExposure } from './mcp.exposure'
import {
  DISCOVER_TOOL_NAME,
  INVOKE_TOOL_NAME,
  META_TOOL_DESCRIPTORS,
  parseInvokeToolArgs,
  runDiscoverTool,
  type HostedToolEntry
} from './mcp.meta-tools'
import { validateJsonSchema } from './mcp.plugins'
import { describeIssues, descriptorOf, renderOutput, type McpTool, type ToolContext } from './tools'

export interface ToolHostDeps {
  readonly tools: readonly McpTool[]
  /** 动态工具提供器（例如插件系统动态注册的 MCP 工具）。 */
  readonly dynamicTools?: () => readonly McpTool[]
  readonly permission: (tool: McpTool) => McpPermission
  /** 默认工具暴露模式（会话 URL 未传 ?mode= 时使用）；省略时按 full 兼容直出单测。 */
  readonly exposureMode?: () => McpExposureMode
  /** 强制解禁权限开启时跳过主界面确认弹窗，直接执行未停用的工具（插件组除外）。 */
  readonly unrestricted?: () => boolean
  readonly approvals: Approvals
  /** 当前开发者账号：确认框显示它，确认期间切换了账号时不执行。 */
  readonly identity: () => Promise<{ platformKey: string; name: string } | null>
  readonly ctx: ToolContext
  /** 每次调用结束后记下结果（不含参数与输出）。 */
  readonly record: (call: McpCallView) => void
  readonly logger: Logger
}

export interface ToolHost {
  list(session?: McpSessionState): readonly ToolDescriptor[]
  call(call: {
    name: string
    args: unknown
    client: McpClient | null
    session?: McpSessionState
  }): Promise<ToolResult | null>
  /** 重新同步动态工具快照（插件启停或卸载后调用）。 */
  refresh(): void
}

const DISABLED = '这个工具已在 NEMC Workbench 中停用。'

type Answer = ApprovalAnswer | 'accountChanged'

const OUTCOMES = {
  deny: 'denied',
  timeout: 'timeout',
  busy: 'busy',
  accountChanged: 'accountChanged'
} as const

const REFUSED: Record<Exclude<Answer, 'allow'>, string> = {
  deny: '用户在 NEMC Workbench 中拒绝了这次调用。不要重试，向用户说明并询问接下来怎么做。',
  timeout:
    '等待用户在 NEMC Workbench 中确认超时，调用没有执行。需要时请用户留意工作台的确认弹窗后再试。',
  busy: '已有多个调用在等待用户确认，这次没有执行。请等用户处理完再试。',
  accountChanged:
    '等待确认期间 NEMC Workbench 切换了开发者账号，调用没有执行。需要时请向用户说明，在当前账号下重新发起。'
}

const who = (client: McpClient | null) => client?.name ?? '未知客户端'

function recordCall(
  deps: ToolHostDeps,
  info: {
    readonly client: McpClient | null
    readonly tool: string
    readonly outcome: McpCallView['outcome']
    readonly startedAt: number
  }
): void {
  const ms = Date.now() - info.startedAt
  deps.logger.info('mcp', `${who(info.client)} 调用 ${info.tool}：${info.outcome}，${ms} ms`)
  deps.record({
    at: info.startedAt,
    client: info.client?.name ?? null,
    tool: info.tool,
    outcome: info.outcome,
    ms
  })
}

function shouldSkipApproval(deps: ToolHostDeps, tool: McpTool): boolean {
  const perm = deps.permission(tool)
  if (tool.group === 'plugins') return perm !== 'ask'
  return Boolean(deps.unrestricted?.()) || perm !== 'ask'
}

async function approveToolCall(
  deps: ToolHostDeps,
  tool: McpTool,
  call: { readonly args: Record<string, unknown>; readonly client: McpClient | null }
): Promise<Answer> {
  if (shouldSkipApproval(deps, tool)) return 'allow'
  const before = await deps.identity()
  const answer = await deps.approvals.ask({
    tool: tool.name,
    risk: tool.risk,
    client: call.client?.name ?? null,
    account: before?.name ?? null,
    args: argsOf(call.args)
  })
  if (answer !== 'allow') return answer
  const after = await deps.identity()
  return after?.platformKey === before?.platformKey ? 'allow' : 'accountChanged'
}

function validateToolArgs(
  tool: McpTool,
  rawArgs: unknown
):
  | { readonly ok: true; readonly data: Record<string, unknown> }
  | { readonly ok: false; readonly message: string } {
  if (tool.rawInputSchema) return validateJsonSchema(tool.rawInputSchema, rawArgs)
  const parsed = tool.schema.safeParse(rawArgs ?? {})
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, message: describeIssues(parsed.error) }
}

async function invokeTool(
  deps: ToolHostDeps,
  tool: McpTool,
  call: { readonly args: unknown; readonly client: McpClient | null }
) {
  if (deps.permission(tool) === 'deny') {
    return { outcome: 'disabled' as const, result: errorResult(DISABLED) }
  }
  const parsed = validateToolArgs(tool, call.args)
  if (!parsed.ok) {
    return { outcome: 'invalid' as const, result: errorResult(parsed.message) }
  }
  const answer = await approveToolCall(deps, tool, { args: parsed.data, client: call.client })
  if (answer !== 'allow') {
    return { outcome: OUTCOMES[answer], result: errorResult(REFUSED[answer]) }
  }
  if (deps.permission(tool) === 'deny') {
    return { outcome: 'disabled' as const, result: errorResult(DISABLED) }
  }
  const output = await tool.run(parsed.data, deps.ctx).catch((error: unknown) => {
    deps.logger.error('mcp', `${tool.name} 执行失败：${String(error)}`)
    return fail('internal', '工具执行时发生内部错误')
  })
  return {
    outcome: isOk(output) ? ('ok' as const) : ('failed' as const),
    result: renderOutput(output)
  }
}

async function callViaMetaInvoke(
  deps: ToolHostDeps,
  byName: ReadonlyMap<string, McpTool>,
  call: { readonly args: unknown; readonly client: McpClient | null }
): Promise<ToolResult> {
  const startedAt = Date.now()
  const parsed = parseInvokeToolArgs(call.args)
  if (!parsed.ok) {
    recordCall(deps, { client: call.client, tool: INVOKE_TOOL_NAME, outcome: 'invalid', startedAt })
    return errorResult(parsed.message)
  }
  const target = byName.get(parsed.tool)
  if (!target) {
    recordCall(deps, { client: call.client, tool: parsed.tool, outcome: 'invalid', startedAt })
    return errorResult(
      `没有找到工具「${parsed.tool}」，请先调用 ${DISCOVER_TOOL_NAME} 查询可用工具名。`
    )
  }
  const { outcome, result } = await invokeTool(deps, target, {
    args: parsed.args,
    client: call.client
  })
  recordCall(deps, { client: call.client, tool: target.name, outcome, startedAt })
  return result
}

export function createToolHost(deps: ToolHostDeps): ToolHost {
  const builtinNames = new Set(deps.tools.map((t) => t.name))
  let entries: readonly HostedToolEntry[] = []
  let byName = new Map<string, McpTool>()

  const rebuild = (): void => {
    const next: HostedToolEntry[] = deps.tools.map((tool) => ({
      tool,
      descriptor: descriptorOf(tool)
    }))
    const seen = new Set(builtinNames)
    for (const tool of deps.dynamicTools?.() ?? []) {
      if (seen.has(tool.name)) continue
      seen.add(tool.name)
      next.push({ tool, descriptor: descriptorOf(tool) })
    }
    entries = next
    byName = new Map(next.map((e) => [e.tool.name, e.tool]))
  }
  rebuild()

  return {
    refresh: rebuild,
    list(session) {
      const exposure = parseSessionExposure(session?.query, deps.exposureMode?.() ?? 'full')
      const direct = entries
        .filter(
          (e) => deps.permission(e.tool) !== 'deny' && isToolExposedDirectly(e.tool, exposure)
        )
        .map((e) => e.descriptor)
      return exposure.mode === 'compact' ? [...direct, ...META_TOOL_DESCRIPTORS] : direct
    },
    async call({ name, args, client }) {
      if (name === DISCOVER_TOOL_NAME) {
        const startedAt = Date.now()
        const { outcome, result } = runDiscoverTool(args, entries, deps.permission)
        recordCall(deps, { client, tool: DISCOVER_TOOL_NAME, outcome, startedAt })
        return result
      }
      if (name === INVOKE_TOOL_NAME) return callViaMetaInvoke(deps, byName, { args, client })
      const tool = byName.get(name)
      if (!tool) return null
      const startedAt = Date.now()
      const { outcome, result } = await invokeTool(deps, tool, { args, client })
      recordCall(deps, { client, tool: name, outcome, startedAt })
      return result
    }
  }
}
