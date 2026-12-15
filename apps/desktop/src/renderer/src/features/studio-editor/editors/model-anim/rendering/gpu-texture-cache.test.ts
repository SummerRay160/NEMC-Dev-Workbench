import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { GpuTextureCache } from './gpu-texture-cache'

describe('GpuTextureCache', () => {
  it('配置 MC 最近邻、SRGB、关闭 mipmap 并支持 wrapMode', () => {
    const cache = new GpuTextureCache()
    const texClamp = cache.setFromRgba({
      key: 'a',
      projectId: 'p1',
      rgba: new Uint8Array(16),
      width: 2,
      height: 2,
      wrapMode: 'clamp'
    })
    expect(texClamp.magFilter).toBe(THREE.NearestFilter)
    expect(texClamp.minFilter).toBe(THREE.NearestFilter)
    expect(texClamp.wrapS).toBe(THREE.ClampToEdgeWrapping)
    expect(texClamp.wrapT).toBe(THREE.ClampToEdgeWrapping)
    expect(texClamp.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(texClamp.generateMipmaps).toBe(false)

    const texRepeat = cache.setFromRgba({
      key: 'b',
      projectId: 'p1',
      rgba: new Uint8Array(16),
      width: 2,
      height: 2,
      wrapMode: 'repeat'
    })
    expect(texRepeat.wrapS).toBe(THREE.RepeatWrapping)

    const texLimited = cache.setFromRgba({
      key: 'c',
      projectId: 'p1',
      rgba: new Uint8Array(16),
      width: 2,
      height: 2,
      wrapMode: 'limited'
    })
    expect(texLimited.wrapS).toBe(THREE.ClampToEdgeWrapping)
    expect(texLimited.flipY).toBe(true)
    cache.dispose()
  })

  it('PNG/JPEG 使用 createImageBitmap flipY 并关闭 Three.Texture.flipY 以防重复翻转', async () => {
    const prevCreateBitmap = globalThis.createImageBitmap
    const calls: unknown[] = []
    globalThis.createImageBitmap = vi.fn(async (_blob: unknown, opts?: unknown) => {
      calls.push(opts)
      return { width: 4, height: 4, close: vi.fn() } as unknown as ImageBitmap
    }) as typeof globalThis.createImageBitmap
    const cache = new GpuTextureCache()
    try {
      const tex = await cache.loadFromBytes({
        key: 'png_1',
        projectId: 'p1',
        bytes: new Uint8Array([137, 80, 78, 71]),
        ext: 'png',
        wrapMode: 'clamp'
      })
      expect(calls[0]).toEqual({ imageOrientation: 'flipY' })
      expect(tex).not.toBeNull()
      expect(tex?.flipY).toBe(false)
      expect(tex?.magFilter).toBe(THREE.NearestFilter)
      expect(tex?.minFilter).toBe(THREE.NearestFilter)
      expect(tex?.colorSpace).toBe(THREE.SRGBColorSpace)
      expect(tex?.generateMipmaps).toBe(false)
    } finally {
      cache.dispose()
      globalThis.createImageBitmap = prevCreateBitmap
    }
  })

  it('按字节上限与条目上限执行 LRU 淘汰并调用 texture.dispose()', () => {
    const cache = new GpuTextureCache({ maxBytes: 40, maxCount: 2 })
    const t1 = cache.setFromRgba({
      key: 'k1',
      projectId: 'p1',
      rgba: new Uint8Array(16),
      width: 2,
      height: 2
    })
    const t2 = cache.setFromRgba({
      key: 'k2',
      projectId: 'p1',
      rgba: new Uint8Array(16),
      width: 2,
      height: 2
    })
    const spy1 = vi.spyOn(t1, 'dispose')
    const spy2 = vi.spyOn(t2, 'dispose')

    // 访问 k1 使其成为最近使用，k2 成为最旧条目
    expect(cache.get('k1')).toBe(t1)

    cache.setFromRgba({
      key: 'k3',
      projectId: 'p1',
      rgba: new Uint8Array(16),
      width: 2,
      height: 2
    })
    expect(cache.count).toBe(2)
    expect(cache.bytes).toBe(32)
    expect(spy2).toHaveBeenCalledTimes(1)
    expect(spy1).not.toHaveBeenCalled()

    // 写入超大纹理按字节上限淘汰 k1
    cache.setFromRgba({
      key: 'k4',
      projectId: 'p1',
      rgba: new Uint8Array(36),
      width: 3,
      height: 3
    })
    expect(spy1).toHaveBeenCalledTimes(1)
    cache.dispose()
  })

  it('支持通过 loadFromBytes 加载 TGA 并按 projectId 清理', async () => {
    const cache = new GpuTextureCache()
    const tga = new Uint8Array(18 + 4)
    tga[2] = 2
    tga[12] = 1
    tga[14] = 1
    tga[16] = 32
    tga[17] = 0x20
    tga[18] = 10
    tga[19] = 20
    tga[20] = 30
    tga[21] = 255

    const tex = await cache.loadFromBytes({
      key: 'tga_1',
      projectId: 'proj_a',
      bytes: tga,
      ext: 'tga'
    })
    expect(tex).not.toBeNull()
    expect(cache.count).toBe(1)

    cache.clearProject('proj_b')
    expect(cache.count).toBe(1)
    cache.clearProject('proj_a')
    expect(cache.count).toBe(0)
    expect(cache.bytes).toBe(0)
  })

  it('getOrLoadFromBytes 命中同一缓存键时不重复解码字节', async () => {
    const decodeRasterBytes = vi.fn(async () => ({
      width: 2,
      height: 2,
      image: new Uint8Array(16)
    }))
    const cache = new GpuTextureCache({ decodeRasterBytes })
    const desc = {
      key: 'shared_tex_1',
      projectId: 'proj_a',
      bytes: new Uint8Array([1, 2, 3, 4]),
      ext: 'png' as const
    }
    const t1 = await cache.getOrLoadFromBytes(desc)
    const t2 = await cache.getOrLoadFromBytes(desc)
    expect(t1).not.toBeNull()
    expect(t2).toBe(t1)
    expect(decodeRasterBytes).toHaveBeenCalledTimes(1)
    cache.dispose()
  })
})
