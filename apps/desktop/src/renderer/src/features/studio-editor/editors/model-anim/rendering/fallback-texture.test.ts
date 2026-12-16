import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  createProceduralFallbackTexture,
  createProceduralFallbackTextureData
} from './fallback-texture'

describe('程序化兜底棋盘格纹理', () => {
  it('生成指定尺寸的 RGBA 像素数据，包含双色棋盘且全像素 Alpha 为 255', () => {
    const data = createProceduralFallbackTextureData(16)
    expect(data.byteLength).toBe(16 * 16 * 4)
    const uniqueRgb = new Set<string>()
    for (let i = 0; i < data.length; i += 4) {
      expect(data[i + 3]).toBe(255)
      uniqueRgb.add(`${data[i]},${data[i + 1]},${data[i + 2]}`)
    }
    expect(uniqueRgb.size).toBe(2)
  })

  it('每次调用返回独立 DataTexture 实例并配置最近邻、RepeatWrapping 与 sRGB', () => {
    const t1 = createProceduralFallbackTexture(16)
    const t2 = createProceduralFallbackTexture(16)
    expect(t1).not.toBe(t2)
    expect(t1.magFilter).toBe(THREE.NearestFilter)
    expect(t1.minFilter).toBe(THREE.NearestFilter)
    expect(t1.wrapS).toBe(THREE.RepeatWrapping)
    expect(t1.wrapT).toBe(THREE.RepeatWrapping)
    expect(t1.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(t1.generateMipmaps).toBe(false)
    t1.dispose()
    t2.dispose()
  })
})
