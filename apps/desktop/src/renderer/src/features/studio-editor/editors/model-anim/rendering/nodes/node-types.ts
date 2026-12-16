/** 3D 节点控制器结构契约类型：与核心引擎 IR 及能力档案保持结构兼容。 */

export type Vec3 = readonly [number, number, number]

export type CubeFaceDir = 'east' | 'west' | 'up' | 'down' | 'south' | 'north'

export const CUBE_FACE_ORDER: readonly CubeFaceDir[] = [
  'east',
  'west',
  'up',
  'down',
  'south',
  'north'
]

type TextureRenderMode = 'default' | 'emissive' | 'additive' | 'layered'

type TextureWrapMode = 'clamp' | 'limited' | 'repeat'

interface CubeFaceUv {
  readonly uv: readonly [number, number, number, number]
  readonly rotation?: 0 | 90 | 180 | 270
  readonly textureId: string | null
  readonly enabled?: boolean
  readonly materialInstance?: string
  readonly cullface?: CubeFaceDir | null
  readonly tintIndex?: number
}

export interface BoneGroupNode {
  readonly kind: 'group'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly bedrockBinding?: string
  readonly mirrorUv: boolean
  readonly reset: boolean
  readonly inflate?: number
  readonly material?: string
  readonly colorIndex: number
  readonly visible: boolean
  readonly locked: boolean
  readonly export: boolean
  readonly children: readonly string[]
}

export interface CubeNode {
  readonly kind: 'cube'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly from: Vec3
  readonly to: Vec3
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly rescale?: boolean
  readonly inflate: number
  readonly stretch: Vec3
  readonly boxUv: boolean
  readonly uvOffset: readonly [number, number]
  readonly mirrorUv: boolean
  readonly faces: Readonly<Record<CubeFaceDir, CubeFaceUv>>
  readonly shade?: boolean
  readonly shadeDirectionOverride?: number | null
  readonly lightEmission?: number
  readonly colorIndex?: number
  readonly visible?: boolean
  readonly locked?: boolean
}

interface MeshFace {
  readonly vertices: readonly string[]
  readonly uv: Readonly<Record<string, readonly [number, number]>>
  readonly textureId: string | null
}

interface BoneWeight {
  readonly boneId: string
  readonly weight: number
}

export interface MeshNode {
  readonly kind: 'mesh'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly vertices: Readonly<Record<string, Vec3>>
  readonly faces: Readonly<Record<string, MeshFace>>
  readonly skinWeights?: Readonly<Record<string, readonly BoneWeight[]>>
  readonly colorIndex?: number
  readonly visible?: boolean
  readonly locked?: boolean
  readonly export?: boolean
}

export interface ArmatureNode {
  readonly kind: 'armature'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly children: readonly string[]
  readonly visible?: boolean
}

export interface ArmatureBoneNode {
  readonly kind: 'armature_bone'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly origin: Vec3
  readonly rotation: Vec3
  readonly length: number
  readonly width: number
  readonly connected: boolean
  readonly children: readonly string[]
  readonly colorIndex?: number
  readonly visible?: boolean
  readonly locked?: boolean
  readonly export?: boolean
}

export interface LocatorNode {
  readonly kind: 'locator'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly position: Vec3
  readonly rotation: Vec3
  readonly ignoreInheritedScale: boolean
  readonly visible?: boolean
}

export interface NullObjectNode {
  readonly kind: 'null_object'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly position: Vec3
  readonly ikTarget?: string
  readonly ikSource?: string
  readonly lockToModel?: boolean
  readonly visible?: boolean
}

export interface TextureMeshNode {
  readonly kind: 'texture_mesh'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly textureId: string
  readonly position: Vec3
  readonly rotation: Vec3
  readonly scale: Vec3
  readonly localPivot: Vec3
  readonly visible?: boolean
}

export interface BoundingBoxNode {
  readonly kind: 'bounding_box'
  readonly id: string
  readonly name: string
  readonly parentId?: string | null
  readonly from: Vec3
  readonly to: Vec3
  readonly colorIndex: number
  readonly visible?: boolean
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

interface TextureResourceLike {
  readonly id: string
  readonly name: string
  readonly path?: string
  readonly relativePath?: string
  readonly width: number
  readonly height: number
  readonly uvWidth?: number
  readonly uvHeight?: number
  readonly frameCount?: number
  readonly frameTime?: number
  readonly frameOrder?: readonly number[]
  readonly renderSides?: 'front' | 'double' | 'back'
  readonly renderMode?: TextureRenderMode
  readonly wrapMode?: TextureWrapMode
  readonly layerRole?: 'base' | 'overlay' | 'detail'
}

export interface RenderProfileHints {
  readonly eulerOrder: 'ZYX' | 'XYZ'
  readonly boxUvFloatSize?: boolean
  readonly perTextureUvSize?: boolean
  readonly singleTexture?: boolean
  readonly singleTextureDefault?: boolean
  readonly rotateCubes?: boolean
  readonly centeredGrid?: boolean
  readonly renderSides?: 'front' | 'double' | 'back'
}

export interface SceneDocumentLike {
  readonly textureWidth: number
  readonly textureHeight: number
  readonly rootNodes: readonly string[]
  readonly nodes: Readonly<Record<string, SceneNode>>
  readonly textures: readonly TextureResourceLike[]
}
