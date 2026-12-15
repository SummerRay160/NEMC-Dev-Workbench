/** 辅助 3D 节点控制器：Locator、NullObject、TextureMesh 与 BoundingBox。 */
import { DEG_TO_RAD } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type {
  BoundingBoxNode,
  LocatorNode,
  NullObjectNode,
  RenderProfileHints,
  TextureMeshNode,
  Vec3
} from './node-types'
import { buildTextureMeshGeometry } from './texture-mesh-geometry'

function createLocatorCrosshairTexture(): THREE.DataTexture {
  const size = 16
  const rgba = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x - 7.5)
      const dy = Math.abs(y - 7.5)
      const isDiamond = Math.abs(dx + dy - 6.0) < 1.1
      const isAxis = (dx < 1.0 && dy < 5.5) || (dy < 1.0 && dx < 5.5)
      if (!isDiamond && !isAxis) continue
      const o = (y * size + x) * 4
      rgba[o] = isDiamond ? 56 : 250
      rgba[o + 1] = isDiamond ? 189 : 204
      rgba[o + 2] = isDiamond ? 248 : 21
      rgba[o + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.magFilter = THREE.NearestFilter
  tex.minFilter = THREE.NearestFilter
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

/** 构建 Locator 控制器：恒定屏幕像素尺寸 Sprite 准星，并支持忽略父级缩放。 */
export function buildLocatorController(
  node: LocatorNode,
  parentOrigin: Vec3,
  profile: RenderProfileHints
): THREE.Group {
  const group = new THREE.Group()
  group.name = node.name
  group.position.set(
    node.position[0] - parentOrigin[0],
    node.position[1] - parentOrigin[1],
    node.position[2] - parentOrigin[2]
  )
  group.rotation.set(
    node.rotation[0] * DEG_TO_RAD,
    node.rotation[1] * DEG_TO_RAD,
    node.rotation[2] * DEG_TO_RAD,
    profile.eulerOrder
  )
  group.visible = node.visible ?? true
  group.userData = {
    nodeId: node.id,
    nodeKind: 'locator',
    ignoreInheritedScale: node.ignoreInheritedScale,
    fixPosition: group.position.clone()
  }
  const tex = createLocatorCrosshairTexture()
  const mat = new THREE.SpriteMaterial({
    map: tex,
    sizeAttenuation: false,
    depthTest: false,
    transparent: true
  })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(0.04, 0.04, 1)
  sprite.renderOrder = 950
  sprite.userData = { nodeId: node.id, nodeKind: 'locator', ownedTexture: tex }
  group.add(sprite)
  return group
}

/** 更新忽略父级缩放的 Locator 世界缩放补偿。 */
export function compensateLocatorInheritedScale(locatorGroup: THREE.Group): void {
  if (!locatorGroup.userData.ignoreInheritedScale || !locatorGroup.parent) return
  const parentScale = new THREE.Vector3()
  locatorGroup.parent.getWorldScale(parentScale)
  locatorGroup.scale.set(
    Math.abs(parentScale.x) > 1e-5 ? 1 / parentScale.x : 1,
    Math.abs(parentScale.y) > 1e-5 ? 1 / parentScale.y : 1,
    Math.abs(parentScale.z) > 1e-5 ? 1 / parentScale.z : 1
  )
}

/** 构建 NullObject 控制器：虚线十字定位点图标，保留 IK 目标元数据。 */
export function buildNullObjectController(
  node: NullObjectNode,
  parentOrigin: Vec3
): THREE.LineSegments {
  const arm = 2.0
  const pts = new Float32Array([
    -arm,
    0,
    0,
    arm,
    0,
    0,
    0,
    -arm,
    0,
    0,
    arm,
    0,
    0,
    0,
    -arm,
    0,
    0,
    arm
  ])
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pts, 3))
  const mat = new THREE.LineDashedMaterial({
    color: 0xf472b6,
    dashSize: 0.4,
    gapSize: 0.25,
    depthTest: false,
    transparent: true,
    opacity: 0.9
  })
  const cross = new THREE.LineSegments(geo, mat)
  cross.computeLineDistances()
  cross.name = node.name
  cross.position.set(
    node.position[0] - parentOrigin[0],
    node.position[1] - parentOrigin[1],
    node.position[2] - parentOrigin[2]
  )
  cross.visible = node.visible ?? true
  cross.renderOrder = 940
  cross.userData = {
    nodeId: node.id,
    nodeKind: 'null_object',
    ikTarget: node.ikTarget ?? null,
    ikSource: node.ikSource ?? null,
    lockToModel: node.lockToModel ?? false
  }
  return cross
}

