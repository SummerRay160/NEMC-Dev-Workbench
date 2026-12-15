/** 2D UV 映射检视画布绘制与双向面拾取：动态读取主题 token、缓存棋盘格图案、过滤禁用面。 */
import { getCurrentInstance, onBeforeUnmount, onMounted, watch, type Ref } from 'vue'
import {
  computeBoxFacePixelRects,
  type CubeFaceDir,
  type CubeNode,
  type ModelFormatProfile,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'

type FaceRectEntry = readonly [CubeFaceDir, readonly [number, number, number, number]]

const FACE_TOKEN_VARS: Readonly<
  Record<CubeFaceDir, { readonly varName: string; readonly fallback: string }>
> = {
  north: { varName: '--nw-info', fallback: 'dodgerblue' },
  south: { varName: '--nw-cyan', fallback: 'deepskyblue' },
  east: { varName: '--nw-error', fallback: 'crimson' },
  west: { varName: '--nw-warning', fallback: 'darkorange' },
  up: { varName: '--nw-success', fallback: 'forestgreen' },
  down: { varName: '--nw-gold', fallback: 'goldenrod' }
}

function readThemeVar(varName: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback
  const el = document.documentElement
  if (!el) return fallback
  const val = getComputedStyle(el).getPropertyValue(varName).trim()
  return val || fallback
}

const CHECKER_CELL = 8
let cachedTileKey = ''
let cachedTileCanvas: HTMLCanvasElement | null = null
const cachedPatterns = new WeakMap<
  CanvasRenderingContext2D,
  { readonly key: string; readonly pattern: CanvasPattern }
>()

function getCheckerTileCanvas(bgBase: string, bgRaised: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const key = `${bgBase}|${bgRaised}`
  if (cachedTileCanvas && cachedTileKey === key) return cachedTileCanvas
  const tile = document.createElement('canvas')
  tile.width = CHECKER_CELL * 2
  tile.height = CHECKER_CELL * 2
  const tctx = tile.getContext('2d')
  if (!tctx) return null
  tctx.fillStyle = bgBase
  tctx.fillRect(0, 0, CHECKER_CELL * 2, CHECKER_CELL * 2)
  tctx.fillStyle = bgRaised
  tctx.fillRect(CHECKER_CELL, 0, CHECKER_CELL, CHECKER_CELL)
  tctx.fillRect(0, CHECKER_CELL, CHECKER_CELL, CHECKER_CELL)
  cachedTileKey = key
  cachedTileCanvas = tile
  return tile
}

function getCheckerPattern(
  ctx: CanvasRenderingContext2D,
  bgBase: string,
  bgRaised: string
): CanvasPattern | null {
  const key = `${bgBase}|${bgRaised}`
  const existing = cachedPatterns.get(ctx)
  if (existing && existing.key === key) return existing.pattern
  const tile = getCheckerTileCanvas(bgBase, bgRaised)
  if (!tile || typeof ctx.createPattern !== 'function') return null
  const pattern = ctx.createPattern(tile, 'repeat')
  if (pattern) cachedPatterns.set(ctx, { key, pattern })
  return pattern
}

function drawCheckerboard(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const bgBase = readThemeVar('--nw-bg-base', 'dimgray')
  const bgRaised = readThemeVar('--nw-bg-raised', 'slategray')
  const pattern = getCheckerPattern(ctx, bgBase, bgRaised)
  if (pattern) {
    ctx.fillStyle = pattern
    ctx.fillRect(0, 0, w, h)
    return
  }
  for (let y = 0; y < h; y += CHECKER_CELL) {
    for (let x = 0; x < w; x += CHECKER_CELL) {
      const dark = ((x / CHECKER_CELL + y / CHECKER_CELL) & 1) === 0
      ctx.fillStyle = dark ? bgBase : bgRaised
      ctx.fillRect(x, y, CHECKER_CELL, CHECKER_CELL)
    }
  }
}

function drawUvRect(
  ctx: CanvasRenderingContext2D,
  r: {
    readonly x: number
    readonly y: number
    readonly w: number
    readonly h: number
    readonly color: string
    readonly activeColor: string
    readonly textColor: string
    readonly active: boolean
    readonly label: string
  }
): void {
  if (r.w <= 0 && r.h <= 0) return
  const rw = Math.max(2, r.w)
  const rh = Math.max(2, r.h)
  ctx.save?.()
  ctx.globalAlpha = r.active ? 0.34 : 0.16
  ctx.fillStyle = r.color
  ctx.fillRect(r.x, r.y, rw, rh)
  ctx.restore?.()
  ctx.strokeStyle = r.active ? r.activeColor : r.color
  ctx.lineWidth = r.active ? 2 : 1
  ctx.strokeRect(r.x + 0.5, r.y + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1))
  ctx.fillStyle = r.textColor
  ctx.font = '10px monospace'
  ctx.fillText(r.label, r.x + 3, r.y + 10)
}

