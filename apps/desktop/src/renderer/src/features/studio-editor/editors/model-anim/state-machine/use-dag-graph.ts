/** 状态机 DAG 画布节点拖拽、自动布局同步与状态/跳转草稿编辑绑定。 */
import { computed, ref, watch, type Ref } from 'vue'
import type { AnimationController } from '@workbench/mc-model-anim-engine'
import * as dagLayout from './controller-dag-layout'
import * as dagCrud from './controller-crud'
import type { DagPoint } from './controller-dag-layout'
import type { ControllerInspectorDraft } from './controller-crud'

interface DagDragState {
  readonly name: string
  readonly sx: number
  readonly sy: number
  readonly ox: number
  readonly oy: number
  moved: boolean
}

/** 创建状态节点指针拖拽控制器，区分点击编辑与位置拖拽。 */
export function createDagNodeDrag(
  nodePositions: Ref<Record<string, DagPoint>>,
  onClickState: (name: string) => void
) {
  const drag = ref<DagDragState | null>(null)
  return {
    start(name: string, ev: PointerEvent): void {
      const pos = nodePositions.value[name]
      if (!pos) return
      try {
        ;(ev.currentTarget as HTMLElement | null)?.setPointerCapture?.(ev.pointerId)
      } catch {
        // 合成或已失效指针忽略捕获异常
      }
      drag.value = { name, sx: ev.clientX, sy: ev.clientY, ox: pos.x, oy: pos.y, moved: false }
    },
    move(ev: PointerEvent): void {
      const ds = drag.value
      if (!ds) return
      const dx = ev.clientX - ds.sx
      const dy = ev.clientY - ds.sy
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) ds.moved = true
      nodePositions.value = {
        ...nodePositions.value,
        [ds.name]: { x: Math.max(8, ds.ox + dx), y: Math.max(12, ds.oy + dy) }
      }
    },
    end(name: string): void {
      const ds = drag.value
      drag.value = null
      if (ds && !ds.moved) onClickState(name)
    }
  }
}

/** 封装状态机 DAG 画布布局、节点拖拽与状态/跳转编辑草稿逻辑。 */
export function useDagGraphBindings(opts: {
  readonly controllers: () => readonly AnimationController[]
  readonly activeId: () => string | null
  readonly onUpdateControllers: (next: readonly AnimationController[]) => void
  readonly onSelectController: (id: string | null) => void
}) {
  const nodePositions = ref<Record<string, DagPoint>>({})
  const draft = ref<ControllerInspectorDraft | null>(null)
  const activeCtrl = computed(
    () => opts.controllers().find((c) => c.id === opts.activeId()) ?? opts.controllers()[0] ?? null
  )
  watch(
    activeCtrl,
    (ctrl) => {
      nodePositions.value = ctrl ? dagLayout.computeAutoDagLayout(ctrl, nodePositions.value) : {}
      draft.value = null
    },
    { immediate: true }
  )
  const editTarget = (target: Parameters<typeof dagCrud.buildInspectorDraft>[1]) => {
    if (activeCtrl.value) draft.value = dagCrud.buildInspectorDraft(activeCtrl.value, target)
  }
  const commitDraft = (del: boolean) => {
    const ctrl = activeCtrl.value
    if (!ctrl || !draft.value) return
    const next = (del ? dagCrud.deleteControllerDraft : dagCrud.applyControllerDraft)(
      ctrl,
      draft.value
    )
    opts.onUpdateControllers(opts.controllers().map((c) => (c.id === next.id ? next : c)))
    draft.value = null
  }
  const handleCreate = () => {
    const c = dagCrud.createStarterController(opts.controllers().length + 1)
    opts.onUpdateControllers([...opts.controllers(), c])
    opts.onSelectController(c.id)
  }
  return {
    nodePositions,
    draft,
    activeCtrl,
    stateNames: computed(() => (activeCtrl.value ? Object.keys(activeCtrl.value.states) : [])),
    edges: computed(() =>
      activeCtrl.value
        ? dagLayout.buildControllerDagEdges(activeCtrl.value, nodePositions.value)
        : []
    ),
    bounds: computed(() => dagLayout.computeDagCanvasBounds(nodePositions.value)),
    editTarget,
    commitDraft,
    handleCreate,
    nodeDrag: createDagNodeDrag(nodePositions, (name) => editTarget({ kind: 'state', name })),
    nodeStyle: (n: string) => ({
      left: `${nodePositions.value[n]?.x ?? 16}px`,
      top: `${nodePositions.value[n]?.y ?? 16}px`,
      width: `${dagLayout.DAG_NODE_WIDTH}px`,
      height: `${dagLayout.DAG_NODE_HEIGHT}px`
    })
  }
}
