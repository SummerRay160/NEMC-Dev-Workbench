/** 工具与权限分组的纯数据整理：聚合插件工具元信息、按关键词筛选并统计各权限数量。 */
import {
  MCP_TOOL_GROUPS,
  type McpPermission,
  type McpToolGroup,
  type McpToolView
} from '../../../../../shared/dto/mcp'
import type { PluginDetail, PluginSummary } from '../../../../../shared/dto/plugins'

export interface PluginToolMeta {
  readonly pluginId: string
  readonly pluginName: string
  readonly title: string
  readonly description: string
}

export interface McpToolGroupItem {
  readonly group: McpToolGroup
  readonly tools: readonly McpToolView[]
  readonly counts: {
    readonly total: number
    readonly allow: number
    readonly ask: number
    readonly deny: number
  }
  readonly value: McpPermission | null
}

export function collectPluginToolMeta(
  enabledPlugins: readonly PluginSummary[],
  detailsById: Readonly<Record<string, PluginDetail | undefined>>
): ReadonlyMap<string, PluginToolMeta> {
  const map = new Map<string, PluginToolMeta>()
  for (const summary of enabledPlugins) {
    const detail = detailsById[summary.id]
    if (!detail) continue
    for (const item of detail.mcpTools) {
      map.set(item.toolName, {
        pluginId: detail.id,
        pluginName: detail.name,
        title: item.title,
        description: item.description
      })
    }
  }
  return map
}

export function buildMcpToolGroups(params: {
  readonly allTools: readonly McpToolView[]
  readonly query: string
  readonly groupLabel: (group: McpToolGroup) => string
  readonly toolTitle: (tool: McpToolView) => string
  readonly toolDesc: (tool: McpToolView) => string
  readonly pluginMeta: ReadonlyMap<string, PluginToolMeta>
}): readonly McpToolGroupItem[] {
  const q = params.query.trim().toLowerCase()
  const matches = (tool: McpToolView, groupName: string): boolean => {
    const source = (params.pluginMeta.get(tool.name)?.pluginName ?? '').toLowerCase()
    return (
      tool.name.toLowerCase().includes(q) ||
      params.toolTitle(tool).toLowerCase().includes(q) ||
      params.toolDesc(tool).toLowerCase().includes(q) ||
      source.includes(q) ||
      groupName.includes(q)
    )
  }
  return MCP_TOOL_GROUPS.map((group) => {
    const groupName = params.groupLabel(group).toLowerCase()
    const inGroup = params.allTools.filter((tool) => tool.group === group)
    const tools = q ? inGroup.filter((tool) => matches(tool, groupName)) : inGroup
    const count = (p: McpPermission) => tools.filter((tool) => tool.permission === p).length
    const first = tools[0]?.permission ?? null
    return {
      group,
      tools,
      counts: {
        total: tools.length,
        allow: count('allow'),
        ask: count('ask'),
        deny: count('deny')
      },
      value: tools.length > 0 && tools.every((tool) => tool.permission === first) ? first : null
    }
  }).filter((g) => !q || g.tools.length > 0)
}
