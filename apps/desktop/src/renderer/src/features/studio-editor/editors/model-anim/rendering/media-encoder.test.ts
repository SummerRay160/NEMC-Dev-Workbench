import type * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  encodeApngBytes,
  encodeGifBytes,
  encodeRgbaToPngBytes,
  recordAnimationMedia
} from './encoders/media-encoder'

function readChunkTypes(pngBytes: Uint8Array): string[] {
  const types: string[] = []
  let offset = 8
  while (offset + 8 <= pngBytes.byteLength) {
    const len =
      ((pngBytes[offset] ?? 0) << 24) |
      ((pngBytes[offset + 1] ?? 0) << 16) |
      ((pngBytes[offset + 2] ?? 0) << 8) |
      (pngBytes[offset + 3] ?? 0)
    const type = String.fromCharCode(
      pngBytes[offset + 4] ?? 0,
      pngBytes[offset + 5] ?? 0,
      pngBytes[offset + 6] ?? 0,
      pngBytes[offset + 7] ?? 0
    )
    types.push(type)
    offset += 12 + (len >>> 0)
  }
  return types
}

describe('Clean-room PNG / APNG / GIF89a 编码器', () => {
  it('生成标准静态 PNG 头与块结构', async () => {
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 255, 255, 255, 255])
    const png = await encodeRgbaToPngBytes(rgba, { width: 2, height: 2 })
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect(readChunkTypes(png)).toEqual(['IHDR', 'IDAT', 'IEND'])
  })

  it('生成包含 acTL / fcTL / fdAT 的标准多帧 APNG', async () => {
    const f1 = new Uint8Array(2 * 2 * 4).fill(255)
    const f2 = new Uint8Array(2 * 2 * 4).fill(100)
    const apng = await encodeApngBytes(
      [
        { rgba: f1, delayMs: 50 },
        { rgba: f2, delayMs: 50 }
      ],
      { width: 2, height: 2, loopCount: 0 }
    )
    expect([...apng.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect(readChunkTypes(apng)).toEqual(['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'IEND'])
  })

  it('生成包含 GIF89a 头、NETSCAPE2.0 循环块与 0x3B 尾字节的 GIF', () => {
    const f1 = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 0, 255, 255, 0, 255])
    const f2 = new Uint8Array([0, 255, 255, 255, 255, 0, 255, 255, 0, 0, 0, 0, 128, 128, 128, 255])
    const gif = encodeGifBytes(
      [
        { rgba: f1, delayMs: 100 },
        { rgba: f2, delayMs: 100 }
      ],
      { width: 2, height: 2, loopCount: 0 }
    )
    const sig = String.fromCharCode(...gif.slice(0, 6))
    expect(sig).toBe('GIF89a')
    expect(gif[gif.byteLength - 1]).toBe(0x3b)
    // 检查 NETSCAPE2.0 标识
    const text = String.fromCharCode(...gif.slice(13, 32))
    expect(text).toContain('NETSCAPE2.0')
  })

  it('recordAnimationMedia 按 fps 与时长步进并编码 APNG/GIF', async () => {
    const fakeRenderer = {
      getRenderTarget: () => null,
      getScissorTest: () => false,
      getClearColor: () => {},
      getClearAlpha: () => 0,
      getViewport: () => {},
      getScissor: () => {},
      setRenderTarget: () => {},
      setClearColor: () => {},
      setScissorTest: () => {},
      setViewport: () => {},
      setScissor: () => {},
      clear: () => {},
      render: () => {},
      readRenderTargetPixels: (
        _t: unknown,
        _x: number,
        _y: number,
        w: number,
        h: number,
        buf: Uint8Array
      ) => {
        buf.fill(255, 0, w * h * 4)
      }
    } as unknown as THREE.WebGLRenderer

    const res = await recordAnimationMedia(
      {
        renderer: fakeRenderer,
        width: 2,
        height: 2,
        stepFrame: () => []
      },
      { format: 'gif', fps: 10, duration: 0.2 }
    )
    expect(res.format).toBe('gif')
    expect(res.frameCount).toBe(2)
    expect(String.fromCharCode(...res.bytes.slice(0, 6))).toBe('GIF89a')
  })

  it('大尺寸缓冲（256x256）在 CompressionStream 背压下可并发排空且不死锁', async () => {
    const w = 256
    const h = 256
    const f1 = new Uint8Array(w * h * 4)
    const f2 = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      const o = i * 4
      f1[o] = (i * 17) & 0xff
      f1[o + 1] = (i * 31) & 0xff
      f1[o + 2] = (i * 53) & 0xff
      f1[o + 3] = 255
      f2[o] = (i * 29) & 0xff
      f2[o + 1] = (i * 41) & 0xff
      f2[o + 2] = (i * 67) & 0xff
      f2[o + 3] = 200
    }
    const png = await encodeRgbaToPngBytes(f1, { width: w, height: h })
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect(readChunkTypes(png)).toEqual(['IHDR', 'IDAT', 'IEND'])

    const apng = await encodeApngBytes(
      [
        { rgba: f1, delayMs: 40 },
        { rgba: f2, delayMs: 40 }
      ],
      { width: w, height: h, loopCount: 0 }
    )
    expect(readChunkTypes(apng)).toEqual(['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'IEND'])
  })
})
