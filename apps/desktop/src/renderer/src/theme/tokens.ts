/**
 * 设计 token：尺寸、动效、字体，以及各主题配色（themes/）的出口，对应关系见 docs/ui/design-system.md §3。
 * 渲染进程中只有 theme/ 目录允许出现色值；组件通过 Naive 主题或 CSS 变量取值。
 */
import type { GlobalTheme, GlobalThemeOverrides } from 'naive-ui'
import type { ThemeName } from '../../../shared/theme'
import { WINDOW_CHROME } from '../../../shared/window-chrome'
import { slimDarkTheme } from './naive-dark'
import type { ThemeColors } from './themes/dark'
import { PALETTES, type Palette } from './themes/palettes'

/** 占位素材固定为白底黑字，与界面主题无关（components/domain/placeholder-media.ts）。 */
export const PLACEHOLDER_COLORS = {
  background: '#ffffff',
  frame: '#d9d9d9',
  title: '#111111',
  subtitle: '#555555'
} as const

/**
 * 富文本画布配色：默认跟随界面主题 (背景用 --nw-bg-raised)，
 * 切到白底预览或游戏内示意图时使用白底深色字。
 */
export const RICH_PAPER = {
  background: '#ffffff',
  text: '#333333',
  placeholder: '#6f747c',
  link: '#1a73e8',
  // 不在编辑时跟随界面主题
  idleText: 'var(--nw-text)',
  idlePlaceholder: 'var(--nw-text-3)',
  idleLink: 'var(--nw-link)'
} as const

/** 富文本色板：网页端编辑器的颜色名，作为内容提交给平台。 */
export const RICH_PALETTE = [
  'white',
  'grey',
  'whitesmoke',
  'red',
  'tomato',
  'salmon',
  'lightsalmon',
  'orange',
  'yellow',
  'gold',
  'goldenrod',
  'green',
  'yellowgreen',
  'darkgreen',
  'darkolivegreen',
  'aquamarine',
  'lime',
  'blue',
  'darkslateblue',
  'deepskyblue',
  'lightblue',
  'steelblue',
  'cadetblue',
  'purple',
  'plum',
  'pink',
  'deeppink',
  'palevioletred',
  'magenta',
  'brown',
  'saddlebrown',
  'chocolate',
  'burlywood',
  'peru'
] as const

/** 游戏画面示意图的底色（示意图未加载时显示）。 */
export const MOCKUP_COLORS = { backdrop: '#1d1f23', slot: '#e2e4e8' } as const

const font = {
  body: "'Segoe UI Variable', 'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
  mono: "'Cascadia Code', Consolas, monospace"
} as const

/** 动效：时长与缓动曲线，规则见 docs/ui/design-system.md §5。 */
const motion = {
  durFast: '120ms',
  dur: '200ms',
  durSider: '260ms',
  durSlow: '320ms',
  ease: 'cubic-bezier(0.2, 0, 0, 1)',
  easeOut: 'cubic-bezier(0.16, 1, 0.3, 1)',
  easeSider: 'cubic-bezier(0.22, 1, 0.36, 1)',
  easeIn: 'cubic-bezier(0.4, 0, 1, 1)'
} as const

const size = {
  sp1: 4,
  sp2: 8,
  sp3: 12,
  sp4: 16,
  sp5: 20,
  sp6: 24,
  radiusSm: 4,
  radiusMd: 6,
  radiusLg: 10,
  // 中文在 Windows 上低于 12px 会发虚，最小字号取 12
  fsXs: 12,
  fsSm: 13,
  fs: 14,
  fsMd: 15,
  fsLg: 17,
  fsXl: 21,
  // 首页计数等大号数字
  fsDisplay: 28,
  hSm: 28,
  hMd: 32,
  hLg: 38,
  titlebarH: WINDOW_CHROME.titleBarHeight,
  siderW: 232,
  siderCollapsedW: 64,
  inspectorW: 304,
  cardMin: 184
} as const

const px = (n: number): string => `${n}px`
const kebab = (key: string): string => key.replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase()

/** 以 --nw-* 形式暴露给组件的 scoped 样式，命名与 docs/ui/design-system.md §3 一致。 */
function cssVariables(colors: ThemeColors): Record<string, string> {
  const vars: Record<string, string> = {
    '--nw-font': font.body,
    '--nw-mono': font.mono
  }
  for (const [key, value] of Object.entries(colors)) vars[`--nw-${kebab(key)}`] = value
  for (const [key, value] of Object.entries(size)) vars[`--nw-${kebab(key)}`] = px(value)
  for (const [key, value] of Object.entries(motion)) vars[`--nw-${kebab(key)}`] = value
  return vars
}

