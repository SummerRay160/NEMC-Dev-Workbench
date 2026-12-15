/** 编解码器模块出口：Bedrock Geo/Animation/Controller/Entity、BBModel 与 Java 扩展编解码。 */
export type {
  AnimationCodecDecodeResult,
  CodecDecodeOptions,
  CodecDecodeResult,
  CodecEncodeOptions,
  CodecEncodeResult,
  CodecId,
  ControllerCodecDecodeResult,
  ModelParentLookup
} from './types'
export {
  decodeBedrockGeo,
  encodeBedrockGeo,
  resolveMinimalBedrockGeoVersion
} from './bedrock/bedrock-geo'
export { decodeBedrockAnimation } from './bedrock/bedrock-animation'
export { encodeBedrockAnimation } from './bedrock/bedrock-animation-encode'
export {
  inspectBedrockRuntimeCompat,
  normalizeClipsForBedrockRuntime
} from './bedrock/bedrock-runtime-compat'
export type {
  BedrockRuntimeCompatFlags,
  BedrockRuntimeNormalizeResult
} from './bedrock/bedrock-runtime-compat'
export { decodeBedrockControllers, encodeBedrockControllers } from './bedrock/bedrock-controller'
export { decodeBedrockEntity, encodeBedrockEntity } from './bedrock/bedrock-entity'
export type {
  BedrockEntityDecodeResult,
  BedrockEntityKind,
  BedrockEntityResource
} from './bedrock/bedrock-entity'
export { decodeBbmodel, encodeBbmodel } from './bbmodel/bbmodel'
export {
  decodeJavaBlock,
  encodeJavaBlock,
  JAVA_MAX_PARENT_DEPTH,
  resolveJavaTextureRef
} from './java/java-block'
export { decodeJavaModdedEntity, encodeJavaModdedEntity } from './java/java-modded-entity'
export type { JavaModdedEntityPayload } from './java/java-modded-entity'
export {
  decodeGeckoLib4Animation,
  decodeGeckoLib4Geo,
  encodeGeckoLib4Animation,
  encodeGeckoLib4Geo
} from './java/geckolib4'
export { encodePlayerAnimator } from './java/player-animator'
export type { PlayerAnimatorExportOptions } from './java/player-animator'
export { bakeHierarchicalClipToFlatSixBone } from './java/flat-rig-bake'
export type { FlatBakeTarget, FlatSixBoneBakeOptions } from './java/flat-rig-bake'
export { CODEC_REGISTRY, decodeSceneByFormat, encodeSceneByFormat } from './registry'
export type { SceneCodecEntry } from './registry'
