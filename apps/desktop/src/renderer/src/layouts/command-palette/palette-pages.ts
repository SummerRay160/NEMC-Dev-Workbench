/** 命令面板的页面与深层子页索引：覆盖全部顶层导航页及常用标签页。 */
import type { Component } from 'vue'
import type { RouteLocationRaw, Router } from 'vue-router'
import {
  Bell,
  BookOpen,
  Box,
  ChartColumn,
  Coins,
  FolderDown,
  GitBranch,
  Headphones,
  House,
  Info,
  LayoutGrid,
  Megaphone,
  MessageSquare,
  Package,
  Play,
  Plug,
  Puzzle,
  Settings,
  ShieldCheck,
  Sliders,
  Trophy,
  UserCircle,
  Users,
  Wrench
} from 'lucide-vue-next'
import type { PaletteItem } from './palette-types'

type Translate = (key: string) => string

interface PageSpec {
  readonly id: string
  readonly titleKey: string
  readonly groupKey: string
  readonly icon: Component
  readonly to: RouteLocationRaw
  readonly keywords: readonly string[]
}

const TOP_PAGES: readonly PageSpec[] = [
  {
    id: 'page:home',
    titleKey: 'nav.home',
    groupKey: 'nav.groups.create',
    icon: House,
    to: { name: 'home' },
    keywords: ['home', 'dashboard', '首页', '概览']
  },
  {
    id: 'page:projects',
    titleKey: 'nav.projects',
    groupKey: 'nav.groups.create',
    icon: LayoutGrid,
    to: { name: 'projects' },
    keywords: ['projects', 'workspace', 'library', '项目', '资源库']
  },
  {
    id: 'page:projects-import-mcstudio',
    titleKey: 'projects.mcstudio.title',
    groupKey: 'nav.projects',
    icon: FolderDown,
    to: { name: 'projectsImportMcStudio' },
    keywords: ['mcstudio', 'import', '工作站', '导入']
  },
  {
    id: 'page:saves',
    titleKey: 'nav.saves',
    groupKey: 'nav.groups.create',
    icon: Play,
    to: { name: 'saves' },
    keywords: ['saves', 'testing', 'world', '测试存档', '存档', '运行']
  },
  {
    id: 'page:listing',
    titleKey: 'nav.listing',
    groupKey: 'nav.groups.works',
    icon: Box,
    to: { name: 'listing' },
    keywords: ['listing', 'components', 'works', '上架管理', '组件', '作品']
  },
  {
    id: 'page:feedback',
    titleKey: 'nav.feedback',
    groupKey: 'nav.groups.works',
    icon: MessageSquare,
    to: { name: 'feedback' },
    keywords: ['feedback', 'comments', 'reviews', '玩家反馈', '评论']
  },
  {
    id: 'page:platform-features',
    titleKey: 'nav.platformFeatures',
    groupKey: 'nav.groups.works',
    icon: Megaphone,
    to: { name: 'platformFeatures' },
    keywords: ['marketing', 'promotion', 'discount', '平台功能', '推广', '活动']
  },
  {
    id: 'page:analytics',
    titleKey: 'nav.analytics',
    groupKey: 'nav.groups.data',
    icon: ChartColumn,
    to: { name: 'analytics' },
    keywords: ['analytics', 'data', 'stats', '数据分析', '统计']
  },
  {
    id: 'page:income',
    titleKey: 'nav.income',
    groupKey: 'nav.groups.data',
    icon: Coins,
    to: { name: 'income' },
    keywords: ['income', 'revenue', 'settlement', '收益管理', '结算', '订单']
  },
  {
    id: 'page:rank',
    titleKey: 'nav.rank',
    groupKey: 'nav.groups.data',
    icon: Trophy,
    to: { name: 'rank' },
    keywords: ['rank', 'rankings', 'leaderboard', '作品榜单', '排行']
  },
  {
    id: 'page:devdocs',
    titleKey: 'nav.devdocs',
    groupKey: 'nav.groups.tools',
    icon: BookOpen,
    to: { name: 'devdocs' },
    keywords: ['devdocs', 'docs', 'api', 'modapi', '开发文档', '文档']
  },
  {
    id: 'page:devpacks',
    titleKey: 'nav.devpacks',
    groupKey: 'nav.groups.tools',
    icon: Package,
    to: { name: 'devpacks' },
    keywords: ['devpacks', 'client', 'mc', '开发包', '客户端']
  },
  {
    id: 'page:mcp',
    titleKey: 'nav.mcp',
    groupKey: 'nav.groups.tools',
    icon: Plug,
    to: { name: 'mcp' },
    keywords: ['mcp', 'agent', 'claude', 'codex', '服务', '工具权限']
  },
  {
    id: 'page:plugins',
    titleKey: 'nav.plugins',
    groupKey: 'nav.groups.tools',
    icon: Puzzle,
    to: { name: 'plugins' },
    keywords: ['plugins', 'extensions', 'addon', '插件', '插件中心', '扩展']
  },
  {
    id: 'page:messages',
    titleKey: 'nav.messages',
    groupKey: 'nav.groups.account',
    icon: Bell,
    to: { name: 'messages' },
    keywords: ['messages', 'mail', 'notice', '系统消息', '站内信']
  },
  {
    id: 'page:support',
    titleKey: 'community.support.title',
    groupKey: 'nav.messages',
    icon: Headphones,
    to: { name: 'support' },
    keywords: ['support', 'ticket', 'service', '客服', '工单']
  },
  {
    id: 'page:developer',
    titleKey: 'nav.developer',
    groupKey: 'nav.groups.account',
    icon: ShieldCheck,
    to: { name: 'developer' },
    keywords: ['developer', 'level', 'credit', '开发者中心', '等级', '信用分']
  },
  {
    id: 'page:accounts',
    titleKey: 'nav.accounts',
    groupKey: 'nav.groups.account',
    icon: Users,
    to: { name: 'accounts' },
    keywords: ['accounts', 'session', 'cookie', '账号管理', '切换账号']
  },
  {
    id: 'page:settings',
    titleKey: 'nav.settings',
    groupKey: 'nav.groups.tools',
    icon: Settings,
    to: { name: 'settings' },
    keywords: ['settings', 'preferences', '设置', '偏好']
  }
]

