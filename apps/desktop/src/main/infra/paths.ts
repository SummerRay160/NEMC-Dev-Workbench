import { join } from 'node:path'

/** 主进程使用的本地路径，全部位于 userData 下（docs/architecture/overview.md §6）。 */
export interface AppPaths {
  userDataDir: string
  settingsFile: string
  accountsFile: string
  logsDir: string
  /** 开发文档的目录与正文缓存。 */
  docsCacheDir: string
  /** 开发文档的收藏。 */
  docsFavoritesFile: string
  /** 加密保存的机密（GitHub 令牌、MCP 访问令牌）。 */
  secretsFile: string
  /** MCDK 设置。 */
  mcdkOptionsFile: string
  /** MCP 服务的开关、端口与工具权限（令牌在 secretsFile）。 */
  mcpFile: string
  /** 编辑器 Agent 对话历史记录（不含机密与大图二进制）。 */
  agentChatHistoryFile: string
  /** 开发包远程通道元数据缓存。 */
  devpacksChannelsFile: string
  /** 开发包本地扫描与目录体积缓存。 */
  devpacksScanFile: string
  /** 插件安装状态与启用指针（仅存相对版本，不存存储根目录前缀）。 */
  pluginsStateFile: string
  /** 插件市场静态索引缓存。 */
  pluginsRegistryCacheFile: string
  /** 插件图标缓存目录。 */
  pluginsIconsCacheDir: string
}

export function resolvePaths(userDataDir: string): AppPaths {
  return {
    userDataDir,
    settingsFile: join(userDataDir, 'settings.json'),
    accountsFile: join(userDataDir, 'accounts.json'),
    logsDir: join(userDataDir, 'logs'),
    docsCacheDir: join(userDataDir, 'cache', 'devdocs'),
    docsFavoritesFile: join(userDataDir, 'devdocs-favorites.json'),
    secretsFile: join(userDataDir, 'secrets.json'),
    mcdkOptionsFile: join(userDataDir, 'mcdk-options.json'),
    mcpFile: join(userDataDir, 'mcp.json'),
    agentChatHistoryFile: join(userDataDir, 'agent-chat-history.json'),
    devpacksChannelsFile: join(userDataDir, 'cache', 'devpacks-channels.json'),
    devpacksScanFile: join(userDataDir, 'cache', 'devpacks-scan.json'),
    pluginsStateFile: join(userDataDir, 'plugins-state.json'),
    pluginsRegistryCacheFile: join(userDataDir, 'cache', 'plugins-registry.json'),
    pluginsIconsCacheDir: join(userDataDir, 'cache', 'plugins-icons')
  }
}
