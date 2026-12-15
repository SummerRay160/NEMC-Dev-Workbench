/** 摄影表画布指针拖拽、滚轮视口、快捷键与剪贴板动作控制器。 */
import { shiftKeyframesTime, snapTimeToFps } from '@workbench/mc-model-anim-engine'
import type { ComputedRef, Ref } from 'vue'
import { canvasXToTime, DOPE_RULER_HEIGHT, type DopeSheetMarquee } from './dope-sheet-draw'
import {
  buildDopeEditActions,
  buildDopeTimeActions,
  commitDopeClip,
  resolveDopeSnappedTime,
  type DopeEditBridge
} from './dope-sheet-edit-actions'
import {
  computeNextWheelView,
  hitDopeSheetKeyframe,
  hitLoopRangeHandle,
  resolveMarqueeSelection,
  type DopeKeyframeHit
} from './dope-sheet-pointer'
import type { DopeSheetRow } from '../timeline-ops'

type DopeDragMode = 'none' | 'scrub' | 'move' | 'marquee' | 'pan' | 'loop-start' | 'loop-end'

export interface DopeControllerState extends DopeEditBridge {
  readonly canvasRef: Ref<HTMLCanvasElement | null>
  readonly canvasSize: Ref<{ readonly width: number; readonly height: number }>
  readonly scrollTop: Ref<number>
  readonly dragDeltaTime: Ref<number>
  readonly marquee: Ref<DopeSheetMarquee | null>
  readonly ctxMenu: Ref<{ show: boolean; x: number; y: number }>
  readonly rows: ComputedRef<readonly DopeSheetRow[]>
  readonly getProps: () => ReturnType<DopeEditBridge['getProps']> & {
    readonly tMin: number
    readonly tMax: number
  }
  readonly emitViewWindow: (lo: number, hi: number) => void
  readonly emitAudition: (t: number) => void
  readonly syncTreeScroll: (top: number) => void
}

interface PointerSession {
  dragMode: DopeDragMode
  dragStartX: number
  panStartView: readonly [number, number]
}

function xToTime(st: DopeControllerState, x: number): number {
  const p = st.getProps()
  return canvasXToTime({ x, tMin: p.tMin, tMax: p.tMax, width: st.canvasSize.value.width })
}

function applyHitSelection(st: DopeControllerState, hit: DopeKeyframeHit, shift: boolean): void {
  let activeId: string | null = hit.id
  if (shift) {
    const next = new Set(st.selectedIds.value)
    const allSelected = hit.ids.every((id) => next.has(id))
    for (const id of hit.ids)
      if (allSelected) next.delete(id)
      else next.add(id)
    st.selectedIds.value = next
    if (allSelected) {
      const curKfId = st.getProps().selectedKfId ?? null
      activeId = curKfId && next.has(curKfId) ? curKfId : ([...next][0] ?? null)
    }
  } else if (!hit.ids.every((id) => st.selectedIds.value.has(id))) {
    st.selectedIds.value = new Set(hit.ids)
  }
  if (hit.row.kind !== 'summary') st.emitSelectBone(hit.row.boneName)
  if (hit.row.kind === 'channel') st.emitSelectChannel(hit.row.channel)
  st.emitSelectKfId(activeId)
}

function updateLoopBound(
  st: DopeControllerState,
  opts: {
    readonly mode: 'loop-start' | 'loop-end'
    readonly rawT: number
    readonly altKey: boolean
  }
): void {
  const { timeline } = st.getProps()
  const cur = timeline.loopRange
  if (!cur) return
  const minStep = 1 / st.effectiveFps.value
  const tVal = Math.min(st.clipDuration.value, resolveDopeSnappedTime(st, opts.rawT, opts.altKey))
  const nextRange =
    opts.mode === 'loop-start'
      ? { ...cur, start: Math.max(0, Math.min(cur.end - minStep, tVal)) }
      : { ...cur, end: Math.max(cur.start + minStep, Math.min(st.clipDuration.value, tVal)) }
  st.emitUpdateTimeline({ ...timeline, loopRange: nextRange })
}

