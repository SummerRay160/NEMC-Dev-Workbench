/** 会话纹理编解码与文档绑定辅助：支持 Base64 内嵌图解码、预览 URL 生成与模型/方块贴图指派。 */
import type {
  CubeFaceDir,
  CubeNode,
  SceneDocument,
  TextureResource
} from '@workbench/mc-model-anim-engine'
import type { AssetTextureSearchItem } from '../../../../../../../../shared/dto/studio-editor'
import { decodeTga } from '../../rendering'

export function extOfTexturePath(filePath: string): 'png' | 'jpg' | 'jpeg' | 'tga' {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.tga')) return 'tga'
  if (lower.endsWith('.jpg')) return 'jpg'
  if (lower.endsWith('.jpeg')) return 'jpeg'
  return 'png'
}

export function decodeDataImageUri(
  uri: string
): { readonly ext: 'png' | 'jpg' | 'jpeg' | 'tga'; readonly bytes: Uint8Array } | null {
  const m = /^data:image\/([a-z0-9+.-]+);base64,(.+)$/i.exec(uri.trim())
  if (!m?.[1] || !m[2]) return null
  const rawExt = m[1].toLowerCase()
  const ext: 'png' | 'jpg' | 'jpeg' | 'tga' =
    rawExt === 'jpeg' ? 'jpeg' : rawExt === 'jpg' ? 'jpg' : rawExt === 'tga' ? 'tga' : 'png'
  try {
    const bin = atob(m[2])
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return { ext, bytes }
  } catch {
    return null
  }
}

function rgbaToPreviewDataUrl(rgba: Uint8Array, width: number, height: number): string {
  if (typeof document === 'undefined') return ''
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const img = ctx.createImageData(width, height)
  img.data.set(rgba)
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

export function bytesToPreviewDataUrl(
  bytes: Uint8Array,
  ext: 'png' | 'jpg' | 'jpeg' | 'tga'
): string {
  if (ext === 'tga') {
    const decoded = decodeTga(bytes)
    return rgbaToPreviewDataUrl(decoded.rgba, decoded.width, decoded.height)
  }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return URL.createObjectURL(
    new Blob([copy.buffer], { type: ext === 'png' ? 'image/png' : 'image/jpeg' })
  )
}

export async function extractRasterRgba(
  bytes: Uint8Array,
  ext: 'png' | 'jpg' | 'jpeg' | 'tga'
): Promise<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null> {
  if (ext === 'tga') return decodeTga(bytes)
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  let bitmap: ImageBitmap | null = null
  try {
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    bitmap = await createImageBitmap(
      new Blob([copy.buffer], { type: ext === 'png' ? 'image/png' : 'image/jpeg' })
    )
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0)
    const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
    return {
      width: bitmap.width,
      height: bitmap.height,
      rgba: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength)
    }
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}

export interface TextureBindTarget {
  readonly mode?: 'face' | 'cube' | 'unassigned'
  readonly nodeId?: string
  readonly faceDir?: CubeFaceDir
}

function assignTextureToUnassignedCubes(doc: SceneDocument, texId: string): SceneDocument {
  const nextNodes = { ...doc.nodes }
  let changed = false
  for (const [id, node] of Object.entries(nextNodes)) {
    if (node.kind !== 'cube') continue
    const nextFaces = { ...node.faces }
    let nodeChanged = false
    for (const dir of Object.keys(nextFaces) as CubeFaceDir[]) {
      const cur = nextFaces[dir]
      if (cur && cur.textureId === null) {
        nextFaces[dir] = { ...cur, textureId: texId }
        nodeChanged = true
      }
    }
    if (nodeChanged) {
      nextNodes[id] = { ...node, faces: nextFaces } as CubeNode
      changed = true
    }
  }
  return changed ? { ...doc, nodes: nextNodes } : doc
}

export function assignTextureToCube(
  doc: SceneDocument,
  texId: string,
  opts: TextureBindTarget
): SceneDocument {
  if (opts.mode === 'unassigned' || !opts.nodeId) {
    return assignTextureToUnassignedCubes(doc, texId)
  }
  const node = doc.nodes[opts.nodeId]
  if (!node || node.kind !== 'cube') return doc
  const nextFaces = { ...node.faces }
  const dirs: CubeFaceDir[] = opts.faceDir
    ? [opts.faceDir]
    : (Object.keys(nextFaces) as CubeFaceDir[])
  for (const dir of dirs) {
    const cur = nextFaces[dir]
    if (cur) nextFaces[dir] = { ...cur, textureId: texId }
  }
  return { ...doc, nodes: { ...doc.nodes, [node.id]: { ...node, faces: nextFaces } as CubeNode } }
}

export function ensureTextureInDoc(
  doc: SceneDocument,
  item: AssetTextureSearchItem,
  promoteToFirst = false
): { readonly doc: SceneDocument; readonly textureId: string } {
  const existing = doc.textures.find(
    (t) =>
      t.path === item.textureRef || t.id === item.textureRef || t.relativePath === item.filePath
  )
  const targetTex: TextureResource = existing ?? {
    id: item.textureRef,
    name: item.textureRef.split('/').at(-1) ?? item.textureRef,
    path: item.textureRef,
    relativePath: item.filePath,
    width: item.width ?? doc.textureWidth,
    height: item.height ?? doc.textureHeight,
    uvWidth: doc.textureWidth,
    uvHeight: doc.textureHeight,
    wrapMode: 'clamp',
    renderSides: 'front',
    frameCount: 1,
    frameTime: 1
  }
  const nextTextures = promoteToFirst
    ? [targetTex, ...doc.textures.filter((t) => t.id !== targetTex.id)]
    : existing
      ? doc.textures
      : [...doc.textures, targetTex]
  return { doc: { ...doc, textures: nextTextures }, textureId: targetTex.id }
}

export function resolveEmbeddedTextureSource(
  tex: TextureResource
): { readonly uri: string; readonly aliases: readonly string[] } | null {
  const uri = [tex.dataUrl, tex.path, tex.relativePath].find((v) => v?.startsWith('data:image/'))
  if (!uri) return null
  const aliases = [tex.path, tex.relativePath].filter(
    (v): v is string => Boolean(v) && !v.startsWith('data:image/') && v !== tex.id
  )
  return { uri, aliases }
}

/** 按指定最大并发数执行异步批处理，避免大量贴图串行瀑布加载。 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return
  const count = Math.max(1, Math.min(limit, items.length))
  let cursor = 0
  const workers = Array.from({ length: count }, async () => {
    while (cursor < items.length) {
      const idx = cursor++
      const item = items[idx]
      if (item !== undefined) await worker(item)
    }
  })
  await Promise.all(workers)
}
