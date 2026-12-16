/** 曲线编辑器 Canvas 2D 绘制与命中测试：XYZ 三轴曲线、防过冲采样与贝塞尔手柄渲染。 */
import type { BoneChannel, BoneTrack, Keyframe } from '@workbench/mc-model-anim-engine'
import { readCanvasThemeVar } from '../dope-sheet/dope-sheet-draw'
import { readKeyframeVec3, sampleChannelCurvePoints } from './timeline-graph-ops'

const GRAPH_VALUE_GUTTER = 44
const GRAPH_TIME_HEADER = 22

export interface GraphEditorPalette {
  readonly bgBase: string
  readonly bgRaised: string
  readonly border: string
  readonly borderStrong: string
  readonly text2: string
  readonly primary: string
  readonly cyan: string
  readonly warning: string
  readonly axes: readonly [string, string, string]
}

export interface GraphHandleTarget {
  readonly keyframeId: string
  readonly axis: 0 | 1 | 2
  readonly side: 'left' | 'right'
}

export interface GraphViewportBounds {
  readonly tMin: number
  readonly tMax: number
  readonly vMin: number
  readonly vMax: number
  readonly width: number
  readonly height: number
}

export function resolveGraphEditorPalette(): GraphEditorPalette {
  return {
    bgBase: readCanvasThemeVar('--nw-bg-base', 'dimgray'),
    bgRaised: readCanvasThemeVar('--nw-bg-raised', 'slategray'),
    border: readCanvasThemeVar('--nw-border', 'gray'),
    borderStrong: readCanvasThemeVar('--nw-border-strong', 'darkgray'),
    text2: readCanvasThemeVar('--nw-text-2', 'gainsboro'),
    primary: readCanvasThemeVar('--nw-primary', 'white'),
    cyan: readCanvasThemeVar('--nw-cyan', 'deepskyblue'),
    warning: readCanvasThemeVar('--nw-warning', 'darkorange'),
    axes: [
      readCanvasThemeVar('--nw-error', 'crimson'),
      readCanvasThemeVar('--nw-success', 'forestgreen'),
      readCanvasThemeVar('--nw-info', 'dodgerblue')
    ]
  }
}

function graphTimeToX(time: number, b: GraphViewportBounds): number {
  const plotW = Math.max(1, b.width - GRAPH_VALUE_GUTTER)
  const span = Math.max(1e-4, b.tMax - b.tMin)
  return GRAPH_VALUE_GUTTER + ((time - b.tMin) / span) * plotW
}

export function graphXToTime(x: number, b: GraphViewportBounds): number {
  const plotW = Math.max(1, b.width - GRAPH_VALUE_GUTTER)
  return b.tMin + ((x - GRAPH_VALUE_GUTTER) / plotW) * Math.max(1e-4, b.tMax - b.tMin)
}

function graphValueToY(val: number, b: GraphViewportBounds): number {
  const plotH = Math.max(1, b.height - GRAPH_TIME_HEADER)
  const span = Math.max(1e-4, b.vMax - b.vMin)
  return GRAPH_TIME_HEADER + (1 - (val - b.vMin) / span) * plotH
}

export function graphYToValue(y: number, b: GraphViewportBounds): number {
  const plotH = Math.max(1, b.height - GRAPH_TIME_HEADER)
  const norm = 1 - (y - GRAPH_TIME_HEADER) / plotH
  return b.vMin + norm * Math.max(1e-4, b.vMax - b.vMin)
}

