/** 画布指针交互组合式函数：节流悬停命中、拖拽移动/缩放预览提交与控件拖放投放。 */
import { onBeforeUnmount, ref, type Ref } from 'vue'
import type {
  JsonUiControlKind,
  JsonUiMutationInput,
  JsonUiSceneNode,
  JsonUiSceneView
} from '../../../../../../../shared/dto/studio-editor'
import type { TextureProvider } from '../rendering'
import type { DragDelta } from './math/canvas-geometry'
import {
  collectHitStack,
  hitTestNextUnderCursor,
  hitTestSceneNode,
  type HitCandidate,
  type HitTestOptions
} from './math/canvas-hit-test'
import { CONTROL_DRAG_MIME } from '../jsonui-shortcuts'

export interface CanvasLayerMenuState {
  readonly x: number
  readonly y: number
  readonly hits: readonly HitCandidate[]
}

export interface CanvasInteractionInput {
  readonly overlayRef: Ref<HTMLDivElement | null>
  readonly getScene: () => JsonUiSceneView | null
  readonly getZoom: () => number
  readonly getSelectedPath: () => string | null
  readonly getHoveredPath: () => string | null
  readonly getEditablePaths: () => ReadonlySet<string>
  readonly getTextures?: () => TextureProvider | undefined
  readonly resolveTargetPath: (scenePath: string) => string
  readonly getDropTargetPath: () => string
  readonly onSelect: (path: string | null) => void
  readonly onHover: (path: string | null) => void
  readonly onMutate: (mutation: JsonUiMutationInput) => void
}

function toLogicalPoint(
  overlay: HTMLDivElement | null,
  zoom: number,
  e: MouseEvent
): readonly [number, number] {
  const b = overlay?.getBoundingClientRect()
  if (!b) return [0, 0]
  return [Math.round((e.clientX - b.left) / zoom), Math.round((e.clientY - b.top) / zoom)]
}

function commitDragMutation(
  op: {
    readonly kind: 'move' | 'resize'
    readonly node: JsonUiSceneNode
    readonly targetPath: string
    readonly dp: DragDelta
  },
  onMutate: (mutation: JsonUiMutationInput) => void
): void {
  const { kind, node, targetPath, dp } = op
  if (kind === 'move' && (Math.abs(dp.dx) >= 1 || Math.abs(dp.dy) >= 1)) {
    onMutate({
      kind: 'setProps',
      targetPath,
      patch: { offset: [Math.round(node.offset[0] + dp.dx), Math.round(node.offset[1] + dp.dy)] }
    })
  } else if (kind === 'resize' && (Math.abs(dp.dw) >= 1 || Math.abs(dp.dh) >= 1)) {
    onMutate({
      kind: 'setProps',
      targetPath,
      patch: {
        size: [
          Math.max(4, Math.round(node.rect[2] + dp.dw)),
          Math.max(4, Math.round(node.rect[3] + dp.dh))
        ]
      }
    })
  }
}

function createDragStarter(
  input: CanvasInteractionInput,
  dragPreview: Ref<DragDelta | null>,
  setCleanup: (fn: (() => void) | null) => void
) {
  return (kind: 'move' | 'resize', node: JsonUiSceneNode, e: MouseEvent): void => {
    if (!input.getEditablePaths().has(node.path)) return
    const [sx, sy] = toLogicalPoint(input.overlayRef.value, input.getZoom(), e)
    const startX = e.clientX
    const startY = e.clientY
    let moved = false
    const onMove = (ev: MouseEvent): void => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return
      moved = true
      const [cx, cy] = toLogicalPoint(input.overlayRef.value, input.getZoom(), ev)
      const dx = cx - sx
      const dy = cy - sy
      dragPreview.value =
        kind === 'move' ? { dx, dy, dw: 0, dh: 0 } : { dx: 0, dy: 0, dw: dx, dh: dy }
    }
    const detach = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      setCleanup(null)
    }
    const onUp = (): void => {
      detach()
      const dp = dragPreview.value
      dragPreview.value = null
      if (moved && dp) {
        commitDragMutation(
          { kind, node, targetPath: input.resolveTargetPath(node.path), dp },
          input.onMutate
        )
      }
    }
    setCleanup(() => {
      detach()
      dragPreview.value = null
    })
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
}

