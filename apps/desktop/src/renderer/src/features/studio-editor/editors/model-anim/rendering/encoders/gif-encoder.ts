/** 纯 TypeScript Clean-room GIF89a 动画编码器（中位切分量化与 LZW 压缩）。 */
import type { MediaFrameInput } from './apng-encoder'

export interface GifEncodeOptions {
  readonly width: number
  readonly height: number
  readonly loopCount?: number
}

interface ColorBucket {
  readonly rgb555: number
  readonly r: number
  readonly g: number
  readonly b: number
  readonly count: number
}

interface ColorBox {
  buckets: ColorBucket[]
}

const TRANSPARENT_INDEX = 255
const MAX_PALETTE_COLORS = 255

function computeBoxBounds(buckets: readonly ColorBucket[]): {
  readonly axis: 'r' | 'g' | 'b'
} {
  let rMin = 255
  let rMax = 0
  let gMin = 255
  let gMax = 0
  let bMin = 255
  let bMax = 0
  for (const b of buckets) {
    if (b.r < rMin) rMin = b.r
    if (b.r > rMax) rMax = b.r
    if (b.g < gMin) gMin = b.g
    if (b.g > gMax) gMax = b.g
    if (b.b < bMin) bMin = b.b
    if (b.b > bMax) bMax = b.b
  }
  const rSpan = rMax - rMin
  const gSpan = gMax - gMin
  const bSpan = bMax - bMin
  if (rSpan >= gSpan && rSpan >= bSpan) return { axis: 'r' }
  if (gSpan >= bSpan) return { axis: 'g' }
  return { axis: 'b' }
}

function collectBuckets(
  rgba: Uint8Array,
  pixelCount: number
): {
  readonly buckets: ColorBucket[]
  readonly hasTransparent: boolean
} {
  const counts = new Uint32Array(32768)
  let hasTransparent = false
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4
    if ((rgba[o + 3] ?? 255) < 128) {
      hasTransparent = true
      continue
    }
    const r5 = (rgba[o] ?? 0) >> 3
    const g5 = (rgba[o + 1] ?? 0) >> 3
    const b5 = (rgba[o + 2] ?? 0) >> 3
    const key = (r5 << 10) | (g5 << 5) | b5
    counts[key] = (counts[key] ?? 0) + 1
  }
  const buckets: ColorBucket[] = []
  for (let key = 0; key < 32768; key++) {
    const count = counts[key] ?? 0
    if (count === 0) continue
    const r = ((key >> 10) & 0x1f) * 8 + 4
    const g = ((key >> 5) & 0x1f) * 8 + 4
    const b = (key & 0x1f) * 8 + 4
    buckets.push({ rgb555: key, r, g, b, count })
  }
  return { buckets, hasTransparent }
}

function splitLargestBox(boxes: ColorBox[]): boolean {
  let targetIdx = -1
  let maxLen = 1
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i]
    if (box && box.buckets.length > maxLen) {
      maxLen = box.buckets.length
      targetIdx = i
    }
  }
  if (targetIdx < 0) return false
  const box = boxes[targetIdx]
  if (!box) return false
  const { axis } = computeBoxBounds(box.buckets)
  box.buckets.sort((a, b) => a[axis] - b[axis])
  const mid = Math.floor(box.buckets.length / 2)
  boxes[targetIdx] = { buckets: box.buckets.slice(0, mid) }
  boxes.push({ buckets: box.buckets.slice(mid) })
  return true
}

function populatePaletteFromBoxes(
  boxes: readonly ColorBox[],
  palette: Uint8Array,
  lut: Uint8Array
): void {
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i]
    if (!box) continue
    let rSum = 0
    let gSum = 0
    let bSum = 0
    let total = 0
    for (const bk of box.buckets) {
      rSum += bk.r * bk.count
      gSum += bk.g * bk.count
      bSum += bk.b * bk.count
      total += bk.count
      lut[bk.rgb555] = i
    }
    const p = i * 3
    palette[p] = total > 0 ? Math.round(rSum / total) : 0
    palette[p + 1] = total > 0 ? Math.round(gSum / total) : 0
    palette[p + 2] = total > 0 ? Math.round(bSum / total) : 0
  }
}

function mapPixelsToPalette(rgba: Uint8Array, pixelCount: number, lut: Uint8Array): Uint8Array {
  const indices = new Uint8Array(pixelCount)
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4
    if ((rgba[o + 3] ?? 255) < 128) {
      indices[i] = TRANSPARENT_INDEX
      continue
    }
    const key =
      (((rgba[o] ?? 0) >> 3) << 10) | (((rgba[o + 1] ?? 0) >> 3) << 5) | ((rgba[o + 2] ?? 0) >> 3)
    indices[i] = lut[key] ?? 0
  }
  return indices
}

function quantizeFrame(
  rgba: Uint8Array,
  pixelCount: number
): {
  readonly palette: Uint8Array
  readonly indices: Uint8Array
  readonly hasTransparent: boolean
} {
  const { buckets, hasTransparent } = collectBuckets(rgba, pixelCount)
  const palette = new Uint8Array(256 * 3)
  const lut = new Uint8Array(32768)
  if (buckets.length > 0) {
    const boxes: ColorBox[] = [{ buckets }]
    while (boxes.length < MAX_PALETTE_COLORS && splitLargestBox(boxes)) {
      // 持续分割直到达到调色板容量上限
    }
    populatePaletteFromBoxes(boxes, palette, lut)
  }
  return { palette, indices: mapPixelsToPalette(rgba, pixelCount, lut), hasTransparent }
}

