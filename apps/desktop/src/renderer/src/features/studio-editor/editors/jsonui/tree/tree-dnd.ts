/** 节点树拖拽辅助：解析拖拽载荷、计算投放位置（前/中/后）与校验合法性（禁止拖动画布进子层级）。 */
import type { JsonUiControlKind } from '../../../../../../../shared/dto/studio-editor'
import { AGENT_NODE_DRAG_MIME, type AgentDragNodePayload } from '../../../agent/adapter'
import { CONTROL_DRAG_MIME } from '../jsonui-shortcuts'

export type NodeDropPosition = 'before' | 'inside' | 'after'

export interface DraggingTreeNode {
  readonly path: string
  readonly type: string
  readonly editable: boolean
}

export function isScreenNodeType(type: string): boolean {
  return type === 'screen' || type === 'base_screen'
}

export function canAcceptNodeDrop(
  targetEditable: boolean,
  targetPath: string,
  dragging: DraggingTreeNode | null
): boolean {
  if (!targetEditable || !dragging || !dragging.editable) return false
  if (isScreenNodeType(dragging.type)) return false
  if (dragging.path === targetPath) return false
  return !targetPath.startsWith(`${dragging.path}/`)
}

export function resolveRowDropPosition(e: DragEvent, parentPath: string): NodeDropPosition {
  const el = e.currentTarget as HTMLElement | null
  if (!el || parentPath === '/') return 'inside'
  const rect = el.getBoundingClientRect()
  const ratio = (e.clientY - rect.top) / Math.max(1, rect.height)
  if (ratio < 0.25) return 'before'
  if (ratio > 0.75) return 'after'
  return 'inside'
}

export function parseRowDropResult(opts: {
  readonly e: DragEvent
  readonly targetPath: string
  readonly targetEditable: boolean
  readonly parentPath: string
  readonly siblingIndex: number
  readonly pos: NodeDropPosition
}):
  | { readonly kind: 'add'; readonly parentPath: string; readonly controlType: JsonUiControlKind }
  | {
      readonly kind: 'move'
      readonly targetPath: string
      readonly newParentPath: string
      readonly index?: number
    }
  | null {
  const dt = opts.e.dataTransfer
  if (!opts.targetEditable || !dt) return null
  const controlKind = dt.getData(CONTROL_DRAG_MIME) as JsonUiControlKind | undefined
  if (controlKind) {
    const parentPath =
      controlKind === 'screen' || controlKind === 'base_screen' ? '/' : opts.targetPath
    return { kind: 'add', parentPath, controlType: controlKind }
  }
  const rawNode = dt.getData(AGENT_NODE_DRAG_MIME)
  if (!rawNode) return null
  try {
    const dragged = JSON.parse(rawNode) as AgentDragNodePayload
    if (!canAcceptNodeDrop(opts.targetEditable, opts.targetPath, dragged)) return null
    if (opts.pos === 'before') {
      return {
        kind: 'move',
        targetPath: dragged.path,
        newParentPath: opts.parentPath,
        index: opts.siblingIndex
      }
    }
    if (opts.pos === 'after') {
      return {
        kind: 'move',
        targetPath: dragged.path,
        newParentPath: opts.parentPath,
        index: opts.siblingIndex + 1
      }
    }
    return { kind: 'move', targetPath: dragged.path, newParentPath: opts.targetPath }
  } catch {
    return null
  }
}

/** 写入节点行拖拽载荷；返回可用于树内移动的节点元信息（画布/只读节点仅允许复制引用）。 */
export function writeNodeDragData(
  dt: DataTransfer,
  payload: AgentDragNodePayload
): DraggingTreeNode | null {
  dt.setData(AGENT_NODE_DRAG_MIME, JSON.stringify(payload))
  dt.setData('text/plain', `@${payload.path}`)
  const canMoveInTree = payload.editable && !isScreenNodeType(payload.type)
  dt.effectAllowed = canMoveInTree ? 'copyMove' : 'copy'
  return canMoveInTree
    ? { path: payload.path, type: payload.type, editable: payload.editable }
    : null
}
