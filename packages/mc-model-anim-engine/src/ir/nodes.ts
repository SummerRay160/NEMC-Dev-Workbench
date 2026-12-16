/** 场景节点树与几何图元判别联合类型，统一采用右手系像素坐标。 */
import type { CubeFaceDir, Vec2, Vec3, Vec4 } from './types'

export type SceneNodeId = string

export interface BoneWeight {
  readonly boneId: SceneNodeId
  readonly weight: number
}

export type UvRotationAngle = 0 | 90 | 180 | 270

export interface CubeFaceUv {
  readonly uv: Vec4
  readonly rotation: UvRotationAngle
  readonly textureId: string | null
  readonly enabled?: boolean
  readonly materialInstance?: string
  readonly cullface?: CubeFaceDir | null
  readonly tintIndex?: number
}

export interface MeshFace {
  readonly vertices: readonly string[]
  readonly uv: Readonly<Record<string, Vec2>>
  readonly textureId: string | null
  readonly cullface?: CubeFaceDir | null
  readonly tintIndex?: number
}

export interface SceneNodeBase {
  readonly id: SceneNodeId
  readonly name: string
  readonly parentId: SceneNodeId | null
  readonly visible: boolean
  readonly locked: boolean
  readonly export: boolean
}

export interface BoneGroupNode extends SceneNodeBase {
  readonly kind: 'group'
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly bedrockBinding?: string
  readonly mirrorUv: boolean
  readonly reset: boolean
  readonly inflate?: number
  readonly material?: string
  readonly colorIndex: number
  readonly children: readonly SceneNodeId[]
}

export interface CubeNode extends SceneNodeBase {
  readonly kind: 'cube'
  readonly from: Vec3
  readonly to: Vec3
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly inflate: number
  readonly stretch: Vec3
  readonly boxUv: boolean
  readonly uvOffset: Vec2
  readonly mirrorUv: boolean
  readonly faces: Readonly<Record<CubeFaceDir, CubeFaceUv>>
  readonly shade?: boolean
  readonly shadeDirectionOverride?: number | null
  readonly lightEmission?: number
  readonly rescale?: boolean
  readonly colorIndex: number
}

export interface MeshNode extends SceneNodeBase {
  readonly kind: 'mesh'
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly vertices: Readonly<Record<string, Vec3>>
  readonly faces: Readonly<Record<string, MeshFace>>
  readonly skinWeights?: Readonly<Record<string, readonly BoneWeight[]>>
  readonly colorIndex: number
}

export interface ArmatureNode extends SceneNodeBase {
  readonly kind: 'armature'
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly children: readonly SceneNodeId[]
}

export interface ArmatureBoneNode extends SceneNodeBase {
  readonly kind: 'armature_bone'
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly length: number
  readonly width: number
  readonly connected: boolean
  readonly children: readonly SceneNodeId[]
}

export interface LocatorNode extends SceneNodeBase {
  readonly kind: 'locator'
  readonly position: Vec3
  readonly rotation: Vec3
  readonly ignoreInheritedScale: boolean
}

export interface NullObjectNode extends SceneNodeBase {
  readonly kind: 'null_object'
  readonly position: Vec3
  readonly ikTarget?: string
  readonly ikSource?: string
  readonly lockToModel?: boolean
}

export interface TextureMeshNode extends SceneNodeBase {
  readonly kind: 'texture_mesh'
  readonly textureId: string
  readonly position: Vec3
  readonly rotation: Vec3
  readonly scale: Vec3
  readonly localPivot: Vec3
}

export interface BoundingBoxNode extends SceneNodeBase {
  readonly kind: 'bounding_box'
  readonly from: Vec3
  readonly to: Vec3
  readonly colorIndex: number
}

export type SceneNode =
  | BoneGroupNode
  | CubeNode
  | MeshNode
  | ArmatureNode
  | ArmatureBoneNode
  | LocatorNode
  | NullObjectNode
  | TextureMeshNode
  | BoundingBoxNode

export type SceneNodeKind = SceneNode['kind']

/** 创建默认的六面空白 UV 映射表。 */
export function createEmptyCubeFaces(
  textureId: string | null = null,
  enabled = true
): Readonly<Record<CubeFaceDir, CubeFaceUv>> {
  const empty: CubeFaceUv = enabled
    ? { uv: [0, 0, 0, 0], rotation: 0, textureId }
    : { uv: [0, 0, 0, 0], rotation: 0, textureId, enabled: false }
  return {
    east: empty,
    west: empty,
    up: empty,
    down: empty,
    south: empty,
    north: empty
  }
}