export interface TextureMeshBuildInput {
  readonly node: TextureMeshNode
  readonly parentOrigin: Vec3
  readonly profile: RenderProfileHints
  readonly material: THREE.Material
  readonly uvWidth?: number
  readonly uvHeight?: number
  readonly frameIndex?: number
  readonly frameCount?: number
  readonly pixelData?: {
    readonly width: number
    readonly height: number
    readonly rgba: Uint8Array
  }
}

/** 构建 TextureMesh 控制器：按像素 Alpha 掩码挤出立体网格，缺失像素数据时回退为双面平面。 */
export function buildTextureMeshController(input: TextureMeshBuildInput): THREE.Mesh {
  const { node, parentOrigin, profile, material, pixelData } = input
  const geometry = pixelData
    ? buildTextureMeshGeometry({
        width: pixelData.width,
        height: pixelData.height,
        rgba: pixelData.rgba,
        uvWidth: input.uvWidth,
        uvHeight: input.uvHeight,
        frameIndex: input.frameIndex,
        frameCount: input.frameCount,
        scale: node.scale,
        localPivot: node.localPivot
      })
    : new THREE.PlaneGeometry(16, 16)
  if (!geometry.getAttribute('highlight')) {
    const count = geometry.getAttribute('position').count
    geometry.setAttribute('highlight', new THREE.BufferAttribute(new Uint8Array(count), 1, false))
  }
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = node.name
  mesh.position.set(
    node.position[0] - parentOrigin[0],
    node.position[1] - parentOrigin[1],
    node.position[2] - parentOrigin[2]
  )
  mesh.rotation.set(
    node.rotation[0] * DEG_TO_RAD,
    node.rotation[1] * DEG_TO_RAD,
    node.rotation[2] * DEG_TO_RAD,
    profile.eulerOrder
  )
  if (pixelData) {
    mesh.scale.set(1, 1, 1)
  } else {
    mesh.scale.set(node.scale[0], node.scale[1], node.scale[2])
  }
  mesh.visible = node.visible ?? true
  mesh.userData = { nodeId: node.id, nodeKind: 'texture_mesh' }
  return mesh
}

/** 构建 BoundingBox 控制器：半透明盒体与彩色线框轮廓。 */
export function buildBoundingBoxController(node: BoundingBoxNode, parentOrigin: Vec3): THREE.Group {
  const sx = Math.max(0.01, Math.abs(node.to[0] - node.from[0]))
  const sy = Math.max(0.01, Math.abs(node.to[1] - node.from[1]))
  const sz = Math.max(0.01, Math.abs(node.to[2] - node.from[2]))
  const cx = (node.from[0] + node.to[0]) * 0.5 - parentOrigin[0]
  const cy = (node.from[1] + node.to[1]) * 0.5 - parentOrigin[1]
  const cz = (node.from[2] + node.to[2]) * 0.5 - parentOrigin[2]

  const group = new THREE.Group()
  group.name = node.name
  group.position.set(cx, cy, cz)
  group.visible = node.visible ?? true
  group.userData = { nodeId: node.id, nodeKind: 'bounding_box' }

  const boxGeo = new THREE.BoxGeometry(sx, sy, sz)
  const edgesGeo = new THREE.EdgesGeometry(boxGeo)
  const palette = [0x34d399, 0xfbbf24, 0x60a5fa, 0xf87171]
  const color = palette[Math.abs(node.colorIndex) % palette.length] ?? 0x34d399
  const lines = new THREE.LineSegments(
    edgesGeo,
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 })
  )
  const fill = new THREE.Mesh(
    boxGeo,
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.12,
      depthWrite: false
    })
  )
  lines.userData = { nodeId: node.id, nodeKind: 'bounding_box' }
  fill.userData = { nodeId: node.id, nodeKind: 'bounding_box' }
  group.add(fill, lines)
  return group
}
