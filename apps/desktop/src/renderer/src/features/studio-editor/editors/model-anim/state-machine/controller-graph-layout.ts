/** 动画控制器状态机 DAG 自动布局、贝塞尔边路由与不可变状态机编辑操作。 */
import type {
  AnimationController,
  ControllerState,
  ControllerTransition
} from '@workbench/mc-model-anim-engine'

export const DAG_NODE_WIDTH = 144
export const DAG_NODE_HEIGHT = 48
const DAG_COL_GAP = 128
const DAG_ROW_GAP = 36
const DAG_PADDING = 24

export interface DagPoint {
  readonly x: number
  readonly y: number
}

export interface DagEdgeGeometry {
  readonly pathD: string
  readonly labelX: number
  readonly labelY: number
  readonly arrowPoints: string
}

export interface DagEdgeModel {
  readonly id: string
  readonly fromState: string
  readonly toState: string
  readonly condition: string
  readonly indexInState: number
  readonly geometry: DagEdgeGeometry
}

export type ControllerInspectorDraft =
  | {
      readonly kind: 'state'
      readonly prevName: string | null
      name: string
      anims: string
      blendTransition: number
      shortestPath: boolean
      makeInitial: boolean
    }
  | {
      readonly kind: 'transition'
      readonly index: number | null
      fromState: string
      toState: string
      condition: string
    }

function enqueueUnvisitedNeighbors(ctx: {
  readonly ctrl: AnimationController
  readonly cur: string
  readonly layers: Map<string, number>
  readonly queue: string[]
}): void {
  const curLayer = ctx.layers.get(ctx.cur) ?? 0
  for (const tr of ctx.ctrl.states[ctx.cur]?.transitions ?? []) {
    if (!ctx.ctrl.states[tr.targetState] || ctx.layers.has(tr.targetState)) continue
    ctx.layers.set(tr.targetState, curLayer + 1)
    ctx.queue.push(tr.targetState)
  }
}

function appendOrphanLayers(keys: readonly string[], layers: Map<string, number>): void {
  let orphanLayer = layers.size > 0 ? Math.max(...layers.values()) + 1 : 0
  for (const key of keys) {
    if (layers.has(key)) continue
    layers.set(key, orphanLayer)
    orphanLayer += 1
  }
}

function assignBfsLayers(controller: AnimationController): Map<string, number> {
  const keys = Object.keys(controller.states)
  const layers = new Map<string, number>()
  const first = keys[0]
  if (!first) return layers
  const start = controller.states[controller.initialState] ? controller.initialState : first
  const queue: string[] = [start]
  layers.set(start, 0)
  while (queue.length > 0) {
    const cur = queue.shift()
    if (cur) enqueueUnvisitedNeighbors({ ctrl: controller, cur, layers, queue })
  }
  appendOrphanLayers(keys, layers)
  return layers
}

/** 计算状态机分层自动布局，并保留已有手动拖拽坐标。 */
export function computeAutoDagLayout(
  controller: AnimationController,
  existing?: Readonly<Record<string, DagPoint>>
): Record<string, DagPoint> {
  const layers = assignBfsLayers(controller)
  const columns = new Map<number, string[]>()
  for (const [name, col] of layers.entries()) {
    const bucket = columns.get(col)
    if (bucket) bucket.push(name)
    else columns.set(col, [name])
  }
  const out: Record<string, DagPoint> = {}
  for (const [col, names] of columns.entries()) {
    names.forEach((name, row) => {
      out[name] = existing?.[name] ?? {
        x: DAG_PADDING + col * (DAG_NODE_WIDTH + DAG_COL_GAP),
        y: DAG_PADDING + row * (DAG_NODE_HEIGHT + DAG_ROW_GAP)
      }
    })
  }
  return out
}

function intersectRectBorder(center: DagPoint, dir: DagPoint): DagPoint {
  const hw = DAG_NODE_WIDTH * 0.5
  const hh = DAG_NODE_HEIGHT * 0.5
  const ax = Math.abs(dir.x)
  const ay = Math.abs(dir.y)
  if (ax < 1e-4 && ay < 1e-4) return { x: center.x + hw, y: center.y }
  const t = Math.min(ax > 1e-4 ? hw / ax : Infinity, ay > 1e-4 ? hh / ay : Infinity)
  return { x: center.x + dir.x * t, y: center.y + dir.y * t }
}

