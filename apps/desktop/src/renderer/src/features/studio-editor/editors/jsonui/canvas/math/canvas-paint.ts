/** JSON UI 高清双层画布绘制：原生分辨率 DrawList 直出（无 2x 压扁）+ 离线标签图片缓存 + 锐利回退光栅。 */
import type {
  JsonUiSceneDrawOp,
  JsonUiSceneLabel,
  JsonUiSceneView
} from '../../../../../../../../shared/dto/studio-editor'
import {
  blitSharpPixelArt,
  computeBedrockInkOffsetY,
  drawCachedLabelBitmap,
  drawNativeImagePatch,
  isExactIntegerUpscale,
  releaseResampleScratch,
  snapPixelEdge,
  TEXT_REF_SCALE,
  wrapFormattedLines,
  type FontProvider,
  type RgbaTuple,
  type TextureProvider
} from '../../rendering'

export { computeBedrockInkOffsetY, TEXT_REF_SCALE, wrapFormattedLines }

const MAX_CANVAS_BACKING_DIM = 4096

interface CachedSourceBuffer {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  imageData: ImageData
  rgbaRef: Uint8Array | null
}

let cachedSource: CachedSourceBuffer | null = null
let cachedResampled: ImageData | null = null

export function releaseCanvasPaintCache(): void {
  if (cachedSource) {
    cachedSource.canvas.width = 0
    cachedSource.canvas.height = 0
    cachedSource.rgbaRef = null
    cachedSource = null
  }
  cachedResampled = null
  releaseResampleScratch()
}

function resolveSourceCanvas(
  rgba: Uint8Array,
  srcW: number,
  srcH: number
): HTMLCanvasElement | null {
  if (!cachedSource || cachedSource.canvas.width !== srcW || cachedSource.canvas.height !== srcH) {
    const canvas = cachedSource?.canvas ?? document.createElement('canvas')
    canvas.width = srcW
    canvas.height = srcH
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    cachedSource = { canvas, ctx, imageData: ctx.createImageData(srcW, srcH), rgbaRef: null }
  }
  if (cachedSource.rgbaRef !== rgba) {
    cachedSource.imageData.data.set(rgba)
    cachedSource.ctx.putImageData(cachedSource.imageData, 0, 0)
    cachedSource.rgbaRef = rgba
  }
  return cachedSource.canvas
}

function resolveResampledBuffer(
  ctx: CanvasRenderingContext2D,
  dstW: number,
  dstH: number
): ImageData {
  if (!cachedResampled || cachedResampled.width !== dstW || cachedResampled.height !== dstH) {
    cachedResampled = ctx.createImageData(dstW, dstH)
  }
  return cachedResampled
}

