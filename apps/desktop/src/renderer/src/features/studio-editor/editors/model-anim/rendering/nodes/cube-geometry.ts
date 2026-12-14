/** Cube 几何体构建器：统一委托核心引擎 buildCubeGeometryData 并装配 Three.js 缓冲与线框。 */
import {
  buildCubeGeometryData,
  computeBoxFacePixelRects,
  insetAndNormalizeRect,
  rotateFaceUvCorners,
  type CubeFaceGroup
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  CUBE_FACE_ORDER,
  type CubeFaceDir,
  type CubeNode,
  type RenderProfileHints,
  type Vec3
} from './node-types'

export type UvRect = readonly [number, number, number, number]

export interface CubeFaceFlipbookInfo {
  readonly frameIndex: number
  readonly frameCount: number
}

export interface CubeUvBuildContext {
  readonly profile?: Pick<RenderProfileHints, 'boxUvFloatSize' | 'perTextureUvSize'>
  readonly textureWidth: number
  readonly textureHeight: number
  readonly uvSizeByTextureId?: Readonly<Record<string, readonly [number, number]>>
  readonly viewMode?: string
  readonly boxUvFloatSize?: boolean
  readonly flipbookFrameIndex?: number
  readonly flipbookFrameCount?: number
  readonly flipbookByTextureId?: Readonly<Record<string, CubeFaceFlipbookInfo>>
  readonly groupInflate?: number
  readonly highlightLevel?: 0 | 1 | 2
}

export type CubeGeometryGroup = CubeFaceGroup

export interface CubeRawGeometryData {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly uvs: Float32Array
  readonly indices: Uint16Array
  readonly highlights: Uint8Array
  readonly groups: readonly CubeGeometryGroup[]
  readonly triToFaceDir: readonly CubeFaceDir[]
  readonly wireframePositions: Float32Array
}

export interface BoxUvInput {
  readonly size: Vec3
  readonly uvOffset: readonly [number, number]
  readonly mirrorUv: boolean
  readonly floatSize?: boolean
}

/** 根据尺寸与偏移计算 Box UV 6 面像素矩形，并处理 mirrorUv 东西互换与水平翻转。 */
export function computeBoxUvRects(input: BoxUvInput): Readonly<Record<CubeFaceDir, UvRect>> {
  return computeBoxFacePixelRects(input.size, input.uvOffset, {
    mirrorUv: input.mirrorUv,
    boxUvFloatSize: input.floatSize ?? false
  })
}

export interface InsetUvOptions {
  readonly textureWidth: number
  readonly textureHeight: number
  readonly rotation?: 0 | 90 | 180 | 270
  readonly flipbookFrameIndex?: number
  readonly flipbookFrameCount?: number
}

/** 计算符号感知 1/64 内缩防溢色、旋转与动态帧 V 偏移后的 4 顶点 UV（TL, TR, BL, BR）。 */
export function computeInsetUvQuad(
  rect: UvRect,
  options: InsetUvOptions
): readonly [number, number, number, number, number, number, number, number] {
  const texW = Math.max(1, options.textureWidth)
  const texH = Math.max(1, options.textureHeight)
  const normDown = insetAndNormalizeRect(rect, [texW, texH])
  const rotated = rotateFaceUvCorners(normDown, options.rotation ?? 0, [1, 1])
  const frameCount = Math.max(1, Math.trunc(options.flipbookFrameCount ?? 1))
  const frameIdx =
    ((Math.trunc(options.flipbookFrameIndex ?? 0) % frameCount) + frameCount) % frameCount
  const mapV = (vUp: number): number =>
    frameCount <= 1 ? vUp : 1 - (frameIdx + (1 - vUp)) / frameCount
  return [
    rotated[0][0],
    mapV(rotated[0][1]),
    rotated[1][0],
    mapV(rotated[1][1]),
    rotated[2][0],
    mapV(rotated[2][1]),
    rotated[3][0],
    mapV(rotated[3][1])
  ]
}

/** 委托核心引擎 buildCubeGeometryData 计算 24 顶点纯数组数据与连续面分组。 */
export function buildCubeRawData(cube: CubeNode, context: CubeUvBuildContext): CubeRawGeometryData {
  const data = buildCubeGeometryData(cube, {
    profile: context.profile
      ? {
          boxUvFloatSize: context.profile.boxUvFloatSize ?? context.boxUvFloatSize ?? false,
          perTextureUvSize: context.profile.perTextureUvSize
        }
      : undefined,
    textureWidth: context.textureWidth,
    textureHeight: context.textureHeight,
    uvSizeByTextureId: context.uvSizeByTextureId,
    viewMode: context.viewMode,
    boxUvFloatSize: context.boxUvFloatSize,
    groupInflate: context.groupInflate,
    frameIndex: context.flipbookFrameIndex,
    frameCount: context.flipbookFrameCount,
    flipbookByTextureId: context.flipbookByTextureId,
    highlightLevel: context.highlightLevel
  })
  return {
    positions: data.positions,
    normals: data.normals,
    uvs: data.uvs,
    indices: data.indices,
    highlights: data.highlight,
    groups: data.groups,
    triToFaceDir: data.triToFaceDir,
    wireframePositions: data.wireframePositions
  }
}

/** 构建 Three.js Cube BufferGeometry 并附加分组、highlight 属性与三角面方向映射。 */
export function buildCubeBufferGeometry(
  cube: CubeNode,
  context: CubeUvBuildContext
): { readonly geometry: THREE.BufferGeometry; readonly groups: readonly CubeGeometryGroup[] } {
  const raw = buildCubeRawData(cube, context)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(raw.positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(raw.normals, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(raw.uvs, 2))
  geometry.setAttribute('highlight', new THREE.BufferAttribute(raw.highlights, 1, false))
  geometry.setIndex(new THREE.BufferAttribute(raw.indices, 1))
  for (const g of raw.groups) {
    geometry.addGroup(g.start, g.count, g.materialIndex)
  }
  geometry.userData.triToFaceDir = raw.triToFaceDir
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return { geometry, groups: raw.groups }
}

/** 更新 Cube 几何体上的节点与单面高光状态。 */
export function updateCubeHighlightAttribute(
  geometry: THREE.BufferGeometry,
  nodeSelected: boolean,
  selectedFaceDir: CubeFaceDir | null
): void {
  const attr = geometry.getAttribute('highlight')
  if (!(attr instanceof THREE.BufferAttribute)) return
  const arr = attr.array as Uint8Array
  for (let f = 0; f < CUBE_FACE_ORDER.length; f++) {
    const dir = CUBE_FACE_ORDER[f]
    const level = dir && selectedFaceDir === dir ? 2 : nodeSelected ? 1 : 0
    for (let v = 0; v < 4; v++) {
      arr[f * 4 + v] = level
    }
  }
  attr.needsUpdate = true
}

/** 构建 Cube 表面 12 条棱线框（LineSegments）。 */
export function buildCubeSurfaceWireframe(cube: CubeNode, groupInflate = 0): THREE.LineSegments {
  const data = buildCubeGeometryData(cube, {
    textureWidth: 16,
    textureHeight: 16,
    groupInflate
  })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(data.wireframePositions, 3))
  return new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 })
  )
}
