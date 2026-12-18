/** 容器尺寸变化 (窗口缩放、侧栏展收) 时的 FLIP 重排动效指令 v-nw-reflow，折行门控 + 两阶段 rAF 合批。 */
import type { Directive } from 'vue'

export interface RectPoint {
  readonly x: number
  readonly y: number
}

export interface ReflowDelta {
  readonly dx: number
  readonly dy: number
}

const MAX_CHILDREN = 64
// 仅在真正跨行 (≥24px) 或跨列跳变 (≥96px) 时补间，避免窗口连续拖拽缩放产生橡皮筋拖影
const DEFAULT_THRESHOLD: RectPoint = { x: 96, y: 24 }
const MIN_FLEX_HEIGHT_DELTA = 16
const MIN_HOST_DELTA = 2
const DURATION_MS = 280
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const ZERO_POINT: RectPoint = { x: 0, y: 0 }

function readMatrixTranslate(
  match: RegExpExecArray | null,
  len: number,
  xi: number
): RectPoint | null {
  const body = match?.[1]
  if (!body) return null
  const parts = body.split(',').map((v) => Number.parseFloat(v.trim()))
  if (parts.length !== len) return null
  const x = parts[xi]
  const y = parts[xi + 1]
  return x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y)
    ? { x, y }
    : null
}

/** 解析 getComputedStyle(el).transform 中的二维平移分量，用于在补间中途读取真实布局坐标。 */
export function parseTransformTranslate(transform: string | null | undefined): RectPoint {
  if (!transform || transform === 'none') return ZERO_POINT
  return (
    readMatrixTranslate(/^matrix\(([^)]+)\)$/.exec(transform), 6, 4) ??
    readMatrixTranslate(/^matrix3d\(([^)]+)\)$/.exec(transform), 16, 12) ??
    ZERO_POINT
  )
}

/** 统计已解析的 gridTemplateColumns 轨道数，用于 O(1) 判断网格是否发生列数变化。 */
export function countGridTracks(templateColumns: string | null | undefined): number {
  if (!templateColumns || templateColumns === 'none') return 0
  return templateColumns.trim().split(/\s+/).filter(Boolean).length
}

/** 计算元素相对容器的位置跳变量；小于阈值时视为连续伸缩，不触发额外位移补间。 */
export function computeReflowDelta(
  prev: RectPoint | undefined,
  next: RectPoint,
  threshold: RectPoint = DEFAULT_THRESHOLD
): ReflowDelta | null {
  if (!prev) return null
  const dx = prev.x - next.x
  const dy = prev.y - next.y
  if (Math.abs(dx) < threshold.x && Math.abs(dy) < threshold.y) return null
  return { dx, dy }
}

interface ReflowState {
  readonly ro: ResizeObserver
  readonly mo: MutationObserver
  readonly rects: WeakMap<HTMLElement, RectPoint>
  readonly anims: WeakMap<HTMLElement, Animation>
  readonly isGrid: boolean
  lastCols: number
  snapshotWidth: number
  lastWidth: number
  lastHeight: number
}

interface PendingMove {
  readonly state: ReflowState
  readonly el: HTMLElement
  readonly dx: number
  readonly dy: number
  readonly prevAnim?: Animation
}

const states = new WeakMap<HTMLElement, ReflowState>()
const dirtyHosts = new Set<HTMLElement>()
let batchRaf: number | null = null

function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function snapshot(host: HTMLElement, state: ReflowState): void {
  const hostRect = host.getBoundingClientRect()
  if (hostRect.width <= 0) return
  state.snapshotWidth = hostRect.width
  state.lastWidth = hostRect.width
  state.lastHeight = hostRect.height
  if (state.isGrid) {
    state.lastCols = countGridTracks(getComputedStyle(host).gridTemplateColumns)
  }
  const count = Math.min(host.children.length, MAX_CHILDREN)
  for (let i = 0; i < count; i++) {
    const child = host.children[i]
    if (!(child instanceof HTMLElement)) continue
    const active = state.anims.get(child)
    const tx = active ? parseTransformTranslate(getComputedStyle(child).transform) : ZERO_POINT
    const r = child.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) continue
    state.rects.set(child, {
      x: r.left - hostRect.left - tx.x,
      y: r.top - hostRect.top - tx.y
    })
  }
}

function gridColsUnchanged(host: HTMLElement, state: ReflowState): boolean {
  if (!state.isGrid) return false
  const cols = countGridTracks(getComputedStyle(host).gridTemplateColumns)
  if (cols > 0 && state.snapshotWidth > 0 && cols === state.lastCols) return true
  state.lastCols = cols
  return false
}

