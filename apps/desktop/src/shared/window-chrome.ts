/**
 * 自绘标题栏的高度与各主题的原生窗口配色，主进程与渲染进程共用（bg-base / bg-panel / text 三个 token 取自这里）。
 * 主进程用它设置窗口底色与控制按钮覆盖层，渲染进程用它设置标题栏高度，两边因此不会错位。
 */
import type { ThemeName } from './theme'

interface ChromeColors {
  readonly titleBarColor: string
  readonly symbolColor: string
  readonly backgroundColor: string
}

export const WINDOW_CHROME = {
  titleBarHeight: 40,
  colors: {
    dark: { titleBarColor: '#12141a', symbolColor: '#eceff4', backgroundColor: '#161920' },
    slate: { titleBarColor: '#1b1e23', symbolColor: '#e3e7ee', backgroundColor: '#21252b' },
    light: { titleBarColor: '#f3f5f8', symbolColor: '#11161f', backgroundColor: '#fafbfc' },
    moss: { titleBarColor: '#131814', symbolColor: '#ece6d5', backgroundColor: '#181e19' }
  }
} as const satisfies {
  titleBarHeight: number
  colors: Readonly<Record<ThemeName, ChromeColors>>
}
