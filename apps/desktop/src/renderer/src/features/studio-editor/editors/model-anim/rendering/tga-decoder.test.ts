import { describe, expect, it } from 'vitest'
import { decodeTga } from './tga-decoder'

function makeTgaHeader(opts: {
  imageType: number
  width: number
  height: number
  bpp: number
  descriptor?: number
}): Uint8Array {
  const h = new Uint8Array(18)
  h[2] = opts.imageType
  h[12] = opts.width & 0xff
  h[13] = (opts.width >> 8) & 0xff
  h[14] = opts.height & 0xff
  h[15] = (opts.height >> 8) & 0xff
  h[16] = opts.bpp
  h[17] = opts.descriptor ?? 0x20
  return h
}

describe('decodeTga', () => {
  it('解码未压缩 32bpp RGBA 与底向上原点翻转', () => {
    const header = makeTgaHeader({ imageType: 2, width: 2, height: 2, bpp: 32, descriptor: 0x00 })
    // 底向上存储：第 0 行为左下/右下（蓝色、绿色），第 1 行为左上/右上（红色、半透白）
    const pixels = new Uint8Array([
      255,
      0,
      0,
      255,
      0,
      255,
      0,
      255, // bottom row: BGRA -> blue, green
      0,
      0,
      255,
      255,
      255,
      255,
      255,
      128 // top row: red, translucent white
    ])
    const buf = new Uint8Array(18 + pixels.length)
    buf.set(header, 0)
    buf.set(pixels, 18)

    const img = decodeTga(buf)
    expect(img.width).toBe(2)
    expect(img.height).toBe(2)
    // 翻转后顶行应为红色与半透白
    expect([...img.rgba.slice(0, 8)]).toEqual([255, 0, 0, 255, 255, 255, 255, 128])
    expect([...img.rgba.slice(8, 16)]).toEqual([0, 0, 255, 255, 0, 255, 0, 255])
  })

  it('解码未压缩 24bpp 与 16bpp 真彩 TGA', () => {
    const h24 = makeTgaHeader({ imageType: 2, width: 1, height: 1, bpp: 24, descriptor: 0x20 })
    const b24 = new Uint8Array([...h24, 10, 20, 30])
    expect([...decodeTga(b24).rgba]).toEqual([30, 20, 10, 255])

    const h16 = makeTgaHeader({ imageType: 2, width: 1, height: 1, bpp: 16, descriptor: 0x21 })
    const val = (0 << 15) | (31 << 10) | (0 << 5) | 0 // alpha=0, red=31
    const b16 = new Uint8Array([...h16, val & 0xff, (val >> 8) & 0xff])
    expect([...decodeTga(b16).rgba]).toEqual([255, 0, 0, 0])
  })

  it('解码 Type 10 RLE 真彩与 Type 3 / 11 灰度 TGA', () => {
    const hRle = makeTgaHeader({ imageType: 10, width: 3, height: 1, bpp: 24, descriptor: 0x20 })
    // 重复包 (0x80 | 1 => 2像素) + 原始包 (0x00 => 1像素)
    const bRle = new Uint8Array([...hRle, 0x81, 0, 128, 255, 0x00, 10, 20, 30])
    expect([...decodeTga(bRle).rgba]).toEqual([255, 128, 0, 255, 255, 128, 0, 255, 30, 20, 10, 255])

    const hGray = makeTgaHeader({ imageType: 3, width: 2, height: 1, bpp: 8, descriptor: 0x20 })
    expect([...decodeTga(new Uint8Array([...hGray, 64, 200])).rgba]).toEqual([
      64, 64, 64, 255, 200, 200, 200, 255
    ])

    const hGrayRle = makeTgaHeader({ imageType: 11, width: 2, height: 1, bpp: 8, descriptor: 0x20 })
    expect([...decodeTga(new Uint8Array([...hGrayRle, 0x81, 99])).rgba]).toEqual([
      99, 99, 99, 255, 99, 99, 99, 255
    ])
  })

  it('截断或非法头抛出明确异常', () => {
    expect(() => decodeTga(new Uint8Array(10))).toThrow()
    const bad = makeTgaHeader({ imageType: 99, width: 1, height: 1, bpp: 32 })
    expect(() => decodeTga(bad)).toThrow()
  })
})
