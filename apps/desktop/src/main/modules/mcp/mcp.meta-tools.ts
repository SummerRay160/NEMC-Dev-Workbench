/** 精简模式双全局元工具：workbench_tools_discover（按需检索与查 Schema）与 workbench_tool_invoke（复用统一权限/审批管线代理调用）。 */
import { z } from 'zod'
import {
  errorResult,
  textResult,
  type ToolDescriptor,
  type ToolResult
} from '@workbench/mcp-server'
import { MCP_TOOL_GROUPS, type McpPermission, type McpToolGroup } from '../../../shared/dto/mcp'
import { describeIssues, type McpTool } from './tools'

export const DISCOVER_TOOL_NAME = 'workbench_tools_discover'
export const INVOKE_TOOL_NAME = 'workbench_tool_invoke'
const META_TOOL_NAMES = new Set<string>([DISCOVER_TOOL_NAME, INVOKE_TOOL_NAME])

const discoverSchema = z
  .object({
    group: z
      .enum(MCP_TOOL_GROUPS)
      .optional()
      .describe(`按分组过滤：${MCP_TOOL_GROUPS.join(' / ')}`),
    query: z
      .string()
      .trim()
      .max(80)
      .optional()
      .describe('按工具名、标题或简介关键词模糊检索（最多 80 字符）'),
    detail: z
      .array(z.string().trim().min(1).max(64))
      .min(1)
      .max(5)
      .optional()
      .describe('传入 1~5 个具体工具名，返回其完整 inputSchema、风险与权限状态')
  })
  .strict()

const invokeSchema = z
  .object({
    tool: z.string().trim().min(1).max(64).describe('要调用的真实业务工具名（由 discover 查得）'),
    arguments: z.looseObject({}).optional().describe('传给目标工具的参数对象（可选，默认 {}）')
  })
  .strict()

function toJsonSchema(schema: z.ZodObject): Record<string, unknown> {
  const { $schema: _draft, ...rest } = z.toJSONSchema(schema, {
    target: 'draft-7',
    io: 'input'
  }) as Record<string, unknown>
  return rest
}

export const META_TOOL_DESCRIPTORS: readonly ToolDescriptor[] = [
  {
    name: DISCOVER_TOOL_NAME,
    title: '检索工作台全部可用 MCP 工具',
    description:
      '按分组或关键词列出当前未停用的工作台工具摘要；传入 detail=["tool_name"] 可查看指定工具的完整参数 Schema 与权限状态，再配合 workbench_tool_invoke 调用。',
    inputSchema: toJsonSchema(discoverSchema),
    annotations: { readOnlyHint: true }
  },
  {
    name: INVOKE_TOOL_NAME,
    title: '代理调用工作台 MCP 工具',
    description:
      '按真实工具名调用任意通过 workbench_tools_discover 查到的业务工具。严格走工作台原有权限、参数校验、确认弹窗与调用审计链路，不可递归调用元工具本身。',
    inputSchema: toJsonSchema(invokeSchema),
    annotations: { readOnlyHint: false }
  }
]

export interface HostedToolEntry {
  readonly tool: McpTool
  readonly descriptor: ToolDescriptor
}

function summarize(text: string): string {
  const first = text.split(/[。！？\n]/)[0]?.trim() || text.trim()
  return first.length > 100 ? `${first.slice(0, 99)}…` : first
}

function buildDetailResult(
  names: readonly string[],
  byName: ReadonlyMap<string, HostedToolEntry>,
  permission: (tool: McpTool) => McpPermission
): ToolResult {
  const details = names.map((name) => {
    const entry = byName.get(name)
    if (!entry) return { name, available: false, reason: 'not_found' }
    const perm = permission(entry.tool)
    if (perm === 'deny') return { name, available: false, reason: 'disabled' }
    return {
      name: entry.tool.name,
      available: true,
      group: entry.tool.group,
      risk: entry.tool.risk,
      permission: perm,
      title: entry.tool.title,
      description: entry.tool.description,
      inputSchema: entry.descriptor.inputSchema
    }
  })
  return textResult(JSON.stringify({ details }, null, 2))
}

/** 执行 workbench_tools_discover：支持摘要检索与按名取完整 Schema。 */
export function runDiscoverTool(
  rawArgs: unknown,
  entries: readonly HostedToolEntry[],
  permission: (tool: McpTool) => McpPermission
): { readonly outcome: 'ok' | 'invalid'; readonly result: ToolResult } {
  const parsed = discoverSchema.safeParse(rawArgs ?? {})
  if (!parsed.success) {
    return { outcome: 'invalid', result: errorResult(describeIssues(parsed.error)) }
  }
  const byName = new Map(entries.map((e) => [e.tool.name, e]))
  if (parsed.data.detail) {
    return {
      outcome: 'ok',
      result: buildDetailResult(parsed.data.detail, byName, permission)
    }
  }
  const groups: Partial<Record<McpToolGroup, number>> = {}
  const enabled: Array<{ readonly entry: HostedToolEntry; readonly perm: McpPermission }> = []
  for (const entry of entries) {
    const perm = permission(entry.tool)
    if (perm === 'deny') continue
    enabled.push({ entry, perm })
    groups[entry.tool.group] = (groups[entry.tool.group] ?? 0) + 1
  }
  const q = parsed.data.query?.toLowerCase() ?? ''
  const matched = enabled
    .filter(({ entry }) => !parsed.data.group || entry.tool.group === parsed.data.group)
    .filter(
      ({ entry }) =>
        !q ||
        entry.tool.name.toLowerCase().includes(q) ||
        entry.tool.title.toLowerCase().includes(q) ||
        entry.tool.description.toLowerCase().includes(q)
    )
    .map(({ entry, perm }) => ({
      name: entry.tool.name,
      group: entry.tool.group,
      risk: entry.tool.risk,
      permission: perm,
      title: entry.tool.title,
      summary: summarize(entry.tool.description)
    }))
  return {
    outcome: 'ok',
    result: textResult(JSON.stringify({ totalAvailable: enabled.length, groups, matched }, null, 2))
  }
}

/** 校验 workbench_tool_invoke 入参并禁止递归套娃。 */
export function parseInvokeToolArgs(
  rawArgs: unknown
):
  | { readonly ok: true; readonly tool: string; readonly args: Record<string, unknown> }
  | { readonly ok: false; readonly message: string } {
  const parsed = invokeSchema.safeParse(rawArgs ?? {})
  if (!parsed.success) return { ok: false, message: describeIssues(parsed.error) }
  if (META_TOOL_NAMES.has(parsed.data.tool)) {
    return { ok: false, message: `禁止通过 ${INVOKE_TOOL_NAME} 递归调用元工具本身` }
  }
  return { ok: true, tool: parsed.data.tool, args: parsed.data.arguments ?? {} }
}
