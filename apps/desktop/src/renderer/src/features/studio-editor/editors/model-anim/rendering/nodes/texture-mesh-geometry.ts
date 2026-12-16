/** TextureMesh 几何挤出器：复用核心引擎 Alpha 掩码挤出算法并装配 Three.js BufferGeometry。 */
import { buildTextureMeshGeometryData } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { Vec3 } from './node-types'

export interface TextureMeshExtrudeOptions {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
  readonly uvWidth?: number
  readonly uvHeight?: number
  readonly frameIndex?: number
  readonly frameCount?: number
  readonly scale?: Vec3
  readonly localPivot?: Vec3
  readonly pixelSize?: number
  readonly thickness?: number
  readonly alphaThreshold?: number
}

/** 从 RGBA 像素掩码生成挤出立体 BufferGeometry。 */
export function buildTextureMeshGeometry(options: TextureMeshExtrudeOptions): THREE.BufferGeometry {
  const width = Math.max(1, Math.trunc(options.width))
  const height = Math.max(1, Math.trunc(options.height))
  const pixelSize = options.pixelSize ?? 16 / Math.max(width, height)
  const data = buildTextureMeshGeometryData(options.rgba, {
    width,
    height,
    uvWidth: options.uvWidth,
    uvHeight: options.uvHeight,
    frameIndex: options.frameIndex,
    frameCount: options.frameCount,
    scale: options.scale,
    localPivot: options.localPivot,
    alphaThreshold: options.alphaThreshold,
    depth: options.thickness,
    pixelSize
  })
  const geo = new THREE.BufferGeometry()
  const vertCount = data.positions.length / 3
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data.positions), 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(data.normals), 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(data.uvs), 2))
  geo.setAttribute('highlight', new THREE.BufferAttribute(new Uint8Array(vertCount), 1, false))
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(data.indices), 1))
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}
