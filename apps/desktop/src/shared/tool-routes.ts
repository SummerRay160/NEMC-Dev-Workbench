/** 独立工具窗口的路由：主进程按它打开窗口，渲染进程按它注册页面。 */
export const TOOL_ROUTES = {
  logs: '/tools/logs',
  perf: '/tools/perf',
  editor: '/tools/editor',
  plugin: '/tools/plugin'
} as const
