/** 插件动态 MCP 工具适配器：工具名规范化、防重名、过滤危险风险并经 Worker 调度调用。 */
import { fail, isOk, type Result } from '@workbench/shared'
import type { DynamicMcpToolDescriptor, McpPluginsPort } from '../plugins.ports'
import type { WorkerManager } from '../runtime'
import type { LoadedActivePlugin } from './testing-adapter'

export function normalizePluginMcpToolName(pluginId: string, rawName: string): string {
  const safeId = pluginId.replace(/[^a-z0-9_]/gi, '_').toLowerCase()
  const safeTool = rawName.replace(/[^a-z0-9_]/gi, '_').toLowerCase()
  return `plugin_${safeId}_${safeTool}`
}

export function createMcpPluginsAdapter(input: {
  readonly listLoadedActiveSync: () => readonly LoadedActivePlugin[]
  readonly workerManager: WorkerManager
}): McpPluginsPort {
  return {
    listDynamicMcpTools() {
      const out: DynamicMcpToolDescriptor[] = []
      const seen = new Set<string>()
      for (const { record, manifest } of input.listLoadedActiveSync()) {
        if (!record.grantedPermissions.includes('mcp:tools')) continue
        for (const tool of manifest.contributes?.mcpTools ?? []) {
          if ((tool.risk as string) === 'platform') continue
          const toolName = normalizePluginMcpToolName(record.id, tool.name)
          if (seen.has(toolName)) continue
          seen.add(toolName)
          out.push({
            pluginId: record.id,
            toolName,
            rawName: tool.name,
            title: tool.title,
            description: tool.description,
            risk: tool.risk,
            inputSchema: tool.inputSchema
          })
        }
      }
      return out
    },
    async callDynamicMcpTool(pluginId, toolName, args): Promise<Result<unknown>> {
      const active = input.listLoadedActiveSync().find((p) => p.record.id === pluginId)
      if (!active) {
        return fail('invalid', '插件未启用或不存在', { code: 'plugin_not_found' })
      }
      if (!active.record.grantedPermissions.includes('mcp:tools')) {
        return fail('invalid', '插件未获得 mcp:tools 权限', { code: 'plugin_permission_denied' })
      }
      const spec = active.manifest.contributes?.mcpTools?.find(
        (t) => t.name === toolName || normalizePluginMcpToolName(pluginId, t.name) === toolName
      )
      if (!spec) {
        return fail('invalid', `找不到插件 MCP 工具：${toolName}`, {
          code: 'plugin_mcp_tool_not_found'
        })
      }
      if (active.manifest.tier === 'declarative') {
        return fail('invalid', '纯声明式插件不支持运行动态 MCP 工具', {
          code: 'plugin_mcp_tool_not_found'
        })
      }
      const res = await input.workerManager.call(
        pluginId,
        { capability: 'lifecycle', method: 'mcpToolCall', payload: { toolName: spec.name, args } },
        { timeoutMs: 30_000 }
      )
      return isOk(res) ? res : res
    }
  }
}