/** 把主题写到文档根节点：--nw-* 变量，以及让滚动条等原生控件跟着变深浅的 color-scheme。 */
export function applyTheme(name: ThemeName): void {
  const root = document.documentElement
  const palette = PALETTES[name]
  for (const [key, value] of Object.entries(cssVariables(palette.colors))) {
    root.style.setProperty(key, value)
  }
  root.style.setProperty('--nw-segment-inset', segmentColors(palette).inset)
  root.style.colorScheme = palette.scheme
}

function commonOverrides(c: ThemeColors): NonNullable<GlobalThemeOverrides['common']> {
  return {
    cubicBezierEaseInOut: motion.ease,
    cubicBezierEaseOut: motion.easeOut,
    cubicBezierEaseIn: motion.easeIn,
    primaryColor: c.primary,
    primaryColorHover: c.primaryHover,
    primaryColorPressed: c.primaryPressed,
    primaryColorSuppl: c.primary,
    successColor: c.success,
    infoColor: c.info,
    warningColor: c.warning,
    errorColor: c.error,
    bodyColor: c.bgPanel,
    cardColor: c.bgRaised,
    tableColor: c.bgRaised,
    inputColor: c.bgRaised,
    modalColor: c.bgOverlay,
    popoverColor: c.bgOverlay,
    hoverColor: c.bgStrong,
    borderColor: c.borderStrong,
    dividerColor: c.border,
    textColor1: c.text,
    textColor2: c.text2,
    textColor3: c.text3,
    textColorDisabled: c.textDisabled,
    borderRadius: px(size.radiusMd),
    borderRadiusSmall: px(size.radiusSm),
    fontFamily: font.body,
    fontFamilyMono: font.mono,
    fontSize: px(size.fs),
    fontSizeTiny: px(size.fsXs),
    fontSizeMini: px(size.fsXs),
    fontSizeSmall: px(size.fsSm),
    fontSizeMedium: px(size.fs),
    fontSizeLarge: px(size.fsMd),
    heightSmall: px(size.hSm),
    heightMedium: px(size.hMd),
    heightLarge: px(size.hLg)
  }
}

/**
 * 分段页签的颜色：胶囊比轨道浅，深色主题胶囊用 bgStrong，浅色主题胶囊用白色的 bgRaised。
 * 深色主题的卡片与弹窗和轨道同色，看不出轨道的边界（第一项像是缩进了），放在其中时轨道改用凹陷的 inset。
 */
function segmentColors({ scheme, colors: c }: Palette): {
  rail: string
  pill: string
  inset: string
} {
  return scheme === 'dark'
    ? { rail: c.bgRaised, pill: c.bgStrong, inset: c.bgSunken }
    : { rail: c.bgStrong, pill: c.bgRaised, inset: c.bgStrong }
}

function componentOverrides({ scheme, colors: c }: Palette): GlobalThemeOverrides {
  const { rail, pill } = segmentColors({ scheme, colors: c })
  return {
    // Naive 的分段标签默认用 textColor1 表示未选中、textColor2 表示选中，深色主题下会反过来，这里改成选中项更亮
    Tabs: {
      colorSegment: rail,
      tabColorSegment: pill,
      tabTextColorSegment: c.text2,
      tabTextColorHoverSegment: c.text,
      tabTextColorActiveSegment: c.text
    },
    Card: {
      borderColor: c.border,
      borderRadius: px(size.radiusLg),
      paddingSmall: '14px 16px',
      paddingMedium: '18px 20px',
      titleFontSizeMedium: px(size.fsMd),
      titleFontWeight: '600'
    },
    DataTable: {
      borderColor: c.border,
      thColor: c.bgPanel,
      thColorHover: c.bgRaised,
      thColorSorting: c.bgPanel,
      thTextColor: c.text3,
      thFontWeight: '500',
      tdColorHover: c.bgStrong
    },
    // 输入框与卡片同底色，靠描边区分
    Input: {
      border: `1px solid ${c.borderControl}`,
      borderHover: `1px solid ${c.borderControlHover}`
    },
    // 按钮、选择器、分页按钮只加深静止态描边，悬停仍沿用主色；主按钮文字显式绑定主题 onPrimary 保证浅色主题对比度
    InternalSelection: { border: `1px solid ${c.borderControl}` },
    Button: {
      border: `1px solid ${c.borderControl}`,
      textColorPrimary: c.onPrimary,
      textColorHoverPrimary: c.onPrimary,
      textColorPressedPrimary: c.onPrimary,
      textColorFocusPrimary: c.onPrimary,
      textColorDisabledPrimary: c.onPrimary
    },
    Pagination: { buttonBorder: `1px solid ${c.borderControl}` }
  }
}