function drawFaceRectsMap(
  ctx: CanvasRenderingContext2D,
  entries: readonly FaceRectEntry[],
  opts: { readonly sx: number; readonly sy: number; readonly selectedFace: string | null }
): void {
  const activeColor = readThemeVar('--nw-primary', 'white')
  const textColor = readThemeVar('--nw-text', 'white')
  for (const [dir, rect] of entries) {
    const tok = FACE_TOKEN_VARS[dir]
    const color = readThemeVar(tok.varName, tok.fallback)
    const minU = Math.min(rect[0], rect[2])
    const maxU = Math.max(rect[0], rect[2])
    const minV = Math.min(rect[1], rect[3])
    const maxV = Math.max(rect[1], rect[3])
    drawUvRect(ctx, {
      x: minU * opts.sx,
      y: minV * opts.sy,
      w: (maxU - minU) * opts.sx,
      h: (maxV - minV) * opts.sy,
      color,
      activeColor,
      textColor,
      active: opts.selectedFace === dir,
      label: dir[0]?.toUpperCase() ?? ''
    })
  }
}

function resolveUvSpaceSize(
  doc: SceneDocument,
  profile: ModelFormatProfile | null | undefined,
  activeTexId?: string | null
): readonly [number, number] {
  if (profile?.perTextureUvSize && activeTexId) {
    const tex = doc.textures.find((t) => t.id === activeTexId || t.path === activeTexId)
    if (tex && tex.uvWidth > 0 && tex.uvHeight > 0) return [tex.uvWidth, tex.uvHeight]
  }
  return [Math.max(1, doc.textureWidth), Math.max(1, doc.textureHeight)]
}

/** 计算方块可见面的 UV 像素矩形列表（供绘制与 2D 拾取共用）。 */
function computeCubeUvFaceRects(cube: CubeNode, boxUvFloatSize = false): readonly FaceRectEntry[] {
  if (cube.boxUv) {
    const size: [number, number, number] = [
      cube.to[0] - cube.from[0],
      cube.to[1] - cube.from[1],
      cube.to[2] - cube.from[2]
    ]
    const rects = computeBoxFacePixelRects(size, cube.uvOffset, {
      mirrorUv: cube.mirrorUv,
      boxUvFloatSize
    })
    return Object.entries(rects) as FaceRectEntry[]
  }
  return (Object.entries(cube.faces) as [CubeFaceDir, CubeNode['faces'][CubeFaceDir]][])
    .filter(([, face]) => face.enabled !== false)
    .map(([dir, face]) => [dir, face.uv] as const)
}

/** 命中测试 2D UV 画布坐标对应的方块面方向（逆绘制序命中，顶层优先）。 */
export function hitTestUvCanvasFace(opts: {
  readonly doc: SceneDocument
  readonly cube: CubeNode
  readonly profile?: ModelFormatProfile | null
  readonly activeTexId?: string | null
  readonly uNorm: number
  readonly vNorm: number
}): CubeFaceDir | null {
  const [uvW, uvH] = resolveUvSpaceSize(opts.doc, opts.profile, opts.activeTexId)
  const uPx = opts.uNorm * uvW
  const vPx = opts.vNorm * uvH
  const entries = computeCubeUvFaceRects(opts.cube, opts.profile?.boxUvFloatSize ?? false)
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    if (!entry) continue
    const [dir, rect] = entry
    const minU = Math.min(rect[0], rect[2])
    const maxU = Math.max(rect[0], rect[2])
    const minV = Math.min(rect[1], rect[3])
    const maxV = Math.max(rect[1], rect[3])
    if (uPx >= minU && uPx <= maxU && vPx >= minV && vPx <= maxV) {
      return dir
    }
  }
  return null
}

