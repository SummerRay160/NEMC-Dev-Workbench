/** 摄影表画布指针命中、循环区间手柄拾取、框选计算与滚轮缩放平移辅助函数。 */
import type { AnimationClip } from '@workbench/mc-model-anim-engine'
import {
  canvasXToTime,
  DOPE_ROW_HEIGHT,
  DOPE_RULER_HEIGHT,
  timeToCanvasX,
  type DopeSheetLoopRange,
  type DopeSheetMarquee
} from './dope-sheet-draw'
import {
  buildSummaryBucketIndex,
  lowerBoundAggregatedTime,
  type AggregatedDiamond
} from './dope-sheet-summary'
import { hitTestDopeSheetMarquee, lowerBoundKeyframeTime, type DopeSheetRow } from '../timeline-ops'

export interface DopeKeyframeHit {
  readonly id: string
  readonly ids: readonly string[]
  readonly row: DopeSheetRow
}

export function hitLoopRangeHandle(opts: {
  readonly x: number
  readonly y: number
  readonly tMin: number
  readonly tMax: number
  readonly width: number
  readonly loopRange?: DopeSheetLoopRange
}): 'loop-start' | 'loop-end' | null {
  if (!opts.loopRange?.enabled || opts.y > DOPE_RULER_HEIGHT) return null
  const xStart = timeToCanvasX({
    time: opts.loopRange.start,
    tMin: opts.tMin,
    tMax: opts.tMax,
    width: opts.width
  })
  const xEnd = timeToCanvasX({
    time: opts.loopRange.end,
    tMin: opts.tMin,
    tMax: opts.tMax,
    width: opts.width
  })
  const dStart = Math.abs(opts.x - xStart)
  const dEnd = Math.abs(opts.x - xEnd)
  if (dStart > 7 && dEnd > 7) return null
  return dStart <= dEnd ? 'loop-start' : 'loop-end'
}

function hitAggregatedDiamonds(opts: {
  readonly items: readonly AggregatedDiamond[]
  readonly row: DopeSheetRow
  readonly x: number
  readonly tMin: number
  readonly tMax: number
  readonly width: number
}): DopeKeyframeHit | null {
  const tClick = canvasXToTime({ x: opts.x, tMin: opts.tMin, tMax: opts.tMax, width: opts.width })
  const pxToDt = (7 / Math.max(1, opts.width)) * Math.max(1e-4, opts.tMax - opts.tMin)
  let i = Math.max(0, lowerBoundAggregatedTime(opts.items, tClick - pxToDt) - 1)
  while (i < opts.items.length) {
    const item = opts.items[i]
    if (!item) break
    const kx = timeToCanvasX({
      time: item.time,
      tMin: opts.tMin,
      tMax: opts.tMax,
      width: opts.width
    })
    const firstId = item.keyframeIds[0]
    if (Math.abs(kx - opts.x) <= 7 && firstId !== undefined) {
      return { id: firstId, ids: item.keyframeIds, row: opts.row }
    }
    if (kx > opts.x + 12) break
    i++
  }
  return null
}

function hitChannelRowKeyframe(
  opts: {
    readonly x: number
    readonly tMin: number
    readonly tMax: number
    readonly width: number
    readonly clip: AnimationClip
  },
  row: DopeSheetRow
): DopeKeyframeHit | null {
  const tr = opts.clip.tracks.find(
    (item) =>
      item.boneName.toLowerCase() === row.boneName.toLowerCase() && item.channel === row.channel
  )
  if (!tr) return null
  const tClick = canvasXToTime({ x: opts.x, tMin: opts.tMin, tMax: opts.tMax, width: opts.width })
  const pxToDt = (7 / Math.max(1, opts.width)) * Math.max(1e-4, opts.tMax - opts.tMin)
  let i = Math.max(0, lowerBoundKeyframeTime(tr.keyframes, tClick - pxToDt) - 1)
  while (i < tr.keyframes.length) {
    const kf = tr.keyframes[i]
    if (!kf) break
    const kx = timeToCanvasX({ time: kf.time, tMin: opts.tMin, tMax: opts.tMax, width: opts.width })
    if (Math.abs(kx - opts.x) <= 7) return { id: kf.id, ids: [kf.id], row }
    if (kx > opts.x + 12) break
    i++
  }
  return null
}

