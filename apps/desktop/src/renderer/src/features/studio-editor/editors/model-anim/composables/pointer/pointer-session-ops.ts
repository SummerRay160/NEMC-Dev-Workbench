/** 视口指针会话纯操作：拖拽模式判定、点击拾取、框选提交、Gizmo/叠加层步进与结束收尾。 */
import type { SceneDocument } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  pickNodesAtNdc,
  selectNodesInMarquee,
  selectWithClickThrough,
  type CustomTransformGizmo,
  type TransformDragResult
} from '../../gizmo'
import type { PerTab3DState } from '../../rendering/types'
import type { StudioOrbitControls, ViewportSlotRect } from '../../viewport'
import type { OverlayDragHook } from './pointer-overlay-hook'

export interface MarqueeOverlayBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface Point2D {
  readonly x: number
  readonly y: number
}

export type PointerDragMode = 'idle' | 'gizmo' | 'overlay' | 'marquee' | 'orbit' | 'pan'

export interface PointerSessionHost {
  readonly getContainer: () => HTMLElement | null
  readonly getSlots: () => readonly ViewportSlotRect[]
  readonly getControls: (index: number) => StudioOrbitControls
  readonly getSceneRoot: () => THREE.Object3D | null
  readonly getNodeObjects: () => ReadonlyMap<string, THREE.Object3D>
  readonly getGizmo: () => CustomTransformGizmo
  readonly getOverlayHook?: () => OverlayDragHook | null
  readonly getTabState: () => PerTab3DState
  readonly getDoc: () => SceneDocument | null
  readonly getPoseEpoch?: () => number
  readonly isBoxSelectActive?: () => boolean
  readonly onActiveSlotChange?: (slotIndex: number) => void
  readonly onSelectNodes: (ids: readonly string[], faceDir: string | null) => void
  readonly onPreviewDrag: (drag: TransformDragResult, symmetric: boolean) => void
  readonly onCommitDrag: (drag: TransformDragResult, symmetric: boolean) => void
  readonly onCancelDrag?: () => void
  readonly onRequestRender?: () => void
  readonly onControlsActiveChange?: (active: boolean) => void
  readonly onCameraCommit?: (slotIndex: number) => void
}

export interface DragSessionState {
  mode: PointerDragMode
  activeSlot: ViewportSlotRect | null
  containerRect: DOMRect | null
  capturedEl: HTMLElement | null
  pointerId: number | null
  start: Point2D
  last: Point2D
  lastClick: Point2D
  pendingDrag: TransformDragResult | null
  pendingMove: { readonly e: PointerEvent; readonly coords: Point2D; rafId: number } | null
  wheelTimer: ReturnType<typeof setTimeout> | null
  controlsActive: boolean
  onMarqueeCb: ((box: MarqueeOverlayBox | null) => void) | null
}

const DRAG_THRESHOLD_PX = 4

export function localCoordsOf(
  host: PointerSessionHost,
  e: Pick<MouseEvent, 'clientX' | 'clientY'>,
  cachedRect?: DOMRect | null
): Point2D {
  const rect = cachedRect ?? host.getContainer()?.getBoundingClientRect()
  return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) }
}

function slotNdc(
  slot: ViewportSlotRect,
  localX: number,
  localY: number
): { readonly ndcX: number; readonly ndcY: number } {
  return {
    ndcX: ((localX - slot.cssLeft) / Math.max(1, slot.width)) * 2 - 1,
    ndcY: -(((localY - slot.cssTop) / Math.max(1, slot.height)) * 2 - 1)
  }
}

function buildRayAtNdc(ndcX: number, ndcY: number, cam: THREE.Camera): THREE.Ray {
  const rc = new THREE.Raycaster()
  rc.camera = cam
  rc.setFromCamera(new THREE.Vector2(ndcX, ndcY), cam)
  if (cam instanceof THREE.OrthographicCamera) {
    rc.ray.origin.set(ndcX, ndcY, -1).unproject(cam)
    rc.far = cam.far - cam.near
  }
  return rc.ray
}

function isNodeLocked(doc: SceneDocument | null, id: string, obj?: THREE.Object3D | null): boolean {
  return Boolean(doc?.nodes[id]?.locked || obj?.userData?.locked)
}

function tryBeginGizmoDrag(
  host: PointerSessionHost,
  slot: ViewportSlotRect,
  coords: Point2D
): boolean {
  const st = host.getTabState()
  if (st.displayModeActive || st.selectedNodeIds.length === 0) return false
  const { ndcX, ndcY } = slotNdc(slot, coords.x, coords.y)
  const cam = host.getControls(slot.index).activeCamera
  const gizmo = host.getGizmo()
  const axis = gizmo.pickAxis(ndcX, ndcY, cam)
  return axis ? gizmo.beginDrag(axis, buildRayAtNdc(ndcX, ndcY, cam)) : false
}