function rgbaCss(c: RgbaTuple): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c[3] / 255})`
}

function applyLogicalClip(
  ctx: CanvasRenderingContext2D,
  clip: readonly [number, number, number, number] | null,
  pixelScale: number
): void {
  if (!clip) return
  const x0 = snapPixelEdge(clip[0] * pixelScale)
  const y0 = snapPixelEdge(clip[1] * pixelScale)
  const x1 = snapPixelEdge(clip[2] * pixelScale)
  const y1 = snapPixelEdge(clip[3] * pixelScale)
  ctx.beginPath()
  ctx.rect(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0))
  ctx.clip()
}

function paintGradientOp(
  ctx: CanvasRenderingContext2D,
  op: Extract<JsonUiSceneDrawOp, { readonly kind: 'gradient' }>,
  pixelScale: number
): void {
  const x0 = snapPixelEdge(op.dst[0] * pixelScale)
  const y0 = snapPixelEdge(op.dst[1] * pixelScale)
  const x1 = snapPixelEdge((op.dst[0] + op.dst[2]) * pixelScale)
  const y1 = snapPixelEdge((op.dst[1] + op.dst[3]) * pixelScale)
  if (x1 <= x0 || y1 <= y0) return
  ctx.save()
  applyLogicalClip(ctx, op.clip, pixelScale)
  const grad = op.horizontal
    ? ctx.createLinearGradient(x0, y0, x1, y0)
    : ctx.createLinearGradient(x0, y0, x0, y1)
  grad.addColorStop(0, rgbaCss(op.color1))
  grad.addColorStop(1, rgbaCss(op.color2))
  ctx.fillStyle = grad
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
  ctx.restore()
}

export function paintDrawOpsList(
  ctx: CanvasRenderingContext2D,
  source: {
    readonly drawOps: readonly JsonUiSceneDrawOp[]
    readonly labels: readonly JsonUiSceneLabel[]
  },
  opts: {
    readonly pixelScale: number
    readonly textures: TextureProvider
    readonly fonts?: FontProvider
    readonly fontVersion?: number
  }
): void {
  for (const op of source.drawOps) {
    if (op.kind === 'label') {
      const label = source.labels[op.labelIndex]
      if (label) {
        drawCachedLabelBitmap(ctx, label, {
          pixelScale: opts.pixelScale,
          fonts: opts.fonts,
          fontVersion: opts.fontVersion
        })
      }
      continue
    }
    if (op.kind === 'gradient') {
      paintGradientOp(ctx, op, opts.pixelScale)
      continue
    }
    const tex = opts.textures.getTexture(op.texture)
    if (!tex) continue
    ctx.save()
    applyLogicalClip(ctx, op.clip, opts.pixelScale)
    drawNativeImagePatch(ctx, tex, {
      src: op.src,
      dst: op.dst,
      flipX: Boolean(op.flipX),
      flipY: Boolean(op.flipY),
      tint: op.tint,
      alpha: op.alpha,
      pixelScale: opts.pixelScale,
      cache: opts.textures
    })
    ctx.restore()
  }
}

export function computeCanvasBackingMetrics(
  logical: readonly [number, number],
  zoom: number,
  dpr: number
): { readonly dstW: number; readonly dstH: number; readonly pixelScale: number } {
  const safeDpr = Math.max(1, Math.min(3, dpr || 1))
  const cssW = Math.max(1, Math.round(logical[0] * zoom))
  const cssH = Math.max(1, Math.round(logical[1] * zoom))
  let dstW = Math.max(1, Math.round(cssW * safeDpr))
  let dstH = Math.max(1, Math.round(cssH * safeDpr))
  if (dstW > MAX_CANVAS_BACKING_DIM || dstH > MAX_CANVAS_BACKING_DIM) {
    const ratio = Math.min(MAX_CANVAS_BACKING_DIM / dstW, MAX_CANVAS_BACKING_DIM / dstH)
    dstW = Math.max(1, Math.min(MAX_CANVAS_BACKING_DIM, Math.floor(dstW * ratio)))
    dstH = Math.max(1, Math.min(MAX_CANVAS_BACKING_DIM, Math.floor(dstH * ratio)))
  }
  return { dstW, dstH, pixelScale: dstW / Math.max(1, logical[0]) }
}

function paintRasterFallback(
  ctx: CanvasRenderingContext2D,
  sc: JsonUiSceneView,
  opts: {
    readonly dstW: number
    readonly dstH: number
    readonly pixelScale: number
    readonly fonts?: FontProvider
    readonly fontVersion?: number
  }
): void {
  const { dstW, dstH, pixelScale } = opts
  const srcW = sc.width * sc.scale
  const srcH = sc.height * sc.scale
  if (sc.rgba.byteLength !== srcW * srcH * 4) {
    ctx.fillStyle = '#14161A'
    ctx.fillRect(0, 0, dstW, dstH)
  } else if (isExactIntegerUpscale([srcW, srcH], [dstW, dstH])) {
    ctx.fillStyle = '#14161A'
    ctx.fillRect(0, 0, dstW, dstH)
    const sourceCanvas = resolveSourceCanvas(sc.rgba, srcW, srcH)
    if (sourceCanvas) {
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(sourceCanvas, 0, 0, dstW, dstH)
    }
  } else {
    const resampled = resolveResampledBuffer(ctx, dstW, dstH)
    blitSharpPixelArt({
      src: sc.rgba,
      srcSize: [srcW, srcH],
      dst: resampled.data,
      dstSize: [dstW, dstH]
    })
    ctx.putImageData(resampled, 0, 0)
  }
  for (const label of sc.labels) {
    drawCachedLabelBitmap(ctx, label, {
      pixelScale,
      fonts: opts.fonts,
      fontVersion: opts.fontVersion
    })
  }
}

function canUseNativeDrawOps(
  sc: JsonUiSceneView,
  textures?: TextureProvider
): textures is TextureProvider {
  if (!textures || !sc.drawOps || sc.drawOps.length === 0) return false
  return textures.hasAll(sc.drawOps) || sc.rgba.byteLength === 0
}

export function paintSceneToCanvas(
  canvas: HTMLCanvasElement,
  sc: JsonUiSceneView,
  opts: {
    readonly zoom: number
    readonly fonts?: FontProvider
    readonly fontVersion?: number
    readonly textures?: TextureProvider
  }
): void {
  const { dstW, dstH, pixelScale } = computeCanvasBackingMetrics(
    [sc.width, sc.height],
    opts.zoom,
    window.devicePixelRatio || 1
  )
  if (canvas.width !== dstW) canvas.width = dstW
  if (canvas.height !== dstH) canvas.height = dstH
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  if (canUseNativeDrawOps(sc, opts.textures) && sc.drawOps) {
    if (cachedSource || cachedResampled) releaseCanvasPaintCache()
    ctx.fillStyle = '#14161A'
    ctx.fillRect(0, 0, dstW, dstH)
    paintDrawOpsList(
      ctx,
      { drawOps: sc.drawOps, labels: sc.labels },
      {
        pixelScale,
        textures: opts.textures,
        fonts: opts.fonts,
        fontVersion: opts.fontVersion
      }
    )
    return
  }
  paintRasterFallback(ctx, sc, {
    dstW,
    dstH,
    pixelScale,
    fonts: opts.fonts,
    fontVersion: opts.fontVersion
  })
}
