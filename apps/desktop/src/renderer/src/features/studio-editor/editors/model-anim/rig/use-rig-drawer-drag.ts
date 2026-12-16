/** 装配设置悬浮窗拖拽定位组合式函数：支持指针拖拽并将位置约束在工作区边界内。 */
import { computed, onBeforeUnmount, ref, type Ref } from 'vue'

interface FloatPos {
  readonly x: number
  readonly y: number
}

const EDGE_MARGIN = 8

function clampFloatPosition(el: HTMLElement, x: number, y: number): FloatPos {
  const parent = el.offsetParent as HTMLElement | null
  if (!parent) return { x: Math.max(EDGE_MARGIN, x), y: Math.max(EDGE_MARGIN, y) }
  const maxX = Math.max(EDGE_MARGIN, parent.clientWidth - el.offsetWidth - EDGE_MARGIN)
  const maxY = Math.max(EDGE_MARGIN, parent.clientHeight - el.offsetHeight - EDGE_MARGIN)
  return {
    x: Math.min(maxX, Math.max(EDGE_MARGIN, x)),
    y: Math.min(maxY, Math.max(EDGE_MARGIN, y))
  }
}

/** 创建悬浮装配抽屉的标题栏指针拖拽状态与样式绑定。 */
export function useRigDrawerDrag(drawerEl: Ref<HTMLElement | null>, floating: () => boolean) {
  const pos = ref<FloatPos | null>(null)
  const dragging = ref(false)
  let dragStart: {
    readonly clientX: number
    readonly clientY: number
    readonly originX: number
    readonly originY: number
  } | null = null

  const onMove = (ev: PointerEvent): void => {
    if (!dragStart || !drawerEl.value) return
    const nextX = dragStart.originX + (ev.clientX - dragStart.clientX)
    const nextY = dragStart.originY + (ev.clientY - dragStart.clientY)
    pos.value = clampFloatPosition(drawerEl.value, nextX, nextY)
  }

  const stopDrag = (): void => {
    dragging.value = false
    dragStart = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', stopDrag)
    window.removeEventListener('pointercancel', stopDrag)
  }

  const onHeaderPointerDown = (ev: PointerEvent): void => {
    if (!floating() || ev.button !== 0 || !drawerEl.value) return
    const target = ev.target as HTMLElement | null
    if (target?.closest('button, input, select, .n-button')) return
    const el = drawerEl.value
    const cur = pos.value ?? { x: el.offsetLeft, y: el.offsetTop }
    pos.value = clampFloatPosition(el, cur.x, cur.y)
    dragStart = {
      clientX: ev.clientX,
      clientY: ev.clientY,
      originX: pos.value.x,
      originY: pos.value.y
    }
    dragging.value = true
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', stopDrag)
    window.addEventListener('pointercancel', stopDrag)
  }

  onBeforeUnmount(stopDrag)

  const floatingStyle = computed(() => {
    if (!floating() || !pos.value) return undefined
    return { left: `${pos.value.x}px`, top: `${pos.value.y}px`, right: 'auto' }
  })

  return { dragging, floatingStyle, onHeaderPointerDown }
}
