/** 应用窗口的原生配色（窗口底色、标题栏覆盖层与系统深浅极性）随界面主题切换；跟随系统时监听系统深浅色。 */
import { nativeTheme, type BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'
import { resolveTheme, type ThemePreference } from '../../shared/theme'
import { WINDOW_CHROME } from '../../shared/window-chrome'

let preference: ThemePreference = 'dark'
const windows = new Set<BrowserWindow>()

const activeTheme = () => resolveTheme(preference, nativeTheme.shouldUseDarkColors)
const colors = () => WINDOW_CHROME.colors[activeTheme()]

/** 覆盖层留出底部 1px，避免 Windows / Linux 的原生按钮区域遮断标题栏底部分隔线。 */
const OVERLAY_HEIGHT = WINDOW_CHROME.titleBarHeight - 1

/** macOS 交通灯尺寸约 14px，在 40px 标题栏内垂直居中。 */
const DARWIN_TRAFFIC_LIGHT_POSITION = { x: 14, y: 13 } as const

function overlay() {
  const { titleBarColor, symbolColor } = colors()
  return { color: titleBarColor, symbolColor, height: OVERLAY_HEIGHT }
}

function syncNativeThemeSource(): void {
  const target = preference === 'system' ? 'system' : activeTheme() === 'light' ? 'light' : 'dark'
  if (nativeTheme.themeSource !== target) nativeTheme.themeSource = target
}

type ChromeOptions = Pick<
  BrowserWindowConstructorOptions,
  'backgroundColor' | 'titleBarStyle' | 'titleBarOverlay' | 'trafficLightPosition'
>

/** 新窗口的配色：自绘标题栏，Windows / Linux 保留右侧原生覆盖层，macOS 保留左侧交通灯并启用 WCO 环境变量（ADR-0007）。 */
export function chromeOptions(): ChromeOptions {
  if (process.platform === 'darwin') {
    return {
      backgroundColor: colors().backgroundColor,
      titleBarStyle: 'hidden',
      titleBarOverlay: { height: OVERLAY_HEIGHT },
      trafficLightPosition: DARWIN_TRAFFIC_LIGHT_POSITION
    }
  }
  return {
    backgroundColor: colors().backgroundColor,
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay()
  }
}

/** 登记使用自绘标题栏的窗口，切换主题时一起换色。 */
export function trackChrome(window: BrowserWindow): void {
  windows.add(window)
  window.once('closed', () => windows.delete(window))
}

function repaint(): void {
  for (const window of windows) {
    if (window.isDestroyed()) continue
    window.setBackgroundColor(colors().backgroundColor)
    // 覆盖层只在 Windows 与 Linux 上可以修改
    if (process.platform !== 'darwin') window.setTitleBarOverlay(overlay())
  }
}

/** 切换主题；偏好没变时不做事。 */
export function setWindowTheme(next: ThemePreference): void {
  if (next === preference) return
  preference = next
  syncNativeThemeSource()
  repaint()
}

/** 启动时按保存的主题初始化；跟随系统时，系统深浅色变化后重新换色。 */
export function initWindowTheme(initial: ThemePreference): void {
  preference = initial
  syncNativeThemeSource()
  nativeTheme.on('updated', () => {
    if (preference === 'system') repaint()
  })
}
