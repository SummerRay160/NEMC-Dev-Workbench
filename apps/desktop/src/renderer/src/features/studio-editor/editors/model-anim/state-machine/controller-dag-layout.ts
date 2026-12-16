/** 动画控制器状态机 DAG 自动布局、二次贝塞尔边路由与画布尺寸计算。 */
import type { AnimationController } from '@workbench/mc-model-anim-engine'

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