function measureChild(
  el: HTMLElement,
  state: ReflowState,
  ctx: { readonly hostRect: DOMRect; readonly scaleX: number }
): PendingMove | null {
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return null
  const rawPrev = state.rects.get(el)
  const prev = rawPrev ? { x: rawPrev.x * ctx.scaleX, y: rawPrev.y } : undefined
  const active = state.anims.get(el)
  const tx = active ? parseTransformTranslate(getComputedStyle(el).transform) : ZERO_POINT
  const next: RectPoint = {
    x: r.left - ctx.hostRect.left - tx.x,
    y: r.top - ctx.hostRect.top - tx.y
  }
  state.rects.set(el, next)
  const delta = computeReflowDelta(prev, next)
  return delta ? { state, el, dx: delta.dx + tx.x, dy: delta.dy + tx.y, prevAnim: active } : null
}

function measureHost(host: HTMLElement, state: ReflowState, moves: PendingMove[]): void {
  const hostRect = host.getBoundingClientRect()
  if (hostRect.width <= 0) return
  // 网格列数未变化时不遍历子项几何，窗口连续缩放保持零 DOM 读取开销
  if (gridColsUnchanged(host, state)) return
  if (reducedMotion()) {
    snapshot(host, state)
    return
  }
  const scaleX =
    state.snapshotWidth > 0 && hostRect.width > 0 ? hostRect.width / state.snapshotWidth : 1
  state.snapshotWidth = hostRect.width
  const count = Math.min(host.children.length, MAX_CHILDREN)
  const ctx = { hostRect, scaleX }
  for (let i = 0; i < count; i++) {
    const el = host.children[i]
    if (!(el instanceof HTMLElement)) continue
    const move = measureChild(el, state, ctx)
    if (move) moves.push(move)
  }
}

function flushBatch(): void {
  batchRaf = null
  const hosts = [...dirtyHosts]
  dirtyHosts.clear()
  const moves: PendingMove[] = []

  // 跨全部脏容器集中读取布局，避免读写交替引发强制同步回流
  for (const host of hosts) {
    const state = states.get(host)
    if (state && host.isConnected) measureHost(host, state, moves)
  }

  // 集中启动或重定向 WAAPI 合成层补间
  for (const { state, el, dx, dy, prevAnim } of moves) {
    if (prevAnim) {
      prevAnim.cancel()
      state.anims.delete(el)
    }
    if (typeof el.animate !== 'function') continue
    const anim = el.animate(
      [
        { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' }
      ],
      { duration: DURATION_MS, easing: EASING }
    )
    state.anims.set(el, anim)
    anim.onfinish = () => {
      if (state.anims.get(el) === anim) state.anims.delete(el)
    }
    anim.oncancel = () => {
      if (state.anims.get(el) === anim) state.anims.delete(el)
    }
  }
}

function scheduleHost(host: HTMLElement): void {
  dirtyHosts.add(host)
  if (batchRaf === null) {
    batchRaf = requestAnimationFrame(flushBatch)
  }
}

function teardown(host: HTMLElement): void {
  dirtyHosts.delete(host)
  const state = states.get(host)
  if (!state) return
  state.ro.disconnect()
  state.mo.disconnect()
  const count = Math.min(host.children.length, MAX_CHILDREN)
  for (let i = 0; i < count; i++) {
    const child = host.children[i]
    if (child instanceof HTMLElement) state.anims.get(child)?.cancel()
  }
  states.delete(host)
}

function setup(el: HTMLElement): void {
  if (states.has(el) || typeof ResizeObserver === 'undefined') return
  const rects = new WeakMap<HTMLElement, RectPoint>()
  const anims = new WeakMap<HTMLElement, Animation>()
  const computed = getComputedStyle(el)
  const isGrid = computed.display.includes('grid')
  const initial = el.getBoundingClientRect()

  const state: ReflowState = {
    ro: new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (!box || box.width <= 0) return
      const dw = Math.abs(box.width - state.lastWidth)
      const dh = Math.abs(box.height - state.lastHeight)
      if (dw < MIN_HOST_DELTA && dh < MIN_HOST_DELTA) return
      state.lastWidth = box.width
      state.lastHeight = box.height
      // Flex 折行容器仅在高度发生行级跳变时才需要重排测量，水平纯缩放直接跳过
      if (!state.isGrid && dh < MIN_FLEX_HEIGHT_DELTA) return
      scheduleHost(el)
    }),
    mo: new MutationObserver(() => {
      // 子项增删后刷新基准坐标，避免新增元素错误触发重排位移
      snapshot(el, state)
    }),
    rects,
    anims,
    isGrid,
    lastCols: isGrid && initial.width > 0 ? countGridTracks(computed.gridTemplateColumns) : 0,
    snapshotWidth: initial.width,
    lastWidth: initial.width,
    lastHeight: initial.height
  }

  snapshot(el, state)
  state.ro.observe(el)
  state.mo.observe(el, { childList: true })
  states.set(el, state)
}

export const vNwReflow: Directive<HTMLElement, boolean | undefined> = {
  mounted(el, binding) {
    if (binding.value !== false) setup(el)
  },
  updated(el, binding) {
    if (binding.value === false) teardown(el)
    else setup(el)
  },
  beforeUnmount(el) {
    teardown(el)
  }
}

declare module 'vue' {
  export interface GlobalDirectives {
    vNwReflow: typeof vNwReflow
  }
}