function tryBeginOverlayDrag(
  host: PointerSessionHost,
  ctx: {
    readonly slot: ViewportSlotRect
    readonly coords: Point2D
    readonly e: Pick<PointerEvent, 'shiftKey' | 'ctrlKey' | 'altKey'>
  }
): boolean {
  const hook = host.getOverlayHook?.()
  if (!hook) return false
  const { ndcX, ndcY } = slotNdc(ctx.slot, ctx.coords.x, ctx.coords.y)
  const cam = host.getControls(ctx.slot.index).activeCamera
  return hook.beginDrag({
    ray: buildRayAtNdc(ndcX, ndcY, cam),
    slotIndex: ctx.slot.index,
    shiftKey: ctx.e.shiftKey,
    ctrlKey: ctx.e.ctrlKey,
    altKey: ctx.e.altKey
  })
}

function isPanPointerEvent(e: Pick<PointerEvent, 'button' | 'altKey'>): boolean {
  return e.button === 1 || e.button === 2 || (e.button === 0 && e.altKey)
}

function isMarqueeModifier(
  host: PointerSessionHost,
  e: Pick<PointerEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>
): boolean {
  return Boolean(e.shiftKey || e.ctrlKey || e.metaKey || host.isBoxSelectActive?.())
}

/** 判定视口指针按下的交互模式：Gizmo 优先，其次 3D 叠加层句柄，再其次框选与轨道旋转。 */
export function resolvePointerDragMode(
  host: PointerSessionHost,
  ctx: {
    readonly slot: ViewportSlotRect
    readonly coords: Point2D
    readonly e: Pick<PointerEvent, 'button' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>
  }
): PointerDragMode {
  const { slot, coords, e } = ctx
  if (e.button === 0) {
    if (tryBeginGizmoDrag(host, slot, coords)) return 'gizmo'
    if (tryBeginOverlayDrag(host, { slot, coords, e })) return 'overlay'
    if (isPanPointerEvent(e)) return 'pan'
    return isMarqueeModifier(host, e) ? 'marquee' : 'orbit'
  }
  return isPanPointerEvent(e) ? 'pan' : 'idle'
}

/** 计算点击节点后的选中集合，支持 Shift 反选切换与空白处取消选中。 */
export function resolveClickSelection(opts: {
  readonly curSelected: readonly string[]
  readonly pickedNodeId: string | null
  readonly pickedFaceDir: string | null
  readonly shiftKey: boolean
  readonly ctrlOrMeta: boolean
}): { readonly ids: readonly string[]; readonly faceDir: string | null } | null {
  if (!opts.pickedNodeId) {
    return opts.shiftKey || opts.ctrlOrMeta ? null : { ids: [], faceDir: null }
  }
  if (!opts.shiftKey) return { ids: [opts.pickedNodeId], faceDir: opts.pickedFaceDir }
  const exists = opts.curSelected.includes(opts.pickedNodeId)
  return {
    ids: exists
      ? opts.curSelected.filter((id) => id !== opts.pickedNodeId)
      : [...opts.curSelected, opts.pickedNodeId],
    faceDir: exists ? null : opts.pickedFaceDir
  }
}

/** 执行视口单点射线拾取并更新节点选中集合。 */
function performClickPick(
  host: PointerSessionHost,
  s: DragSessionState,
  e: Pick<PointerEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>
): void {
  const root = host.getSceneRoot()
  if (!root || !s.activeSlot) return
  const coords = s.last
  const { ndcX, ndcY } = slotNdc(s.activeSlot, coords.x, coords.y)
  const doc = host.getDoc()
  const cam = host.getControls(s.activeSlot.index).activeCamera
  const hits = pickNodesAtNdc(ndcX, ndcY, {
    camera: cam,
    root,
    poseEpoch: host.getPoseEpoch?.()
  }).filter((h) => !isNodeLocked(doc, h.nodeId, h.object))
  const curSel = host.getTabState().selectedNodeIds
  const sameSpot =
    Math.hypot(coords.x - s.lastClick.x, coords.y - s.lastClick.y) <= DRAG_THRESHOLD_PX
  s.lastClick = coords
  const picked = selectWithClickThrough(hits, curSel[0] ?? null, sameSpot)
  const next = resolveClickSelection({
    curSelected: curSel,
    pickedNodeId: picked?.nodeId ?? null,
    pickedFaceDir: picked?.faceDir ?? null,
    shiftKey: e.shiftKey,
    ctrlOrMeta: e.ctrlKey || e.metaKey
  })
  if (next) host.onSelectNodes(next.ids, next.faceDir)
}