interface NaiveTheme {
  readonly base: GlobalTheme | null
  readonly overrides: GlobalThemeOverrides
}

const naiveThemes = new Map<ThemeName, NaiveTheme>()

/** Naive 的基础主题（深色用 darkTheme，浅色用默认主题 null）与覆盖项。 */
export function naiveTheme(name: ThemeName): NaiveTheme {
  const cached = naiveThemes.get(name)
  if (cached) return cached
  const palette = PALETTES[name]
  const theme = {
    base: palette.scheme === 'dark' ? slimDarkTheme : null,
    overrides: { ...componentOverrides(palette), common: commonOverrides(palette.colors) }
  }
  naiveThemes.set(name, theme)
  return theme
}

/**
 * 项目默认封面的预设渐变（左上 → 右下），套数与 workspace-core 的 COVER_PRESETS 一致；
 * 没有设置封面时按项目 ID 选一套，名称首字以白色压在上面。
 */
export const COVER_GRADIENTS: readonly (readonly [string, string])[] = [
  ['#6CC349', '#2F7A2A'],
  ['#4CC9D4', '#2B6CB0'],
  ['#B892FF', '#5B3FB0'],
  ['#F2C14E', '#D9733A'],
  ['#F0716A', '#9B2C3C'],
  ['#5B9BFF', '#2E3F9A'],
  ['#C8925E', '#7A4A2B'],
  ['#62D6A8', '#13786B']
]

/** 项目卡片大封面的扁平 Mesh 预设渐变（与 COVER_GRADIENTS 序号一一对应）。 */
export const COVER_MESH_PRESETS: readonly string[] = [
  'radial-gradient(circle at 82% 18%, rgba(74, 222, 128, 0.42), transparent 56%), radial-gradient(circle at 14% 88%, rgba(20, 184, 166, 0.34), transparent 58%), linear-gradient(135deg, #0c2620 0%, #101920 100%)',
  'radial-gradient(circle at 80% 20%, rgba(45, 212, 191, 0.42), transparent 55%), radial-gradient(circle at 16% 86%, rgba(59, 130, 246, 0.32), transparent 58%), linear-gradient(135deg, #0b292e 0%, #0f1820 100%)',
  'radial-gradient(circle at 82% 20%, rgba(167, 139, 250, 0.44), transparent 56%), radial-gradient(circle at 18% 82%, rgba(56, 189, 248, 0.28), transparent 58%), linear-gradient(135deg, #1d1538 0%, #121420 100%)',
  'radial-gradient(circle at 82% 20%, rgba(251, 191, 36, 0.4), transparent 54%), radial-gradient(circle at 14% 86%, rgba(234, 88, 12, 0.32), transparent 58%), linear-gradient(135deg, #2b1a0c 0%, #161310 100%)',
  'radial-gradient(circle at 84% 22%, rgba(251, 113, 133, 0.42), transparent 54%), radial-gradient(circle at 16% 84%, rgba(249, 115, 22, 0.32), transparent 58%), linear-gradient(135deg, #2d111a 0%, #171216 100%)',
  'radial-gradient(circle at 80% 20%, rgba(96, 165, 250, 0.45), transparent 56%), radial-gradient(circle at 18% 85%, rgba(99, 102, 241, 0.35), transparent 58%), linear-gradient(135deg, #0d1d3b 0%, #101624 100%)',
  'radial-gradient(circle at 82% 20%, rgba(217, 155, 92, 0.4), transparent 55%), radial-gradient(circle at 16% 84%, rgba(161, 98, 52, 0.32), transparent 58%), linear-gradient(135deg, #271a11 0%, #151210 100%)',
  'radial-gradient(circle at 82% 18%, rgba(52, 211, 153, 0.42), transparent 56%), radial-gradient(circle at 16% 86%, rgba(14, 165, 233, 0.28), transparent 58%), linear-gradient(135deg, #0c2722 0%, #10181d 100%)'
]