const DEEP_PAGES: readonly PageSpec[] = [
  {
    id: 'page:settings-general',
    titleKey: 'settings.tabs.general',
    groupKey: 'nav.settings',
    icon: Sliders,
    to: { name: 'settings', query: { tab: 'general' } },
    keywords: [
      'general',
      'theme',
      'language',
      'storage',
      'library',
      '通用',
      '外观',
      '存储',
      '资源库'
    ]
  },
  {
    id: 'page:settings-tools',
    titleKey: 'settings.tabs.tools',
    groupKey: 'nav.settings',
    icon: Wrench,
    to: { name: 'settings', query: { tab: 'tools' } },
    keywords: ['tools', 'mcdk', 'tracy', 'python', '开发套件', '性能分析', '调试']
  },
  {
    id: 'page:settings-vcs',
    titleKey: 'settings.tabs.vcs',
    groupKey: 'nav.settings',
    icon: GitBranch,
    to: { name: 'settings', query: { tab: 'vcs' } },
    keywords: ['vcs', 'git', 'github', 'token', '版本控制', '仓库']
  },
  {
    id: 'page:settings-about',
    titleKey: 'settings.tabs.about',
    groupKey: 'nav.settings',
    icon: Info,
    to: { name: 'settings', query: { tab: 'about' } },
    keywords: ['about', 'version', 'update', 'license', '关于', '版本', '更新', '许可']
  },
  {
    id: 'page:devdocs-mcguide',
    titleKey: 'devdocs.sections.mcguide',
    groupKey: 'nav.devdocs',
    icon: BookOpen,
    to: { name: 'devdocs', params: { section: 'mcguide' } },
    keywords: ['mcguide', 'guide', '开发指南', '文档']
  },
  {
    id: 'page:devdocs-mcdocs',
    titleKey: 'devdocs.sections.mcdocs',
    groupKey: 'nav.devdocs',
    icon: BookOpen,
    to: { name: 'devdocs', params: { section: 'mcdocs' } },
    keywords: ['mcdocs', 'api', 'modapi', '接口', 'API 文档']
  },
  {
    id: 'page:devdocs-mconline',
    titleKey: 'devdocs.sections.mconline',
    groupKey: 'nav.devdocs',
    icon: BookOpen,
    to: { name: 'devdocs', params: { section: 'mconline' } },
    keywords: ['mconline', 'tutorial', 'course', '教学课程', '教程']
  },
  {
    id: 'page:marketing-discount',
    titleKey: 'marketing.tabs.discount',
    groupKey: 'nav.platformFeatures',
    icon: Megaphone,
    to: { name: 'platformFeatures', query: { tab: 'discount' } },
    keywords: ['discount', 'sale', '折扣特卖', '打折']
  },
  {
    id: 'page:marketing-activity',
    titleKey: 'marketing.tabs.moduleActivity',
    groupKey: 'nav.platformFeatures',
    icon: Megaphone,
    to: { name: 'platformFeatures', query: { tab: 'moduleActivity' } },
    keywords: ['activity', 'review', '作品活动', '专题']
  },
  {
    id: 'page:marketing-flash',
    titleKey: 'marketing.tabs.flashSale',
    groupKey: 'nav.platformFeatures',
    icon: Megaphone,
    to: { name: 'platformFeatures', query: { tab: 'flashSale' } },
    keywords: ['flash', 'weekend', '周末秒杀', '秒杀']
  },
  {
    id: 'page:marketing-gift',
    titleKey: 'marketing.tabs.batchGift',
    groupKey: 'nav.platformFeatures',
    icon: Megaphone,
    to: { name: 'platformFeatures', query: { tab: 'batchGift' } },
    keywords: ['gift', 'batch', '批量赠送', '赠送']
  },
  {
    id: 'page:analytics-wishlist',
    titleKey: 'analytics.pages.wishlist',
    groupKey: 'nav.analytics',
    icon: ChartColumn,
    to: { name: 'analytics', query: { cat: 'pe', page: 'wishlist' } },
    keywords: ['wishlist', '愿望单', '数据分析']
  },
  {
    id: 'page:analytics-refunds',
    titleKey: 'analytics.pages.refunds',
    groupKey: 'nav.analytics',
    icon: ChartColumn,
    to: { name: 'analytics', query: { cat: 'pe', page: 'refunds' } },
    keywords: ['refund', '退款', '数据分析']
  },
  {
    id: 'page:analytics-performance',
    titleKey: 'analytics.pages.performance',
    groupKey: 'nav.analytics',
    icon: ChartColumn,
    to: { name: 'analytics', query: { cat: 'pe', page: 'performance' } },
    keywords: ['performance', '性能', '数据分析']
  },
  {
    id: 'page:developer-credit',
    titleKey: 'developer.tabs.credit',
    groupKey: 'nav.developer',
    icon: UserCircle,
    to: { name: 'developer', query: { tab: 'credit' } },
    keywords: ['credit', 'score', '信用分', '开发者中心']
  },
  {
    id: 'page:developer-members',
    titleKey: 'developer.tabs.members',
    groupKey: 'nav.developer',
    icon: Users,
    to: { name: 'developer', query: { tab: 'members' } },
    keywords: ['members', 'team', '协作成员', '团队']
  }
]

export function buildPageItems(t: Translate, router: Router): PaletteItem[] {
  return [...TOP_PAGES, ...DEEP_PAGES].map((spec) => ({
    id: spec.id,
    group: 'pages',
    title: t(spec.titleKey),
    subtitle: t(spec.groupKey),
    icon: spec.icon,
    keywords: [...spec.keywords, t(spec.groupKey)],
    recordRecent: true,
    run: () => void router.push(spec.to)
  }))
}
