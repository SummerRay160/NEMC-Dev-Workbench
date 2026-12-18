/** 命令面板的工作台快捷命令：主题、语言、侧栏、日志窗口、开发包扫描、MCP 开关、更新与账号切换。 */
import type { Router } from 'vue-router'
import {
  Download,
  Globe,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Puzzle,
  RefreshCw,
  ScrollText,
  Sparkles,
  Sun,
  UserPlus,
  Users
} from 'lucide-vue-next'
import type { AccountView } from '../../../../shared/dto/accounts'
import type { McpOverview } from '../../../../shared/dto/mcp'
import type { Locale } from '../../../../shared/dto/settings'
import type { ThemePreference } from '../../../../shared/theme'
import type { RegisteredPluginCommand } from '../../stores/plugins.store'
import type { PaletteItem } from './palette-types'

type Translate = (key: string, params?: Record<string, unknown>) => string

export interface CommandContext {
  readonly t: Translate
  readonly router: Router
  readonly siderCollapsed: boolean
  readonly toggleSider: () => void
  readonly theme: ThemePreference
  readonly setTheme: (theme: ThemePreference) => Promise<void>
  readonly locale: Locale
  readonly setLocale: (locale: Locale) => Promise<void>
  readonly accounts: readonly AccountView[]
  readonly activeAccountId: string | null
  readonly switchAccount: (id: string) => Promise<void>
  readonly refreshSession: () => Promise<void>
  readonly openLogs: () => Promise<void>
  readonly rescanDevpacks: () => Promise<void>
  readonly mcp: McpOverview | null
  readonly toggleMcp: (enabled: boolean) => Promise<void>
  readonly checkUpdate: () => Promise<void>
  readonly pluginCommands?: readonly RegisteredPluginCommand[]
  readonly runPluginCommand?: (pluginId: string, commandId: string) => Promise<void>
}

const THEME_SPECS: readonly {
  value: ThemePreference
  labelKey: string
  icon: typeof Moon
  keywords: readonly string[]
}[] = [
  {
    value: 'dark',
    labelKey: 'settings.theme.dark',
    icon: Moon,
    keywords: ['dark', '深色', '暗色']
  },
  {
    value: 'slate',
    labelKey: 'settings.theme.slate',
    icon: Moon,
    keywords: ['slate', 'gray', '石墨灰', '偏灰', '深灰']
  },
  {
    value: 'light',
    labelKey: 'settings.theme.light',
    icon: Sun,
    keywords: ['light', '浅色', '亮色']
  },
  {
    value: 'moss',
    labelKey: 'settings.theme.moss',
    icon: Sparkles,
    keywords: ['moss', '苔藓', '绿色']
  },
  {
    value: 'system',
    labelKey: 'settings.theme.system',
    icon: Monitor,
    keywords: ['system', 'auto', '跟随系统']
  }
]

function buildThemeCommands(ctx: CommandContext): PaletteItem[] {
  const { t } = ctx
  return THEME_SPECS.map((spec) => ({
    id: `cmd:theme:${spec.value}`,
    group: 'commands',
    title: t('palette.commands.switchTheme', { name: t(spec.labelKey) }),
    subtitle: t('palette.commands.themeSubtitle'),
    badge: ctx.theme === spec.value ? t('palette.currentBadge') : undefined,
    icon: spec.icon,
    keywords: ['theme', 'appearance', '主题', '切换主题', ...spec.keywords],
    run: () => ctx.setTheme(spec.value)
  }))
}

function buildLocaleCommands(ctx: CommandContext): PaletteItem[] {
  const { t } = ctx
  const entries: readonly { value: Locale; label: string; keywords: readonly string[] }[] = [
    { value: 'zh-CN', label: '简体中文', keywords: ['zh', 'chinese', '中文', '简体'] },
    { value: 'en-US', label: 'English', keywords: ['en', 'english', '英文', '英语'] }
  ]
  return entries.map((entry) => ({
    id: `cmd:locale:${entry.value}`,
    group: 'commands',
    title: t('palette.commands.switchLocale', { name: entry.label }),
    subtitle: t('palette.commands.localeSubtitle'),
    badge: ctx.locale === entry.value ? t('palette.currentBadge') : undefined,
    icon: Globe,
    keywords: ['locale', 'language', '语言', '切换语言', ...entry.keywords],
    run: () => ctx.setLocale(entry.value)
  }))
}

