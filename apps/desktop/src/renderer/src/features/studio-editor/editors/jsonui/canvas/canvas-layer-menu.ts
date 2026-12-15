/** 画布右键重叠图层菜单辅助：固定每页 10 项分页与复用节点树预览卡的展示节点转换。 */
import type { JsonUiSceneNode } from '../../../../../../../shared/dto/studio-editor'
import type { TreeDisplayNode } from '../tree/tree-display'
import type { HitCandidate } from './math/canvas-hit-test'

export const LAYER_MENU_PAGE_SIZE = 10

export interface PaginatedHits {
  readonly page: number
  readonly totalPages: number
  readonly total: number
  readonly items: readonly HitCandidate[]
}

/** 将命中栈按每页最多 10 项切片，并将越界页码钳制到合法范围。 */
export function paginateLayerHits(
  hits: readonly HitCandidate[],
  requestedPage: number,
  pageSize = LAYER_MENU_PAGE_SIZE
): PaginatedHits {
  const safeSize = Math.max(1, pageSize)
  const total = hits.length
  const totalPages = Math.max(1, Math.ceil(total / safeSize))
  const page = Math.min(totalPages, Math.max(1, Math.trunc(requestedPage) || 1))
  const start = (page - 1) * safeSize
  return {
    page,
    totalPages,
    total,
    items: hits.slice(start, start + safeSize)
  }
}

/** 将命中节点转为节点树悬浮预览卡所需的 TreeDisplayNode，免去重复遍历树结构。 */
export function toPreviewDisplayNode(node: JsonUiSceneNode, editable: boolean): TreeDisplayNode {
  return {
    id: node.id,
    path: node.path,
    name: node.name,
    type: node.type,
    visible: node.visible,
    editable,
    inheritedFrom: node.inheritedFrom,
    children: []
  }
}
