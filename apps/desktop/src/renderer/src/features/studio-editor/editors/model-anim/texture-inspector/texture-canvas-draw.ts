/** 纹理检视像素画布绘制：棋盘格底纹、最近邻像素渲染、Flipbook 框选与九宫格辅助线。 */
import type { DecodedRgbaBuffer, NineSliceConfig } from './texture-sidecar-helpers'

function readThemeVar(varName: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback
  const el = document.documentElement
  if (!el) return fallback
  const val = getComputedStyle(el).getPropertyValue(varName).trim()
  return val || fallback
}

function drawCheckerboard(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cell = 8
  const bgBase = readThemeVar('--nw-bg-base', 'dimgray')
  const bgRaised = readThemeVar('--nw-bg-raised', 'slategray')
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      const dark = ((x / cell + y / cell) & 1) === 0
      ctx.fillStyle = dark ? bgBase : bgRaised
      ctx.fillRect(x, y, cell, cell)
    }
  }
}

function drawPixelImage(
  ctx: CanvasRenderingContext2D,
  buf: DecodedRgbaBuffer,
  scale: number
): void {
  const off = document.createElement('canvas')
  off.width = buf.width
  off.height = buf.height
  const octx = off.getContext('2d')
  if (!octx) return
  const img = octx.createImageData(buf.width, buf.height)
  img.data.set(buf.rgba)
  octx.putImageData(img, 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(off, 0, 0, buf.width * scale, buf.height * scale)
}

function drawNineSliceOverlay(
  ctx: CanvasRenderingContext2D,
  ns: NineSliceConfig,
  dims: { readonly w: number; readonly h: number }
): void {
  const sx = dims.w / Math.max(1, ns.baseWidth)
  const sy = dims.h / Math.max(1, ns.baseHeight)
  ctx.strokeStyle = readThemeVar('--nw-gold', 'gold')
  ctx.lineWidth = 1
  ctx.setLineDash([4, 3])
  const lines = [
    [ns.left * sx, 0, ns.left * sx, dims.h],
    [dims.w - ns.right * sx, 0, dims.w - ns.right * sx, dims.h],
    [0, ns.top * sy, dims.w, ns.top * sy],
    [0, dims.h - ns.bottom * sy, dims.w, dims.h - ns.bottom * sy]
  ] as const
  for (const [x1, y1, x2, y2] of lines) {
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    ctx.stroke()
  }
  ctx.setLineDash([])
}

export function drawTextureInspectorCanvas(opts: {
  readonly canvas: HTMLCanvasElement
  readonly buffer: DecodedRgbaBuffer | null
  readonly zoom: number
  readonly frameIndex: number
  readonly totalFrames: number
  readonly nineSlice: NineSliceConfig | null
}): void {
  const { canvas, buffer, zoom, frameIndex, totalFrames, nineSlice } = opts
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  if (!buffer) {
    canvas.width = 128
    canvas.height = 128
    drawCheckerboard(ctx, 128, 128)
    return
  }
  const scale = Math.max(1, zoom)
  const w = buffer.width * scale
  const h = buffer.height * scale
  canvas.width = w
  canvas.height = h
  drawCheckerboard(ctx, w, h)
  drawPixelImage(ctx, buffer, scale)

  if (totalFrames > 1) {
    const frameH = buffer.width * scale
    const fy = (frameIndex % totalFrames) * frameH
    ctx.strokeStyle = readThemeVar('--nw-cyan', 'deepskyblue')
    ctx.lineWidth = 2
    ctx.strokeRect(1, fy + 1, w - 2, frameH - 2)
  }
  if (nineSlice) drawNineSliceOverlay(ctx, nineSlice, { w, h })
}
