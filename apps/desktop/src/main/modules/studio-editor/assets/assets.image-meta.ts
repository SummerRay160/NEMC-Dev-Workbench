/** 纯 TypeScript 纹理文件头尺寸与 MIME 探测：支持 PNG / TGA / JPEG，零 Electron 运行时依赖。 */
import { open } from 'node:fs/promises'
import { extname } from 'node:path'

const PNG_HEADER_BYTES = 24
const TGA_HEADER_BYTES = 18
const JPEG_QUICK_PREFIX_BYTES = 4096
const JPEG_MAX_PREFIX_BYTES = 65_536

export interface TextureDimensions {
  readonly width: number
  readonly height: number
}

const PNG_SIG_VALID = (b: Uint8Array): boolean =>
  b.byteLength >= 24 &&
  b[0] === 0x89 &&
  b[1] === 0x50 &&
  b[2] === 0x4e &&
  b[3] === 0x47 &&
  b[12] === 0x49 &&
  b[13] === 0x48 &&
  b[14] === 0x44 &&
  b[15] === 0x52

const TGA_IMAGE_TYPES = new Set([1, 2, 3, 9, 10, 11])

function parsePngDimensions(b: Uint8Array): TextureDimensions | null {
  if (!PNG_SIG_VALID(b)) return null
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 ? { width, height } : null
}

function parseTgaDimensions(b: Uint8Array): TextureDimensions | null {
  if (b.byteLength < 18) return null
  const imageType = b[2] ?? 0
  if (!TGA_IMAGE_TYPES.has(imageType)) return null
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const width = view.getUint16(12, true)
  const height = view.getUint16(14, true)
  const bpp = b[16] ?? 0
  if (width === 0 || height === 0 || (bpp !== 8 && bpp !== 16 && bpp !== 24 && bpp !== 32)) {
    return null
  }
  return { width, height }
}

const isSofMarker = (m: number): boolean =>
  (m >= 0xc0 && m <= 0xc3) ||
  (m >= 0xc5 && m <= 0xc7) ||
  (m >= 0xc9 && m <= 0xcb) ||
  (m >= 0xcd && m <= 0xcf)

function nextJpegMarker(
  b: Uint8Array,
  startOffset: number
): { readonly marker: number; readonly offset: number } | null {
  if (b[startOffset] !== 0xff) return null
  let pos = startOffset
  while (pos < b.byteLength && b[pos] === 0xff) pos += 1
  if (pos >= b.byteLength) return null
  return { marker: b[pos] ?? 0, offset: pos + 1 }
}

const isStandaloneJpegMarker = (m: number): boolean => m === 0x01 || (m >= 0xd0 && m <= 0xd7)

function readJpegSofDims(view: DataView, offset: number, len: number): TextureDimensions | null {
  if (len < 7) return null
  const h = view.getUint16(offset + 3)
  const w = view.getUint16(offset + 5)
  return w > 0 && h > 0 ? { width: w, height: h } : null
}

function readJpegSegment(
  b: Uint8Array,
  view: DataView,
  offset: number
): { readonly dims?: TextureDimensions; readonly nextOffset?: number } {
  const step = nextJpegMarker(b, offset)
  if (!step || step.marker === 0xd9 || step.marker === 0xda) return {}
  if (isStandaloneJpegMarker(step.marker)) return { nextOffset: step.offset }
  if (step.offset + 2 > b.byteLength) return {}
  const len = view.getUint16(step.offset)
  if (len < 2 || step.offset + len > b.byteLength) return {}
  if (isSofMarker(step.marker)) {
    const dims = readJpegSofDims(view, step.offset, len)
    return dims ? { dims } : {}
  }
  return { nextOffset: step.offset + len }
}

function parseJpegDimensions(b: Uint8Array): TextureDimensions | null {
  if (b.byteLength < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let offset = 2
  while (offset + 4 <= b.byteLength) {
    const res = readJpegSegment(b, view, offset)
    if (res.dims) return res.dims
    if (res.nextOffset === undefined) return null
    offset = res.nextOffset
  }
  return null
}

/** 从 PNG / TGA / JPEG 文件头解析像素宽高，不支持或损坏时返回 null。 */
export function parseTextureDimensions(
  bytes: Uint8Array,
  fileExt?: string
): TextureDimensions | null {
  const png = parsePngDimensions(bytes)
  if (png) return png
  const jpeg = parseJpegDimensions(bytes)
  if (jpeg) return jpeg
  const lower = fileExt?.toLowerCase() ?? ''
  if (lower === '.tga' || lower === '') return parseTgaDimensions(bytes)
  return null
}

async function readFilePrefix(filePath: string, maxBytes: number): Promise<Uint8Array | null> {
  let handle
  try {
    handle = await open(filePath, 'r')
    const buf = Buffer.allocUnsafe(maxBytes)
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0)
    return bytesRead > 0 ? new Uint8Array(buf.buffer, buf.byteOffset, bytesRead) : null
  } catch {
    return null
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
}

async function readJpegDimensionsFromFile(filePath: string): Promise<TextureDimensions | null> {
  const quick = await readFilePrefix(filePath, JPEG_QUICK_PREFIX_BYTES)
  if (!quick) return null
  // 部分真实资产包存在扩展名为 .jpg 但实际为 PNG/TGA 的文件，零额外 I/O 兜底识别魔数
  const magicDims = parseTextureDimensions(quick)
  if (magicDims) return magicDims
  if (quick.byteLength < JPEG_QUICK_PREFIX_BYTES) return null
  const bounded = await readFilePrefix(filePath, JPEG_MAX_PREFIX_BYTES)
  return bounded ? parseJpegDimensions(bounded) : null
}

/** 仅读取纹理文件头或有界前缀解析像素尺寸，避免整文件读入内存。 */
export async function readImageDimensionsFromFile(
  filePath: string,
  fileExt?: string
): Promise<TextureDimensions | null> {
  const ext = (fileExt ?? extname(filePath)).toLowerCase()
  if (ext === '.png') {
    const prefix = await readFilePrefix(filePath, PNG_HEADER_BYTES)
    return prefix ? parsePngDimensions(prefix) : null
  }
  if (ext === '.tga') {
    const prefix = await readFilePrefix(filePath, TGA_HEADER_BYTES)
    return prefix ? parseTgaDimensions(prefix) : null
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return readJpegDimensionsFromFile(filePath)
  }
  const prefix = await readFilePrefix(filePath, JPEG_MAX_PREFIX_BYTES)
  return prefix ? parseTextureDimensions(prefix, ext) : null
}

export function textureMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.tga') return 'image/x-tga'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.json' || ext === '.mcmeta') return 'application/json'
  return 'application/octet-stream'
}

export function toOwnedBytes(buf: Buffer): Uint8Array {
  if (buf.byteOffset === 0 && buf.byteLength === buf.buffer.byteLength) {
    return new Uint8Array(buf.buffer, 0, buf.byteLength)
  }
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}
