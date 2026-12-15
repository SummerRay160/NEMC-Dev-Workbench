/** 统一编解码器注册表与基于格式标识的场景编解码调度入口。 */
import type { ModelFormatId, SceneDiagnostic, SceneDocument } from '../ir'
import { decodeBbmodel, encodeBbmodel } from './bbmodel/bbmodel'
import { decodeBedrockGeo, encodeBedrockGeo } from './bedrock/bedrock-geo'
import { decodeGeckoLib4Geo, encodeGeckoLib4Geo } from './java/geckolib4'
import { decodeJavaBlock, encodeJavaBlock } from './java/java-block'
import { decodeJavaModdedEntity, encodeJavaModdedEntity } from './java/java-modded-entity'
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

const OPTIFINE_UNSUPPORTED_DIAGNOSTIC: SceneDiagnostic = {
  severity: 'error',
  code: 'codec_format_unsupported',
  message: '暂不支持 OptiFine JEM 格式编解码。'
}

const decodeUnsupportedOptifine = (): CodecDecodeResult => ({
  document: {
    id: 'optifine-unsupported',
    formatId: 'optifine_jem',
    name: 'unsupported',
    modelIdentifier: '',
    textureWidth: 16,
    textureHeight: 16,
    visibleBox: [1, 1, 1],
    visibleBoxOffset: [0, 0, 0],
    ambientOcclusion: true,
    frontGuiLight: false,
    rootNodes: [],
    nodes: {},
    textures: [],
    displaySlots: {},
    animations: [],
    controllers: []
  },
  diagnostics: [OPTIFINE_UNSUPPORTED_DIAGNOSTIC]
})

const encodeUnsupportedOptifine = (): CodecEncodeResult => ({
  text: '',
  diagnostics: [OPTIFINE_UNSUPPORTED_DIAGNOSTIC]
})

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
    decode: decodeUnsupportedOptifine,
    encode: encodeUnsupportedOptifine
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
