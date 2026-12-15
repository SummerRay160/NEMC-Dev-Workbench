/** GPU 纹理 LRU 缓存：强制最近邻采样、sRGB 色彩空间与按字节/条目双上限淘汰释放显存。 */
import * as THREE from 'three'
import { decodeTga } from './tga-decoder'

export type TextureWrapMode = 'clamp' | 'limited' | 'repeat'

export interface GpuTextureEntry {
  readonly key: string
  readonly projectId: string
  readonly texture: THREE.Texture
  readonly width: number
  readonly height: number
  readonly bytes: number
}

export interface GpuTextureCacheOptions {
  readonly maxBytes?: number
  readonly maxCount?: number
  readonly decodeRasterBytes?: (
    bytes: Uint8Array,
    mimeType: string
  ) => Promise<DecodedRasterTexture | null>
}

interface DecodedRasterTexture {
  readonly width: number
  readonly height: number
  readonly image: TexImageSource | Uint8Array
}

export interface TextureLoadDescriptor {
  readonly key: string
  readonly projectId: string
  readonly bytes: Uint8Array
  readonly ext: 'png' | 'jpg' | 'jpeg' | 'tga'
  readonly wrapMode?: TextureWrapMode
}

export interface RgbaTextureDescriptor {
  readonly key: string
  readonly projectId: string
  readonly rgba: Uint8Array
  readonly width: number
  readonly height: number
  readonly wrapMode?: TextureWrapMode
}

const DEFAULT_GPU_TEXTURE_MAX_BYTES = 128 * 1024 * 1024
const DEFAULT_GPU_TEXTURE_MAX_COUNT = 256

function configureMcTexture(texture: THREE.Texture, wrapMode: TextureWrapMode): void {
  const wrap = wrapMode === 'repeat' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.wrapS = wrap
  texture.wrapT = wrap
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = false
  texture.needsUpdate = true
}

function createDataTextureFromRgba(spec: {
  readonly rgba: Uint8Array
  readonly width: number
  readonly height: number
  readonly wrapMode: TextureWrapMode
}): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    spec.rgba,
    spec.width,
    spec.height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  )
  // DataTexture 默认原点在左下角，开启 flipY 以对齐 UV 语义
  tex.flipY = true
  configureMcTexture(tex, spec.wrapMode)
  return tex
}

async function defaultDecodeRaster(
  bytes: Uint8Array,
  mimeType: string
): Promise<DecodedRasterTexture | null> {
  if (typeof createImageBitmap !== 'function') return null
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  // ImageBitmap 上传时会忽略 GL_UNPACK_FLIP_Y_WEBGL，需在解码阶段预先纵向翻转以对齐 UV 语义
  const bitmap = await createImageBitmap(new Blob([copy.buffer], { type: mimeType }), {
    imageOrientation: 'flipY'
  })
  return { width: bitmap.width, height: bitmap.height, image: bitmap }
}

function mimeForExt(ext: TextureLoadDescriptor['ext']): string {
  return ext === 'png' ? 'image/png' : 'image/jpeg'
}

export class GpuTextureCache {
  private readonly maxBytes: number
  private readonly maxCount: number
  private readonly decodeRaster: NonNullable<GpuTextureCacheOptions['decodeRasterBytes']>
  private readonly entries = new Map<string, GpuTextureEntry>()
  private totalBytes = 0
  private epoch = 0
  private disposed = false

