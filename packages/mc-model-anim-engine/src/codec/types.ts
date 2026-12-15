/** 编解码器公共接口、父模型查找回调与结构化诊断类型定义。 */
import type {
  AnimationClip,
  AnimationController,
  ModelFormatId,
  SceneDiagnostic,
  SceneDocument,
  StanceBasePoseConfig
} from '../ir'

export type CodecId =
  | 'bedrock_geo'
  | 'bedrock_animation'
  | 'bedrock_controller'
  | 'bedrock_entity'
  | 'bedrock_attachable'
  | 'bbmodel'
  | 'java_block'
  | 'java_modded_entity'
  | 'geckolib4_geo'
  | 'geckolib4_animation'
  | 'player_animator'

export type ModelParentLookup = (
  parentId: string
) => string | Readonly<Record<string, unknown>> | null | undefined

export interface CodecDecodeOptions {
  readonly formatId?: ModelFormatId
  readonly geometryIndex?: number
  readonly geometryIdentifier?: string
  readonly parentLookup?: ModelParentLookup
  readonly maxParentDepth?: number
}

export interface CodecEncodeOptions {
  readonly formatVersion?: string
  readonly preserveJsonc?: boolean
  readonly rawText?: string
  readonly indent?: string
  readonly sourceDoc?: SceneDocument
  readonly bakeHierarchyToFlat?: boolean
  readonly bedrockFlatTarget?: boolean
  readonly isolateFirstPersonArms?: boolean
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly bedrockRuntimeCompat?: boolean
}

export interface CodecDecodeResult {
  readonly document: SceneDocument
  readonly diagnostics: readonly SceneDiagnostic[]
}

export interface CodecEncodeResult {
  readonly text: string
  readonly diagnostics: readonly SceneDiagnostic[]
}

export interface AnimationCodecDecodeResult {
  readonly animations: readonly AnimationClip[]
  readonly diagnostics: readonly SceneDiagnostic[]
}

export interface ControllerCodecDecodeResult {
  readonly controllers: readonly AnimationController[]
  readonly diagnostics: readonly SceneDiagnostic[]
}