function buildAccountCommands(ctx: CommandContext): PaletteItem[] {
  const { t } = ctx
  const items: PaletteItem[] = []
  for (const acc of ctx.accounts) {
    if (acc.id === ctx.activeAccountId) continue
    items.push({
      id: `cmd:account:${acc.id}`,
      group: 'commands',
      title: t('palette.commands.switchAccount', { name: acc.name }),
      subtitle: t('shell.switchAccount'),
      icon: Users,
      keywords: ['account', 'switch', '切换账号', acc.name, acc.nickname],
      run: () => ctx.switchAccount(acc.id)
    })
  }
  items.push({
    id: 'cmd:add-account',
    group: 'commands',
    title: t('shell.addAccount'),
    subtitle: t('nav.groups.account'),
    icon: UserPlus,
    keywords: ['login', 'account', '登录', '添加账号'],
    run: () => void ctx.router.push({ name: 'login' })
  })
  if (ctx.activeAccountId) {
    items.push({
      id: 'cmd:refresh-session',
      group: 'commands',
      title: t('shell.refreshSession'),
      subtitle: t('shell.platform'),
      icon: RefreshCw,
      keywords: ['session', 'refresh', '会话', '刷新会话'],
      run: () => ctx.refreshSession()
    })
  }
  return items
}

function buildPluginCommands(ctx: CommandContext): PaletteItem[] {
  const list = ctx.pluginCommands ?? []
  const run = ctx.runPluginCommand
  return list.map((entry) => ({
    id: `cmd:plugin:${entry.pluginId}:${entry.command.id}`,
    group: 'commands',
    title: entry.command.title,
    subtitle: entry.pluginName,
    badge: ctx.t('nav.plugins'),
    icon: Puzzle,
    keywords: ['plugin', '插件', entry.pluginId, entry.pluginName, entry.command.id],
    recordRecent: true,
    run: () => (run ? run(entry.pluginId, entry.command.id) : Promise.resolve())
  }))
}

export function buildCommandItems(ctx: CommandContext): PaletteItem[] {
  const { t } = ctx
  const mcpEnabled = ctx.mcp?.enabled ?? false
  return [
    {
      id: 'cmd:toggle-sider',
      group: 'commands',
      title: ctx.siderCollapsed ? t('shell.expandNav') : t('shell.collapseNav'),
      subtitle: t('shell.collapseShortcut'),
      icon: ctx.siderCollapsed ? PanelLeftOpen : PanelLeftClose,
      keywords: ['sidebar', 'nav', 'collapse', 'expand', '侧栏', '侧边栏', '收起', '展开'],
      run: () => ctx.toggleSider()
    },
    {
      id: 'cmd:open-logs',
      group: 'commands',
      title: t('palette.commands.openLogs'),
      subtitle: t('palette.commands.openLogsSubtitle'),
      icon: ScrollText,
      keywords: ['logs', 'console', 'debug', '日志', '日志窗口', '调试'],
      recordRecent: true,
      run: () => ctx.openLogs()
    },
    {
      id: 'cmd:rescan-devpacks',
      group: 'commands',
      title: t('palette.commands.rescanDevpacks'),
      subtitle: t('nav.devpacks'),
      icon: RefreshCw,
      keywords: ['devpacks', 'scan', 'refresh', '开发包', '扫描'],
      run: () => ctx.rescanDevpacks()
    },
    {
      id: 'cmd:toggle-mcp',
      group: 'commands',
      title: mcpEnabled ? t('palette.commands.stopMcp') : t('palette.commands.startMcp'),
      subtitle: t('nav.mcp'),
      badge: mcpEnabled ? t('palette.mcpRunning') : t('palette.mcpStopped'),
      icon: Plug,
      keywords: ['mcp', 'server', 'agent', '服务', '启动', '停止'],
      run: () => ctx.toggleMcp(!mcpEnabled)
    },
    {
      id: 'cmd:check-update',
      group: 'commands',
      title: t('palette.commands.checkUpdate'),
      subtitle: t('settings.tabs.about'),
      icon: Download,
      keywords: ['update', 'upgrade', 'version', '更新', '检查更新'],
      run: () => ctx.checkUpdate()
    },
    ...buildThemeCommands(ctx),
    ...buildLocaleCommands(ctx),
    ...buildAccountCommands(ctx),
    ...buildPluginCommands(ctx)
  ]
}
