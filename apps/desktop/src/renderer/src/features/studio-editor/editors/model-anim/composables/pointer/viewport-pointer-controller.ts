/** 视口指针交互控制器：指针捕获、事件合并、多模式状态机调度与生命周期绑定。 */
import { hitTestViewportSlot } from '../../viewport'
import {
  applyOverlayOrGizmoStep,
  finishPointerSession,
  localCoordsOf,
  resolveClickSelection,
  resolvePointerDragMode,
  type DragSessionState,
  type MarqueeOverlayBox,
  type PointerSessionHost
} from './pointer-session-ops'

export type { MarqueeOverlayBox }
export type PointerControllerHost = PointerSessionHost
export { resolveClickSelection, resolvePointerDragMode }

const IDLE_SESSION_FIELDS = {
  mode: 'idle' as const,
  activeSlot: null,
  containerRect: null,
  capturedEl: null,
  pointerId: null,
  pendingDrag: null,
  controlsActive: false
}

function setCaptureState(el: HTMLElement | null, pointerId: number | null, capture: boolean): void {
  if (!el || pointerId === null) return
  try {
    if (capture) el.setPointerCapture(pointerId)
    else el.releasePointerCapture(pointerId)
  } catch {
    // 合成事件或已释放指针忽略捕获异常
  }
}

function consumePendingMove(host: PointerSessionHost, s: DragSessionState, apply: boolean): void {
  const pending = s.pendingMove
  s.pendingMove = null
  if (!pending) return
  if (pending.rafId) globalThis.cancelAnimationFrame?.(pending.rafId)
  if (apply && s.mode !== 'idle') handleMoveStep(host, s, pending)
}

function clearWheelTimer(s: DragSessionState): void {
  if (s.wheelTimer === null) return
  clearTimeout(s.wheelTimer)
  s.wheelTimer = null
}

function handleMoveStep(
  host: PointerSessionHost,
  s: DragSessionState,
  input: { readonly e: PointerEvent; readonly coords: { readonly x: number; readonly y: number } }
): void {
  if (!s.activeSlot) return
  const dx = input.coords.x - s.last.x
  const dy = input.coords.y - s.last.y
  if (dx === 0 && dy === 0) return
  s.last = input.coords
  const ctrl = host.getControls(s.activeSlot.index)
  if (s.mode === 'orbit') ctrl.orbitDelta(-dx * 0.008, -dy * 0.008)
  else if (s.mode === 'pan') ctrl.panDelta(dx, dy, s.activeSlot.height)
  else return applyOverlayOrGizmoStep(host, s, input.e)
  host.onRequestRender?.()
}

function resetDragSession(host: PointerSessionHost, s: DragSessionState): void {
  consumePendingMove(host, s, false)
  setCaptureState(s.capturedEl, s.pointerId, false)
  const wasActive = s.controlsActive
  Object.assign(s, IDLE_SESSION_FIELDS)
  s.onMarqueeCb?.(null)
  if (wasActive) host.onControlsActiveChange?.(false)
  host.onRequestRender?.()
}

function commitCameraIfMoved(host: PointerSessionHost, s: DragSessionState): void {
  if (!s.activeSlot) return
  const isCam = s.mode === 'orbit' || s.mode === 'pan'
  if (isCam && (s.last.x !== s.start.x || s.last.y !== s.start.y))
    host.onCameraCommit?.(s.activeSlot.index)
}

function cancelDragSession(host: PointerSessionHost, s: DragSessionState): boolean {
  if (s.mode === 'idle') return false
  consumePendingMove(host, s, false)
  if (s.mode === 'gizmo') {
    host.getGizmo().endDrag()
    host.onCancelDrag?.()
  } else if (s.mode === 'overlay') {
    host.getOverlayHook?.()?.cancelDrag()
  } else {
    commitCameraIfMoved(host, s)
  }
  resetDragSession(host, s)
  return true
}

