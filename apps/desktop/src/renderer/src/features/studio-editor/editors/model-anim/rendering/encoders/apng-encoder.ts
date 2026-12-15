/** 纯 TypeScript Clean-room PNG 与 APNG 编码器。 */
import { crc32 as sharedCrc32 } from '@workbench/shared'

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

export interface MediaFrameInput {
  readonly rgba: Uint8Array
  readonly delayMs: number
}

export interface ApngEncodeOptions {
  readonly width: number
  readonly height: number
  readonly loopCount?: number
  readonly crc32?: (buf: Uint8Array) => number
}

function writeUint32Be(dst: Uint8Array, offset: number, value: number): void {
  dst[offset] = (value >>> 24) & 0xff
  dst[offset + 1] = (value >>> 16) & 0xff
  dst[offset + 2] = (value >>> 8) & 0xff
  dst[offset + 3] = value & 0xff
}

function writeUint16Be(dst: Uint8Array, offset: number, value: number): void {
  dst[offset] = (value >>> 8) & 0xff
  dst[offset + 1] = value & 0xff
}

function makePngChunk(
  type: string,
  data: Uint8Array,
  crcFn: (buf: Uint8Array) => number
): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  writeUint32Be(chunk, 0, data.length)
  chunk[4] = type.charCodeAt(0)
  chunk[5] = type.charCodeAt(1)
  chunk[6] = type.charCodeAt(2)
  chunk[7] = type.charCodeAt(3)
  chunk.set(data, 8)
  const crc = crcFn(chunk.subarray(4, 8 + data.length))
  writeUint32Be(chunk, 8 + data.length, crc)
  return chunk
}

function buildScanlines(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * 4
  if (rgba.byteLength < stride * height) {
    throw new RangeError(`RGBA 缓冲尺寸不足：期望 ${stride * height}，实际 ${rgba.byteLength}`)
  }
  const raw = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1)
    raw[rowStart] = 0
    const srcStart = y * stride
    raw.set(rgba.subarray(srcStart, srcStart + stride), rowStart + 1)
  }
  return raw
}

function adler32(data: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < data.length; i++) {
    a = (a + (data[i] ?? 0)) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function storedZlibFallback(raw: Uint8Array): Uint8Array {
  const blockMax = 65535
  const blockCount = Math.max(1, Math.ceil(raw.length / blockMax))
  const out = new Uint8Array(2 + blockCount * 5 + raw.length + 4)
  out[0] = 0x78
  out[1] = 0x01
  let pos = 2
  for (let i = 0; i < blockCount; i++) {
    const start = i * blockMax
    const end = Math.min(raw.length, start + blockMax)
    const len = end - start
    const isLast = i === blockCount - 1 ? 1 : 0
    out[pos++] = isLast
    out[pos++] = len & 0xff
    out[pos++] = (len >>> 8) & 0xff
    const nlen = ~len & 0xffff
    out[pos++] = nlen & 0xff
    out[pos++] = (nlen >>> 8) & 0xff
    out.set(raw.subarray(start, end), pos)
    pos += len
  }
  writeUint32Be(out, pos, adler32(raw))
  return out
}

async function drainReadableStream(
  reader: ReadableStreamDefaultReader<Uint8Array>
): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      parts.push(value)
      total += value.byteLength
    }
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

async function deflateZlib(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    return storedZlibFallback(raw)
  }
  const stream = new CompressionStream('deflate')
  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()
  const copy = new Uint8Array(raw.byteLength)
  copy.set(raw)
  const writeAll = async (): Promise<void> => {
    await writer.write(copy)
    await writer.close()
  }
  const [, compressed] = await Promise.all([writeAll(), drainReadableStream(reader)])
  return compressed
}

function buildIhdrData(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13)
  writeUint32Be(ihdr, 0, width)
  writeUint32Be(ihdr, 4, height)
  ihdr[8] = 8
  ihdr[9] = 6
  return ihdr
}

function buildActlData(frameCount: number, loopCount: number): Uint8Array {
  const data = new Uint8Array(8)
  writeUint32Be(data, 0, frameCount)
  writeUint32Be(data, 4, Math.max(0, Math.trunc(loopCount)))
  return data
}

function buildFctlData(spec: {
  readonly seq: number
  readonly width: number
  readonly height: number
  readonly delayMs: number
}): Uint8Array {
  const data = new Uint8Array(26)
  writeUint32Be(data, 0, spec.seq)
  writeUint32Be(data, 4, spec.width)
  writeUint32Be(data, 8, spec.height)
  writeUint16Be(data, 20, Math.max(1, Math.round(spec.delayMs)))
  writeUint16Be(data, 22, 1000)
  data[24] = 1
  data[25] = 0
  return data
}

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0
  for (const c of chunks) total += c.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/** 编码单帧直通 RGBA 像素为标准 PNG 字节流。 */
export async function encodeRgbaToPngBytes(
  rgba: Uint8Array,
  options: ApngEncodeOptions
): Promise<Uint8Array> {
  const width = Math.max(1, Math.round(options.width))
  const height = Math.max(1, Math.round(options.height))
  const crcFn = options.crc32 ?? sharedCrc32
  const scanlines = buildScanlines(rgba, width, height)
  const compressed = await deflateZlib(scanlines)
  return concatChunks([
    PNG_SIGNATURE,
    makePngChunk('IHDR', buildIhdrData(width, height), crcFn),
    makePngChunk('IDAT', compressed, crcFn),
    makePngChunk('IEND', new Uint8Array(0), crcFn)
  ])
}

/** 编码多帧直通 RGBA 序列为标准 APNG 字节流（单帧时自动降级为静态 PNG）。 */
export async function encodeApngBytes(
  frames: readonly MediaFrameInput[],
  options: ApngEncodeOptions
): Promise<Uint8Array> {
  if (frames.length === 0) {
    throw new Error('APNG 编码至少需要 1 帧数据')
  }
  const first = frames[0]
  if (frames.length === 1 && first) {
    return encodeRgbaToPngBytes(first.rgba, options)
  }
  const width = Math.max(1, Math.round(options.width))
  const height = Math.max(1, Math.round(options.height))
  const crcFn = options.crc32 ?? sharedCrc32
  const chunks: Uint8Array[] = [
    PNG_SIGNATURE,
    makePngChunk('IHDR', buildIhdrData(width, height), crcFn),
    makePngChunk('acTL', buildActlData(frames.length, options.loopCount ?? 0), crcFn)
  ]
  let seq = 0
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    if (!frame) continue
    const scanlines = buildScanlines(frame.rgba, width, height)
    const compressed = await deflateZlib(scanlines)
    chunks.push(
      makePngChunk(
        'fcTL',
        buildFctlData({ seq: seq++, width, height, delayMs: frame.delayMs }),
        crcFn
      )
    )
    if (i === 0) {
      chunks.push(makePngChunk('IDAT', compressed, crcFn))
    } else {
      const fdat = new Uint8Array(4 + compressed.byteLength)
      writeUint32Be(fdat, 0, seq++)
      fdat.set(compressed, 4)
      chunks.push(makePngChunk('fdAT', fdat, crcFn))
    }
  }
  chunks.push(makePngChunk('IEND', new Uint8Array(0), crcFn))
  return concatChunks(chunks)
}
