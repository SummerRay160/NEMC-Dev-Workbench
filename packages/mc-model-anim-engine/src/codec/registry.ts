/** 统一编解码器注册表与基于格式标识的场景编解码调度入口。 */
import type { ModelFormatId, SceneDocument } from '../ir'
import { decodeBbmodel, encodeBbmodel } from './bbmodel'
import { decodeBedrockGeo, encodeBedrockGeo } from './bedrock-geo'
import { decodeGeckoLib4Geo, encodeGeckoLib4Geo } from './geckolib4'
import { decodeJavaBlock, encodeJavaBlock } from './java-block'
import { decodeJavaModdedEntity, encodeJavaModdedEntity } from './java-modded-entity'
import type {
  CodecDecodeOptions,
  CodecDecodeResult,
  CodecEncodeOptions,
  CodecEncodeResult
} from './types'

export interface SceneCodecEntry {
  readonly formatId: ModelFormatId
  readonly extensions: readonly string[]
  readonly decode: (text: string, options?: CodecDecodeOptions) => CodecDecodeResult
  readonly encode: (doc: SceneDocument, options?: CodecEncodeOptions) => CodecEncodeResult
}

export const CODEC_REGISTRY: Readonly<Record<ModelFormatId, SceneCodecEntry>> = {
  bedrock_entity: {
    formatId: 'bedrock_entity',
    extensions: ['.geo.json'],
    decode: decodeBedrockGeo,
    encode: encodeBedrockGeo
  },
  bedrock_block: {
    formatId: 'bedrock_block',
    extensions: ['.geo.json'],
    decode: (text, opt) => decodeBedrockGeo(text, { ...opt, formatId: 'bedrock_block' }),
    encode: encodeBedrockGeo
  },
  bedrock_old: {
    formatId: 'bedrock_old',
    extensions: ['.geo.json', '.json'],
    decode: (text, opt) => decodeBedrockGeo(text, { ...opt, formatId: 'bedrock_old' }),
    encode: encodeBedrockGeo
  },
  java_block: {
    formatId: 'java_block',
    extensions: ['.json'],
    decode: decodeJavaBlock,
    encode: encodeJavaBlock
  },
  java_modded_entity: {
    formatId: 'java_modded_entity',
    extensions: ['.json'],
    decode: decodeJavaModdedEntity,
    encode: encodeJavaModdedEntity
  },
  geckolib4: {
    formatId: 'geckolib4',
    extensions: ['.geo.json'],
    decode: decodeGeckoLib4Geo,
    encode: encodeGeckoLib4Geo
  },
  optifine_jem: {
    formatId: 'optifine_jem',
    extensions: ['.jem', '.json'],
    decode: decodeBbmodel,
    encode: encodeBbmodel
  },
  generic_mesh: {
    formatId: 'generic_mesh',
    extensions: ['.bbmodel'],
    decode: decodeBbmodel,
    encode: encodeBbmodel
  }
}

export function decodeSceneByFormat(
  formatId: ModelFormatId,
  text: string,
  options: CodecDecodeOptions = {}
): CodecDecodeResult {
  return CODEC_REGISTRY[formatId].decode(text, options)
}

export function encodeSceneByFormat(
  doc: SceneDocument,
  options: CodecEncodeOptions = {}
): CodecEncodeResult {
  return CODEC_REGISTRY[doc.formatId].encode(doc, options)
}