function beginPointerSession(
  host: PointerSessionHost,
  s: DragSessionState,
  ctx: { readonly e: PointerEvent; readonly el: HTMLElement }
): void {
  const { e, el } = ctx
  const rect = host.getContainer()?.getBoundingClientRect() ?? null
  const coords = localCoordsOf(host, e, rect)
  const slot = hitTestViewportSlot(host.getSlots(), coords.x, coords.y)
  if (!slot) return
  host.onActiveSlotChange?.(slot.index)
  const nextMode = resolvePointerDragMode(host, { slot, coords, e })
  if (nextMode === 'idle') return
  setCaptureState(el, e.pointerId, true)
  Object.assign(s, {
    containerRect: rect,
    activeSlot: slot,
    capturedEl: el,
    pointerId: e.pointerId,
    start: coords,
    last: coords,
    mode: nextMode,
    pendingDrag: null,
    controlsActive: nextMode === 'gizmo' || nextMode === 'overlay'
  })
  if (s.controlsActive) host.onControlsActiveChange?.(true)
  host.onRequestRender?.()
}

function handleWheelZoom(host: PointerSessionHost, s: DragSessionState, e: WheelEvent): void {
  e.preventDefault()
  const coords = localCoordsOf(host, e)
  const slot = hitTestViewportSlot(host.getSlots(), coords.x, coords.y) ?? host.getSlots()[0]
  if (!slot) return
  host.onActiveSlotChange?.(slot.index)
  host.getControls(slot.index).zoomDelta(e.deltaY > 0 ? 1.1 : 0.9)
  host.onRequestRender?.()
  clearWheelTimer(s)
  s.wheelTimer = setTimeout(() => {
    s.wheelTimer = null
    host.onCameraCommit?.(slot.index)
  }, 120)
}

function bindViewportListeners(
  el: HTMLElement,
  host: PointerSessionHost,
  s: DragSessionState
): () => void {
  const onDown = (e: PointerEvent): void => beginPointerSession(host, s, { e, el })
  const onCancel = (): boolean => cancelDragSession(host, s)
  const onWheel = (e: WheelEvent): void => handleWheelZoom(host, s, e)
  const onMove = (e: PointerEvent): void => {
    if (s.mode === 'idle') return
    const coords = localCoordsOf(host, e, s.containerRect)
    if (typeof requestAnimationFrame !== 'function') {
      handleMoveStep(host, s, { e, coords })
      return
    }
    const rafId =
      s.pendingMove?.rafId || requestAnimationFrame(() => consumePendingMove(host, s, true))
    s.pendingMove = { e, coords, rafId }
  }
  const onUp = (e: PointerEvent): void => {
    if (s.mode === 'idle') return
    consumePendingMove(host, s, true)
    finishPointerSession(host, s, e)
    commitCameraIfMoved(host, s)
    resetDragSession(host, s)
  }
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointercancel', onCancel)
  el.addEventListener('wheel', onWheel, { passive: false })
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  return () => {
    clearWheelTimer(s)
    cancelDragSession(host, s)
    el.removeEventListener('pointerdown', onDown)
    el.removeEventListener('pointercancel', onCancel)
    el.removeEventListener('wheel', onWheel)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
  }
}

export function createViewportPointerController(host: PointerSessionHost) {
  const s: DragSessionState = {
    ...IDLE_SESSION_FIELDS,
    start: { x: 0, y: 0 },
    last: { x: 0, y: 0 },
    lastClick: { x: -999, y: -999 },
    pendingMove: null,
    wheelTimer: null,
    onMarqueeCb: null
  }
  return {
    cancelDrag: (): boolean => cancelDragSession(host, s),
    clearPendingCamera: (): void => clearWheelTimer(s),
    bind(el: HTMLElement, onMarquee: (box: MarqueeOverlayBox | null) => void): () => void {
      s.onMarqueeCb = onMarquee
      return bindViewportListeners(el, host, s)
    }
  }
}