/** 结束矩形框选并提交未锁定的命中节点集合。 */
function finishMarqueeDrag(
  host: PointerSessionHost,
  s: DragSessionState,
  e: Pick<PointerEvent, 'shiftKey'>
): void {
  if (!s.activeSlot) return
  const p0 = slotNdc(s.activeSlot, s.start.x, s.start.y)
  const p1 = slotNdc(s.activeSlot, s.last.x, s.last.y)
  const objs = host.getNodeObjects()
  const doc = host.getDoc()
  const cam = host.getControls(s.activeSlot.index).activeCamera
  const ids = selectNodesInMarquee(objs, cam, {
    startNdcX: p0.ndcX,
    startNdcY: p0.ndcY,
    endNdcX: p1.ndcX,
    endNdcY: p1.ndcY,
    poseEpoch: host.getPoseEpoch?.()
  }).filter((id) => !isNodeLocked(doc, id, objs.get(id)))
  host.onSelectNodes(
    e.shiftKey ? [...new Set([...host.getTabState().selectedNodeIds, ...ids])] : ids,
    null
  )
}

function updateMarqueeStep(host: PointerSessionHost, s: DragSessionState): void {
  const coords = s.last
  if (Math.hypot(coords.x - s.start.x, coords.y - s.start.y) <= DRAG_THRESHOLD_PX) return
  s.onMarqueeCb?.({
    left: Math.min(s.start.x, coords.x),
    top: Math.min(s.start.y, coords.y),
    width: Math.abs(coords.x - s.start.x),
    height: Math.abs(coords.y - s.start.y)
  })
  host.onRequestRender?.()
}

function buildSlotEventRay(
  host: PointerSessionHost,
  slot: ViewportSlotRect,
  coords: Point2D
): THREE.Ray {
  const { ndcX, ndcY } = slotNdc(slot, coords.x, coords.y)
  const cam = host.getControls(slot.index).activeCamera
  return buildRayAtNdc(ndcX, ndcY, cam)
}

/** 在指针移动步进中处理框选矩形、Gizmo 与叠加层句柄拖拽。 */
export function applyOverlayOrGizmoStep(
  host: PointerSessionHost,
  s: DragSessionState,
  e: Pick<PointerEvent, 'shiftKey' | 'ctrlKey' | 'altKey'>
): void {
  if (!s.activeSlot) return
  if (s.mode === 'marquee') {
    updateMarqueeStep(host, s)
    return
  }
  const ray = buildSlotEventRay(host, s.activeSlot, s.last)
  if (s.mode === 'overlay') {
    host.getOverlayHook?.()?.updateDrag({
      ray,
      slotIndex: s.activeSlot.index,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey
    })
    host.onRequestRender?.()
    return
  }
  if (s.mode === 'gizmo') {
    const res = host.getGizmo().updateDrag(ray, { shift: e.shiftKey, ctrl: e.ctrlKey })
    if (!res) return
    s.pendingDrag = res
    host.onPreviewDrag(res, e.altKey)
    host.onRequestRender?.()
  }
}

function commitGizmoOrOverlay(
  host: PointerSessionHost,
  s: DragSessionState,
  e: Pick<PointerEvent, 'shiftKey' | 'ctrlKey' | 'altKey'>
): boolean {
  if (s.mode === 'gizmo') {
    host.getGizmo().endDrag()
    if (s.pendingDrag) host.onCommitDrag(s.pendingDrag, e.altKey)
    else host.onCancelDrag?.()
    return true
  }
  if (s.mode === 'overlay' && s.activeSlot) {
    host.getOverlayHook?.()?.commitDrag({
      ray: buildSlotEventRay(host, s.activeSlot, s.last),
      slotIndex: s.activeSlot.index,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey
    })
    return true
  }
  return false
}

/** 结束当前视口指针会话：提交 Gizmo/叠加层/框选结果或触发点击拾取。 */
export function finishPointerSession(
  host: PointerSessionHost,
  s: DragSessionState,
  e: Pick<
    PointerEvent,
    'clientX' | 'clientY' | 'button' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'
  >
): void {
  if (!s.activeSlot) return
  const coords = localCoordsOf(host, e, s.containerRect)
  const moved = Math.hypot(coords.x - s.start.x, coords.y - s.start.y)
  s.last = coords
  if (commitGizmoOrOverlay(host, s, e)) return
  if (s.mode === 'marquee' && moved > DRAG_THRESHOLD_PX) {
    finishMarqueeDrag(host, s, e)
  } else if (
    (s.mode === 'marquee' || (s.mode === 'orbit' && e.button === 0)) &&
    moved <= DRAG_THRESHOLD_PX
  ) {
    performClickPick(host, s, e)
  }
}
