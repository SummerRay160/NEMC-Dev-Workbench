/** 画布两级梯队命中检测：裁剪过滤、贴图 Alpha 穿透、可见实控优先于透明容器与非霸权聚焦保护。 */
import type {
  JsonUiControlKind,
  JsonUiSceneDrawOp,
  JsonUiSceneLabel,
  JsonUiSceneNode
} from '../../../../../../../../shared/dto/studio-editor'
import type { TextureProvider } from '../../rendering'

type HitTier = 'visual' | 'container' | 'screen'

export interface HitCandidate {
  readonly node: JsonUiSceneNode
  readonly tier: HitTier
  readonly transparentPixel: boolean
  readonly order: number
}

export interface HitTestOptions {
  readonly focusedPath?: string | null
  readonly editablePaths?: ReadonlySet<string>
  readonly drawOps?: readonly JsonUiSceneDrawOp[]
  readonly labels?: readonly JsonUiSceneLabel[]
  readonly textures?: TextureProvider
  readonly zoom?: number
}

const SCREEN_KINDS = new Set<JsonUiControlKind>(['screen', 'base_screen'])
const CONTAINER_KINDS = new Set<JsonUiControlKind>([
  'panel',
  'stack_panel',
  'input_panel',
  'scroll_view',
  'grid',
  'unknown'
])

const TIER_RANK: Readonly<Record<HitTier, number>> = { visual: 2, container: 1, screen: 0 }

function pointInRect(
  rect: readonly [number, number, number, number],
  pt: readonly [number, number]
): boolean {
  return (
    rect[2] > 0 &&
    rect[3] > 0 &&
    pt[0] >= rect[0] &&
    pt[0] <= rect[0] + rect[2] &&
    pt[1] >= rect[1] &&
    pt[1] <= rect[1] + rect[3]
  )
}

function pointInClip(
  clip: readonly [number, number, number, number] | null,
  pt: readonly [number, number]
): boolean {
  if (!clip) return true
  if (clip[2] <= clip[0] || clip[3] <= clip[1]) return false
  return pt[0] >= clip[0] && pt[0] <= clip[2] && pt[1] >= clip[1] && pt[1] <= clip[3]
}

function isNearNodeBorder(
  node: JsonUiSceneNode,
  pt: readonly [number, number],
  margin: number
): boolean {
  const [x, y, w, h] = node.rect
  const clamped = Math.min(margin, w / 4, h / 4)
  if (clamped <= 0) return false
  return (
    pt[0] - x <= clamped ||
    x + w - pt[0] <= clamped ||
    pt[1] - y <= clamped ||
    y + h - pt[1] <= clamped
  )
}

function opBelongsToNode(
  op: Extract<JsonUiSceneDrawOp, { readonly kind: 'image' }>,
  node: JsonUiSceneNode
): boolean {
  if (op.texture !== node.texture) return false
  const [nx, ny, nw, nh] = node.rect
  const [dx, dy, dw, dh] = op.dst
  return dx >= nx - 1 && dy >= ny - 1 && dx + dw <= nx + nw + 1 && dy + dh <= ny + nh + 1
}

function sampleOpPixelOpaque(
  op: Extract<JsonUiSceneDrawOp, { readonly kind: 'image' }>,
  pt: readonly [number, number],
  textures: TextureProvider
): boolean | null {
  if (op.alpha <= 0) return false
  const tex = textures.getTexture(op.texture)
  const rgba = tex?.getRgba()
  if (!tex || !rgba || tex.width <= 0 || tex.height <= 0) return null
  const rawU = op.dst[2] > 0 ? (pt[0] - op.dst[0]) / op.dst[2] : 0
  const rawV = op.dst[3] > 0 ? (pt[1] - op.dst[1]) / op.dst[3] : 0
  const u = Math.min(1, Math.max(0, op.flipX ? 1 - rawU : rawU))
  const v = Math.min(1, Math.max(0, op.flipY ? 1 - rawV : rawV))
  const sx = Math.min(tex.width - 1, Math.max(0, Math.floor(op.src[0] + u * op.src[2])))
  const sy = Math.min(tex.height - 1, Math.max(0, Math.floor(op.src[1] + v * op.src[3])))
  const a = rgba[(sy * tex.width + sx) * 4 + 3] ?? 0
  return a * op.alpha > 0
}

