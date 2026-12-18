import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WINDOW_CHROME } from '../../shared/window-chrome'

const listeners: (() => void)[] = []
const nativeThemeMock = {
  shouldUseDarkColors: true,
  themeSource: 'system' as 'system' | 'light' | 'dark',
  on: vi.fn((event: string, fn: () => void) => {
    if (event === 'updated') listeners.push(fn)
  })
}

vi.mock('electron', () => ({
  nativeTheme: nativeThemeMock
}))

const originalPlatform = process.platform

function setPlatform(value: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value, configurable: true })
}

describe('window-theme', () => {
  beforeEach(() => {
    vi.resetModules()
    listeners.length = 0
    nativeThemeMock.shouldUseDarkColors = true
    nativeThemeMock.themeSource = 'system'
    nativeThemeMock.on.mockClear()
    setPlatform('win32')
  })

  afterEach(() => {
    setPlatform(originalPlatform)
  })

  it('Windows / Linux 覆盖层高度比标题栏少 1px，避免遮断底部分隔线', async () => {
    const { chromeOptions, initWindowTheme } = await import('./window-theme')
    initWindowTheme('slate')

    const opts = chromeOptions()
    expect(opts.backgroundColor).toBe(WINDOW_CHROME.colors.slate.backgroundColor)
    expect(opts.titleBarStyle).toBe('hidden')
    expect(opts.titleBarOverlay).toEqual({
      color: WINDOW_CHROME.colors.slate.titleBarColor,
      symbolColor: WINDOW_CHROME.colors.slate.symbolColor,
      height: WINDOW_CHROME.titleBarHeight - 1
    })
    expect(nativeThemeMock.themeSource).toBe('dark')
  })

  it('macOS 保留交通灯定位并开启 WCO 环境变量而不传 Windows 覆盖层颜色', async () => {
    setPlatform('darwin')
    const { chromeOptions, initWindowTheme } = await import('./window-theme')
    initWindowTheme('light')

    const opts = chromeOptions()
    expect(opts.titleBarStyle).toBe('hidden')
    expect(opts.titleBarOverlay).toEqual({ height: WINDOW_CHROME.titleBarHeight - 1 })
    expect(opts.trafficLightPosition).toEqual({ x: 14, y: 13 })
    expect(nativeThemeMock.themeSource).toBe('light')
  })

  it('切换主题同步 nativeTheme.themeSource 并重绘已登记窗口', async () => {
    const { initWindowTheme, setWindowTheme, trackChrome } = await import('./window-theme')
    initWindowTheme('dark')

    const setBackgroundColor = vi.fn()
    const setTitleBarOverlay = vi.fn()
    const win = {
      isDestroyed: () => false,
      once: vi.fn(),
      setBackgroundColor,
      setTitleBarOverlay
    }
    trackChrome(win as never)

    setWindowTheme('light')
    expect(nativeThemeMock.themeSource).toBe('light')
    expect(setBackgroundColor).toHaveBeenCalledWith(WINDOW_CHROME.colors.light.backgroundColor)
    expect(setTitleBarOverlay).toHaveBeenCalledWith({
      color: WINDOW_CHROME.colors.light.titleBarColor,
      symbolColor: WINDOW_CHROME.colors.light.symbolColor,
      height: WINDOW_CHROME.titleBarHeight - 1
    })

    setWindowTheme('system')
    expect(nativeThemeMock.themeSource).toBe('system')
  })
})
