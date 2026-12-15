/** 画布几何辅助：拖拽预览框、锚点连线与视口自适应缩放计算。 */
import type {
  JsonUiAnchor,
  JsonUiSceneNode
} from '../../../../../../../../shared/dto/studio-editor'

export interface DragDelta {
  readonly dx: number
  readonly dy: number
  readonly dw: number
  readonly dh: number
}

const ANCHOR_MAP: Readonly<Record<JsonUiAnchor, readonly [number, number]>> = {
  top_left: [0, 0],
  top_middle: [0.5, 0],
  top_right: [1, 0],
  left_middle: [0, 0.5],
  center: [0.5, 0.5],
  right_middle: [1, 0.5],
  bottom_left: [0, 1],
  bottom_middle: [0.5, 1],
  bottom_right: [1, 1]
}

export function previewNodeRect(
  node: JsonUiSceneNode,
  dp: DragDelta | null
): readonly [number, number, number, number] {
  return [
    node.rect[0] + (dp?.dx ?? 0),
    node.rect[1] + (dp?.dy ?? 0),
    Math.max(4, node.rect[2] + (dp?.dw ?? 0)),
    Math.max(4, node.rect[3] + (dp?.dh ?? 0))
  ]
}

export function computeAnchorLine(opts: {
  readonly sel: JsonUiSceneNode
  readonly parent: JsonUiSceneNode
  readonly dp: DragDelta | null
  readonly zoom: number
}): { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number } {
  const { sel, parent, dp, zoom } = opts
  const [afX, afY] = ANCHOR_MAP[sel.anchorFrom]
  const [atX, atY] = ANCHOR_MAP[sel.anchorTo]
  const [sx, sy, sw, sh] = previewNodeRect(sel, dp)
  return {
    x1: (parent.rect[0] + parent.rect[2] * afX) * zoom,
    y1: (parent.rect[1] + parent.rect[3] * afY) * zoom,
    x2: (sx + sw * atX) * zoom,
    y2: (sy + sh * atY) * zoom
  }
}

export function computeFitZoom(
  stage: readonly [number, number],
  scene: readonly [number, number]
): number {
  if (scene[0] <= 0 || scene[1] <= 0) return 1
  const availW = Math.max(120, stage[0] - 64)
  const availH = Math.max(100, stage[1] - 96)
  const raw = Math.min(availW / scene[0], availH / scene[1])
  return Math.max(0.25, Math.min(12, Number(raw.toFixed(3))))
}