function buildArrowTriangle(tip: DagPoint, angleRad: number): string {
  const cos = Math.cos(angleRad)
  const sin = Math.sin(angleRad)
  const bx = tip.x - cos * 8
  const by = tip.y - sin * 8
  const p1 = `${(bx - sin * 4).toFixed(1)},${(by + cos * 4).toFixed(1)}`
  const p2 = `${(bx + sin * 4).toFixed(1)},${(by - cos * 4).toFixed(1)}`
  return `${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${p1} ${p2}`
}

function buildSelfLoopGeometry(pos: DagPoint, offsetIndex: number): DagEdgeGeometry {
  const sx = pos.x + DAG_NODE_WIDTH * 0.3
  const ex = pos.x + DAG_NODE_WIDTH * 0.7
  const y0 = pos.y
  const apexY = y0 - 38 - offsetIndex * 18
  return {
    pathD: `M ${sx.toFixed(1)} ${y0.toFixed(1)} C ${(sx - 18).toFixed(1)} ${apexY.toFixed(1)}, ${(ex + 18).toFixed(1)} ${apexY.toFixed(1)}, ${ex.toFixed(1)} ${y0.toFixed(1)}`,
    labelX: (sx + ex) * 0.5,
    labelY: apexY + 8,
    arrowPoints: buildArrowTriangle({ x: ex, y: y0 }, Math.PI * 0.5)
  }
}

/** 计算状态跳转有向边的二次贝塞尔几何、标签锚点与箭头多边形坐标。 */
export function computeEdgeGeometry(opts: {
  readonly fromPos: DagPoint
  readonly toPos: DagPoint
  readonly pairIndex: number
  readonly pairTotal: number
  readonly isSelfLoop: boolean
  readonly hasReverse?: boolean
}): DagEdgeGeometry {
  if (opts.isSelfLoop) return buildSelfLoopGeometry(opts.fromPos, opts.pairIndex)
  const c1x = opts.fromPos.x + DAG_NODE_WIDTH * 0.5
  const c1y = opts.fromPos.y + DAG_NODE_HEIGHT * 0.5
  const c2x = opts.toPos.x + DAG_NODE_WIDTH * 0.5
  const c2y = opts.toPos.y + DAG_NODE_HEIGHT * 0.5
  const dx = c2x - c1x
  const dy = c2y - c1y
  const len = Math.hypot(dx, dy) || 1
  const curveOffset =
    (opts.pairIndex - (opts.pairTotal - 1) * 0.5) * 32 + (opts.hasReverse ? 26 : 0)
  const ctrlX = (c1x + c2x) * 0.5 + (-dy / len) * curveOffset
  const ctrlY = (c1y + c2y) * 0.5 + (dx / len) * curveOffset
  const start = intersectRectBorder({ x: c1x, y: c1y }, { x: ctrlX - c1x, y: ctrlY - c1y })
  const end = intersectRectBorder({ x: c2x, y: c2y }, { x: ctrlX - c2x, y: ctrlY - c2y })
  return {
    pathD: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
    labelX: 0.25 * start.x + 0.5 * ctrlX + 0.25 * end.x,
    labelY: 0.25 * start.y + 0.5 * ctrlY + 0.25 * end.y,
    arrowPoints: buildArrowTriangle(end, Math.atan2(end.y - ctrlY, end.x - ctrlX))
  }
}

