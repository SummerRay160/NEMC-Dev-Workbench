/** 版本中立场景 IR 的基础向量、槽位、纹理与诊断类型定义。 */

export type Vec2 = readonly [number, number]
export type Vec3 = readonly [number, number, number]
export type Vec4 = readonly [number, number, number, number]

export type Mat4Tuple = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number
]

export type EulerOrder = 'ZYX' | 'XYZ'
export type ForwardDirection = '-z' | '+z' | '-x' | '+x'
export type CubeFaceDir = 'north' | 'east' | 'south' | 'west' | 'up' | 'down'

export const CUBE_FACE_DIRS: readonly CubeFaceDir[] = [
  'east',
  'west',
  'up',
  'down',
  'south',
  'north'
]

export type DisplaySlotId =
  | 'thirdperson_righthand'
  | 'thirdperson_lefthand'
  | 'firstperson_righthand'
  | 'firstperson_lefthand'
  | 'ground'
  | 'gui'
  | 'head'
  | 'fixed'
  | 'on_shelf'

export const DISPLAY_SLOT_IDS: readonly DisplaySlotId[] = [
  'thirdperson_righthand',
  'thirdperson_lefthand',
  'firstperson_righthand',
  'firstperson_lefthand',
  'ground',
  'gui',
  'head',
  'fixed',
  'on_shelf'
]

export interface DisplayTransform {
  readonly rotation: Vec3
  readonly translation: Vec3
  readonly scale: Vec3
  readonly mirror?: boolean
  readonly fitToFrame?: boolean
}

export type ModelFormatId =
  | 'bedrock_entity'
  | 'bedrock_block'
  | 'bedrock_old'
  | 'java_block'
  | 'java_modded_entity'
  | 'geckolib4'
  | 'optifine_jem'
  | 'generic_mesh'

export type TextureWrapMode = 'limited' | 'repeat' | 'clamp'
export type RenderSidesMode = 'front' | 'double' | 'back'
export type TextureLayerRole = 'base' | 'overlay' | 'detail'
export type TextureRenderMode = 'default' | 'emissive' | 'additive' | 'layered'

export interface PbrTextureSet {
  readonly color?: string
  readonly mer?: string
  readonly normal?: string
  readonly heightmap?: string
}

export interface TextureResource {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly relativePath: string
  readonly width: number
  readonly height: number
  readonly uvWidth: number
  readonly uvHeight: number
  readonly wrapMode: TextureWrapMode
  readonly renderSides: RenderSidesMode
  readonly renderMode?: TextureRenderMode
  readonly frameCount: number
  readonly frameTime: number
  readonly frameOrder?: readonly number[]
  readonly pbrSet?: PbrTextureSet
  readonly layerRole?: TextureLayerRole
  readonly isParticle?: boolean
  readonly dataUrl?: string
}

export interface JavaItemOverride {
  readonly predicate: Readonly<Record<string, number>>
  readonly model: string
}

export interface SceneDiagnostic {
  readonly severity: 'info' | 'warning' | 'error'
  readonly code: string
  readonly message: string
  readonly path?: string
}