function matchingImageOps(
  node: JsonUiSceneNode,
  pt: readonly [number, number],
  drawOps: readonly JsonUiSceneDrawOp[]
): readonly Extract<JsonUiSceneDrawOp, { readonly kind: 'image' }>[] {
  return drawOps.filter(
    (op): op is Extract<JsonUiSceneDrawOp, { readonly kind: 'image' }> =>
      op.kind === 'image' &&
      opBelongsToNode(op, node) &&
      pointInRect(op.dst, pt) &&
      pointInClip(op.clip, pt)
  )
}

/** 采样贴图在点击位置的透明度；返回 false 表示明确命中纯透明像素，null 表示无贴图数据。 */
function isImageOpaqueAt(
  node: JsonUiSceneNode,
  pt: readonly [number, number],
  opts: HitTestOptions
): boolean | null {
  if (!node.texture || !opts.drawOps?.length || !opts.textures) return null
  const ops = matchingImageOps(node, pt, opts.drawOps)
  if (ops.length === 0) return null
  for (const op of ops) {
    const opaque = sampleOpPixelOpaque(op, pt, opts.textures)
    if (opaque === null) return null
    if (opaque) return true
  }
  return false
}

function hasVisibleLabelAt(
  node: JsonUiSceneNode,
  pt: readonly [number, number],
  labels: readonly JsonUiSceneLabel[] | undefined
): boolean {
  if (labels?.length) {
    const matched = labels.find((l) => l.nodePath === node.path)
    if (matched) return pointInClip(matched.clip, pt) && matched.text.length > 0
  }
  return Boolean(node.text && node.text.length > 0)
}

function classifyCandidate(
  node: JsonUiSceneNode,
  pt: readonly [number, number],
  opts: HitTestOptions
): { readonly tier: HitTier; readonly transparentPixel: boolean } {
  if (SCREEN_KINDS.has(node.type) || node.parentPath === null) {
    return { tier: 'screen', transparentPixel: false }
  }
  if (CONTAINER_KINDS.has(node.type)) {
    return { tier: 'container', transparentPixel: false }
  }
  if (node.type === 'image') {
    if (!node.texture) return { tier: 'container', transparentPixel: true }
    const opaque = isImageOpaqueAt(node, pt, opts)
    return opaque === false
      ? { tier: 'container', transparentPixel: true }
      : { tier: 'visual', transparentPixel: false }
  }
  if (node.type === 'label') {
    const visible = hasVisibleLabelAt(node, pt, opts.labels)
    return visible
      ? { tier: 'visual', transparentPixel: false }
      : { tier: 'container', transparentPixel: true }
  }
  return { tier: 'visual', transparentPixel: false }
}

const pathDepth = (path: string): number => path.split('/').length

function compareCandidates(a: HitCandidate, b: HitCandidate): number {
  const tierDiff = TIER_RANK[b.tier] - TIER_RANK[a.tier]
  if (tierDiff !== 0) return tierDiff
  if (b.node.layer !== a.node.layer) return b.node.layer - a.node.layer
  const areaA = a.node.rect[2] * a.node.rect[3]
  const areaB = b.node.rect[2] * b.node.rect[3]
  if (areaA !== areaB) return areaA - areaB
  const depthDiff = pathDepth(b.node.path) - pathDepth(a.node.path)
  if (depthDiff !== 0) return depthDiff
  return b.order - a.order
}