export function drawUvPreviewCanvas(opts: {
  readonly canvas: HTMLCanvasElement
  readonly doc: SceneDocument
  readonly cube: CubeNode | null
  readonly selectedFace: string | null
  readonly previewImg: HTMLImageElement | null
  readonly boxUvFloatSize?: boolean
  readonly profile?: ModelFormatProfile | null
  readonly activeTexId?: string | null
}): void {
  const { canvas, doc, cube, selectedFace, previewImg, boxUvFloatSize } = opts
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const cw = canvas.width
  const ch = canvas.height
  ctx.clearRect(0, 0, cw, ch)
  drawCheckerboard(ctx, cw, ch)
  ctx.imageSmoothingEnabled = false
  if (previewImg && previewImg.complete && previewImg.naturalWidth > 0) {
    ctx.drawImage(previewImg, 0, 0, cw, ch)
  }
  if (!cube) return

  const [uvW, uvH] = resolveUvSpaceSize(doc, opts.profile, opts.activeTexId)
  const sx = cw / uvW
  const sy = ch / uvH
  const entries = computeCubeUvFaceRects(
    cube,
    boxUvFloatSize ?? opts.profile?.boxUvFloatSize ?? false
  )
  drawFaceRectsMap(ctx, entries, { sx, sy, selectedFace })
}

/** 收集模型文档已绑定贴图及当前已解码的预览元数据。 */
export function resolveBoundTextureChips<TMeta>(
  doc: SceneDocument | null,
  textureMetaMap: ReadonlyMap<string, TMeta>
) {
  return (doc?.textures ?? []).map((tex) => ({
    tex,
    meta: textureMetaMap.get(tex.id) ?? textureMetaMap.get(tex.path)
  }))
}

function attachThemeRedrawObserver(redraw: () => void): void {
  let themeObserver: MutationObserver | null = null
  const start = (): void => {
    if (
      themeObserver ||
      typeof MutationObserver === 'undefined' ||
      typeof document === 'undefined'
    ) {
      return
    }
    themeObserver = new MutationObserver(() => redraw())
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme']
    })
  }
  const stop = (): void => {
    themeObserver?.disconnect()
    themeObserver = null
  }
  if (getCurrentInstance()) {
    onMounted(start)
    onBeforeUnmount(stop)
  }
}

/** 绑定 2D UV 画布与激活贴图预览图的重绘监听。 */
export function bindUvCanvasRedraw(opts: {
  readonly uvCanvasRef: Ref<HTMLCanvasElement | null>
  readonly activePreviewUrl: () => string | null
  readonly activeTexId: () => string | null
  readonly doc: () => SceneDocument | null
  readonly profile: () => ModelFormatProfile | null | undefined
  readonly selectedCube: () => CubeNode | null
  readonly selectedFaceDir: () => string | null
  readonly textureVersion: () => number
}): () => void {
  let previewImg: HTMLImageElement | null = null
  const redraw = (): void => {
    const d = opts.doc()
    if (!opts.uvCanvasRef.value || !d) return
    drawUvPreviewCanvas({
      canvas: opts.uvCanvasRef.value,
      doc: d,
      cube: opts.selectedCube(),
      selectedFace: opts.selectedFaceDir(),
      previewImg,
      boxUvFloatSize: opts.profile()?.boxUvFloatSize ?? false,
      profile: opts.profile(),
      activeTexId: opts.activeTexId()
    })
  }
  watch(
    opts.activePreviewUrl,
    (url) => {
      if (!url) {
        previewImg = null
        redraw()
        return
      }
      const img = new window.Image()
      img.onload = () => {
        previewImg = img
        redraw()
      }
      img.src = url
    },
    { immediate: true }
  )
  watch(
    [
      () => opts.doc()?.textureWidth,
      () => opts.doc()?.textureHeight,
      () => opts.doc()?.textures,
      () => opts.profile()?.boxUvFloatSize,
      () => opts.profile()?.perTextureUvSize,
      opts.selectedCube,
      opts.selectedFaceDir,
      opts.activeTexId,
      opts.textureVersion
    ],
    redraw
  )
  attachThemeRedrawObserver(redraw)
  return redraw
}
