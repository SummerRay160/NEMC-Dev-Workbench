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
export { decodeBedrockGeo, encodeBedrockGeo, resolveMinimalBedrockGeoVersion } from './bedrock-geo'
export { decodeBedrockAnimation, encodeBedrockAnimation } from './bedrock-animation'
export { decodeBedrockControllers, encodeBedrockControllers } from './bedrock-controller'
export { decodeBedrockEntity, encodeBedrockEntity } from './bedrock-entity'
export type {
  BedrockEntityDecodeResult,
  BedrockEntityKind,
  BedrockEntityResource
} from './bedrock-entity'
export { decodeBbmodel, encodeBbmodel } from './bbmodel'
export {
  decodeJavaBlock,
  encodeJavaBlock,
  JAVA_MAX_PARENT_DEPTH,
  resolveJavaTextureRef
} from './java-block'
export { decodeJavaModdedEntity, encodeJavaModdedEntity } from './java-modded-entity'
export type { JavaModdedEntityPayload } from './java-modded-entity'
export {
  decodeGeckoLib4Animation,
  decodeGeckoLib4Geo,
  encodeGeckoLib4Animation,
  encodeGeckoLib4Geo
} from './geckolib4'
export { encodePlayerAnimator } from './player-animator'
export type { PlayerAnimatorExportOptions } from './player-animator'
export { bakeHierarchicalClipToFlatSixBone } from './flat-rig-bake'
export type { FlatBakeTarget, FlatSixBoneBakeOptions } from './flat-rig-bake'
export { CODEC_REGISTRY, decodeSceneByFormat, encodeSceneByFormat } from './registry'
export type { SceneCodecEntry } from './registry'
