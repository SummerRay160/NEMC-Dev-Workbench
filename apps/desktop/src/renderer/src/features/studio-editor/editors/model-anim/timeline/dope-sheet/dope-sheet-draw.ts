/** 双维虚拟化摄影表 Canvas 2D 绘制与主题变量解析：汇总行、骨骼组、通道帧与循环区间手柄。 */
import { getCurrentInstance, onBeforeUnmount, onMounted } from 'vue'
import type { AnimationClip, BoneTrack } from '@workbench/mc-model-anim-engine'
import {
  buildSummaryBucketIndex,
  lowerBoundAggregatedTime,
  type AggregatedDiamond,
  type SummaryBucketIndex
} from './dope-sheet-summary'
import { computeVisibleRowRange, lowerBoundKeyframeTime, type DopeSheetRow } from '../timeline-ops'

export const DOPE_ROW_HEIGHT = 24
export const DOPE_RULER_HEIGHT = 24

export interface DopeSheetPalette {
  readonly bgBase: string
  readonly bgRaised: string
  readonly border: string
  readonly borderStrong: string
  readonly text2: string
  readonly primary: string
  readonly cyan: string
  readonly gold: string
  readonly info: string
}

export interface DopeSheetMarquee {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

export interface DopeSheetLoopRange {
  readonly enabled: boolean
  readonly start: number
  readonly end: number
}

export function readCanvasThemeVar(varName: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback
  const el = document.documentElement
  return el ? getComputedStyle(el).getPropertyValue(varName).trim() || fallback : fallback
}

export function resolveDopeSheetPalette(): DopeSheetPalette {
  return {
    bgBase: readCanvasThemeVar('--nw-bg-base', 'dimgray'),
    bgRaised: readCanvasThemeVar('--nw-bg-raised', 'slategray'),
    border: readCanvasThemeVar('--nw-border', 'gray'),
    borderStrong: readCanvasThemeVar('--nw-border-strong', 'darkgray'),
    text2: readCanvasThemeVar('--nw-text-2', 'gainsboro'),
    primary: readCanvasThemeVar('--nw-primary', 'forestgreen'),
    cyan: readCanvasThemeVar('--nw-cyan', 'deepskyblue'),
    gold: readCanvasThemeVar('--nw-gold', 'goldenrod'),
    info: readCanvasThemeVar('--nw-info', 'dodgerblue')
  }
}

export function attachCanvasThemeObserver(redraw: () => void): () => void {
  let observer: MutationObserver | null = null
  const start = (): void => {
    if (observer || typeof MutationObserver === 'undefined' || typeof document === 'undefined')
      return
    observer = new MutationObserver(() => redraw())
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme']
    })
  }
  const stop = (): void => {
    observer?.disconnect()
    observer = null
  }
  if (getCurrentInstance()) {
    onMounted(start)
    onBeforeUnmount(stop)
  }
  return stop
}

export function timeToCanvasX(opts: {
  readonly time: number
  readonly tMin: number
  readonly tMax: number
  readonly width: number
}): number {
  const span = Math.max(1e-4, opts.tMax - opts.tMin)
  return ((opts.time - opts.tMin) / span) * opts.width
}

export function canvasXToTime(opts: {
  readonly x: number
  readonly tMin: number
  readonly tMax: number
  readonly width: number
}): number {
  if (opts.width <= 0) return opts.tMin
  return opts.tMin + (opts.x / opts.width) * Math.max(1e-4, opts.tMax - opts.tMin)
}

function chooseTickStep(span: number, width: number): number {
  const raw = span / Math.max(2, Math.floor(width / 72))
  return [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30].find((s) => s >= raw) ?? 60
}

function drawLoopRangeOverlay(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly width: number
  readonly tMin: number
  readonly tMax: number
  readonly loopRange: DopeSheetLoopRange
  readonly palette: DopeSheetPalette
}): void {
  if (!opts.loopRange.enabled) return
  const { ctx, width, tMin, tMax, palette } = opts
  const lx0 = timeToCanvasX({ time: opts.loopRange.start, tMin, tMax, width })
  const lx1 = timeToCanvasX({ time: opts.loopRange.end, tMin, tMax, width })
  ctx.save()
  ctx.globalAlpha = 0.26
  ctx.fillStyle = palette.gold
  ctx.fillRect(Math.min(lx0, lx1), 2, Math.abs(lx1 - lx0), DOPE_RULER_HEIGHT - 4)
  ctx.restore()
  ctx.fillStyle = palette.gold
  ctx.fillRect(Math.round(lx0) - 2, 2, 4, DOPE_RULER_HEIGHT - 4)
  ctx.fillRect(Math.round(lx1) - 2, 2, 4, DOPE_RULER_HEIGHT - 4)
}

