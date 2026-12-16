/**
 * 侧栏导航：分组沿用网页端（作品管理、数据与收益），并接入以项目为中心的创作分组（docs/ui/information-architecture.md §2）。
 * name 即路由名；label 为 i18n 键。
 */
import type { Component } from 'vue'
import {
  Award,
  BookOpen,
  Bot,
  Box,
  ChartColumn,
  Coins,
  House,
  LayoutGrid,
  Megaphone,
  MessageSquare,
  Package,
  Play,
  Puzzle,
  Trophy
} from 'lucide-vue-next'

interface NavItem {
  name: string
  label: string
  icon: Component
  /** 不在侧栏显示，页面与路由保留（例如官方已不开放入口的功能）。 */
  hidden?: boolean
}

export interface NavGroup {
  label: string
  /** 该分组对应网页端已有的功能。 */
  web?: boolean
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'nav.groups.create',
    items: [
      { name: 'home', label: 'nav.home', icon: House },
      { name: 'projects', label: 'nav.projects', icon: LayoutGrid },
      { name: 'saves', label: 'nav.saves', icon: Play }
    ]
  },
  {
    label: 'nav.groups.works',
    web: true,
    items: [
      { name: 'listing', label: 'nav.listing', icon: Box },
      { name: 'feedback', label: 'nav.feedback', icon: MessageSquare },
      { name: 'platformFeatures', label: 'nav.platformFeatures', icon: Megaphone }
    ]
  },
  {
    label: 'nav.groups.data',
    web: true,
    items: [
      { name: 'analytics', label: 'nav.analytics', icon: ChartColumn },
      { name: 'income', label: 'nav.income', icon: Coins },
      // 官方基本不再使用、也不开放入口，所以不在侧栏显示（页面与路由保留，ADR-0022）
      { name: 'incentive', label: 'nav.incentive', icon: Award, hidden: true },
      { name: 'rank', label: 'nav.rank', icon: Trophy }
    ]
  },
  {
    label: 'nav.groups.tools',
    items: [
      { name: 'devdocs', label: 'nav.devdocs', icon: BookOpen },
      { name: 'devpacks', label: 'nav.devpacks', icon: Package },
      { name: 'mcp', label: 'nav.mcp', icon: Bot },
      { name: 'plugins', label: 'nav.plugins', icon: Puzzle }
    ]
  }
]

// 子页面所属的侧栏入口
const NAV_PARENT: Readonly<Record<string, string>> = {
  projectDetail: 'projects',
  projectsImportMcStudio: 'projects',
  analyticsItem: 'analytics',
  incentiveDetail: 'incentive',
  support: 'messages'
}

/** 页面所属的侧栏入口：上架与资源管理的页面都以 listing 开头。 */
export function navOwner(name: string): string {
  return name.startsWith('listing') ? 'listing' : (NAV_PARENT[name] ?? name)
}

/** 精确匹配插件自定义侧栏页面，避免高亮内置插件市场或其它插件条目。 */
export function isSidebarPluginActive(
  route: { readonly name?: unknown; readonly params?: Readonly<Record<string, unknown>> },
  item: { readonly pluginId: string; readonly viewId: string }
): boolean {
  if (route.name !== 'pluginSidebarPage') return false
  return route.params?.pluginId === item.pluginId && route.params?.viewId === item.viewId
}

// 网页端功能的入口：它们的子页面都绑定当前账号的数据
const WEB_ITEMS = new Set(
  NAV_GROUPS.filter((g) => g.web).flatMap((g) => g.items.map((i) => i.name))
)

/**
 * 切换账号时要离开的页面与回到的列表页：网页端功能的子页面（编辑、详情、单组件数据等）；
 * 上架与资源管理回到所在的三级标签。不需要离开时为 null。
 */
export function accountFallback(name: string, listingTab?: string): string | null {
  const owner = navOwner(name)
  if (owner === name || !WEB_ITEMS.has(owner)) return null
  const target = listingTab ?? owner
  return target === name ? null : target
}
