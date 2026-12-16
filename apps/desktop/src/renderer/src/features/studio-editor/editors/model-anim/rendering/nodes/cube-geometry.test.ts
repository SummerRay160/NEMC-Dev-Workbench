import {
  computeBoxFacePixelRects,
  insetAndNormalizeRect,
  rotateFaceUvCorners
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createViewportMaterialFactory } from '../shaders'
import {
  buildCubeBufferGeometry,
  buildCubeSurfaceWireframe,
  updateCubeHighlightAttribute
} from './cube-geometry'
import { CUBE_FACE_ORDER, type CubeFaceDir, type CubeNode } from './node-types'
import { buildTextureMeshGeometry } from './texture-mesh-geometry'

function makeBoxCube(overrides: Partial<CubeNode> = {}): CubeNode {
  const defaultFace = { uv: [0, 0, 4, 4] as const, rotation: 0 as const, textureId: 'tex_0' }
  return {
    kind: 'cube',
    id: 'cube_1',
    name: 'body_cube',
    from: [-4, 0, -2],
    to: [4, 12, 2],
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: true,
    uvOffset: [16, 16],
    mirrorUv: false,
    faces: {
      east: defaultFace,
      west: defaultFace,
      up: defaultFace,
      down: defaultFace,
      south: defaultFace,
      north: defaultFace
    },
    ...overrides
  }
}