function drawRulerAndGrid(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly width: number
  readonly height: number
  readonly tMin: number
  readonly tMax: number
  readonly palette: DopeSheetPalette
  readonly loopRange?: DopeSheetLoopRange
  readonly bookmarks?: readonly number[]
}): void {
  const { ctx, width, height, tMin, tMax, palette } = opts
  ctx.fillStyle = palette.bgRaised
  ctx.fillRect(0, 0, width, DOPE_RULER_HEIGHT)
  ctx.strokeStyle = palette.borderStrong
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, DOPE_RULER_HEIGHT - 0.5)
  ctx.lineTo(width, DOPE_RULER_HEIGHT - 0.5)
  ctx.stroke()
  if (opts.loopRange)
    drawLoopRangeOverlay({ ctx, width, tMin, tMax, loopRange: opts.loopRange, palette })
  const step = chooseTickStep(Math.max(0.05, tMax - tMin), width)
  ctx.font = '12px monospace'
  ctx.textBaseline = 'top'
  for (let t = Math.ceil(tMin / step) * step; t <= tMax + 1e-6; t += step) {
    const x = Math.round(timeToCanvasX({ time: t, tMin, tMax, width })) + 0.5
    ctx.strokeStyle = palette.border
    ctx.beginPath()
    ctx.moveTo(x, DOPE_RULER_HEIGHT)
    ctx.lineTo(x, height)
    ctx.stroke()
    ctx.fillStyle = palette.text2
    ctx.fillText(`${t.toFixed(step < 0.25 ? 2 : 1)}s`, x + 3, 5)
  }
  for (const bm of opts.bookmarks ?? []) {
    if (bm < tMin || bm > tMax) continue
    const bx = timeToCanvasX({ time: bm, tMin, tMax, width })
    ctx.fillStyle = palette.gold
    ctx.beginPath()
    ctx.moveTo(bx, DOPE_RULER_HEIGHT - 1)
    ctx.lineTo(bx - 5, DOPE_RULER_HEIGHT - 9)
    ctx.lineTo(bx + 5, DOPE_RULER_HEIGHT - 9)
    ctx.closePath()
    ctx.fill()
  }
}

function drawDiamond(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly cx: number
  readonly cy: number
  readonly selected: boolean
  readonly aggregate: boolean
  readonly palette: DopeSheetPalette
}): void {
  const r = opts.selected ? 5.5 : 4.5
  const { ctx, cx, cy } = opts
  ctx.beginPath()
  ctx.moveTo(cx, cy - r)
  ctx.lineTo(cx + r, cy)
  ctx.lineTo(cx, cy + r)
  ctx.lineTo(cx - r, cy)
  ctx.closePath()
  ctx.fillStyle = opts.selected
    ? opts.palette.primary
    : opts.aggregate
      ? opts.palette.text2
      : opts.palette.info
  ctx.fill()
  ctx.strokeStyle = opts.selected ? opts.palette.gold : opts.palette.bgBase
  ctx.lineWidth = 1
  ctx.stroke()
}

function drawVisibleRowKeyframes(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly track: BoneTrack
  readonly cy: number
  readonly width: number
  readonly tMin: number
  readonly tMax: number
  readonly selectedIds: ReadonlySet<string>
  readonly dragDeltaTime: number
  readonly palette: DopeSheetPalette
}): void {
  const timePad = Math.abs(opts.dragDeltaTime) + 0.05
  let i = lowerBoundKeyframeTime(opts.track.keyframes, opts.tMin - timePad)
  while (i < opts.track.keyframes.length) {
    const kf = opts.track.keyframes[i]
    if (!kf || kf.time > opts.tMax + timePad) break
    const isSelected = opts.selectedIds.has(kf.id)
    const tShown = isSelected ? Math.max(0, kf.time + opts.dragDeltaTime) : kf.time
    const cx = timeToCanvasX({ time: tShown, tMin: opts.tMin, tMax: opts.tMax, width: opts.width })
    if (cx >= -6 && cx <= opts.width + 6) {
      drawDiamond({
        ctx: opts.ctx,
        cx,
        cy: opts.cy,
        selected: isSelected,
        aggregate: false,
        palette: opts.palette
      })
    }
    i++
  }
}

function drawAggregatedRowKeyframes(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly items: readonly AggregatedDiamond[]
  readonly cy: number
  readonly width: number
  readonly tMin: number
  readonly tMax: number
  readonly selectedIds: ReadonlySet<string>
  readonly dragDeltaTime: number
  readonly palette: DopeSheetPalette
}): void {
  const timePad = Math.abs(opts.dragDeltaTime) + 0.05
  let i = lowerBoundAggregatedTime(opts.items, opts.tMin - timePad)
  while (i < opts.items.length) {
    const item = opts.items[i]
    if (!item || item.time > opts.tMax + timePad) break
    const isSelected = item.keyframeIds.some((id) => opts.selectedIds.has(id))
    const tShown = isSelected ? Math.max(0, item.time + opts.dragDeltaTime) : item.time
    const cx = timeToCanvasX({ time: tShown, tMin: opts.tMin, tMax: opts.tMax, width: opts.width })
    if (cx >= -6 && cx <= opts.width + 6) {
      drawDiamond({
        ctx: opts.ctx,
        cx,
        cy: opts.cy,
        selected: isSelected,
        aggregate: true,
        palette: opts.palette
      })
    }
    i++
  }
}

