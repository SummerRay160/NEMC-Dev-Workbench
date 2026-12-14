/** 场景纹理与动态帧解析：兼容基岩版 null 回退、Java #var 引用链与 .bbmodel 路径映射。 */
import type { CubeFaceFlipbookInfo } from './cube-geometry'
import type { CubeNode, SceneDocumentLike } from './node-types'

type TexMeta = SceneDocumentLike['textures'][number]

function findTextureMeta(
  key: string,
  textures: SceneDocumentLike['textures']
): TexMeta | undefined {
  const bare = key.startsWith('#') ? key.slice(1) : key
  return textures.find(
    (t) =>
      t.id === key || t.id === bare || t.path === key || t.relativePath === key || t.name === bare
  )
}

function lookupInAssetMap<T>(
  key: string,
  meta: TexMeta | undefined,
  assetMap: ReadonlyMap<string, T>
): T | null {
  const direct = assetMap.get(key)
  if (direct !== undefined) return direct
  if (!meta) return null
  for (const c of [meta.path, meta.relativePath, meta.id, meta.name]) {
    if (!c) continue
    const hit = assetMap.get(c)
    if (hit !== undefined) return hit
  }
  return null
}

function findTextureVarDef(
  key: string,
  textures: SceneDocumentLike['textures']
): TexMeta | undefined {
  const bare = key.startsWith('#') ? key.slice(1) : key
  return textures.find((t) => t.id === key || t.id === bare || t.name === bare)
}

function resolveChainedTextureKey(
  textureId: string,
  textures: SceneDocumentLike['textures']
): { readonly key: string; readonly meta: TexMeta | undefined } {
  let current = textureId
  let lastMeta: TexMeta | undefined
  for (let hop = 0; hop < 8; hop++) {
    if (!current.startsWith('#')) break
    const meta = findTextureVarDef(current, textures)
    if (!meta) break
    lastMeta = meta
    const next = meta.path ?? meta.relativePath ?? meta.id
    if (!next || next === current) break
    current = next
  }
  return { key: current, meta: findTextureMeta(current, textures) ?? lastMeta }
}

/** 从映射表解析贴图或像素资源：支持 null 回退首张、#var 多跳链及路径/ID 匹配。 */
export function resolveMappedTextureAsset<T>(
  textureId: string | null,
  doc: SceneDocumentLike,
  assetMap: ReadonlyMap<string, T> | undefined
): T | null {
  if (!assetMap) return null
  if (textureId === null) {
    const first = doc.textures[0]
    return first ? lookupInAssetMap(first.id, first, assetMap) : null
  }
  const { key, meta } = resolveChainedTextureKey(textureId, doc.textures)
  return lookupInAssetMap(key, meta, assetMap)
}

/** 解析纹理元信息：支持 null 回退首张及 #var 多跳链。 */
export function findResolvedTextureMeta(
  textureId: string | null,
  doc: SceneDocumentLike
): TexMeta | undefined {
  if (textureId === null) return doc.textures[0]
  return resolveChainedTextureKey(textureId, doc.textures).meta
}

function layerRoleRank(role: TexMeta['layerRole']): number {
  if (role === 'detail') return 0
  if (role === 'overlay') return 1
  if (role === 'base') return 2
  return 3
}

/** 按 [top, mid, bottom] 顺序解析三层叠加渲染模式的纹理槽位。 */
export function resolveLayeredTextureStack<T>(
  doc: SceneDocumentLike,
  assetMap: ReadonlyMap<string, T> | undefined
): readonly [T | null, T | null, T | null] {
  const hasExplicitRoles = doc.textures.some((t) => t.layerRole !== undefined)
  const ordered = hasExplicitRoles
    ? [...doc.textures].sort((a, b) => layerRoleRank(a.layerRole) - layerRoleRank(b.layerRole))
    : [...doc.textures].reverse()
  const resolveSlot = (tex: TexMeta | undefined): T | null =>
    tex && assetMap ? lookupInAssetMap(tex.id, tex, assetMap) : null
  return [resolveSlot(ordered[0]), resolveSlot(ordered[1]), resolveSlot(ordered[2])]
}

/** 解析指定纹理在当前时间下的动态帧参数。 */
export function resolveTextureFlipbookFrame(
  doc: SceneDocumentLike,
  textureId: string | null,
  timeSec: number
): { readonly frameCount: number; readonly frameIdx: number } {
  return resolveFlipbookInfo(doc, textureId, timeSec)
}

/** 为 doc.textures 构建纹理 ID/路径到独立 UV 尺寸的映射表。 */
export function buildUvSizeByTextureId(
  doc: SceneDocumentLike
): Readonly<Record<string, readonly [number, number]>> {
  const out: Record<string, readonly [number, number]> = {}
  for (const tex of doc.textures) {
    const pair: readonly [number, number] = [
      tex.uvWidth ?? doc.textureWidth,
      tex.uvHeight ?? doc.textureHeight
    ]
    out[tex.id] = pair
    out[`#${tex.id}`] = pair
    if (tex.path) out[tex.path] = pair
    if (tex.relativePath) out[tex.relativePath] = pair
    if (tex.name) out[tex.name] = pair
  }
  return out
}

function resolveFlipbookInfo(
  doc: SceneDocumentLike,
  textureId: string | null,
  timeSec: number
): { readonly frameCount: number; readonly frameIdx: number } {
  const texMeta =
    (textureId ? findTextureMeta(textureId, doc.textures) : undefined) ?? doc.textures[0]
  const frameCount = Math.max(1, texMeta?.frameCount ?? 1)
  const frameTime = Math.max(1, texMeta?.frameTime ?? 1)
  const tick = Math.floor(Math.max(0, timeSec) * 20)
  const step = Math.floor(tick / frameTime)
  const frameOrder = texMeta?.frameOrder
  const frameIdx =
    frameOrder && frameOrder.length > 0
      ? (frameOrder[step % frameOrder.length] ?? 0)
      : step % frameCount
  return { frameCount, frameIdx }
}

/** 收集 Cube 各面纹理对应的动态帧步进配置。 */
export function resolveCubeFlipbookMap(
  node: CubeNode,
  doc: SceneDocumentLike,
  flipbookTime: number
): {
  readonly defaultInfo: { readonly frameCount: number; readonly frameIdx: number }
  readonly byTextureId: Readonly<Record<string, CubeFaceFlipbookInfo>>
} {
  const firstTexId = Object.values(node.faces).find((f) => f.textureId)?.textureId ?? null
  const defaultInfo = resolveFlipbookInfo(doc, firstTexId, flipbookTime)
  const byTextureId: Record<string, CubeFaceFlipbookInfo> = {}
  for (const face of Object.values(node.faces)) {
    const texId = face.textureId
    if (!texId || byTextureId[texId]) continue
    const fb = resolveFlipbookInfo(doc, texId, flipbookTime)
    byTextureId[texId] = { frameIndex: fb.frameIdx, frameCount: fb.frameCount }
  }
  return { defaultInfo, byTextureId }
}