function startLeftDrag(
  st: DopeControllerState,
  sess: PointerSession,
  pos: { readonly x: number; readonly y: number; readonly e: PointerEvent }
): void {
  const p = st.getProps()
  const loopHit = hitLoopRangeHandle({
    x: pos.x,
    y: pos.y,
    tMin: p.tMin,
    tMax: p.tMax,
    width: st.canvasSize.value.width,
    loopRange: p.timeline.loopRange
  })
  if (loopHit) {
    sess.dragMode = loopHit
    return
  }
  if (pos.y <= DOPE_RULER_HEIGHT) {
    sess.dragMode = 'scrub'
    const nextTime = resolveDopeSnappedTime(st, xToTime(st, pos.x), pos.e.altKey)
    st.emitUpdateTimeline({ ...p.timeline, currentTime: nextTime })
    st.emitAudition(nextTime)
    return
  }
  const hit = hitDopeSheetKeyframe({
    x: pos.x,
    y: pos.y,
    scrollTop: st.scrollTop.value,
    tMin: p.tMin,
    tMax: p.tMax,
    width: st.canvasSize.value.width,
    rows: st.rows.value,
    clip: p.clip
  })
  if (hit) {
    sess.dragMode = 'move'
    st.dragDeltaTime.value = 0
    applyHitSelection(st, hit, pos.e.shiftKey)
    return
  }
  sess.dragMode = 'marquee'
  st.marquee.value = { x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y }
}

function stepPointerMove(
  st: DopeControllerState,
  sess: PointerSession,
  pos: { readonly x: number; readonly y: number; readonly e: PointerEvent }
): void {
  const p = st.getProps()
  if (sess.dragMode === 'pan') {
    const span = Math.max(0.1, sess.panStartView[1] - sess.panStartView[0])
    const dt = ((sess.dragStartX - pos.x) / Math.max(1, st.canvasSize.value.width)) * span
    const nextMin = Math.max(
      0,
      Math.min(Math.max(0, st.clipDuration.value - span), sess.panStartView[0] + dt)
    )
    st.emitViewWindow(nextMin, nextMin + span)
  } else if (sess.dragMode === 'loop-start' || sess.dragMode === 'loop-end') {
    updateLoopBound(st, { mode: sess.dragMode, rawT: xToTime(st, pos.x), altKey: pos.e.altKey })
  } else if (sess.dragMode === 'scrub') {
    const nextTime = resolveDopeSnappedTime(st, xToTime(st, pos.x), pos.e.altKey)
    st.emitUpdateTimeline({ ...p.timeline, currentTime: nextTime })
    st.emitAudition(nextTime)
  } else if (sess.dragMode === 'move') {
    const rawDelta = xToTime(st, pos.x) - xToTime(st, sess.dragStartX)
    st.dragDeltaTime.value =
      p.snapEnabled && !pos.e.altKey
        ? snapTimeToFps(rawDelta, st.effectiveFps.value)
        : Number(rawDelta.toFixed(4))
  } else if (sess.dragMode === 'marquee' && st.marquee.value) {
    st.marquee.value = { ...st.marquee.value, x1: pos.x, y1: pos.y }
  }
}

function releaseDopeCapture(st: DopeControllerState, pointerId: number): void {
  try {
    st.canvasRef.value?.releasePointerCapture?.(pointerId)
  } catch {
    // 忽略释放异常
  }
}

function finishPointerUp(st: DopeControllerState, sess: PointerSession, e: PointerEvent): void {
  releaseDopeCapture(st, e.pointerId)
  const p = st.getProps()
  if (sess.dragMode === 'move' && p.clip && Math.abs(st.dragDeltaTime.value) > 1e-6) {
    commitDopeClip(
      st,
      shiftKeyframesTime(p.clip, {
        keyframeIds: st.selectedIds.value,
        deltaTime: st.dragDeltaTime.value,
        snapFps: p.snapEnabled && !e.altKey ? st.effectiveFps.value : undefined
      })
    )
  } else if (sess.dragMode === 'marquee' && st.marquee.value) {
    const hits = resolveMarqueeSelection({
      box: st.marquee.value,
      scrollTop: st.scrollTop.value,
      tMin: p.tMin,
      tMax: p.tMax,
      width: st.canvasSize.value.width,
      rows: st.rows.value,
      clip: p.clip
    })
    st.selectedIds.value = hits
    st.emitSelectKfId([...hits][0] ?? null)
  }
  st.dragDeltaTime.value = 0
  st.marquee.value = null
  sess.dragMode = 'none'
}

function handleWheelAction(st: DopeControllerState, e: WheelEvent): void {
  const rect = st.canvasRef.value?.getBoundingClientRect()
  const p = st.getProps()
  const res = computeNextWheelView({
    deltaX: e.deltaX,
    deltaY: e.deltaY,
    ctrlKey: e.ctrlKey || e.metaKey,
    shiftKey: e.shiftKey,
    cursorX: rect ? e.clientX - rect.left : st.canvasSize.value.width * 0.5,
    canvasWidth: st.canvasSize.value.width,
    maxTime: Math.max(st.clipDuration.value, p.tMax),
    tMin: p.tMin,
    tMax: p.tMax,
    scrollTop: st.scrollTop.value,
    rowCount: st.rows.value.length,
    canvasHeight: st.canvasSize.value.height
  })
  if (res.view) {
    e.preventDefault()
    st.emitViewWindow(res.view[0], res.view[1])
  } else if (res.scrollTop !== undefined) {
    e.preventDefault()
    st.scrollTop.value = res.scrollTop
    st.syncTreeScroll(res.scrollTop)
  }
}