class GifBitStream {
  private readonly chunks: Uint8Array[] = []
  private readonly block = new Uint8Array(255)
  private blockLen = 0
  private acc = 0
  private bits = 0

  writeBits(code: number, width: number): void {
    this.acc |= code << this.bits
    this.bits += width
    while (this.bits >= 8) {
      this.pushByte(this.acc & 0xff)
      this.acc >>>= 8
      this.bits -= 8
    }
  }

  finish(): Uint8Array[] {
    if (this.bits > 0) this.pushByte(this.acc & 0xff)
    if (this.blockLen > 0) this.flushBlock()
    this.chunks.push(new Uint8Array([0]))
    return this.chunks
  }

  private pushByte(byte: number): void {
    this.block[this.blockLen++] = byte
    if (this.blockLen === 255) this.flushBlock()
  }

  private flushBlock(): void {
    const out = new Uint8Array(1 + this.blockLen)
    out[0] = this.blockLen
    out.set(this.block.subarray(0, this.blockLen), 1)
    this.chunks.push(out)
    this.blockLen = 0
  }
}

function lzwEncodeIndices(indices: Uint8Array): Uint8Array[] {
  const minCodeSize = 8
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  let nextCode = eoiCode + 1
  let codeSize = minCodeSize + 1
  const dict = new Map<number, number>()
  const stream = new GifBitStream()
  stream.writeBits(clearCode, codeSize)
  let prefix = indices[0] ?? 0
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i] ?? 0
    const key = (prefix << 8) | k
    const hit = dict.get(key)
    if (hit !== undefined) {
      prefix = hit
      continue
    }
    stream.writeBits(prefix, codeSize)
    if (nextCode < 4096) {
      dict.set(key, nextCode++)
      if (nextCode > 1 << codeSize && codeSize < 12) codeSize += 1
    } else {
      stream.writeBits(clearCode, codeSize)
      dict.clear()
      nextCode = eoiCode + 1
      codeSize = minCodeSize + 1
    }
    prefix = k
  }
  stream.writeBits(prefix, codeSize)
  stream.writeBits(eoiCode, codeSize)
  return stream.finish()
}

function buildGifHeader(
  width: number,
  height: number,
  loopCount: number | undefined
): Uint8Array[] {
  const parts: Uint8Array[] = []
  const header = new Uint8Array([
    0x47,
    0x49,
    0x46,
    0x38,
    0x39,
    0x61,
    width & 0xff,
    (width >> 8) & 0xff,
    height & 0xff,
    (height >> 8) & 0xff,
    0x70,
    0x00,
    0x00
  ])
  parts.push(header)
  if (loopCount !== undefined) {
    const loops = Math.max(0, Math.trunc(loopCount))
    parts.push(
      new Uint8Array([
        0x21,
        0xff,
        0x0b,
        0x4e,
        0x45,
        0x54,
        0x53,
        0x43,
        0x41,
        0x50,
        0x45,
        0x32,
        0x2e,
        0x30,
        0x03,
        0x01,
        loops & 0xff,
        (loops >> 8) & 0xff,
        0x00
      ])
    )
  }
  return parts
}

function buildFrameChunks(frame: MediaFrameInput, width: number, height: number): Uint8Array[] {
  const pixelCount = width * height
  if (frame.rgba.byteLength < pixelCount * 4) {
    throw new RangeError(`GIF 帧像素缓冲长度不足：期望 ${pixelCount * 4}`)
  }
  const { palette, indices, hasTransparent } = quantizeFrame(frame.rgba, pixelCount)
  const delayCs = Math.max(1, Math.round(frame.delayMs / 10))
  const gce = new Uint8Array([
    0x21,
    0xf9,
    0x04,
    (2 << 2) | (hasTransparent ? 1 : 0),
    delayCs & 0xff,
    (delayCs >> 8) & 0xff,
    hasTransparent ? TRANSPARENT_INDEX : 0,
    0x00
  ])
  const descriptor = new Uint8Array([
    0x2c,
    0,
    0,
    0,
    0,
    width & 0xff,
    (width >> 8) & 0xff,
    height & 0xff,
    (height >> 8) & 0xff,
    0x87
  ])
  return [gce, descriptor, palette, new Uint8Array([8]), ...lzwEncodeIndices(indices)]
}

/** 编码直通 RGBA 帧序列为标准 GIF89a 动画字节流。 */
export function encodeGifBytes(
  frames: readonly MediaFrameInput[],
  options: GifEncodeOptions
): Uint8Array {
  if (frames.length === 0) {
    throw new Error('GIF 编码至少需要 1 帧数据')
  }
  const width = Math.max(1, Math.round(options.width))
  const height = Math.max(1, Math.round(options.height))
  const parts = buildGifHeader(
    width,
    height,
    frames.length > 1 ? (options.loopCount ?? 0) : undefined
  )
  for (const frame of frames) {
    parts.push(...buildFrameChunks(frame, width, height))
  }
  parts.push(new Uint8Array([0x3b]))
  let total = 0
  for (const p of parts) total += p.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.byteLength
  }
  return out
}
