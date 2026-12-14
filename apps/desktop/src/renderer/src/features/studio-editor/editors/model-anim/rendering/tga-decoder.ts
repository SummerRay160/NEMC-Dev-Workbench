/** 纯 TypeScript TGA 图像解码器，输出左上角起点的直通 RGBA 像素缓冲。 */

export interface DecodedTgaImage {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

interface TgaHeader {
  readonly idLength: number
  readonly colorMapType: number
  readonly imageType: number
  readonly width: number
  readonly height: number
  readonly pixelDepth: number
  readonly topOrigin: boolean
  readonly rightOrigin: boolean
  readonly hasAlphaBit: boolean
  readonly grayscale: boolean
}

function readUint16Le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

function parseTgaHeader(bytes: Uint8Array): TgaHeader {
  if (bytes.byteLength < 18) {
    throw new RangeError('TGA 数据长度不足 18 字节头部')
  }
  const colorMapType = bytes[1] ?? 0
  if (colorMapType !== 0) {
    throw new Error('暂不支持带调色板的 TGA 图像')
  }
  const width = readUint16Le(bytes, 12)
  const height = readUint16Le(bytes, 14)
  if (width <= 0 || height <= 0) {
    throw new RangeError(`TGA 图像尺寸无效：${width}x${height}`)
  }
  const imageType = bytes[2] ?? 0
  const pixelDepth = bytes[16] ?? 0
  const descriptor = bytes[17] ?? 0
  return {
    idLength: bytes[0] ?? 0,
    colorMapType,
    imageType,
    width,
    height,
    pixelDepth,
    topOrigin: (descriptor & 0x20) !== 0,
    rightOrigin: (descriptor & 0x10) !== 0,
    hasAlphaBit: (descriptor & 0x0f) === 1,
    grayscale: validateDepth(imageType, pixelDepth)
  }
}

function decode16BitPixel(
  lo: number,
  hi: number,
  hasAlphaBit: boolean
): [number, number, number, number] {
  const val = lo | (hi << 8)
  const r = (((val >> 10) & 0x1f) * 255) / 31
  const g = (((val >> 5) & 0x1f) * 255) / 31
  const b = ((val & 0x1f) * 255) / 31
  const a = hasAlphaBit ? ((val & 0x8000) !== 0 ? 255 : 0) : 255
  return [Math.round(r), Math.round(g), Math.round(b), a]
}

function readGrayscalePixel(
  bytes: Uint8Array,
  offset: number,
  bpp: number
): [number, number, number, number] {
  const v = bytes[offset] ?? 0
  const a = bpp === 16 ? (bytes[offset + 1] ?? 255) : 255
  return [v, v, v, a]
}

function readPixelAt(
  bytes: Uint8Array,
  offset: number,
  header: TgaHeader
): [number, number, number, number] {
  if (header.grayscale) return readGrayscalePixel(bytes, offset, header.pixelDepth)
  if (header.pixelDepth === 16) {
    return decode16BitPixel(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, header.hasAlphaBit)
  }
  const a = header.pixelDepth === 32 ? (bytes[offset + 3] ?? 255) : 255
  return [bytes[offset + 2] ?? 0, bytes[offset + 1] ?? 0, bytes[offset] ?? 0, a]
}

function writeRgbaPixel(
  dst: Uint8Array,
  index: number,
  rgba: readonly [number, number, number, number]
): void {
  const out = index * 4
  dst[out] = rgba[0]
  dst[out + 1] = rgba[1]
  dst[out + 2] = rgba[2]
  dst[out + 3] = rgba[3]
}

function decodeUncompressed(bytes: Uint8Array, dataStart: number, header: TgaHeader): Uint8Array {
  const bytesPerPixel = header.pixelDepth / 8
  const pixelCount = header.width * header.height
  const needed = dataStart + pixelCount * bytesPerPixel
  if (bytes.byteLength < needed) {
    throw new RangeError('TGA 未压缩像素数据截断')
  }
  const raw = new Uint8Array(pixelCount * 4)
  for (let i = 0; i < pixelCount; i++) {
    writeRgbaPixel(raw, i, readPixelAt(bytes, dataStart + i * bytesPerPixel, header))
  }
  return raw
}

function decodeRle(bytes: Uint8Array, dataStart: number, header: TgaHeader): Uint8Array {
  const bytesPerPixel = header.pixelDepth / 8
  const pixelCount = header.width * header.height
  const raw = new Uint8Array(pixelCount * 4)
  let src = dataStart
  let dst = 0
  while (dst < pixelCount) {
    if (src >= bytes.byteLength) throw new RangeError('TGA RLE 数据意外结束')
    const packet = bytes[src++] ?? 0
    const runLen = (packet & 0x7f) + 1
    if (dst + runLen > pixelCount) throw new RangeError('TGA RLE 像素数超出图像尺寸')
    if ((packet & 0x80) !== 0) {
      if (src + bytesPerPixel > bytes.byteLength) throw new RangeError('TGA RLE 重复包像素数据截断')
      const pixel = readPixelAt(bytes, src, header)
      src += bytesPerPixel
      for (let k = 0; k < runLen; k++) writeRgbaPixel(raw, dst++, pixel)
    } else {
      if (src + runLen * bytesPerPixel > bytes.byteLength) {
        throw new RangeError('TGA RLE 原始包像素数据截断')
      }
      for (let k = 0; k < runLen; k++) {
        writeRgbaPixel(raw, dst++, readPixelAt(bytes, src, header))
        src += bytesPerPixel
      }
    }
  }
  return raw
}

function applyOriginFlip(src: Uint8Array, header: TgaHeader): Uint8Array {
  if (header.topOrigin && !header.rightOrigin) return src
  const { width, height } = header
  const out = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const srcY = header.topOrigin ? y : height - 1 - y
    for (let x = 0; x < width; x++) {
      const srcX = header.rightOrigin ? width - 1 - x : x
      const s = (srcY * width + srcX) * 4
      const d = (y * width + x) * 4
      out[d] = src[s] ?? 0
      out[d + 1] = src[s + 1] ?? 0
      out[d + 2] = src[s + 2] ?? 0
      out[d + 3] = src[s + 3] ?? 255
    }
  }
  return out
}

function validateDepth(imageType: number, pixelDepth: number): boolean {
  if (imageType === 2 || imageType === 10) {
    if (pixelDepth === 16 || pixelDepth === 24 || pixelDepth === 32) return false
    throw new Error(`真彩 TGA 不支持的位深：${pixelDepth}`)
  }
  if (imageType === 3 || imageType === 11) {
    if (pixelDepth === 8 || (imageType === 3 && pixelDepth === 16)) return true
    throw new Error(`灰度 TGA 不支持的位深：${pixelDepth}`)
  }
  throw new Error(`不支持的 TGA 图像类型：${imageType}`)
}

/** 解码 TGA 字节流为标准左上角起点的直通 RGBA 像素缓冲。 */
export function decodeTga(bytes: Uint8Array): DecodedTgaImage {
  const header = parseTgaHeader(bytes)
  const dataStart = 18 + header.idLength
  const isRle = header.imageType === 10 || header.imageType === 11
  const raw = isRle
    ? decodeRle(bytes, dataStart, header)
    : decodeUncompressed(bytes, dataStart, header)
  const rgba = applyOriginFlip(raw, header)
  return { width: header.width, height: header.height, rgba }
}
