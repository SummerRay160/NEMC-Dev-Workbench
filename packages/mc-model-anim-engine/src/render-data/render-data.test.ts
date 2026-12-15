import { describe, expect, it } from 'vitest'
import {
  CUBE_FACE_DIRS,
  createEmptyCubeFaces,
  type CubeFaceDir,
  type CubeNode,
  type MeshNode,
  type TextureRenderMode
} from '../ir'
import { mat4FromTranslationRotationScale, vec3Cross, vec3Dot, vec3Sub } from '../math'
import { FORMAT_PROFILES } from '../profile'
import {
  buildCubeGeometryData,
  buildMeshSkinningData,
  buildTextureMeshGeometryData,
  type CubeGeometryOptions,
  type MeshFaceGroup,
  type TextureMeshGeometryOptions
} from './index'

function makeCube(overrides: Partial<CubeNode> = {}): CubeNode {
  return {
    kind: 'cube',
    id: 'test-cube',
    name: 'test-cube',
    parentId: null,
    from: [0, 0, 0],
    to: [4, 4, 4],
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: false,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces('0'),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    ...overrides
  }
}

describe('render-data 纯几何构建不变量', () => {
  it('Cube 构建固定 24 顶点 36 索引且零厚度施加 +0.001 保护', () => {
    const cape: CubeNode = {
      kind: 'cube',
      id: 'cape',
      name: 'cape',
      parentId: null,
      from: [-5, 0, 0],
      to: [5, 16, 0],
      origin: [0, 16, 0],
      rotation: [0, 0, 0],
      inflate: 0,
      stretch: [1, 1, 1],
      boxUv: true,
      uvOffset: [0, 0],
      mirrorUv: false,
      faces: createEmptyCubeFaces('tex0'),
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true
    }
    const geo = buildCubeGeometryData(cape, {
      profile: FORMAT_PROFILES.bedrock_entity,
      textureWidth: 64,
      textureHeight: 64
    })
    expect(geo.positions.length).toBe(72)
    expect(geo.normals.length).toBe(72)
    expect(geo.uvs.length).toBe(48)
    expect(geo.indices.length).toBe(36)
    expect(geo.highlight.length).toBe(24)
    expect(geo.groups).toHaveLength(1)
    expect(geo.groups[0]).toMatchObject({
      start: 0,
      count: 36,
      materialIndex: 0,
      textureId: 'tex0',
      usesFallbackUv: false
    })
    expect(geo.triToFaceDir).toEqual([
      'east',
      'east',
      'west',
      'west',
      'up',
      'up',
      'down',
      'down',
      'south',
      'south',
      'north',
      'north'
    ])

    // 验证扣除 origin 后的局部坐标与 Z 轴零厚度 +0.001 偏移
    const yMin = Math.min(...Array.from({ length: 24 }, (_, i) => geo.positions[i * 3 + 1] ?? 0))
    const yMax = Math.max(...Array.from({ length: 24 }, (_, i) => geo.positions[i * 3 + 1] ?? 0))
    expect(yMin).toBeCloseTo(-16, 6)
    expect(yMax).toBeCloseTo(0, 6)
    const zMin = Math.min(...Array.from({ length: 24 }, (_, i) => geo.positions[i * 3 + 2] ?? 0))
    const zMax = Math.max(...Array.from({ length: 24 }, (_, i) => geo.positions[i * 3 + 2] ?? 0))
    expect(zMin).toBeCloseTo(0, 6)
    expect(zMax).toBeCloseTo(0.001, 6)
  })

  it('六面顶点均按 TL/TR/BL/BR 与逆时针外法线绕序生成', () => {
    const cube = makeCube({ from: [2, 4, 6], to: [6, 10, 12], origin: [4, 7, 9] })
    const geo = buildCubeGeometryData(cube, { textureWidth: 64, textureHeight: 64 })
    const readV = (vi: number) =>
      [
        geo.positions[vi * 3] ?? 0,
        geo.positions[vi * 3 + 1] ?? 0,
        geo.positions[vi * 3 + 2] ?? 0
      ] as const

    for (let f = 0; f < CUBE_FACE_DIRS.length; f++) {
      const i0 = geo.indices[f * 6] ?? 0
      const i1 = geo.indices[f * 6 + 1] ?? 0
      const i2 = geo.indices[f * 6 + 2] ?? 0
      const e1 = vec3Sub(readV(i1), readV(i0))
      const e2 = vec3Sub(readV(i2), readV(i0))
      const triNormal = vec3Cross(e1, e2)
      const expectedNormal = [
        geo.normals[f * 12] ?? 0,
        geo.normals[f * 12 + 1] ?? 0,
        geo.normals[f * 12 + 2] ?? 0
      ] as const
      expect(vec3Dot(triNormal, expectedNormal)).toBeGreaterThan(0)
    }
  })

  it('1/64 UV 内缩仅对 Box UV 生效，Per-Face UV 保持精确像素边界', () => {
    const perFace = makeCube({
      boxUv: false,
      faces: {
        ...createEmptyCubeFaces('tex0'),
        north: { uv: [0, 0, 1, 16], rotation: 0, textureId: 'tex0' }
      }
    })
    const perGeo = buildCubeGeometryData(perFace, { textureWidth: 64, textureHeight: 64 })
    const northBase = CUBE_FACE_DIRS.indexOf('north') * 8
    expect(perGeo.uvs[northBase]).toBeCloseTo(0, 6)
    expect(perGeo.uvs[northBase + 1]).toBeCloseTo(1, 6)
    expect(perGeo.uvs[northBase + 2]).toBeCloseTo(1 / 64, 6)
    expect(perGeo.uvs[northBase + 5]).toBeCloseTo(1 - 16 / 64, 6)

    const boxed = makeCube({
      from: [0, 0, 0],
      to: [1, 16, 1],
      boxUv: true,
      uvOffset: [0, 0],
      faces: createEmptyCubeFaces('tex0')
    })
    const boxGeo = buildCubeGeometryData(boxed, {
      profile: FORMAT_PROFILES.bedrock_entity,
      textureWidth: 64,
      textureHeight: 64
    })
    // Box UV north 矩形为 [1, 1, 2, 17]，施加 1/64 内缩后 u1 > 1/64
    expect(boxGeo.uvs[northBase]).toBeCloseTo((1 + 1 / 64) / 64, 6)
    expect(boxGeo.uvs[northBase + 2]).toBeCloseTo((2 - 1 / 64) / 64, 6)
  })

  it('禁用面不发射索引与 triToFaceDir，零面积 Per-Face UV 启用单位回退 UV 并连续合并分组', () => {
    const baseFaces = createEmptyCubeFaces(null, false)
    const cube = makeCube({
      boxUv: false,
      faces: {
        ...baseFaces,
        east: { uv: [0, 0, 8, 8], rotation: 0, textureId: 'texA', enabled: true },
        west: { uv: [0, 0, 0, 0], rotation: 0, textureId: 'texA', enabled: false },
        up: { uv: [0, 0, 8, 8], rotation: 0, textureId: 'texA', enabled: true },
        down: { uv: [4, 4, 4, 4], rotation: 0, textureId: 'texA', enabled: true },
        south: { uv: [0, 0, 8, 8], rotation: 0, textureId: 'texB', enabled: true },
        north: { uv: [0, 0, 8, 8], rotation: 0, textureId: 'texA', enabled: true }
      }
    })
    const geo = buildCubeGeometryData(cube, {
      textureWidth: 64,
      textureHeight: 64,
      groupInflate: 0.25,
      flipbookByTextureId: {
        texB: { frameIndex: 1, frameCount: 2 }
      }
    })
    // 5 个启用面 -> 30 个索引、10 个三角形
    expect(geo.indices.length).toBe(30)
    expect(geo.triToFaceDir).toEqual([
      'east',
      'east',
      'up',
      'up',
      'down',
      'down',
      'south',
      'south',
      'north',
      'north'
    ])
    // east+up 合并为 1 组，down 因 usesFallbackUv=true 单独成组，south、north 各成组
    expect(geo.groups).toEqual([
      {
        start: 0,
        count: 12,
        materialIndex: 0,
        textureId: 'texA',
        faceDir: 'east',
        usesFallbackUv: false
      },
      {
        start: 12,
        count: 6,
        materialIndex: 1,
        textureId: 'texA',
        faceDir: 'down',
        usesFallbackUv: true
      },
      {
        start: 18,
        count: 6,
        materialIndex: 2,
        textureId: 'texB',
        faceDir: 'south',
        usesFallbackUv: false
      },
      {
        start: 24,
        count: 6,
        materialIndex: 0,
        textureId: 'texA',
        faceDir: 'north',
        usesFallbackUv: false
      }
    ])
    // down 面零面积 UV 回退为 [0, 1], [1, 1], [0, 0], [1, 0]
    const downUvBase = CUBE_FACE_DIRS.indexOf('down') * 8
    expect(Array.from(geo.uvs.slice(downUvBase, downUvBase + 8))).toEqual([0, 1, 1, 1, 0, 0, 1, 0])
    // south 面应用 texB 2 帧第 1 帧翻页 V 偏移
    const southUvBase = CUBE_FACE_DIRS.indexOf('south') * 8
    expect(geo.uvs[southUvBase + 1]).toBeCloseTo(0.5, 6)
    // 验证 groupInflate 0.25 生效：原始边长 4 -> 4.5
    const xMin = Math.min(...Array.from({ length: 24 }, (_, i) => geo.positions[i * 3] ?? 0))
    const xMax = Math.max(...Array.from({ length: 24 }, (_, i) => geo.positions[i * 3] ?? 0))
    expect(xMax - xMin).toBeCloseTo(4.5, 6)
    // 验证全禁用面返回空索引
    const allDisabled = makeCube({ faces: createEmptyCubeFaces(null, false) })
    const emptyGeo = buildCubeGeometryData(allDisabled, { textureWidth: 16, textureHeight: 16 })
    expect(emptyGeo.indices.length).toBe(0)
    expect(emptyGeo.groups).toEqual([])
    expect(emptyGeo.triToFaceDir).toEqual([])
    const _dirCheck: CubeFaceDir = 'north'
    expect(_dirCheck).toBe('north')
  })

  it('Cube inflate 与 stretch 按 (size/2 + inflate) * stretch 生效', () => {
    const cube: CubeNode = {
      kind: 'cube',
      id: 'c1',
      name: 'c1',
      parentId: null,
      from: [0, 0, 0],
      to: [4, 4, 4],
      origin: [0, 0, 0],
      rotation: [0, 0, 0],
      inflate: 0.5,
      stretch: [2, 1, 1],
      boxUv: false,
      uvOffset: [0, 0],
      mirrorUv: false,
      faces: createEmptyCubeFaces('0'),
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true
    }
    const geo = buildCubeGeometryData(cube, {
      profile: FORMAT_PROFILES.generic_mesh,
      textureWidth: 16,
      textureHeight: 16
    })
    const xMin = Math.min(...Array.from({ length: 24 }, (_, i) => geo.positions[i * 3] ?? 0))
    const xMax = Math.max(...Array.from({ length: 24 }, (_, i) => geo.positions[i * 3] ?? 0))
    // center = 2, halfX = (2 + 0.5) * 2 = 5 -> 跨度 10
    expect(xMax - xMin).toBeCloseTo(10, 6)
  })

  it('TextureMesh 根据 Alpha 掩码在 XZ 平面生成上下表面与合并轮廓挤出侧壁', () => {
    // 2x1 实心水平像素条：上下 2 面 + 4 合并外侧壁 = 6 个面片 / 36 索引
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255])
    const opts: TextureMeshGeometryOptions = {
      width: 2,
      height: 1,
      uvWidth: 4,
      uvHeight: 2,
      scale: [2, 1, 1],
      localPivot: [1, 2, 3]
    }
    const mesh = buildTextureMeshGeometryData(rgba, opts)
    expect(mesh.quadCount).toBe(6)
    expect(mesh.indices.length).toBe(36)
    // 验证 top/bottom XZ 坐标经 scale=[2,1,1] 与 localPivot=[1,2,3] 变换：x in [-7, 1], y in [1, 2], z in [3, 5]
    const xs = Array.from(
      { length: mesh.positions.length / 3 },
      (_, i) => mesh.positions[i * 3] ?? 0
    )
    const ys = Array.from(
      { length: mesh.positions.length / 3 },
      (_, i) => mesh.positions[i * 3 + 1] ?? 0
    )
    const zs = Array.from(
      { length: mesh.positions.length / 3 },
      (_, i) => mesh.positions[i * 3 + 2] ?? 0
    )
    expect(Math.min(...xs)).toBeCloseTo(-7, 5)
    expect(Math.max(...xs)).toBeCloseTo(1, 5)
    expect(Math.min(...ys)).toBeCloseTo(1, 5)
    expect(Math.max(...ys)).toBeCloseTo(2, 5)
    expect(Math.min(...zs)).toBeCloseTo(3, 5)
    expect(Math.max(...zs)).toBeCloseTo(5, 5)

    // 2x2 单像素：上下 2 面 + 4 侧壁 = 6 个面片 / 36 索引
    const singlePixel = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    const singleMesh = buildTextureMeshGeometryData(singlePixel, { width: 2, height: 2 })
    expect(singleMesh.quadCount).toBe(6)
    expect(singleMesh.indices.length).toBe(36)
  })

  it('perTextureUvSize 按面纹理 UV 尺寸映射且 uv 视图模式回退全局尺寸', () => {
    const cube = makeCube({
      boxUv: false,
      faces: {
        ...createEmptyCubeFaces('texA'),
        north: { uv: [0, 0, 16, 16], rotation: 0, textureId: 'texA', enabled: true },
        south: { uv: [0, 0, 16, 16], rotation: 0, textureId: 'texB', enabled: true }
      }
    })
    const opts: CubeGeometryOptions = {
      profile: FORMAT_PROFILES.optifine_jem,
      textureWidth: 16,
      textureHeight: 16,
      uvSizeByTextureId: { texA: [32, 32], texB: [64, 16] }
    }
    const geo = buildCubeGeometryData(cube, opts)
    const northBase = CUBE_FACE_DIRS.indexOf('north') * 8
    const southBase = CUBE_FACE_DIRS.indexOf('south') * 8
    expect(geo.uvs[northBase + 2]).toBeCloseTo(0.5, 6)
    expect(geo.uvs[southBase + 2]).toBeCloseTo(0.25, 6)

    const uvModeGeo = buildCubeGeometryData(cube, { ...opts, viewMode: 'uv' })
    expect(uvModeGeo.uvs[northBase + 2]).toBeCloseTo(1, 6)
    expect(uvModeGeo.uvs[southBase + 2]).toBeCloseTo(1, 6)

    const modeCheck: TextureRenderMode = 'layered'
    expect(modeCheck).toBe('layered')
  })

  it('Mesh 线性混合蒙皮、四角面环绕排序与连续材质分组正确', () => {
    const mesh: MeshNode = {
      kind: 'mesh',
      id: 'mesh-node',
      name: 'tri',
      parentId: null,
      origin: [0, 0, 0],
      rotation: [0, 0, 0],
      vertices: {
        v0: [0, 0, 0],
        v1: [2, 2, 0],
        v2: [2, 0, 0],
        v3: [0, 2, 0]
      },
      faces: {
        f0: {
          vertices: ['v0', 'v1', 'v2', 'v3'],
          uv: { v0: [0, 0], v1: [16, 16], v2: [16, 0], v3: [0, 16] },
          textureId: 'tex0'
        },
        f1: {
          vertices: ['v0', 'v2', 'v3'],
          uv: { v0: [0, 0], v2: [16, 0], v3: [0, 16] },
          textureId: 'tex0'
        },
        f2: {
          vertices: ['v0', 'v2', 'v1'],
          uv: { v0: [0, 0], v2: [16, 0], v1: [16, 16] },
          textureId: 'tex1'
        }
      },
      skinWeights: {
        v0: [{ boneId: 'b1', weight: 1 }],
        v1: [{ boneId: 'b1', weight: 1 }],
        v2: [{ boneId: 'b1', weight: 1 }],
        v3: [{ boneId: 'b1', weight: 1 }]
      },
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true
    }
    const mat = mat4FromTranslationRotationScale([10, 5, -3], [0, 0, 0])
    const built = buildMeshSkinningData(mesh, { b1: mat })
    expect(built.positions[0]).toBeCloseTo(10, 5)
    expect(built.positions[1]).toBeCloseTo(5, 5)
    expect(built.positions[2]).toBeCloseTo(-3, 5)
    // f0 的领结顺序重排后两三角形法线同向，无交叉翻转
    const readV = (vi: number) =>
      [
        built.positions[vi * 3] ?? 0,
        built.positions[vi * 3 + 1] ?? 0,
        built.positions[vi * 3 + 2] ?? 0
      ] as const
    const n1 = vec3Cross(
      vec3Sub(readV(built.indices[1] ?? 0), readV(built.indices[0] ?? 0)),
      vec3Sub(readV(built.indices[2] ?? 0), readV(built.indices[0] ?? 0))
    )
    const n2 = vec3Cross(
      vec3Sub(readV(built.indices[4] ?? 0), readV(built.indices[3] ?? 0)),
      vec3Sub(readV(built.indices[5] ?? 0), readV(built.indices[3] ?? 0))
    )
    expect(vec3Dot(n1, n2)).toBeGreaterThan(0)

    const expectedGroups: readonly MeshFaceGroup[] = [
      { start: 0, count: 9, materialIndex: 0, textureId: 'tex0' },
      { start: 9, count: 3, materialIndex: 1, textureId: 'tex1' }
    ]
    expect(built.groups).toEqual(expectedGroups)
  })

  it('sanitizes non-finite NaN/Infinity inputs in buildCubeGeometryData without emitting non-finite floats', () => {
    const data = buildCubeGeometryData(
      {
        from: [Number.NaN, 0, Number.POSITIVE_INFINITY],
        to: [4, Number.NEGATIVE_INFINITY, 4],
        origin: [0, Number.NaN, 0],
        inflate: Number.NaN,
        stretch: [1, Number.POSITIVE_INFINITY, 1],
        boxUv: true,
        uvOffset: [Number.NaN, 0],
        mirrorUv: false,
        faces: createEmptyCubeFaces(null)
      },
      { textureWidth: Number.NaN, textureHeight: 0, groupInflate: Number.POSITIVE_INFINITY }
    )
    for (let i = 0; i < data.positions.length; i++)
      expect(Number.isFinite(data.positions[i])).toBe(true)
    for (let i = 0; i < data.wireframePositions.length; i++) {
      expect(Number.isFinite(data.wireframePositions[i])).toBe(true)
    }
    for (let i = 0; i < data.uvs.length; i++) expect(Number.isFinite(data.uvs[i])).toBe(true)
  })
})