/** 收集点击坐标处全部可见且未被裁剪的命中节点，按两级梯队与层级/紧致面积降序排列。 */
export function collectHitStack(
  nodes: readonly JsonUiSceneNode[],
  point: readonly [number, number],
  opts: HitTestOptions = {}
): readonly HitCandidate[] {
  const hits: HitCandidate[] = []
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]
    if (
      !node ||
      !node.visible ||
      !pointInRect(node.rect, point) ||
      !pointInClip(node.clip, point)
    ) {
      continue
    }
    const { tier, transparentPixel } = classifyCandidate(node, point, opts)
    hits.push({ node, tier, transparentPixel, order: i })
  }
  hits.sort(compareCandidates)
  return hits
}

function findEditableCompositeAncestor(
  node: JsonUiSceneNode,
  hits: readonly HitCandidate[],
  editablePaths: ReadonlySet<string>
): JsonUiSceneNode | null {
  const hitByPath = new Map(hits.map((h) => [h.node.path, h.node]))
  let cur: string | null = node.parentPath
  while (cur) {
    const candidate = hitByPath.get(cur)
    if (
      candidate &&
      candidate.parentPath !== null &&
      !SCREEN_KINDS.has(candidate.type) &&
      editablePaths.has(candidate.path)
    ) {
      return candidate
    }
    cur = candidate?.parentPath ?? (cur.includes('/') ? cur.slice(0, cur.lastIndexOf('/')) : null)
  }
  return null
}

const isDescendantPath = (child: string, ancestor: string): boolean =>
  child.startsWith(`${ancestor}/`)

function shouldKeepFocused(
  focused: HitCandidate,
  top: HitCandidate,
  ctx: { readonly point: readonly [number, number]; readonly opts: HitTestOptions }
): boolean {
  if (focused.tier === 'screen') return false
  if (focused.node.path === top.node.path) return true
  const borderMargin = Math.max(4, Math.round(6 / Math.max(0.25, ctx.opts.zoom ?? 1)))
  if (isNearNodeBorder(focused.node, ctx.point, borderMargin)) return true
  if (focused.tier === 'container' && top.tier === 'visual') return false
  if (isDescendantPath(top.node.path, focused.node.path) && top.tier === 'visual') return false
  return true
}

function normalizeOpts(focusOrOpts?: string | null | HitTestOptions): HitTestOptions {
  return typeof focusOrOpts === 'string' || focusOrOpts == null
    ? { focusedPath: focusOrOpts }
    : focusOrOpts
}

/** 单击与悬停命中：两级梯队排序 + 非霸权聚焦保护 + 复合只读子控件上提至可编辑宿主。 */
export function hitTestSceneNode(
  nodes: readonly JsonUiSceneNode[],
  point: readonly [number, number],
  focusOrOpts?: string | null | HitTestOptions
): JsonUiSceneNode | null {
  const opts = normalizeOpts(focusOrOpts)
  const hits = collectHitStack(nodes, point, opts)
  const top = hits[0]
  if (!top) return null
  if (opts.focusedPath) {
    const focused = hits.find((h) => h.node.path === opts.focusedPath)
    if (focused && shouldKeepFocused(focused, top, { point, opts })) return focused.node
  }
  if (opts.editablePaths && !opts.editablePaths.has(top.node.path)) {
    const promoted = findEditableCompositeAncestor(top.node, hits, opts.editablePaths)
    if (promoted) return promoted
  }
  return top.node
}

/** 双击穿透：沿与单击完全一致的命中栈切换到同一坐标处的下一个控件。 */
export function hitTestNextUnderCursor(
  nodes: readonly JsonUiSceneNode[],
  point: readonly [number, number],
  focusOrOpts?: string | null | HitTestOptions
): JsonUiSceneNode | null {
  const opts = normalizeOpts(focusOrOpts)
  const hits = collectHitStack(nodes, point, opts)
  if (hits.length === 0) return null
  const currentPath = opts.focusedPath ?? null
  if (!currentPath) return hits[0]?.node ?? null
  const idx = hits.findIndex((h) => h.node.path === currentPath)
  if (idx < 0) return hits[0]?.node ?? null
  return hits[(idx + 1) % hits.length]?.node ?? null
}
