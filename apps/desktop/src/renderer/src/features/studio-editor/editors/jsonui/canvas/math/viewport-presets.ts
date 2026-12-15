/** 基岩版真实设备分辨率预设与 GUI 标度修正（-2 ~ +2）计算，将物理分辨率换算为原生 UI 单位。 */

export type ViewportPreset =
  'desktop_1080p' | 'desktop_2k' | 'desktop_720p' | 'mobile_19_5_9' | 'mobile_20_9' | 'dialog'

export interface DeviceViewportPreset {
  readonly id: ViewportPreset
  readonly labelKey: string
  readonly physWidth: number
  readonly physHeight: number
  readonly isMobile: boolean
}

export const DEVICE_VIEWPORT_PRESETS: readonly DeviceViewportPreset[] = [
  {
    id: 'desktop_1080p',
    labelKey: 'studioEditor.toolbar.viewportDesktop1080',
    physWidth: 1920,
    physHeight: 1080,
    isMobile: false
  },
  {
    id: 'desktop_2k',
    labelKey: 'studioEditor.toolbar.viewportDesktop2k',
    physWidth: 2560,
    physHeight: 1372,
    isMobile: false
  },
  {
    id: 'desktop_720p',
    labelKey: 'studioEditor.toolbar.viewportDesktop720',
    physWidth: 1280,
    physHeight: 720,
    isMobile: false
  },
  {
    id: 'mobile_19_5_9',
    labelKey: 'studioEditor.toolbar.viewportMobile195',
    physWidth: 2340,
    physHeight: 1080,
    isMobile: true
  },
  {
    id: 'mobile_20_9',
    labelKey: 'studioEditor.toolbar.viewportMobile20',
    physWidth: 2400,
    physHeight: 1080,
    isMobile: true
  },
  {
    id: 'dialog',
    labelKey: 'studioEditor.toolbar.viewportDialog',
    physWidth: 1440,
    physHeight: 960,
    isMobile: false
  }
]

export const GUI_SCALE_MODIFIERS = [-2, -1, 0, 1, 2] as const
export type GuiScaleModifier = (typeof GUI_SCALE_MODIFIERS)[number]

/** 按基岩版 GuiData 整数标度算法计算基准 GUI 缩放倍率（满足 UI 宽 >= 320 且高 >= 240）。 */
export function computeBaseGuiScale(physWidth: number, physHeight: number): number {
  let scale = 1
  while (
    Math.floor(physWidth / (scale + 1)) >= 320 &&
    Math.floor(physHeight / (scale + 1)) >= 240
  ) {
    scale += 1
  }
  return scale
}

export interface ComputedUiViewport {
  readonly preset: DeviceViewportPreset
  readonly baseScale: number
  readonly guiScale: number
  readonly modifier: GuiScaleModifier
  readonly uiWidth: number
  readonly uiHeight: number
  readonly safeInsetX: number
  readonly safeInsetBottom: number
}

const DEFAULT_PRESET: DeviceViewportPreset = {
  id: 'desktop_1080p',
  labelKey: 'studioEditor.toolbar.viewportDesktop1080',
  physWidth: 1920,
  physHeight: 1080,
  isMobile: false
}

export function resolveUiViewport(presetId: ViewportPreset, modifier: number): ComputedUiViewport {
  const preset = DEVICE_VIEWPORT_PRESETS.find((p) => p.id === presetId) ?? DEFAULT_PRESET
  const baseScale = computeBaseGuiScale(preset.physWidth, preset.physHeight)
  const clampedMod = Math.max(-2, Math.min(2, Math.round(modifier))) as GuiScaleModifier
  const guiScale = Math.max(1, baseScale + clampedMod)
  const uiWidth = Math.max(160, Math.floor(preset.physWidth / guiScale))
  const uiHeight = Math.max(120, Math.floor(preset.physHeight / guiScale))
  const safeInsetX = preset.isMobile ? Math.max(12, Math.round(112 / guiScale)) : 0
  const safeInsetBottom = preset.isMobile ? Math.max(6, Math.round(48 / guiScale)) : 0
  return {
    preset,
    baseScale,
    guiScale,
    modifier: clampedMod,
    uiWidth,
    uiHeight,
    safeInsetX,
    safeInsetBottom
  }
}
