/** MCDK 窗口样式与插件白名单覆盖项到 mcdev.json window_style 字段的纯映射。 */
import type { PluginWindowStyleOverride } from '@workbench/plugin-contract'
import type { McdkCorner, McdkWindowStyle } from './dto/mcdk'

const CORNER: Readonly<Record<McdkCorner, number>> = {
  topLeft: 1,
  topRight: 2,
  bottomLeft: 3,
  bottomRight: 4
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i

function parseHexColor(color: string | null | undefined): number[] | null | undefined {
  if (color === undefined) return undefined
  if (!color || !HEX_COLOR.test(color)) return null
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
}

function sizeTuple(
  size: { readonly width: number; readonly height: number } | null | undefined
): [number, number] | null | undefined {
  if (size === undefined) return undefined
  return size ? [size.width, size.height] : null
}

function posTuple(
  pos: { readonly x: number; readonly y: number } | null | undefined
): [number, number] | null | undefined {
  if (pos === undefined) return undefined
  return pos ? [pos.x, pos.y] : null
}

function cornerValue(corner: McdkCorner | null | undefined): number | null | undefined {
  if (corner === undefined) return undefined
  return corner ? CORNER[corner] : null
}

/** 将窗口样式配置或插件白名单覆盖项映射为 mcdev.json 的 window_style 字段。 */
export function windowStyleOf(
  w: McdkWindowStyle | PluginWindowStyleOverride
): Record<string, unknown> {
  const entries: readonly (readonly [string, unknown])[] = [
    ['always_on_top', w.alwaysOnTop],
    ['hide_title_bar', w.hideTitleBar],
    ['hide_taskbar_icon', w.hideTaskbarIcon],
    ['title_bar_color', parseHexColor(w.titleBarColor)],
    ['opacity', w.opacity],
    ['fixed_size', sizeTuple(w.size)],
    ['fixed_position', posTuple(w.position)],
    ['lock_corner', cornerValue(w.corner)]
  ]
  const out: Record<string, unknown> = {}
  for (const [key, value] of entries) {
    if (value !== undefined) out[key] = value
  }
  return out
}
