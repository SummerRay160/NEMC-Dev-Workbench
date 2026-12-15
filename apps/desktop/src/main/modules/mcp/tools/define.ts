/** 工具的定义方式：zod 描述参数（同时生成 JSON Schema），run 经进程内的 IPC 路由完成工作。 */
import { z } from 'zod'
import { isOk, type Failure, type Result } from '@workbench/shared'
import {
  errorResult,
  textResult,
  type ToolContent,
  type ToolDescriptor,
  type ToolResult
} from '@workbench/mcp-server'
import type { McpRisk, McpToolGroup } from '../../../../shared/dto/mcp'
import type { CallRoute } from '../../../ipc/router'

export interface ToolContext {
  readonly call: CallRoute
}

const RICH_OUTPUT = Symbol('mcp-rich-output')

export interface RichToolValue {
  readonly [RICH_OUTPUT]: true
  readonly content: readonly ToolContent[]
}

/** 返回自定义内容块（例如文本附带游戏截图图片块）。 */
export const richResult = (content: readonly ToolContent[]): RichToolValue => ({
  [RICH_OUTPUT]: true,
  content
})

const isRichValue = (value: unknown): value is RichToolValue =>
  typeof value === 'object' && value !== null && RICH_OUTPUT in value

/** 成功时的值转成 JSON 文本（字符串原样，或 richResult 自定义内容块）；失败时把说明交给模型。 */
export type ToolOutput = Result<unknown>

export interface McpTool {
  readonly name: string
  readonly group: McpToolGroup
  readonly risk: McpRisk
  /** 高风险受限工具：未开启“强制解禁权限”时不能设为直接允许（platform 风险默认受限）。 */
  readonly restricted?: boolean
  readonly title: string
  readonly description: string
  readonly schema: z.ZodObject
  /** 外部动态工具直接提供的 JSON Schema（优先于 Zod schema 导出描述）。 */
  readonly rawInputSchema?: Record<string, unknown>
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput>
}

interface ToolDef<S extends z.ZodRawShape> extends Omit<McpTool, 'schema' | 'run'> {
  readonly input: S
  run(args: z.infer<z.ZodObject<S>>, ctx: ToolContext): Promise<ToolOutput>
}

export function defineTool<S extends z.ZodRawShape>(def: ToolDef<S>): McpTool {
  const { input, run, ...meta } = def
  return {
    ...meta,
    schema: z.object(input).strict(),
    run: (args, ctx) => run(args as z.infer<z.ZodObject<S>>, ctx)
  }
}

const ANNOTATIONS: Record<McpRisk, ToolDescriptor['annotations']> = {
  read: { readOnlyHint: true },
  local: { readOnlyHint: false, destructiveHint: false },
  write: { readOnlyHint: false, destructiveHint: true },
  platform: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
}

function inputSchemaOf(tool: McpTool): Record<string, unknown> {
  if (tool.rawInputSchema) {
    const { $schema: _draft, ...rest } = tool.rawInputSchema
    return rest
  }
  const { $schema: _draft, ...inputSchema } = z.toJSONSchema(tool.schema, {
    target: 'draft-7',
    io: 'input'
  }) as Record<string, unknown>
  return inputSchema
}

export function descriptorOf(tool: McpTool): ToolDescriptor {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: inputSchemaOf(tool),
    annotations: ANNOTATIONS[tool.risk]
  }
}

function describeFailure(failure: Failure): string {
  if (failure.kind === 'unauthenticated') {
    return '开发者平台未登录或登录已失效：请用户在 NEMC Workbench 中登录后再试。'
  }
  const params = failure.params ? ` ${JSON.stringify(failure.params)}` : ''
  return `失败（${failure.code ?? failure.kind}）：${failure.message}${params}`
}

export function renderOutput(output: ToolOutput): ToolResult {
  if (!isOk(output)) return errorResult(describeFailure(output))
  const { value } = output
  if (isRichValue(value)) return { content: value.content }
  return textResult(typeof value === 'string' ? value : JSON.stringify(value, null, 2))
}

/** 参数校验失败的说明：逐项列出路径与原因，便于模型修正后重试。 */
export function describeIssues(error: z.ZodError): string {
  const lines = error.issues.map((i) => `- ${i.path.join('.') || '(参数)'}：${i.message}`)
  return `参数不符合要求：\n${lines.join('\n')}`
}
