/** Cube 几何体构建器：统一委托核心引擎 buildCubeGeometryData 并装配 Three.js 缓冲与线框。 */
import { buildCubeGeometryData, type CubeFaceGroup } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { ViewportMaterialFactory } from '../shaders'
import {
  CUBE_FACE_ORDER,
  type CubeFaceDir,
  type CubeNode,
  type RenderProfileHints
} from './node-types'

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

/** 构建 Three.js Cube BufferGeometry 并附加分组、highlight 属性与三角面方向映射。 */
export function buildCubeBufferGeometry(
  cube: CubeNode,
  context: CubeUvBuildContext
): { readonly geometry: THREE.BufferGeometry; readonly groups: readonly CubeGeometryGroup[] } {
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
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2))
  geometry.setAttribute('highlight', new THREE.BufferAttribute(data.highlight, 1, false))
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1))
  for (const g of data.groups) {
    geometry.addGroup(g.start, g.count, g.materialIndex)
  }
  geometry.userData.triToFaceDir = data.triToFaceDir
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return { geometry, groups: data.groups }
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

/** 构建 Cube 表面 12 条棱线框（LineSegments），优先复用材质工厂池化线框材质。 */
export function buildCubeSurfaceWireframe(
  cube: CubeNode,
  groupInflate = 0,
  materialFactory?: ViewportMaterialFactory
): THREE.LineSegments {
  const data = buildCubeGeometryData(cube, {
    textureWidth: 16,
    textureHeight: 16,
    groupInflate
  })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(data.wireframePositions, 3))
  const mat =
    materialFactory?.getWireframeLineMaterial() ??
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 })
  return new THREE.LineSegments(geo, mat)
}