function createDropHandlers(input: CanvasInteractionInput, isControlDragOver: Ref<boolean>) {
  return {
    onControlDragOver(e: DragEvent): void {
      if (!input.getDropTargetPath() || !e.dataTransfer?.types.includes(CONTROL_DRAG_MIME)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      isControlDragOver.value = true
    },
    onControlDragLeave(e: DragEvent): void {
      const cur = e.currentTarget as HTMLElement | null
      if (cur && e.relatedTarget instanceof Node && cur.contains(e.relatedTarget)) return
      isControlDragOver.value = false
    },
    onControlDrop(e: DragEvent): void {
      isControlDragOver.value = false
      const raw = e.dataTransfer?.getData(CONTROL_DRAG_MIME)
      const target = input.getDropTargetPath()
      if (!raw || !target) return
      e.preventDefault()
      input.onMutate({ kind: 'add', parentPath: target, controlType: raw as JsonUiControlKind })
    }
  }
}

function buildHitOptions(input: CanvasInteractionInput): HitTestOptions {
  const scene = input.getScene()
  return {
    focusedPath: input.getSelectedPath(),
    editablePaths: input.getEditablePaths(),
    drawOps: scene?.drawOps,
    labels: scene?.labels,
    textures: input.getTextures?.(),
    zoom: input.getZoom()
  }
}

function createClickHandlers(
  input: CanvasInteractionInput,
  startDrag: (kind: 'move' | 'resize', node: JsonUiSceneNode, e: MouseEvent) => void,
  layerMenu: Ref<CanvasLayerMenuState | null>
) {
  return {
    onMouseDown(e: MouseEvent): void {
      if (e.button !== 0) return
      layerMenu.value = null
      const pt = toLogicalPoint(input.overlayRef.value, input.getZoom(), e)
      const hit = hitTestSceneNode(input.getScene()?.nodes ?? [], pt, buildHitOptions(input))
      if (!hit) {
        input.onSelect(null)
        return
      }
      input.onSelect(hit.path)
      if (hit.type !== 'screen' && input.getEditablePaths().has(hit.path)) {
        startDrag('move', hit, e)
      }
    },
    onDoubleClick(e: MouseEvent): void {
      layerMenu.value = null
      const pt = toLogicalPoint(input.overlayRef.value, input.getZoom(), e)
      const next = hitTestNextUnderCursor(input.getScene()?.nodes ?? [], pt, buildHitOptions(input))
      if (next) input.onSelect(next.path)
    },
    onContextMenu(e: MouseEvent): void {
      const pt = toLogicalPoint(input.overlayRef.value, input.getZoom(), e)
      const hits = collectHitStack(input.getScene()?.nodes ?? [], pt, buildHitOptions(input))
      if (hits.length === 0) {
        layerMenu.value = null
        return
      }
      layerMenu.value = { x: e.clientX, y: e.clientY, hits }
    }
  }
}

export function useCanvasInteractions(input: CanvasInteractionInput) {
  const dragPreview = ref<DragDelta | null>(null)
  const isControlDragOver = ref(false)
  const layerMenu = ref<CanvasLayerMenuState | null>(null)
  let cleanupDrag: (() => void) | null = null
  const rawStartDrag = createDragStarter(input, dragPreview, (fn) => {
    cleanupDrag = fn
  })
  const startDrag = (kind: 'move' | 'resize', node: JsonUiSceneNode, e: MouseEvent): void => {
    cleanupDrag?.()
    rawStartDrag(kind, node, e)
  }
  let hoverRaf = 0
  let pendingHover: MouseEvent | null = null

  function flushHover(): void {
    hoverRaf = 0
    const ev = pendingHover
    pendingHover = null
    if (!ev || dragPreview.value || layerMenu.value) return
    const pt = toLogicalPoint(input.overlayRef.value, input.getZoom(), ev)
    const next =
      hitTestSceneNode(input.getScene()?.nodes ?? [], pt, buildHitOptions(input))?.path ?? null
    if (next !== input.getHoveredPath()) input.onHover(next)
  }

  onBeforeUnmount(() => {
    cleanupDrag?.()
    if (hoverRaf) cancelAnimationFrame(hoverRaf)
  })

  return {
    dragPreview,
    isControlDragOver,
    layerMenu,
    closeLayerMenu: () => {
      layerMenu.value = null
    },
    selectLayer: (path: string) => {
      layerMenu.value = null
      input.onSelect(path)
    },
    startDrag,
    ...createDropHandlers(input, isControlDragOver),
    ...createClickHandlers(input, startDrag, layerMenu),
    onMouseMove(e: MouseEvent): void {
      if (dragPreview.value || layerMenu.value) return
      pendingHover = e
      if (!hoverRaf) hoverRaf = requestAnimationFrame(flushHover)
    },
    onMouseLeave(): void {
      pendingHover = null
      if (hoverRaf) {
        cancelAnimationFrame(hoverRaf)
        hoverRaf = 0
      }
      if (input.getHoveredPath() !== null) input.onHover(null)
    }
  }
}
