import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  createReusableFboSession,
  flipAndUnpremultiplyInto,
  flipAndUnpremultiplyRgba
} from './fbo-readback'

describe('flipAndUnpremultiplyRgba', () => {
  it('执行 Y 轴行翻转并精确逆预乘半透明像素', () => {
    // 2x2 底向上预乘像素：底行(透明, 半透红)、顶行(纯绿, 半透灰)
    const src = new Uint8Array([0, 0, 0, 0, 128, 0, 0, 128, 0, 255, 0, 255, 64, 64, 64, 128])
    const dst = flipAndUnpremultiplyRgba(src, 2, 2)

    // 翻转后 row 0 应为原顶行（绿 + 半透灰还原约 128）
    expect([...dst.slice(0, 4)]).toEqual([0, 255, 0, 255])
    expect([...dst.slice(4, 8)]).toEqual([128, 128, 128, 128])
    // 翻转后 row 1 应为原底行（全透明 + 半透红还原 255）
    expect([...dst.slice(8, 12)]).toEqual([0, 0, 0, 0])
    expect([...dst.slice(12, 16)]).toEqual([255, 0, 0, 128])
  })

  it('skipUnpremultiply=true 时走快速整行拷贝分支且保持 Y 轴翻转', () => {
    const src = new Uint8Array([10, 20, 30, 128, 40, 50, 60, 255, 70, 80, 90, 255, 1, 2, 3, 255])
    const dst = flipAndUnpremultiplyInto(src, new Uint8Array(16), {
      width: 2,
      height: 2,
      skipUnpremultiply: true
    })
    expect([...dst]).toEqual([70, 80, 90, 255, 1, 2, 3, 255, 10, 20, 30, 128, 40, 50, 60, 255])
  })

  it('createReusableFboSession 在同尺寸多帧复用同一个 RenderTarget 与输出缓冲并在 dispose 释放', () => {
    const seenTargets: THREE.WebGLRenderTarget[] = []
    const mockRenderer = {
      getRenderTarget: () => null,
      getScissorTest: () => false,
      getClearColor: (c: THREE.Color) => c.setHex(0),
      getClearAlpha: () => 1,
      getViewport: (v: THREE.Vector4) => v.set(0, 0, 4, 4),
      getScissor: (v: THREE.Vector4) => v.set(0, 0, 4, 4),
      setRenderTarget: vi.fn((t: THREE.WebGLRenderTarget | null) => {
        if (t && !seenTargets.includes(t)) seenTargets.push(t)
      }),
      setClearColor: vi.fn(),
      setScissorTest: vi.fn(),
      setViewport: vi.fn(),
      setScissor: vi.fn(),
      clear: vi.fn(),
      render: vi.fn(),
      readRenderTargetPixels: vi.fn(
        (
          _t: THREE.WebGLRenderTarget,
          _x: number,
          _y: number,
          _w: number,
          _h: number,
          buf: Uint8Array
        ) => {
          buf.fill(255)
        }
      )
    } as unknown as THREE.WebGLRenderer
    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
    const scene = new THREE.Scene()
    const session = createReusableFboSession()
    const first = session.capture(
      mockRenderer,
      [{ scene, camera: cam, x: 0, y: 0, width: 4, height: 4, clear: true }],
      {
        width: 4,
        height: 4
      }
    )
    const second = session.capture(
      mockRenderer,
      [{ scene, camera: cam, x: 0, y: 0, width: 4, height: 4, clear: true }],
      {
        width: 4,
        height: 4
      }
    )
    expect(seenTargets).toHaveLength(1)
    expect(second).toBe(first)
    const disposeSpy = vi.spyOn(seenTargets[0]!, 'dispose')
    session.dispose()
    expect(disposeSpy).toHaveBeenCalledTimes(1)
  })

  it('校验无效尺寸与缓冲长度', () => {
    expect(() => flipAndUnpremultiplyRgba(new Uint8Array(4), 0, 1)).toThrow()
    expect(() => flipAndUnpremultiplyRgba(new Uint8Array(4), 2, 2)).toThrow()
  })
})