function createPointerController(st: DopeControllerState) {
  const sess: PointerSession = { dragMode: 'none', dragStartX: 0, panStartView: [0, 2] }
  return {
    onPointerDown: (e: PointerEvent): void => {
      const el = st.canvasRef.value
      if (!el) return
      st.ctxMenu.value.show = false
      try {
        el.setPointerCapture?.(e.pointerId)
      } catch {
        // 合成指针忽略捕获异常
      }
      const rect = el.getBoundingClientRect()
      const [x, y] = [e.clientX - rect.left, e.clientY - rect.top]
      sess.dragStartX = x
      if (e.button === 1) {
        e.preventDefault()
        sess.dragMode = 'pan'
        sess.panStartView = [st.getProps().tMin, st.getProps().tMax]
      } else if (e.button === 0) startLeftDrag(st, sess, { x, y, e })
    },
    onPointerMove: (e: PointerEvent): void => {
      if (sess.dragMode === 'none' || !st.canvasRef.value) return
      const rect = st.canvasRef.value.getBoundingClientRect()
      stepPointerMove(st, sess, { x: e.clientX - rect.left, y: e.clientY - rect.top, e })
    },
    onPointerUp: (e: PointerEvent) => finishPointerUp(st, sess, e),
    onPointerCancel: (e: PointerEvent): void => {
      releaseDopeCapture(st, e.pointerId)
      st.dragDeltaTime.value = 0
      st.marquee.value = null
      sess.dragMode = 'none'
    },
    onWheel: (e: WheelEvent) => handleWheelAction(st, e),
    onContextMenu: (e: MouseEvent): void => {
      const rect = st.canvasRef.value?.getBoundingClientRect()
      if (!rect) return
      const p = st.getProps()
      const hit = hitDopeSheetKeyframe({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        scrollTop: st.scrollTop.value,
        tMin: p.tMin,
        tMax: p.tMax,
        width: st.canvasSize.value.width,
        rows: st.rows.value,
        clip: p.clip
      })
      if (hit && !hit.ids.every((id) => st.selectedIds.value.has(id)))
        applyHitSelection(st, hit, false)
      st.ctxMenu.value = { show: true, x: e.clientX, y: e.clientY }
    }
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return Boolean(
    el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)
  )
}

function dispatchKeyAction(e: KeyboardEvent, handlers: Readonly<Record<string, () => void>>): void {
  const key = e.key.toLowerCase()
  const mod = e.ctrlKey || e.metaKey
  const lookup = mod
    ? `mod:${key}`
    : e.code === 'Space'
      ? 'Space'
      : e.key === 'Delete' || e.key === 'Backspace'
        ? 'Delete'
        : key
  const fn = handlers[lookup]
  if (!fn || (e.altKey && !mod)) return
  e.preventDefault()
  e.stopPropagation()
  fn()
}

/** 创建摄影表交互控制器，解耦画布模板与事件/剪贴板/指针状态机。 */
export function createDopeSheetController(st: DopeControllerState) {
  const edits = buildDopeEditActions(st)
  const timeOps = buildDopeTimeActions(st)
  const pointer = createPointerController(st)
  const stepFrame = (sign: -1 | 1): void => {
    const p = st.getProps()
    const baseTime = p.playbackTimeRef?.value ?? p.timeline.currentTime
    const next = Math.max(
      0,
      Math.min(st.clipDuration.value, baseTime + (1 / st.effectiveFps.value) * sign)
    )
    st.emitUpdateTimeline({ ...p.timeline, currentTime: Number(next.toFixed(4)) })
  }
  const keyMap: Readonly<Record<string, () => void>> = {
    'mod:c': edits.copy,
    'mod:v': edits.paste,
    'mod:d': edits.duplicate,
    Space: () => {
      const { timeline } = st.getProps()
      st.emitUpdateTimeline({ ...timeline, playing: !timeline.playing })
    },
    arrowleft: () => stepFrame(-1),
    ',': () => stepFrame(-1),
    arrowright: () => stepFrame(1),
    '.': () => stepFrame(1),
    Delete: edits.remove,
    i: () => edits.insertPose()
  }
  return {
    ...edits,
    ...timeOps,
    ...pointer,
    onKeyDown: (e: KeyboardEvent): void => {
      if (!isEditableTarget(e.target)) dispatchKeyAction(e, keyMap)
    }
  }
}