describe('Cube 与 TextureMesh 几何构建器', () => {
  it('构建 24 顶点 6 面分组，并处理零厚度 +0.001 保护与 inflate/stretch', () => {
    const flatCube = makeBoxCube({
      from: [0, 0, 0],
      to: [8, 8, 0],
      inflate: 0.5,
      stretch: [2, 1, 1]
    })
    const { geometry, groups } = buildCubeBufferGeometry(flatCube, {
      textureWidth: 64,
      textureHeight: 64
    })
    expect(geometry.getAttribute('position').count).toBe(24)
    expect(geometry.getAttribute('highlight').count).toBe(24)
    expect(groups.length).toBe(1)
    expect(groups[0]?.count).toBe(36)

    geometry.computeBoundingBox()
    const box = geometry.boundingBox as THREE.Box3
    // X: (8/2 + 0.5) * 2 = 9 half => width 18
    expect(box.max.x - box.min.x).toBeCloseTo(18, 4)
    // Z: (0.001/2 + 0.5) * 1 = 0.5005 half => thickness > 1
    expect(box.max.z - box.min.z).toBeCloseTo(1.001, 4)

    const factory = createViewportMaterialFactory()
    const wire = buildCubeSurfaceWireframe(flatCube, 0, factory)
    const wire2 = buildCubeSurfaceWireframe(flatCube, 0, factory)
    expect(wire.geometry.getAttribute('position').count).toBe(24)
    expect(wire.material).toBe(wire2.material)
    expect(factory.ownsMaterial(wire.material as THREE.Material)).toBe(true)
    wire.geometry.dispose()
    wire2.geometry.dispose()
    factory.dispose()
    geometry.dispose()
  })

  it('Box UV 精确计算 6 面矩形与 mirrorUv 东西互换翻转', () => {
    const rects = computeBoxFacePixelRects([8, 12, 4], [16, 16], {
      mirrorUv: false,
      boxUvFloatSize: false
    })
    expect(rects.east).toEqual([16, 20, 20, 32])
    expect(rects.north).toEqual([20, 20, 28, 32])
    expect(rects.up).toEqual([28, 20, 20, 16])
    expect(rects.down).toEqual([36, 16, 28, 20])

    const mirrored = computeBoxFacePixelRects([8, 12, 4], [16, 16], {
      mirrorUv: true,
      boxUvFloatSize: false
    })
    expect(mirrored.east).toEqual([32, 20, 28, 32])
    expect(mirrored.west).toEqual([20, 20, 16, 32])

    // 负尺寸按 Math.floor(v + 1e-7) 计算，不强行取绝对值
    const negRects = computeBoxFacePixelRects([-1.5, 4, 2], [0, 0], {
      mirrorUv: false,
      boxUvFloatSize: false
    })
    expect(negRects.north).toEqual([2, 2, 0, 6])
  })

  it('符号感知 1/64 内缩防溢色对负方向 uv_size 同样向中心收缩，并支持旋转与帧偏移', () => {
    const normDown = insetAndNormalizeRect([28, 20, 20, 16], [64, 64])
    const rotated = rotateFaceUvCorners(normDown, 0, [1, 1])
    expect(rotated[0][0]).toBeCloseTo((28 - 1 / 64) / 64, 6)
    expect(rotated[1][0]).toBeCloseTo((20 + 1 / 64) / 64, 6)
    expect(rotated[0][1]).toBeCloseTo(1 - (20 - 1 / 64) / 64, 6)
    expect(rotated[2][1]).toBeCloseTo(1 - (16 + 1 / 64) / 64, 6)

    // 90 度旋转与 2 帧动态纹理第 1 帧偏移
    const rotNorm = insetAndNormalizeRect([0, 0, 16, 16], [64, 128])
    const rot90 = rotateFaceUvCorners(rotNorm, 90, [1, 1])
    const mappedV = 1 - (1 + (1 - rot90[0][1])) / 2
    expect(mappedV).toBeLessThan(0.5)
  })

  it('支持单面 highlight 属性更新与多纹理分组排序', () => {
    const base = makeBoxCube({ boxUv: false })
    const multiFaces = {
      ...base.faces,
      up: { ...base.faces.up, textureId: 'tex_top' }
    } as Record<CubeFaceDir, CubeNode['faces']['up']>
    const cube = makeBoxCube({ boxUv: false, faces: multiFaces })
    const { geometry, groups } = buildCubeBufferGeometry(cube, {
      textureWidth: 64,
      textureHeight: 64
    })
    expect(groups.length).toBe(3)
    expect(new Set(groups.map((g) => g.materialIndex)).size).toBe(2)
    expect(groups.map((g) => g.count)).toEqual([12, 6, 18])

    updateCubeHighlightAttribute(geometry, true, 'up')
    const arr = geometry.getAttribute('highlight').array as Uint8Array
    const upIdx = CUBE_FACE_ORDER.indexOf('up') * 4
    const northIdx = CUBE_FACE_ORDER.indexOf('north') * 4
    expect(arr[upIdx]).toBe(2)
    expect(arr[northIdx]).toBe(1)
    geometry.dispose()
  })

  it('TextureMesh 依据 Alpha > 128 掩码生成 XZ 平面上下表面与合并轮廓侧壁挤出网格', () => {
    // 2x2 纹理：仅左上角 (0,0) 实心，其余透明 -> 上下 2 面 + 4 侧壁 = 6 四边形 = 36 索引
    const rgbaSingle = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 128])
    const geoSingle = buildTextureMeshGeometry({ width: 2, height: 2, rgba: rgbaSingle })
    expect(geoSingle.getIndex()?.count).toBe(36)
    expect(geoSingle.getAttribute('position').count).toBe(24)
    geoSingle.dispose()

    // 2x1 全实心纹理：上下 2 面 + 合并后的 4 条外轮廓墙体 = 6 四边形 = 36 索引
    const rgba2x1 = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255])
    const geo2x1 = buildTextureMeshGeometry({ width: 2, height: 1, rgba: rgba2x1 })
    expect(geo2x1.getIndex()?.count).toBe(36)
    expect(geo2x1.getAttribute('position').count).toBe(24)
    geo2x1.dispose()
  })

  it('跳过 enabled=false 禁用面并保持 triToFaceDir 1:1 对齐，同时为无 UV 面标记 usesFallbackUv', () => {
    const base = makeBoxCube({ boxUv: false })
    const faces = {
      ...base.faces,
      east: {
        uv: [0, 0, 16, 16] as const,
        rotation: 0 as const,
        textureId: 'tex_a',
        enabled: true
      },
      west: { uv: [0, 0, 0, 0] as const, rotation: 0 as const, textureId: 'tex_a', enabled: true },
      up: { uv: [0, 0, 8, 8] as const, rotation: 0 as const, textureId: 'tex_a', enabled: false },
      down: { uv: [0, 0, 8, 8] as const, rotation: 0 as const, textureId: 'tex_a', enabled: false },
      south: {
        uv: [0, 0, 16, 16] as const,
        rotation: 0 as const,
        textureId: 'tex_a',
        enabled: true
      },
      north: {
        uv: [0, 0, 16, 16] as const,
        rotation: 0 as const,
        textureId: 'tex_a',
        enabled: true
      }
    }
    const cube = makeBoxCube({ boxUv: false, faces })
    const { geometry, groups } = buildCubeBufferGeometry(cube, {
      textureWidth: 64,
      textureHeight: 64
    })
    expect(geometry.getAttribute('position').count).toBe(24)
    expect(geometry.getIndex()?.count).toBe(24)
    expect(geometry.userData.triToFaceDir).toEqual([
      'east',
      'east',
      'west',
      'west',
      'south',
      'south',
      'north',
      'north'
    ])
    expect(groups.map((g) => ({ count: g.count, usesFallbackUv: g.usesFallbackUv }))).toEqual([
      { count: 6, usesFallbackUv: false },
      { count: 6, usesFallbackUv: true },
      { count: 12, usesFallbackUv: false }
    ])
    // Per-Face UV 无 1/64 内缩：east 面右下角 u 精确为 16/64 = 0.25
    const uvArr = geometry.getAttribute('uv').array as Float32Array
    expect(uvArr[2]).toBeCloseTo(16 / 64, 6)
    geometry.dispose()
  })
})