/** 计算给定轨道与可见轴的值域范围（含上下留白）。 */
export function computeGraphValueRange(
  track: BoneTrack | null,
  visibleAxes: readonly [boolean, boolean, boolean]
): readonly [number, number] {
  if (!track || track.keyframes.length === 0) return [-45, 45]
  let lo = Infinity
  let hi = -Infinity
  for (const kf of track.keyframes) {
    const pre = readKeyframeVec3(kf, track.channel, 'pre')
    const post = readKeyframeVec3(kf, track.channel, 'post')
    for (const axis of [0, 1, 2] as const) {
      if (!visibleAxes[axis]) continue
      lo = Math.min(lo, pre[axis], post[axis])
      hi = Math.max(hi, pre[axis], post[axis])
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [-10, 10]
  const span = Math.max(2, hi - lo)
  const pad = span * 0.25
  return [lo - pad, hi + pad]
}

function drawGraphGrid(
  ctx: CanvasRenderingContext2D,
  b: GraphViewportBounds,
  palette: GraphEditorPalette
): void {
  ctx.fillStyle = palette.bgBase
  ctx.fillRect(0, 0, b.width, b.height)
  ctx.fillStyle = palette.bgRaised
  ctx.fillRect(0, 0, GRAPH_VALUE_GUTTER, b.height)
  ctx.fillRect(0, 0, b.width, GRAPH_TIME_HEADER)

  ctx.strokeStyle = palette.border
  ctx.lineWidth = 1
  ctx.font = '12px monospace'
  ctx.textBaseline = 'middle'
  const vSteps = 4
  for (let i = 0; i <= vSteps; i++) {
    const v = b.vMin + ((b.vMax - b.vMin) * i) / vSteps
    const y = Math.round(graphValueToY(v, b)) + 0.5
    ctx.beginPath()
    ctx.moveTo(GRAPH_VALUE_GUTTER, y)
    ctx.lineTo(b.width, y)
    ctx.stroke()
    ctx.fillStyle = palette.text2
    ctx.fillText(v.toFixed(1), 4, Math.min(b.height - 8, Math.max(GRAPH_TIME_HEADER + 6, y)))
  }
  if (b.vMin <= 0 && b.vMax >= 0) {
    const y0 = Math.round(graphValueToY(0, b)) + 0.5
    ctx.strokeStyle = palette.borderStrong
    ctx.beginPath()
    ctx.moveTo(GRAPH_VALUE_GUTTER, y0)
    ctx.lineTo(b.width, y0)
    ctx.stroke()
  }

  ctx.textBaseline = 'top'
  const tSteps = Math.max(2, Math.floor((b.width - GRAPH_VALUE_GUTTER) / 80))
  for (let i = 0; i <= tSteps; i++) {
    const t = b.tMin + ((b.tMax - b.tMin) * i) / tSteps
    const x = Math.round(graphTimeToX(t, b)) + 0.5
    ctx.strokeStyle = palette.border
    ctx.beginPath()
    ctx.moveTo(x, GRAPH_TIME_HEADER)
    ctx.lineTo(x, b.height)
    ctx.stroke()
    ctx.fillStyle = palette.text2
    ctx.fillText(`${t.toFixed(2)}s`, x + 3, 4)
  }
}

function getHandleScreenPoints(opts: {
  readonly kf: Keyframe
  readonly axis: 0 | 1 | 2
  readonly channel: BoneChannel
  readonly bounds: GraphViewportBounds
}): {
  readonly kx: number
  readonly ky: number
  readonly rx: number
  readonly ry: number
  readonly lx: number
  readonly ly: number
} {
  const val = readKeyframeVec3(opts.kf, opts.channel, 'post')[opts.axis]
  const kx = graphTimeToX(opts.kf.time, opts.bounds)
  const ky = graphValueToY(val, opts.bounds)
  const rt = opts.kf.bezierRightTime?.[opts.axis] ?? 0.25
  const rv = opts.kf.bezierRightValue?.[opts.axis] ?? 0
  const lt = opts.kf.bezierLeftTime?.[opts.axis] ?? -0.25
  const lv = opts.kf.bezierLeftValue?.[opts.axis] ?? 0
  return {
    kx,
    ky,
    rx: graphTimeToX(opts.kf.time + rt, opts.bounds),
    ry: graphValueToY(val + rv, opts.bounds),
    lx: graphTimeToX(opts.kf.time + lt, opts.bounds),
    ly: graphValueToY(val + lv, opts.bounds)
  }
}

type CurveSampleList = ReturnType<typeof sampleChannelCurvePoints>
const trackCurveSampleCache = new WeakMap<BoneTrack, Map<string, CurveSampleList>>()

function readMemoizedCurveSamples(opts: {
  readonly track: BoneTrack
  readonly axis: 0 | 1 | 2
  readonly tMin: number
  readonly tMax: number
  readonly sampleCount: number
}): CurveSampleList {
  let byKey = trackCurveSampleCache.get(opts.track)
  if (!byKey) {
    byKey = new Map()
    trackCurveSampleCache.set(opts.track, byKey)
  }
  const key = `${opts.axis}:${opts.tMin}:${opts.tMax}:${opts.sampleCount}`
  const hit = byKey.get(key)
  if (hit) return hit
  if (byKey.size >= 16) byKey.clear()
  const computed = sampleChannelCurvePoints(opts)
  byKey.set(key, computed)
  return computed
}

function drawAxisCurveAndNodes(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly track: BoneTrack
  readonly axis: 0 | 1 | 2
  readonly bounds: GraphViewportBounds
  readonly color: string
  readonly selectedKfId: string | null
  readonly palette: GraphEditorPalette
}): void {
  const { ctx, track, axis, bounds, color, palette } = opts
  const samples = readMemoizedCurveSamples({
    track,
    axis,
    tMin: bounds.tMin,
    tMax: bounds.tMax,
    sampleCount: Math.max(48, Math.floor((bounds.width - GRAPH_VALUE_GUTTER) / 3))
  })
  if (samples.length > 1) {
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.beginPath()
    samples.forEach((pt, idx) => {
      const x = graphTimeToX(pt.time, bounds)
      const y = graphValueToY(pt.value, bounds)
      if (idx === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.stroke()
  }

  for (const kf of track.keyframes) {
    const pts = getHandleScreenPoints({ kf, axis, channel: track.channel, bounds })
    const isSel = kf.id === opts.selectedKfId
    if (isSel) {
      ctx.strokeStyle = palette.text2
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(pts.lx, pts.ly)
      ctx.lineTo(pts.kx, pts.ky)
      ctx.lineTo(pts.rx, pts.ry)
      ctx.stroke()
      for (const [hx, hy] of [
        [pts.lx, pts.ly],
        [pts.rx, pts.ry]
      ] as const) {
        ctx.fillStyle = palette.warning
        ctx.beginPath()
        ctx.arc(hx, hy, 4, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.fillStyle = isSel ? palette.primary : color
    ctx.strokeStyle = palette.bgBase
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(pts.kx, pts.ky, isSel ? 5 : 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
}

function hitTestTrackAxis(opts: {
  readonly x: number
  readonly y: number
  readonly track: BoneTrack
  readonly axis: 0 | 1 | 2
  readonly selectedKfId: string | null
  readonly bounds: GraphViewportBounds
}):
  | { readonly kind: 'handle'; readonly handle: GraphHandleTarget }
  | { readonly kind: 'keyframe'; readonly keyframeId: string; readonly axis: 0 | 1 | 2 }
  | null {
  for (const kf of opts.track.keyframes) {
    const pts = getHandleScreenPoints({
      kf,
      axis: opts.axis,
      channel: opts.track.channel,
      bounds: opts.bounds
    })
    if (kf.id === opts.selectedKfId && Math.hypot(opts.x - pts.rx, opts.y - pts.ry) <= 7) {
      return { kind: 'handle', handle: { keyframeId: kf.id, axis: opts.axis, side: 'right' } }
    }
    if (kf.id === opts.selectedKfId && Math.hypot(opts.x - pts.lx, opts.y - pts.ly) <= 7) {
      return { kind: 'handle', handle: { keyframeId: kf.id, axis: opts.axis, side: 'left' } }
    }
    if (Math.hypot(opts.x - pts.kx, opts.y - pts.ky) <= 7) {
      return { kind: 'keyframe', keyframeId: kf.id, axis: opts.axis }
    }
  }
  return null
}

/** 命中测试贝塞尔手柄或关键帧节点。 */
export function hitTestGraphControl(opts: {
  readonly x: number
  readonly y: number
  readonly track: BoneTrack | null
  readonly visibleAxes: readonly [boolean, boolean, boolean]
  readonly selectedKfId: string | null
  readonly bounds: GraphViewportBounds
}):
  | { readonly kind: 'handle'; readonly handle: GraphHandleTarget }
  | { readonly kind: 'keyframe'; readonly keyframeId: string; readonly axis: 0 | 1 | 2 }
  | null {
  if (!opts.track) return null
  for (const axis of [0, 1, 2] as const) {
    if (!opts.visibleAxes[axis]) continue
    const hit = hitTestTrackAxis({
      x: opts.x,
      y: opts.y,
      track: opts.track,
      axis,
      selectedKfId: opts.selectedKfId,
      bounds: opts.bounds
    })
    if (hit) return hit
  }
  return null
}

/** 绘制 Canvas 2D 曲线编辑器。 */
export function drawGraphEditorCanvas(opts: {
  readonly ctx: CanvasRenderingContext2D
  readonly bounds: GraphViewportBounds
  readonly track: BoneTrack | null
  readonly visibleAxes: readonly [boolean, boolean, boolean]
  readonly selectedKfId: string | null
  readonly currentTime: number
  readonly palette?: GraphEditorPalette
}): void {
  const palette = opts.palette ?? resolveGraphEditorPalette()
  drawGraphGrid(opts.ctx, opts.bounds, palette)
  opts.ctx.save()
  opts.ctx.beginPath()
  opts.ctx.rect(
    GRAPH_VALUE_GUTTER,
    GRAPH_TIME_HEADER,
    Math.max(1, opts.bounds.width - GRAPH_VALUE_GUTTER),
    Math.max(1, opts.bounds.height - GRAPH_TIME_HEADER)
  )
  opts.ctx.clip()
  if (opts.track) {
    for (const axis of [0, 1, 2] as const) {
      if (!opts.visibleAxes[axis]) continue
      drawAxisCurveAndNodes({
        ctx: opts.ctx,
        track: opts.track,
        axis,
        bounds: opts.bounds,
        color: palette.axes[axis],
        selectedKfId: opts.selectedKfId,
        palette
      })
    }
  }
  const px = graphTimeToX(opts.currentTime, opts.bounds)
  if (px >= GRAPH_VALUE_GUTTER && px <= opts.bounds.width) {
    opts.ctx.fillStyle = palette.cyan
    opts.ctx.fillRect(
      Math.round(px) - 1,
      GRAPH_TIME_HEADER,
      2,
      opts.bounds.height - GRAPH_TIME_HEADER
    )
  }
  opts.ctx.restore()
}