function drawSingleRowContent(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly row: DopeSheetRow
  readonly y: number
  readonly width: number
  readonly tMin: number
  readonly tMax: number
  readonly index: SummaryBucketIndex
  readonly selectedIds: ReadonlySet<string>
  readonly dragDeltaTime: number
  readonly palette: DopeSheetPalette
}): void {
  const { ctx, row, y, width, palette } = opts
  if (row.kind === 'summary' || row.kind === 'bone') {
    ctx.save()
    ctx.globalAlpha = row.kind === 'summary' ? 0.55 : 0.25
    ctx.fillStyle = palette.bgRaised
    ctx.fillRect(0, y, width, DOPE_ROW_HEIGHT)
    ctx.restore()
  }
  ctx.strokeStyle = palette.border
  ctx.beginPath()
  ctx.moveTo(0, Math.round(y + DOPE_ROW_HEIGHT) - 0.5)
  ctx.lineTo(width, Math.round(y + DOPE_ROW_HEIGHT) - 0.5)
  ctx.stroke()
  const cy = y + DOPE_ROW_HEIGHT * 0.5
  if (row.kind === 'summary') {
    drawAggregatedRowKeyframes({ ...opts, items: opts.index.summary, cy })
  } else if (row.kind === 'bone') {
    const items = !row.expanded ? opts.index.byBone.get(row.boneName.toLowerCase()) : undefined
    if (items?.length) drawAggregatedRowKeyframes({ ...opts, items, cy })
  } else {
    const track = opts.index.trackMap.get(row.trackKey)
    if (track?.keyframes.length) drawVisibleRowKeyframes({ ...opts, track, cy })
  }
}

function drawVisibleRows(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly width: number
  readonly height: number
  readonly scrollTop: number
  readonly tMin: number
  readonly tMax: number
  readonly rows: readonly DopeSheetRow[]
  readonly clip: AnimationClip | null
  readonly selectedIds: ReadonlySet<string>
  readonly dragDeltaTime: number
  readonly palette: DopeSheetPalette
}): void {
  const { firstRow, lastRow } = computeVisibleRowRange({
    scrollTop: opts.scrollTop,
    viewportHeight: Math.max(0, opts.height - DOPE_RULER_HEIGHT),
    rowHeight: DOPE_ROW_HEIGHT,
    totalRows: opts.rows.length
  })
  const index = buildSummaryBucketIndex(opts.clip)
  for (let r = firstRow; r <= lastRow; r++) {
    const row = opts.rows[r]
    if (!row) continue
    const y = DOPE_RULER_HEIGHT + r * DOPE_ROW_HEIGHT - opts.scrollTop
    if (y + DOPE_ROW_HEIGHT < DOPE_RULER_HEIGHT || y > opts.height) continue
    drawSingleRowContent({ ...opts, row, y, index })
  }
}

function drawMarqueeAndPlayhead(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly width: number
  readonly height: number
  readonly tMin: number
  readonly tMax: number
  readonly currentTime: number
  readonly marquee: DopeSheetMarquee | null
  readonly palette: DopeSheetPalette
}): void {
  const { ctx, width, height, tMin, tMax, palette } = opts
  if (opts.marquee) {
    const x = Math.min(opts.marquee.x0, opts.marquee.x1)
    const y = Math.min(opts.marquee.y0, opts.marquee.y1)
    const w = Math.abs(opts.marquee.x1 - opts.marquee.x0)
    const h = Math.abs(opts.marquee.y1 - opts.marquee.y0)
    ctx.save()
    ctx.globalAlpha = 0.16
    ctx.fillStyle = palette.primary
    ctx.fillRect(x, y, w, h)
    ctx.restore()
    ctx.strokeStyle = palette.primary
    ctx.lineWidth = 1
    ctx.strokeRect(x + 0.5, y + 0.5, w, h)
  }
  const px = timeToCanvasX({ time: opts.currentTime, tMin, tMax, width })
  if (px >= -2 && px <= width + 2) {
    ctx.fillStyle = palette.cyan
    ctx.fillRect(Math.round(px) - 1, 0, 2, height)
  }
}

/** 绘制双维虚拟化摄影表画布。 */
export function drawDopeSheetCanvas(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly width: number
  readonly height: number
  readonly scrollTop: number
  readonly tMin: number
  readonly tMax: number
  readonly rows: readonly DopeSheetRow[]
  readonly clip: AnimationClip | null
  readonly selectedIds: ReadonlySet<string>
  readonly currentTime: number
  readonly dragDeltaTime?: number
  readonly marquee?: DopeSheetMarquee | null
  readonly loopRange?: DopeSheetLoopRange
  readonly bookmarks?: readonly number[]
  readonly palette?: DopeSheetPalette
}): void {
  const palette = opts.palette ?? resolveDopeSheetPalette()
  opts.ctx.fillStyle = palette.bgBase
  opts.ctx.fillRect(0, 0, opts.width, opts.height)
  drawVisibleRows({ ...opts, dragDeltaTime: opts.dragDeltaTime ?? 0, palette })
  drawRulerAndGrid({ ...opts, palette })
  drawMarqueeAndPlayhead({ ...opts, marquee: opts.marquee ?? null, palette })
}
