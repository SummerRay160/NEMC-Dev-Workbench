import { describe, expect, it } from 'vitest'
import {
  computeBedrockInkOffsetY,
  computeCanvasBackingMetrics,
  TEXT_REF_SCALE,
  wrapFormattedLines
} from './canvas-paint'
import {
  measureGlyphAdvance,
  shouldSmoothGlyph,
  type DecodedGlyphSheet
} from '../../rendering/glyph-atlas'
import {
  blitSharpPixelArt,
  isExactIntegerUpscale,
  resampleGlyphAlphaMask,
  resamplePatchRgba,
  snapPixelEdge
} from '../../rendering/pixel-resample'
import { drawNativeImagePatch } from '../../rendering/patch-blit'
import type { DecodedTexture } from '../../rendering/scene-textures'
import {
  collectNeededGlyphPages,
  parseFormattedLines,
  resolveEffectiveFontType
} from '../../rendering/text-format'

function createFakeMeasureCtx(): CanvasRenderingContext2D {
  let activeFontPx = 16
  return {
    set font(v: string) {
      const m = /(\d+(?:\.\d+)?)px/.exec(v)
      activeFontPx = m ? Number(m[1]) : 16
    },
    get font() {
      return `${activeFontPx}px sans-serif`
    },
    measureText(text: string) {
      let width = 0
      for (const ch of text) {
        width += (ch.codePointAt(0) ?? 0) > 0x7f ? activeFontPx : activeFontPx * 0.55
      }
      return { width } as TextMetrics
    }
  } as unknown as CanvasRenderingContext2D
}