  constructor(options: GpuTextureCacheOptions = {}) {
    this.maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_GPU_TEXTURE_MAX_BYTES)
    this.maxCount = Math.max(1, options.maxCount ?? DEFAULT_GPU_TEXTURE_MAX_COUNT)
    this.decodeRaster = options.decodeRasterBytes ?? defaultDecodeRaster
  }

  get count(): number {
    return this.entries.size
  }

  get bytes(): number {
    return this.totalBytes
  }

  get(key: string): THREE.Texture | null {
    const hit = this.entries.get(key)
    if (!hit) return null
    this.entries.delete(key)
    this.entries.set(key, hit)
    return hit.texture
  }

  getEntry(key: string): GpuTextureEntry | null {
    const hit = this.entries.get(key)
    if (!hit) return null
    this.entries.delete(key)
    this.entries.set(key, hit)
    return hit
  }

  setFromRgba(desc: RgbaTextureDescriptor): THREE.DataTexture {
    if (this.disposed) {
      throw new Error('GpuTextureCache 已销毁，禁止写入纹理')
    }
    const wrapMode = desc.wrapMode ?? 'clamp'
    const tex = createDataTextureFromRgba({
      rgba: desc.rgba,
      width: desc.width,
      height: desc.height,
      wrapMode
    })
    const bytes = Math.max(4, desc.width * desc.height * 4)
    this.storeEntry({
      key: desc.key,
      projectId: desc.projectId,
      texture: tex,
      width: desc.width,
      height: desc.height,
      bytes
    })
    return tex
  }

  async getOrLoadFromBytes(desc: TextureLoadDescriptor): Promise<THREE.Texture | null> {
    if (this.disposed) return null
    const cached = this.get(desc.key)
    if (cached) return cached
    return this.loadFromBytes(desc)
  }

  async loadFromBytes(desc: TextureLoadDescriptor): Promise<THREE.Texture | null> {
    if (this.disposed) return null
    const startEpoch = this.epoch
    const wrapMode = desc.wrapMode ?? 'clamp'
    if (desc.ext === 'tga') {
      const decoded = decodeTga(desc.bytes)
      if (this.isStale(startEpoch)) return null
      return this.setFromRgba({
        key: desc.key,
        projectId: desc.projectId,
        rgba: decoded.rgba,
        width: decoded.width,
        height: decoded.height,
        wrapMode
      })
    }
    return this.loadRasterFromBytes(desc, startEpoch, wrapMode)
  }

  private isStale(startEpoch: number): boolean {
    return this.disposed || startEpoch !== this.epoch
  }

  private async loadRasterFromBytes(
    desc: TextureLoadDescriptor,
    startEpoch: number,
    wrapMode: TextureWrapMode
  ): Promise<THREE.Texture | null> {
    const raster = await this.decodeRaster(desc.bytes, mimeForExt(desc.ext))
    if (!raster) return null
    if (this.isStale(startEpoch)) {
      if ('close' in raster.image && typeof raster.image.close === 'function') raster.image.close()
      return null
    }
    if (raster.image instanceof Uint8Array) {
      return this.setFromRgba({
        key: desc.key,
        projectId: desc.projectId,
        rgba: raster.image,
        width: raster.width,
        height: raster.height,
        wrapMode
      })
    }
    const tex = new THREE.Texture(raster.image)
    tex.flipY = false
    configureMcTexture(tex, wrapMode)
    this.storeEntry({
      key: desc.key,
      projectId: desc.projectId,
      texture: tex,
      width: raster.width,
      height: raster.height,
      bytes: Math.max(4, raster.width * raster.height * 4)
    })
    return tex
  }

  delete(key: string): boolean {
    const prev = this.entries.get(key)
    if (!prev) return false
    this.disposeEntry(prev)
    this.entries.delete(key)
    this.totalBytes = Math.max(0, this.totalBytes - prev.bytes)
    return true
  }

  clearProject(projectId?: string): void {
    this.epoch += 1
    if (!projectId) {
      this.clearAll()
      return
    }
    for (const [key, entry] of [...this.entries.entries()]) {
      if (entry.projectId === projectId) {
        this.disposeEntry(entry)
        this.entries.delete(key)
        this.totalBytes = Math.max(0, this.totalBytes - entry.bytes)
      }
    }
  }

  dispose(): void {
    this.disposed = true
    this.epoch += 1
    this.clearAll()
  }

  private clearAll(): void {
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry)
    }
    this.entries.clear()
    this.totalBytes = 0
  }

  private storeEntry(entry: GpuTextureEntry): void {
    const prev = this.entries.get(entry.key)
    if (prev) {
      this.disposeEntry(prev)
      this.entries.delete(entry.key)
      this.totalBytes = Math.max(0, this.totalBytes - prev.bytes)
    }
    this.entries.set(entry.key, entry)
    this.totalBytes += entry.bytes
    this.evictIfNeeded(entry.key)
  }

  private evictIfNeeded(protectedKey: string): void {
    while (
      (this.entries.size > this.maxCount || this.totalBytes > this.maxBytes) &&
      this.entries.size > 1
    ) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey === undefined || oldestKey === protectedKey) break
      const oldest = this.entries.get(oldestKey)
      if (oldest) {
        this.disposeEntry(oldest)
        this.totalBytes = Math.max(0, this.totalBytes - oldest.bytes)
      }
      this.entries.delete(oldestKey)
    }
  }

  private disposeEntry(entry: GpuTextureEntry): void {
    const img = entry.texture.image as { close?: () => void } | undefined
    if (img && typeof img.close === 'function') {
      img.close()
    }
    entry.texture.dispose()
  }
}