/** 构造状态机全部有效跳转边及其防重叠几何路径。 */
export function buildControllerDagEdges(
  controller: AnimationController,
  positions: Readonly<Record<string, DagPoint>>
): readonly DagEdgeModel[] {
  const counts = new Map<string, number>()
  const seen = new Map<string, number>()
  for (const [fromState, st] of Object.entries(controller.states)) {
    for (const tr of st.transitions) {
      if (!controller.states[tr.targetState]) continue
      const key = `${fromState}=>${tr.targetState}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const out: DagEdgeModel[] = []
  for (const [fromState, st] of Object.entries(controller.states)) {
    st.transitions.forEach((tr, indexInState) => {
      const fromPos = positions[fromState]
      const toPos = positions[tr.targetState]
      if (!fromPos || !toPos) return
      const key = `${fromState}=>${tr.targetState}`
      const pairIndex = seen.get(key) ?? 0
      seen.set(key, pairIndex + 1)
      out.push({
        id: `${fromState}:${indexInState}:${tr.targetState}`,
        fromState,
        toState: tr.targetState,
        condition: tr.condition,
        indexInState,
        geometry: computeEdgeGeometry({
          fromPos,
          toPos,
          pairIndex,
          pairTotal: counts.get(key) ?? 1,
          isSelfLoop: fromState === tr.targetState,
          hasReverse: counts.has(`${tr.targetState}=>${fromState}`)
        })
      })
    })
  }
  return out
}

/** 计算 DAG 画布所需的最小宽高包围盒。 */
export function computeDagCanvasBounds(positions: Readonly<Record<string, DagPoint>>): {
  readonly width: number
  readonly height: number
} {
  const vals = Object.values(positions)
  const maxX = vals.reduce((m, p) => Math.max(m, p.x), 0)
  const maxY = vals.reduce((m, p) => Math.max(m, p.y), 0)
  return {
    width: Math.max(440, Math.ceil(maxX + DAG_NODE_WIDTH + DAG_PADDING * 2)),
    height: Math.max(180, Math.ceil(maxY + DAG_NODE_HEIGHT + DAG_PADDING * 2))
  }
}

/** 创建起步动画控制器。 */
export function createStarterController(index: number): AnimationController {
  const name = `controller.animation.custom_${index}`
  return {
    id: name,
    name,
    initialState: 'default',
    states: { default: { animations: [], transitions: [] } }
  }
}

/** 新增或更新控制器状态（支持重命名及同步修正跳转引用）。 */
export function upsertControllerState(
  ctrl: AnimationController,
  opts: {
    readonly prevName: string | null
    readonly nextName: string
    readonly state: ControllerState
    readonly makeInitial?: boolean
  }
): AnimationController {
  const trimmed = opts.nextName.trim()
  if (!trimmed) return ctrl
  const states: Record<string, ControllerState> = {}
  const renamed = opts.prevName !== null && opts.prevName !== trimmed
  for (const [k, v] of Object.entries(ctrl.states)) {
    if (k === opts.prevName && renamed) continue
    states[k] = {
      ...v,
      transitions: renamed
        ? v.transitions.map((t) =>
            t.targetState === opts.prevName ? { ...t, targetState: trimmed } : t
          )
        : v.transitions
    }
  }
  states[trimmed] = opts.state
  const nextInitial = opts.makeInitial
    ? trimmed
    : ctrl.initialState === opts.prevName && renamed
      ? trimmed
      : ctrl.initialState
  return { ...ctrl, initialState: nextInitial, states }
}

/** 删除控制器状态并清理指向它的跳转。 */
export function removeControllerState(
  ctrl: AnimationController,
  stateName: string
): AnimationController {
  const keys = Object.keys(ctrl.states).filter((k) => k !== stateName)
  if (keys.length === 0) return ctrl
  const states: Record<string, ControllerState> = {}
  for (const k of keys) {
    const st = ctrl.states[k]
    if (st)
      states[k] = { ...st, transitions: st.transitions.filter((t) => t.targetState !== stateName) }
  }
  const initialState = ctrl.initialState === stateName ? (keys[0] ?? 'default') : ctrl.initialState
  return { ...ctrl, initialState, states }
}

/** 新增或修改某状态上的一条条件跳转。 */
export function upsertControllerTransition(
  ctrl: AnimationController,
  opts: {
    readonly fromState: string
    readonly index: number | null
    readonly transition: ControllerTransition
  }
): AnimationController {
  const st = ctrl.states[opts.fromState]
  if (!st || !ctrl.states[opts.transition.targetState]) return ctrl
  const list = [...st.transitions]
  if (opts.index !== null && opts.index >= 0 && opts.index < list.length)
    list[opts.index] = opts.transition
  else list.push(opts.transition)
  return { ...ctrl, states: { ...ctrl.states, [opts.fromState]: { ...st, transitions: list } } }
}

/** 删除某状态上指定索引的条件跳转。 */
export function removeControllerTransition(
  ctrl: AnimationController,
  fromState: string,
  index: number
): AnimationController {
  const st = ctrl.states[fromState]
  if (!st || index < 0 || index >= st.transitions.length) return ctrl
  return {
    ...ctrl,
    states: {
      ...ctrl.states,
      [fromState]: { ...st, transitions: st.transitions.filter((_, idx) => idx !== index) }
    }
  }
}

/** 格式化状态节点关联动画列表为简短摘要。 */
export function formatStateAnimSummary(state: ControllerState): string {
  return state.animations
    .flatMap((ref) => (typeof ref === 'string' ? [ref] : Object.keys(ref)))
    .join(', ')
}

/** 解析逗号分隔的动画名称输入。 */
export function parseStateAnimsInput(raw: string): ControllerState['animations'] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** 构造状态或跳转草稿并应用修改。 */
export function applyControllerDraft(
  ctrl: AnimationController,
  d: ControllerInspectorDraft
): AnimationController {
  if (d.kind === 'state') {
    const prev = d.prevName ? ctrl.states[d.prevName] : undefined
    return upsertControllerState(ctrl, {
      prevName: d.prevName,
      nextName: d.name,
      makeInitial: d.makeInitial,
      state: {
        ...(prev ?? { transitions: [] }),
        animations: parseStateAnimsInput(d.anims),
        blendTransition: d.blendTransition,
        blendViaShortestPath: d.shortestPath
      }
    })
  }
  return upsertControllerTransition(ctrl, {
    fromState: d.fromState,
    index: d.index,
    transition: { targetState: d.toState, condition: d.condition.trim() || '1.0' }
  })
}

function buildStateDraft(ctrl: AnimationController, name: string | null): ControllerInspectorDraft {
  const st = name ? ctrl.states[name] : undefined
  return {
    kind: 'state',
    prevName: st ? name : null,
    name: name ?? `state_${Object.keys(ctrl.states).length + 1}`,
    anims: st ? formatStateAnimSummary(st) : '',
    blendTransition: st?.blendTransition ?? 0.2,
    shortestPath: st?.blendViaShortestPath ?? false,
    makeInitial: name ? ctrl.initialState === name : false
  }
}

function buildTransitionDraft(
  ctrl: AnimationController,
  e: DagEdgeModel | null
): ControllerInspectorDraft {
  const names = Object.keys(ctrl.states)
  const first = names[0] ?? 'default'
  return {
    kind: 'transition',
    index: e ? e.indexInState : null,
    fromState: e ? e.fromState : first,
    toState: e ? e.toState : (names[1] ?? first),
    condition: e ? e.condition : '1.0'
  }
}

/** 构造状态或跳转编辑草稿。 */
export function buildInspectorDraft(
  ctrl: AnimationController,
  target:
    | { readonly kind: 'state'; readonly name: string | null }
    | { readonly kind: 'transition'; readonly edge: DagEdgeModel | null }
): ControllerInspectorDraft {
  return target.kind === 'state'
    ? buildStateDraft(ctrl, target.name)
    : buildTransitionDraft(ctrl, target.edge)
}

/** 判断草稿目标是否允许删除（至少保留一个状态）。 */
export function canDeleteControllerDraft(
  ctrl: AnimationController | null,
  d: ControllerInspectorDraft | null
): boolean {
  if (!ctrl || !d) return false
  if (d.kind === 'transition') return d.index !== null
  return Boolean(d.prevName && Object.keys(ctrl.states).length > 1)
}

/** 根据草稿删除对应状态或跳转。 */
export function deleteControllerDraft(
  ctrl: AnimationController,
  d: ControllerInspectorDraft
): AnimationController {
  if (d.kind === 'state' && d.prevName) return removeControllerState(ctrl, d.prevName)
  if (d.kind === 'transition' && d.index !== null) {
    return removeControllerTransition(ctrl, d.fromState, d.index)
  }
  return ctrl
}
