/** 会话 GPU 纹理与像素数据注册表：管理 WebGL 纹理加载、wrapMode 转发与 RGBA 提取缓存。 */
import { ref, type Ref } from 'vue'
import type { SceneDocument } from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import type { GpuTextureCache, TextureWrapMode } from '../../rendering'
import {
  bytesToPreviewDataUrl,
  extOfTexturePath,
  extractRasterRgba
} from './session-texture-ingest'

export interface DecodedTextureInfo {
  readonly id: string
  readonly width: number
  readonly height: number
  readonly rgba?: Uint8Array
  readonly previewUrl: string
}

function storeTextureMetadata(
  maps: {
    readonly pixelDataMap: Map<
      string,
      { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
    >
    readonly textureMetaMap: Map<string, DecodedTextureInfo>
  },
  opts: {
    readonly keys: readonly string[]
    readonly texId: string
    readonly previewUrl: string
    readonly decoded: {
      readonly width: number
      readonly height: number
      readonly rgba: Uint8Array
    } | null
    readonly entry: ReturnType<GpuTextureCache['getEntry']> | null
  }
): void {
  const { decoded, entry, keys, texId, previewUrl } = opts
  const info: DecodedTextureInfo = {
    id: texId,
    width: decoded?.width ?? entry?.width ?? 64,
    height: decoded?.height ?? entry?.height ?? 64,
    ...(decoded ? { rgba: decoded.rgba } : {}),
    previewUrl
  }
  for (const k of keys) {
    if (decoded) {
      maps.pixelDataMap.set(k, { width: decoded.width, height: decoded.height, rgba: decoded.rgba })
    }
    maps.textureMetaMap.set(k, info)
  }
}

function revokeObjectUrls(urls: string[]): void {
  while (urls.length > 0) {
    const url = urls.pop()
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
  }
}

function resolveDocWrapMode(
  doc: SceneDocument | null | undefined,
  texId: string,
  aliases?: readonly string[]
): TextureWrapMode {
  if (!doc) return 'clamp'
  const keys = new Set([texId, ...(aliases ?? [])])
  const matched = doc.textures.find(
    (t) => keys.has(t.id) || keys.has(t.path) || keys.has(t.relativePath)
  )
  return matched?.wrapMode === 'repeat' ? 'repeat' : 'clamp'
}

export function createTextureRegistry(
  projectId: Ref<string | null>,
  textureCache: GpuTextureCache,
  getDoc: () => SceneDocument | null | undefined
) {
  const threeTextures = new Map<string, THREE.Texture>()
  const pixelDataMap = new Map<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >()
  const textureMetaMap = new Map<string, DecodedTextureInfo>()
  const textureVersion = ref(0)
  const objectUrls: string[] = []
  let regEpoch = 0

  function clear(): void {
    regEpoch += 1
    revokeObjectUrls(objectUrls)
    threeTextures.clear()
    pixelDataMap.clear()
    textureMetaMap.clear()
  }

  function bumpVersion(): void {
    textureVersion.value += 1
  }

  async function ingest(opts: {
    readonly texId: string
    readonly filePath: string
    readonly bytes: Uint8Array
    readonly aliases?: readonly string[]
    readonly wrapMode?: TextureWrapMode
    readonly silent?: boolean
  }): Promise<void> {
    const startEpoch = regEpoch
    const pid = projectId.value ?? 'default'
    const ext = extOfTexturePath(opts.filePath)
    const wrapMode = opts.wrapMode ?? resolveDocWrapMode(getDoc(), opts.texId, opts.aliases)
    const cacheKey = `${pid}:${opts.texId}:${opts.bytes.byteLength}:${wrapMode}`
    const tex = await textureCache.getOrLoadFromBytes({
      key: cacheKey,
      projectId: pid,
      bytes: opts.bytes,
      ext,
      wrapMode
    })
    if (startEpoch !== regEpoch) return
    const keys = [opts.texId, ...(opts.aliases ?? [])]
    if (tex) keys.forEach((k) => threeTextures.set(k, tex))
    const previewUrl = bytesToPreviewDataUrl(opts.bytes, ext)
    if (previewUrl.startsWith('blob:')) objectUrls.push(previewUrl)
    const decoded = await extractRasterRgba(opts.bytes, ext)
    if (startEpoch !== regEpoch) return
    const entry = decoded ? null : textureCache.getEntry(cacheKey)
    storeTextureMetadata(
      { pixelDataMap, textureMetaMap },
      { keys, texId: opts.texId, previewUrl, decoded, entry }
    )
    if (!opts.silent) bumpVersion()
  }

  return { threeTextures, pixelDataMap, textureMetaMap, textureVersion, clear, bumpVersion, ingest }
}