export function hitDopeSheetKeyframe(opts: {
  readonly x: number
  readonly y: number
  readonly scrollTop: number
  readonly tMin: number
  readonly tMax: number
  readonly width: number
  readonly rows: readonly DopeSheetRow[]
  readonly clip: AnimationClip | null
}): DopeKeyframeHit | null {
  if (!opts.clip || opts.y < DOPE_RULER_HEIGHT) return null
  const rowIdx = Math.floor((opts.y - DOPE_RULER_HEIGHT + opts.scrollTop) / DOPE_ROW_HEIGHT)
  const row = opts.rows[rowIdx]
  if (!row) return null
  if (row.kind === 'summary' || (row.kind === 'bone' && !row.expanded)) {
    const index = buildSummaryBucketIndex(opts.clip)
    const items =
      row.kind === 'summary' ? index.summary : (index.byBone.get(row.boneName.toLowerCase()) ?? [])
    return hitAggregatedDiamonds({ items, row, ...opts })
  }
  return row.kind === 'channel' ? hitChannelRowKeyframe({ ...opts, clip: opts.clip }, row) : null
}

export function resolveMarqueeSelection(opts: {
  readonly box: DopeSheetMarquee
  readonly scrollTop: number
  readonly tMin: number
  readonly tMax: number
  readonly width: number
  readonly rows: readonly DopeSheetRow[]
  readonly clip: AnimationClip | null
}): Set<string> {
  return hitTestDopeSheetMarquee({
    rows: opts.rows,
    clip: opts.clip,
    minRow: Math.floor(
      (Math.min(opts.box.y0, opts.box.y1) - DOPE_RULER_HEIGHT + opts.scrollTop) / DOPE_ROW_HEIGHT
    ),
    maxRow: Math.floor(
      (Math.max(opts.box.y0, opts.box.y1) - DOPE_RULER_HEIGHT + opts.scrollTop) / DOPE_ROW_HEIGHT
    ),
    minTime: canvasXToTime({
      x: Math.min(opts.box.x0, opts.box.x1),
      tMin: opts.tMin,
      tMax: opts.tMax,
      width: opts.width
    }),
    maxTime: canvasXToTime({
      x: Math.max(opts.box.x0, opts.box.x1),
      tMin: opts.tMin,
      tMax: opts.tMax,
      width: opts.width
    })
  })
}

export function computeNextWheelView(opts: {
  readonly deltaX: number
  readonly deltaY: number
  readonly ctrlKey: boolean
  readonly shiftKey?: boolean
  readonly cursorX?: number
  readonly canvasWidth?: number
  readonly maxTime?: number
  readonly tMin: number
  readonly tMax: number
  readonly scrollTop: number
  readonly rowCount: number
  readonly canvasHeight: number
}): { readonly view?: readonly [number, number]; readonly scrollTop?: number } {
  const span = Math.max(0.1, opts.tMax - opts.tMin)
  const width = Math.max(1, opts.canvasWidth ?? 480)
  if (opts.ctrlKey) {
    const ratio = Math.max(0, Math.min(1, (opts.cursorX ?? width * 0.5) / width))
    const tCursor = opts.tMin + ratio * span
    const nextSpan = Math.min(120, Math.max(0.2, span * (opts.deltaY > 0 ? 1.15 : 0.87)))
    const nextMin = Math.max(0, tCursor - ratio * nextSpan)
    return { view: [nextMin, nextMin + nextSpan] }
  }
  if (opts.shiftKey || Math.abs(opts.deltaX) > Math.abs(opts.deltaY)) {
    const panDelta = Math.abs(opts.deltaX) > Math.abs(opts.deltaY) ? opts.deltaX : opts.deltaY
    const dt = (panDelta / Math.max(120, width)) * span * 0.8
    const maxStart = Math.max(0, (opts.maxTime ?? 120) - span)
    const nextMin = Math.max(0, Math.min(maxStart, opts.tMin + dt))
    return { view: [nextMin, nextMin + span] }
  }
  const maxScroll = Math.max(
    0,
    opts.rowCount * DOPE_ROW_HEIGHT - Math.max(0, opts.canvasHeight - DOPE_RULER_HEIGHT)
  )
  return { scrollTop: Math.min(maxScroll, Math.max(0, opts.scrollTop + opts.deltaY * 0.5)) }
}
