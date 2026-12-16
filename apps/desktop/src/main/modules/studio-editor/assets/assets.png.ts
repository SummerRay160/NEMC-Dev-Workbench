/** 纯 Node 无依赖 RGBA 转 PNG 编码器：复用 @workbench/shared 的 crc32，供离线预览截图产出标准 PNG 字节流。 */
import { promisify } from 'node:util'
import { deflate, deflateSync } from 'node:zlib'
import { crc32 } from '@workbench/shared'

const deflateAsync = promisify(deflate)
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function makeChunk(type: string, data: Uint8Array): Buffer {
  const chunk = Buffer.alloc(12 + data.length)
  chunk.writeUInt32BE(data.length, 0)
  chunk.write(type, 4, 4, 'ascii')
  chunk.set(data, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length)
  return chunk
}

export interface RgbaFrameDimensions {
  readonly width: number
  readonly height: number
  readonly scale?: number
}

/** 解析 RGBA 缓冲对应的物理像素宽高，若传入 1x 缓冲则安全回退。 */
export function resolveRgbaDimensions(
  rgba: Uint8Array,
  frame: RgbaFrameDimensions
): { readonly width: number; readonly height: number; readonly scale: number } {
  const s = Math.max(1, frame.scale ?? 1)
  const pw = Math.round(frame.width * s)
  const ph = Math.round(frame.height * s)
  if (pw > 0 && ph > 0 && rgba.byteLength === pw * ph * 4) {
    return { width: pw, height: ph, scale: s }
  }
  return { width: frame.width, height: frame.height, scale: 1 }
}

function buildScanlinesAndIhdr(
  rgba: Uint8Array,
  width: number,
  height: number
): { readonly raw: Buffer; readonly ihdr: Buffer } {
  const stride = width * 4
  if (width <= 0 || height <= 0 || rgba.byteLength < stride * height) {
    throw new RangeError(`Invalid RGBA buffer size for ${width}x${height}`)
  }
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1)
    raw[rowStart] = 0
    const srcStart = y * stride
    raw.set(rgba.subarray(srcStart, srcStart + stride), rowStart + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return { raw, ihdr }
}

export function encodeSceneRgbaToPng(rgba: Uint8Array, frame: RgbaFrameDimensions): Buffer {
  const dims = resolveRgbaDimensions(rgba, frame)
  return encodeRgbaToPng(rgba, dims.width, dims.height)
}

export function encodeRgbaToPng(rgba: Uint8Array, width: number, height: number): Buffer {
  const { raw, ihdr } = buildScanlinesAndIhdr(rgba, width, height)
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(raw, { level: 6 })),
    makeChunk('IEND', Buffer.alloc(0))
  ])
}

export async function encodeRgbaToPngAsync(
  rgba: Uint8Array,
  width: number,
  height: number
): Promise<Buffer> {
  const { raw, ihdr } = buildScanlinesAndIhdr(rgba, width, height)
  const compressed = await deflateAsync(raw, { level: 6 })
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ])
}

export async function encodeSceneRgbaToPngAsync(
  rgba: Uint8Array,
  frame: RgbaFrameDimensions
): Promise<Buffer> {
  const dims = resolveRgbaDimensions(rgba, frame)
  return encodeRgbaToPngAsync(rgba, dims.width, dims.height)
}
