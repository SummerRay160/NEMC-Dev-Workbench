/** 纹理元数据解析与像素缓冲区纯变换辅助（Flipbook / 九宫格 / PBR / 翻转与裁剪）。 */
import { decodeTga } from '../rendering'

export interface DecodedRgbaBuffer {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8ClampedArray
}

export interface NineSliceConfig {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly baseWidth: number
  readonly baseHeight: number
}

export interface FlipbookMetaInfo {
  readonly frametime: number
  readonly frames: readonly number[]
}

export interface PbrChannelInfo {
  readonly color?: string
  readonly normal?: string
  readonly heightmap?: string
  readonly mer?: string
}

export async function decodeImageBytesToRgba(
  bytes: Uint8Array,
  filePath: string
): Promise<DecodedRgbaBuffer | null> {
  if (filePath.toLowerCase().endsWith('.tga')) {
    const decoded = decodeTga(bytes)
    return {
      width: decoded.width,
      height: decoded.height,
      rgba: new Uint8ClampedArray(decoded.rgba)
    }
  }
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const mime = filePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'
  const bitmap = await createImageBitmap(new Blob([copy.buffer], { type: mime }))
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0)
    const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
    return { width: bitmap.width, height: bitmap.height, rgba: img.data }
  } finally {
    bitmap.close()
  }
}

export function flipRgbaBuffer(
  buf: DecodedRgbaBuffer,
  dir: 'horizontal' | 'vertical'
): DecodedRgbaBuffer {
  const { width, height, rgba } = buf
  const out = new Uint8ClampedArray(rgba.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = dir === 'horizontal' ? width - 1 - x : x
      const sy = dir === 'vertical' ? height - 1 - y : y
      const srcIdx = (sy * width + sx) * 4
      const dstIdx = (y * width + x) * 4
      out[dstIdx] = rgba[srcIdx] ?? 0
      out[dstIdx + 1] = rgba[srcIdx + 1] ?? 0
      out[dstIdx + 2] = rgba[srcIdx + 2] ?? 0
      out[dstIdx + 3] = rgba[srcIdx + 3] ?? 0
    }
  }
  return { width, height, rgba: out }
}

export function cropCenterSquareRgba(buf: DecodedRgbaBuffer): DecodedRgbaBuffer {
  const side = Math.max(1, Math.min(buf.width, buf.height))
  const startX = Math.floor((buf.width - side) * 0.5)
  const startY = Math.floor((buf.height - side) * 0.5)
  const out = new Uint8ClampedArray(side * side * 4)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const srcIdx = ((startY + y) * buf.width + (startX + x)) * 4
      const dstIdx = (y * side + x) * 4
      out[dstIdx] = buf.rgba[srcIdx] ?? 0
      out[dstIdx + 1] = buf.rgba[srcIdx + 1] ?? 0
      out[dstIdx + 2] = buf.rgba[srcIdx + 2] ?? 0
      out[dstIdx + 3] = buf.rgba[srcIdx + 3] ?? 0
    }
  }
  return { width: side, height: side, rgba: out }
}

export function parseNineSliceJson(
  text: string | null,
  fallbackW: number,
  fallbackH: number
): NineSliceConfig | null {
  if (!text) return null
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const rawSlice = parsed['nineslice_size']
    const rawBase = Array.isArray(parsed['base_size'])
      ? parsed['base_size']
      : [fallbackW, fallbackH]
    const baseWidth = Number(rawBase[0] ?? fallbackW)
    const baseHeight = Number(rawBase[1] ?? fallbackH)
    if (typeof rawSlice === 'number') {
      return {
        left: rawSlice,
        top: rawSlice,
        right: rawSlice,
        bottom: rawSlice,
        baseWidth,
        baseHeight
      }
    }
    if (!Array.isArray(rawSlice)) {
      return { left: 0, top: 0, right: 0, bottom: 0, baseWidth, baseHeight }
    }
    const left = Number(rawSlice[0] ?? 0)
    const top = Number(rawSlice[1] ?? 0)
    const right = Number(rawSlice[2] ?? left)
    const bottom = Number(rawSlice[3] ?? top)
    return { left, top, right, bottom, baseWidth, baseHeight }
  } catch {
    return null
  }
}

export function serializeNineSliceJson(cfg: NineSliceConfig): string {
  return `${JSON.stringify(
    {
      nineslice_size: [cfg.left, cfg.top, cfg.right, cfg.bottom],
      base_size: [cfg.baseWidth, cfg.baseHeight]
    },
    null,
    2
  )}\n`
}

export function parseFlipbookMeta(text: string | null, totalFrames: number): FlipbookMetaInfo {
  const defaultFrames = Array.from({ length: Math.max(1, totalFrames) }, (_, i) => i)
  if (!text) return { frametime: 1, frames: defaultFrames }
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const anim = (parsed['animation'] ?? parsed) as Record<string, unknown>
    const frametime = Math.max(1, Number(anim['frametime'] ?? 1))
    const rawFrames = Array.isArray(anim['frames']) ? anim['frames'] : null
    const frames = rawFrames
      ? rawFrames.map((f) =>
          typeof f === 'number' ? f : Number((f as Record<string, unknown>)?.['index'] ?? 0)
        )
      : defaultFrames
    return { frametime, frames: frames.length > 0 ? frames : defaultFrames }
  } catch {
    return { frametime: 1, frames: defaultFrames }
  }
}

export function parsePbrTextureSet(text: string | null): PbrChannelInfo | null {
  if (!text) return null
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const root = parsed['minecraft:texture_set'] as Record<string, unknown> | undefined
    if (!root || typeof root !== 'object') return null
    return {
      color: typeof root['color'] === 'string' ? root['color'] : undefined,
      normal: typeof root['normal'] === 'string' ? root['normal'] : undefined,
      heightmap: typeof root['heightmap'] === 'string' ? root['heightmap'] : undefined,
      mer:
        typeof root['metalness_emissive_roughness'] === 'string'
          ? root['metalness_emissive_roughness']
          : undefined
    }
  } catch {
    return null
  }
}
