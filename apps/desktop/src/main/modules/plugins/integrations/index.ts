/** 跨模块适配器子域出口：开发测试、MCP 工具与 Studio 编辑器插槽适配。 */
export { createTestingPluginsAdapter, type LoadedActivePlugin } from './testing-adapter'
export { createMcpPluginsAdapter, normalizePluginMcpToolName } from './mcp-adapter'
export { createEditorPluginsAdapter } from './editor-adapter'