describe('canvas-paint sharp pixel-grid resampling and pixel-snapped text', () => {
  it('locks canvas backing dimensions 1:1 to CSS width * DPR without fractional mismatch', () => {
    const m = computeCanvasBackingMetrics([512, 274], 1.6, 1.25)
    expect(m.dstW).toBe(Math.round(Math.round(512 * 1.6) * 1.25))
    expect(m.dstH).toBe(Math.round(Math.round(274 * 1.6) * 1.25))
    expect(m.pixelScale).toBeCloseTo(m.dstW / 512, 6)
  })

  it('clamps huge backing canvas dimensions to <= 4096 while preserving aspect ratio', () => {
    const m = computeCanvasBackingMetrics([2560, 1440], 4, 3)
    expect(m.dstW).toBeLessThanOrEqual(4096)
    expect(m.dstH).toBeLessThanOrEqual(4096)
    expect(m.dstW).toBe(4096)
    expect(m.dstH).toBe(Math.floor(4096 * (1440 / 2560)))
    expect(m.pixelScale).toBeCloseTo(m.dstW / 2560, 6)
  })

  it('keeps 100% zoom (2x -> 1x) pixel-exact with zero neighbor bleed and preserves 1px borders on downscale', () => {
    // 4x4 source (2x2 logical UI pixels: left half red, right half blue)
    const src = new Uint8Array(4 * 4 * 4)
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const i = (y * 4 + x) * 4
        src[i] = x < 2 ? 255 : 0
        src[i + 1] = 0
        src[i + 2] = x < 2 ? 0 : 255
        src[i + 3] = 255
      }
    }
    const dst = new Uint8ClampedArray(2 * 2 * 4)
    blitSharpPixelArt({ src, srcSize: [4, 4], dst, dstSize: [2, 2] })
    // Left pixel strictly pure red (zero blue bleed), right pixel strictly pure blue
    expect([dst[0], dst[1], dst[2], dst[3]]).toEqual([255, 0, 0, 255])
    expect([dst[4], dst[5], dst[6], dst[7]]).toEqual([0, 0, 255, 255])
    expect(isExactIntegerUpscale([1024, 548], [1024, 548])).toBe(true)
    expect(isExactIntegerUpscale([1024, 548], [2048, 1096])).toBe(true)
    expect(isExactIntegerUpscale([1024, 548], [819, 438])).toBe(false)
  })

  it('preserves thin glyph stroke contrast when downscaling bitmap glyph masks', () => {
    // 16x16 glyph cell with a 2px-tall horizontal bar at rows 7..8
    const alpha = new Uint8Array(16 * 16)
    for (let y = 7; y <= 8; y++) {
      for (let x = 2; x < 14; x++) alpha[y * 16 + x] = 255
    }
    const out = new Uint8ClampedArray(10 * 10 * 4)
    resampleGlyphAlphaMask({
      alpha,
      stride: 16,
      srcRect: [0, 0, 16, 16],
      dstSize: [10, 10],
      color: [40, 48, 64, 255],
      out
    })
    // Peak stroke alpha remains crisp and legible (higher than raw linear blur)
    let peakA = 0
    for (let i = 3; i < out.length; i += 4) peakA = Math.max(peakA, out[i]!)
    expect(peakA).toBeGreaterThan(200)
    expect(shouldSmoothGlyph(16, 10)).toBe(true)
    expect(shouldSmoothGlyph(16, 16)).toBe(false)
    expect(shouldSmoothGlyph(16, 32)).toBe(false)
  })

  it('keeps small-font Chinese labels on a single line in reference space independent of zoom', () => {
    const ctx = createFakeMeasureCtx()
    const samples = [
      { text: '外部来源', w: 28, fontScale: 0.7 },
      { text: '流体缓存', w: 28, fontScale: 0.7 },
      { text: '网络总线', w: 28, fontScale: 0.7 },
      { text: '过滤/名单配置', w: 46, fontScale: 0.7 }
    ]
    for (const s of samples) {
      const lines = wrapFormattedLines(ctx, parseFormattedLines(s.text, [255, 255, 255, 255]), {
        maxW: s.w * TEXT_REF_SCALE,
        fontType: 'default',
        fontPx: Math.max(4, 8 * s.fontScale * TEXT_REF_SCALE),
        stack: 'sans-serif'
      })
      expect(lines).toHaveLength(1)
    }
  })

  it('calibrates vertical ink position consistently inside Bedrock 10-unit line box across platforms', () => {
    const winOff = computeBedrockInkOffsetY({ lineBoxH: 20, inkTop: 1, inkBottom: 15 })
    const macOff = computeBedrockInkOffsetY({ lineBoxH: 20, inkTop: 3, inkBottom: 17 })
    // Rendered visual ink top (offset + inkTop) lands on the exact same pixel row
    expect(winOff + 1).toBe(macOff + 3)
    expect(winOff + 1).toBe(3)
  })

  it('applies calibrated Bedrock glyph advance and resamples tinted patches cleanly', () => {
    const mockSheet = {
      cellW: 16,
      cellH: 16,
      bounds: Array.from({ length: 256 }, (_, i) =>
        i === 0x16 ? ([1, 14] as const) : ([0, 16] as const)
      )
    } as unknown as DecodedGlyphSheet
    // trimW=14 -> (14/16 + 0.125) * 8 = 8u; trimW=16 -> (16/16 + 0.125) * 8 = 9u; space -> 4u
    expect(measureGlyphAdvance(mockSheet, 0x5916, 8)).toBeCloseTo(8, 4)
    expect(measureGlyphAdvance(mockSheet, 0x5900, 8)).toBeCloseTo(9, 4)
    expect(measureGlyphAdvance(mockSheet, 0x20, 8)).toBeCloseTo(4, 4)

    const src = new Uint8Array(4 * 4 * 4)
    src.fill(255)
    const out = new Uint8ClampedArray(2 * 2 * 4)
    resamplePatchRgba({
      src,
      stride: 4,
      srcRect: [0, 0, 4, 4],
      dstSize: [2, 2],
      tint: [128, 64, 255, 255],
      out
    })
    expect([out[0], out[1], out[2], out[3]]).toEqual([128, 64, 255, 255])
  })

  it('switches entire default label to unicode on CJK while exempting § codes, PUA icons, and TTF overrides', () => {
    expect(resolveEffectiveFontType('ABC0123/:-', 'default')).toBe('default')
    expect(resolveEffectiveFontType('中文测试/ABC', 'default')).toBe('unicode')
    expect(resolveEffectiveFontType('§aABC§r §l123', 'default')).toBe('default')
    expect(resolveEffectiveFontType('ABC \uE000 123', 'default')).toBe('default')
    expect(resolveEffectiveFontType('中文测试', 'default', (ft) => ft === 'default')).toBe(
      'default'
    )

    const makeLabel = (text: string, fontType = 'default') => ({
      nodePath: '/l',
      text,
      x: 0,
      y: 0,
      w: 80,
      h: 10,
      color: [255, 255, 255, 255] as const,
      align: 'left' as const,
      shadow: false,
      fontScale: 1,
      fontType,
      linePadding: 0,
      clip: null,
      layer: 1
    })
    expect(collectNeededGlyphPages([makeLabel('中文测试/ABC')])).toEqual([
      '00',
      '4E',
      '65',
      '6D',
      '8B'
    ])
    expect(collectNeededGlyphPages([makeLabel('ABC \uE000 123')])).toEqual(['E0', 'default8'])
    expect(collectNeededGlyphPages([makeLabel('§aABC§r §l123')])).toEqual(['default8'])
    expect(
      collectNeededGlyphPages([makeLabel('ABC \uE000 123')], (ft) => ft === 'default')
    ).toEqual(['E0'])
  })

  it('aligns internal 9-slice texel boundaries with overlaying controls with zero 1px seams across fractional scales', () => {
    // 5x5 panel texture: row/col 0 & 4 = dark border (65,63,84), row/col 1 & 3 = magenta sentinel (255,0,255)
    const panelRgba = new Uint8Array(5 * 5 * 4)
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        const i = (y * 5 + x) * 4
        const border = x === 0 || x === 4 || y === 0 || y === 4
        const sentinel = !border && (x === 1 || x === 3 || y === 1 || y === 3)
        panelRgba[i] = border ? 65 : sentinel ? 255 : 154
        panelRgba[i + 1] = border ? 63 : sentinel ? 0 : 159
        panelRgba[i + 2] = border ? 84 : sentinel ? 255 : 180
        panelRgba[i + 3] = 255
      }
    }
    const whiteRgba = new Uint8Array([255, 255, 255, 255])
    const panelTex = {
      id: 1,
      canvas: {} as HTMLCanvasElement,
      width: 5,
      height: 5,
      bytes: panelRgba.byteLength,
      getRgba: () => panelRgba
    } as DecodedTexture
    const whiteTex = {
      id: 2,
      canvas: {} as HTMLCanvasElement,
      width: 1,
      height: 1,
      bytes: 4,
      getRgba: () => whiteRgba
    } as DecodedTexture

    const scales = [1.25, 1.37, 1.73, 2.11, 2.5, 3.14, 4.33, 5.4722, 6.66]
    const offsets = [0, 1, 19, 22, 55, 67]
    for (const s of scales) {
      for (const oy of offsets) {
        const bufW = 200
        const bufH = 420
        const fb = new Uint8Array(bufW * bufH * 4)
        const paintRect = (
          x: number,
          y: number,
          w: number,
          h: number,
          r: number,
          g: number,
          b: number
        ) => {
          for (let py = Math.max(0, y); py < Math.min(bufH, y + h); py++) {
            for (let px = Math.max(0, x); px < Math.min(bufW, x + w); px++) {
              const di = (py * bufW + px) * 4
              fb[di] = r
              fb[di + 1] = g
              fb[di + 2] = b
              fb[di + 3] = 255
            }
          }
        }
        let fillStyle = 'rgba(0,0,0,1)'
        const fakeCtx = {
          globalAlpha: 1,
          imageSmoothingEnabled: false,
          set fillStyle(v: string) {
            fillStyle = v
          },
          get fillStyle() {
            return fillStyle
          },
          fillRect(x: number, y: number, w: number, h: number) {
            const m = /rgba?\((\d+),(\d+),(\d+)/.exec(fillStyle)
            paintRect(x, y, w, h, Number(m?.[1] ?? 0), Number(m?.[2] ?? 0), Number(m?.[3] ?? 0))
          },
          drawImage(
            _src: unknown,
            sx: number,
            sy: number,
            _sw: number,
            _sh: number,
            dx: number,
            dy: number,
            dw: number,
            dh: number
          ) {
            const si = (sy * 5 + sx) * 4
            paintRect(dx, dy, dw, dh, panelRgba[si]!, panelRgba[si + 1]!, panelRgba[si + 2]!)
          }
        } as unknown as CanvasRenderingContext2D

        // Draw top 3u border slice of 108x28 card at (2, oy), then overlaying 106x10 header at (3, oy+1)
        drawNativeImagePatch(fakeCtx, panelTex, {
          src: [0, 0, 3, 3],
          dst: [2, oy, 3, 3],
          flipX: false,
          flipY: false,
          tint: null,
          alpha: 1,
          pixelScale: s
        })
        drawNativeImagePatch(fakeCtx, panelTex, {
          src: [2, 0, 1, 3],
          dst: [5, oy, 15, 3],
          flipX: false,
          flipY: false,
          tint: null,
          alpha: 1,
          pixelScale: s
        })
        drawNativeImagePatch(fakeCtx, whiteTex, {
          src: [0, 0, 1, 1],
          dst: [3, oy + 1, 17, 10],
          flipX: false,
          flipY: false,
          tint: [72, 70, 91, 255],
          alpha: 1,
          pixelScale: s
        })

        // Inspect vertical column inside the header (x = snapPixelEdge(8 * s)) across the card top edge:
        // Zero magenta sentinel pixels (255, 0, 255) may leak between dark border and header!
        const probeX = snapPixelEdge(8 * s)
        const topY = snapPixelEdge(oy * s)
        const botY = snapPixelEdge((oy + 4) * s)
        for (let py = topY; py < botY; py++) {
          const di = (py * bufW + probeX) * 4
          const isSentinel = fb[di] === 255 && fb[di + 1] === 0 && fb[di + 2] === 255
          expect(isSentinel, `1px seam leaked at scale=${s}, oy=${oy}, py=${py}`).toBe(false)
        }
        // Also inspect horizontal row inside the header across the left border!
        const probeY = snapPixelEdge((oy + 2) * s)
        const leftX = snapPixelEdge(2 * s)
        const rightX = snapPixelEdge(6 * s)
        for (let px = leftX; px < rightX; px++) {
          const di = (probeY * bufW + px) * 4
          const isSentinel = fb[di] === 255 && fb[di + 1] === 0 && fb[di + 2] === 255
          expect(isSentinel, `1px left seam leaked at scale=${s}, oy=${oy}, px=${px}`).toBe(false)
        }
      }
    }
  })
})
