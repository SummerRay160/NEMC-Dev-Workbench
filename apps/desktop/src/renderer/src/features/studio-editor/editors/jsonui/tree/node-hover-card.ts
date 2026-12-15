/** 节点树悬浮独立预览与信息卡辅助：按节点子树单独渲染（含隐藏与非画布控件）、LRU 缓存与防裁切定位。 */
import { watch, type InjectionKey, type Ref } from 'vue'
import { isOk } from '@workbench/shared'
import type {
  JsonUiNodePreviewView,
  JsonUiSceneNode,
  JsonUiSceneView
} from '../../../../../../../shared/dto/studio-editor'
import { studioEditorApi, type RenderParams } from '../../../studio-editor-api'
import { paintDrawOpsList } from '../canvas/math/canvas-paint'
import type { FontProvider, TextureProvider } from '../rendering'

export interface AnchorBox {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

export interface JsonUiNodePreviewHost {
  readonly fetchPreview: (nodePath: string) => Promise<JsonUiNodePreviewView | null>
  readonly fonts: FontProvider
  readonly fontVersion: Ref<number>
  readonly textures: TextureProvider
  readonly textureVersion: Ref<number>
}

export const JSONUI_NODE_PREVIEW_HOST_KEY: InjectionKey<JsonUiNodePreviewHost> = Symbol(
  'jsonui-node-preview-host'
)

export interface IsolatedPreviewLayout {
  readonly bounds: readonly [number, number, number, number]
  readonly drawRect: readonly [number, number, number, number]
  readonly logicalScale: number
}

const MAX_PREVIEW_CACHE = 48
const MAX_PREVIEW_ZOOM = 5
const STAGE_INNER_PAD = 8
const CHECKER_STEP = 8

function storePreviewCache(
  cache: Map<string, JsonUiNodePreviewView>,
  nodePath: string,
  view: JsonUiNodePreviewView
): void {
  cache.set(nodePath, view)
  while (cache.size > MAX_PREVIEW_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

interface PreviewHostDeps {
  readonly scene: Ref<JsonUiSceneView | null>
  readonly renderQuery: () => RenderParams
  readonly fonts: {
    readonly provider: FontProvider
    readonly fontVersion: Ref<number>
    readonly ensureGlyphPagesForLabels: (labels: JsonUiNodePreviewView['labels']) => Promise<void>
  }
  readonly textures: {
    readonly provider: TextureProvider
    readonly textureVersion: Ref<number>
    readonly ensureTexturesForDrawOps: (ops: JsonUiNodePreviewView['drawOps']) => Promise<void>
  }
}

async function fetchUncachedPreview(
  deps: PreviewHostDeps,
  nodePath: string,
  isStale: () => boolean
): Promise<JsonUiNodePreviewView | null> {
  const res = await studioEditorApi.previewJsonUiNode({ ...deps.renderQuery(), nodePath })
  if (!isOk(res) || isStale()) return null
  const view = res.value
  await Promise.all([
    view.drawOps.length > 0 ? deps.textures.ensureTexturesForDrawOps(view.drawOps) : undefined,
    view.labels.length > 0 ? deps.fonts.ensureGlyphPagesForLabels(view.labels) : undefined
  ])
  return isStale() ? null : view
}

export function createNodePreviewHost(deps: PreviewHostDeps): JsonUiNodePreviewHost {
  const cache = new Map<string, JsonUiNodePreviewView>()
  const inflight = new Map<string, Promise<JsonUiNodePreviewView | null>>()
  let sceneEpoch = 0
  watch(deps.scene, () => {
    sceneEpoch += 1
    cache.clear()
    inflight.clear()
  })

  function fetchPreview(nodePath: string): Promise<JsonUiNodePreviewView | null> {
    const cached = cache.get(nodePath)
    if (cached) {
      cache.delete(nodePath)
      cache.set(nodePath, cached)
      return Promise.resolve(cached)
    }
    const existing = inflight.get(nodePath)
    if (existing) return existing
    const epoch = sceneEpoch
    const task = fetchUncachedPreview(deps, nodePath, () => epoch !== sceneEpoch)
      .then((view) => {
        if (view && epoch === sceneEpoch) storePreviewCache(cache, nodePath, view)
        return view
      })
      .finally(() => {
        if (inflight.get(nodePath) === task) inflight.delete(nodePath)
      })
    inflight.set(nodePath, task)
    return task
  }

  return {
    fetchPreview,
    fonts: deps.fonts.provider,
    fontVersion: deps.fonts.fontVersion,
    textures: deps.textures.provider,
    textureVersion: deps.textures.textureVersion
  }
}

export function findSceneNodeForTreePath(
  path: string,
  sceneNodes: readonly JsonUiSceneNode[]
): JsonUiSceneNode | null {
  const exact = sceneNodes.find((n) => n.path === path)
  if (exact) return exact
  return sceneNodes.find((n) => n.path.endsWith(path)) ?? null
}

export function computeIsolatedPreviewLayout(
  bounds: readonly [number, number, number, number] | null,
  stageSize: readonly [number, number]
): IsolatedPreviewLayout | null {
  if (!bounds || bounds[2] <= 0 || bounds[3] <= 0) return null
  const [stageW, stageH] = stageSize
  const availW = Math.max(16, stageW - STAGE_INNER_PAD * 2)
  const availH = Math.max(16, stageH - STAGE_INNER_PAD * 2)
  const fitScale = Math.min(availW / bounds[2], availH / bounds[3], MAX_PREVIEW_ZOOM)
  const drawW = Math.max(1, Math.round(bounds[2] * fitScale))
  const drawH = Math.max(1, Math.round(bounds[3] * fitScale))
  const drawX = Math.round((stageW - drawW) / 2)
  const drawY = Math.round((stageH - drawH) / 2)
  return { bounds, drawRect: [drawX, drawY, drawW, drawH], logicalScale: drawW / bounds[2] }
}

export function formatTailPath(path: string, maxLen = 36): string {
  if (path.length <= maxLen) return path
  const segs = path.split('/').filter(Boolean)
  if (segs.length >= 2) {
    const tail = `…/${segs.at(-2)}/${segs.at(-1)}`
    if (tail.length <= maxLen) return tail
  }
  return `…${path.slice(-(maxLen - 1))}`
}

export function formatTextureTail(texture: string, maxLen = 32): string {
  const clean = texture.replaceAll('\\', '/')
  const segs = clean.split('/').filter(Boolean)
  const tail = segs.length >= 2 ? `${segs.at(-2)}/${segs.at(-1)}` : (segs[0] ?? clean)
  return tail.length <= maxLen ? tail : `…${tail.slice(-(maxLen - 1))}`
}

export function clampPopoverPosition(opts: {
  readonly anchor: AnchorBox
  readonly cardSize: readonly [number, number]
  readonly viewport: readonly [number, number]
}): { readonly left: number; readonly top: number } {
  const { anchor, cardSize, viewport } = opts
  const [cardW, cardH] = cardSize
  const [vw, vh] = viewport
  const margin = 10
  const gap = 12
  const preferRight = anchor.right + gap + cardW <= vw - margin
  const rawLeft = preferRight ? anchor.right + gap : anchor.left - gap - cardW
  const left = Math.max(margin, Math.min(vw - cardW - margin, Math.round(rawLeft)))
  const anchorMidY = (anchor.top + anchor.bottom) / 2
  const rawTop = anchorMidY - cardH * 0.35
  const top = Math.max(margin, Math.min(vh - cardH - margin, Math.round(rawTop)))
  return { left, top }
}

function paintCheckerboard(
  ctx: CanvasRenderingContext2D,
  rect: readonly [number, number, number, number],
  dpr: number
): void {
  const [x, y, w, h] = rect
  const step = Math.max(4, Math.round(CHECKER_STEP * dpr))
  ctx.fillStyle = '#181B20'
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#20242C'
  for (let py = 0; py < h; py += step) {
    const rowParity = Math.floor(py / step) & 1
    for (let px = rowParity * step; px < w; px += step * 2) {
      ctx.fillRect(x + px, y + py, Math.min(step, w - px), Math.min(step, h - py))
    }
  }
}

export function paintIsolatedNodePreview(
  canvas: HTMLCanvasElement,
  preview: JsonUiNodePreviewView,
  opts: {
    readonly layout: IsolatedPreviewLayout
    readonly stageSize: readonly [number, number]
    readonly textures: TextureProvider
    readonly fonts?: FontProvider
    readonly fontVersion?: number
  }
): void {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1))
  const [stageW, stageH] = opts.stageSize
  const physW = Math.max(1, Math.round(stageW * dpr))
  const physH = Math.max(1, Math.round(stageH * dpr))
  if (canvas.width !== physW) canvas.width = physW
  if (canvas.height !== physH) canvas.height = physH
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = '#111318'
  ctx.fillRect(0, 0, physW, physH)
  const { layout } = opts
  const physDraw: readonly [number, number, number, number] = [
    Math.round(layout.drawRect[0] * dpr),
    Math.round(layout.drawRect[1] * dpr),
    Math.max(1, Math.round(layout.drawRect[2] * dpr)),
    Math.max(1, Math.round(layout.drawRect[3] * dpr))
  ]
  paintCheckerboard(ctx, physDraw, dpr)
  const pixelScale = physDraw[2] / layout.bounds[2]
  ctx.save()
  ctx.beginPath()
  ctx.rect(physDraw[0], physDraw[1], physDraw[2], physDraw[3])
  ctx.clip()
  ctx.translate(
    physDraw[0] - layout.bounds[0] * pixelScale,
    physDraw[1] - layout.bounds[1] * pixelScale
  )
  paintDrawOpsList(ctx, preview, {
    pixelScale,
    textures: opts.textures,
    fonts: opts.fonts,
    fontVersion: opts.fontVersion
  })
  ctx.restore()
}
