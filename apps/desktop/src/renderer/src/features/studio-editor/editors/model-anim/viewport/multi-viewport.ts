/** 多视口布局计算器：将单/双/四分屏转换为 WebGL setViewport/setScissor 矩形。 */
import type { CameraPresetDirection, ViewportLayoutMode } from '../rendering/types'

export interface ViewportSlotRect {
  readonly index: number
  readonly id: string
  readonly x: number
  readonly y: number
  readonly cssLeft: number
  readonly cssTop: number
  readonly width: number
  readonly height: number
  readonly aspect: number
  readonly defaultPreset: CameraPresetDirection
}

function makeSlot(
  index: number,
  id: string,
  rect: {
    readonly cssLeft: number
    readonly cssTop: number
    readonly width: number
    readonly height: number
    readonly totalHeight: number
    readonly defaultPreset: CameraPresetDirection
  }
): ViewportSlotRect {
  const w = Math.max(1, Math.round(rect.width))
  const h = Math.max(1, Math.round(rect.height))
  return {
    index,
    id,
    x: Math.round(rect.cssLeft),
    y: Math.round(rect.totalHeight - rect.cssTop - h),
    cssLeft: Math.round(rect.cssLeft),
    cssTop: Math.round(rect.cssTop),
    width: w,
    height: h,
    aspect: w / h,
    defaultPreset: rect.defaultPreset
  }
}

function computeQuadSlots(w: number, h: number): readonly ViewportSlotRect[] {
  const halfW = Math.floor(w * 0.5)
  const rightW = w - halfW
  const halfH = Math.floor(h * 0.5)
  const botH = h - halfH
  return [
    makeSlot(0, 'top_left', {
      cssLeft: 0,
      cssTop: 0,
      width: halfW,
      height: halfH,
      totalHeight: h,
      defaultPreset: 'free'
    }),
    makeSlot(1, 'top_right', {
      cssLeft: halfW,
      cssTop: 0,
      width: rightW,
      height: halfH,
      totalHeight: h,
      defaultPreset: 'north'
    }),
    makeSlot(2, 'bottom_left', {
      cssLeft: 0,
      cssTop: halfH,
      width: halfW,
      height: botH,
      totalHeight: h,
      defaultPreset: 'east'
    }),
    makeSlot(3, 'bottom_right', {
      cssLeft: halfW,
      cssTop: halfH,
      width: rightW,
      height: botH,
      totalHeight: h,
      defaultPreset: 'top'
    })
  ]
}

function computeSplitLayout(
  mode: 'split_horizontal' | 'split_vertical',
  w: number,
  h: number
): readonly ViewportSlotRect[] {
  if (mode === 'split_horizontal') {
    const halfW = Math.floor(w * 0.5)
    return [
      makeSlot(0, 'left', {
        cssLeft: 0,
        cssTop: 0,
        width: halfW,
        height: h,
        totalHeight: h,
        defaultPreset: 'free'
      }),
      makeSlot(1, 'right', {
        cssLeft: halfW,
        cssTop: 0,
        width: w - halfW,
        height: h,
        totalHeight: h,
        defaultPreset: 'north'
      })
    ]
  }
  const halfH = Math.floor(h * 0.5)
  return [
    makeSlot(0, 'top', {
      cssLeft: 0,
      cssTop: 0,
      width: w,
      height: halfH,
      totalHeight: h,
      defaultPreset: 'free'
    }),
    makeSlot(1, 'bottom', {
      cssLeft: 0,
      cssTop: halfH,
      width: w,
      height: h - halfH,
      totalHeight: h,
      defaultPreset: 'top'
    })
  ]
}

/** 计算指定分屏模式下各视口的 CSS 与 WebGL 裁剪矩形。 */
export function computeMultiViewportLayout(
  mode: ViewportLayoutMode,
  totalWidth: number,
  totalHeight: number
): readonly ViewportSlotRect[] {
  const w = Math.max(2, Math.round(totalWidth))
  const h = Math.max(2, Math.round(totalHeight))
  if (mode === 'single') {
    return [
      makeSlot(0, 'main', {
        cssLeft: 0,
        cssTop: 0,
        width: w,
        height: h,
        totalHeight: h,
        defaultPreset: 'free'
      })
    ]
  }
  if (mode === 'split_horizontal' || mode === 'split_vertical') {
    return computeSplitLayout(mode, w, h)
  }
  return computeQuadSlots(w, h)
}

/** 命中测试容器局部坐标对应的视口槽位索引。 */
export function hitTestViewportSlot(
  slots: readonly ViewportSlotRect[],
  cssX: number,
  cssY: number
): ViewportSlotRect | null {
  for (const slot of slots) {
    if (
      cssX >= slot.cssLeft &&
      cssX <= slot.cssLeft + slot.width &&
      cssY >= slot.cssTop &&
      cssY <= slot.cssTop + slot.height
    ) {
      return slot
    }
  }
  return null
}
