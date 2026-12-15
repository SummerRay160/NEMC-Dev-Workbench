/** 跨格式模型与动作编解码桥接：按资产语义与格式档案解析 SceneDocument 与保留式写回文本。 */
import {
  createEmptySceneDocument,
  decodeBedrockAnimation,
  decodeBedrockControllers,
  decodeBedrockEntity,
  decodeSceneByFormat,
  encodeBedrockAnimation,
  encodeBedrockControllers,
  encodeSceneByFormat,
  getFormatProfile,
  type AnimationClip,
  type AnimationController,
  type ModelFormatId,
  type ModelFormatProfile,
  type RigSidecarDocument,
  type SceneDocument,
  type TextureResource
} from '@workbench/mc-model-anim-engine'
import type {
  ModelAssetTextureBinding,
  ModelLoadResult,
  ProjectAssetSemanticKind
} from '../../../../../../../../shared/dto/studio-editor'

export interface ParsedModelSession {
  readonly doc: SceneDocument
  readonly profile: ModelFormatProfile
  readonly clips: readonly AnimationClip[]
  readonly controllers: readonly AnimationController[]
  readonly activeClipId: string | null
  readonly writableTarget: 'scene' | 'animation' | 'controller' | 'readonly'
}

function resolveFormatId(res: ModelLoadResult): ModelFormatId {
  if (res.assetKind === 'bbmodel') return 'generic_mesh'
  if (res.context.formatFlavor === 'java') return 'java_block'
  return 'bedrock_entity'
}

export function mergeContextTextures(
  doc: SceneDocument,
  bindings: readonly ModelAssetTextureBinding[]
): SceneDocument {
  if (bindings.length === 0) return doc
  const existing = [...doc.textures]
  const seen = new Set(existing.map((t) => t.path || t.relativePath || t.id))
  for (const b of bindings) {
    if (seen.has(b.textureRef) || seen.has(b.filePath)) continue
    seen.add(b.textureRef)
    const entry: TextureResource = {
      id: b.textureRef,
      name: b.textureRef.split('/').at(-1) ?? b.textureRef,
      path: b.textureRef,
      relativePath: b.filePath,
      width: doc.textureWidth,
      height: doc.textureHeight,
      uvWidth: doc.textureWidth,
      uvHeight: doc.textureHeight,
      wrapMode: 'clamp',
      renderSides: 'front',
      frameCount: 1,
      frameTime: 1
    }
    existing.push(entry)
  }
  return { ...doc, textures: existing }
}

function collectRelatedClips(res: ModelLoadResult): AnimationClip[] {
  const clips: AnimationClip[] = []
  for (const rel of res.context.animations) {
    if (!rel.text) continue
    const decoded = decodeBedrockAnimation(rel.text)
    clips.push(...decoded.animations)
  }
  return clips
}

function collectRelatedControllers(res: ModelLoadResult): AnimationController[] {
  const out: AnimationController[] = []
  for (const rel of res.context.controllers) {
    if (!rel.text) continue
    const decoded = decodeBedrockControllers(rel.text)
    out.push(...decoded.controllers)
  }
  return out
}

function parseDirectModelDoc(res: ModelLoadResult): SceneDocument {
  const formatId = resolveFormatId(res)
  if (res.assetKind === 'bbmodel' || res.context.formatFlavor === 'java') {
    const out = decodeSceneByFormat(formatId, res.text)
    if (out.document) return out.document
  }
  const sourceText = res.context.resolvedModelText ?? res.text
  if (res.assetKind === 'model' || res.context.resolvedModelText) {
    const geo = decodeSceneByFormat('bedrock_entity', sourceText)
    if (geo.document) return geo.document
    const generic = decodeSceneByFormat(formatId, sourceText)
    if (generic.document) return generic.document
  }
  return createEmptySceneDocument({ formatId, name: res.relativePath })
}

function parseControllerOrEntityClips(
  kind: ProjectAssetSemanticKind,
  text: string,
  relatedClips: readonly AnimationClip[]
): readonly AnimationClip[] {
  if (kind === 'animation') {
    return decodeBedrockAnimation(text).animations
  }
  if (kind === 'animation_controller') {
    decodeBedrockControllers(text)
    return relatedClips
  }
  if (kind === 'entity' || kind === 'attachable') {
    decodeBedrockEntity(text)
    return relatedClips
  }
  return relatedClips
}

function resolveWritableTarget(
  kind: ProjectAssetSemanticKind
): ParsedModelSession['writableTarget'] {
  if (kind === 'animation') return 'animation'
  if (kind === 'animation_controller') return 'controller'
  if (kind === 'model' || kind === 'bbmodel') return 'scene'
  return 'readonly'
}

export function buildParsedModelSession(res: ModelLoadResult): ParsedModelSession {
  const baseDoc = parseDirectModelDoc(res)
  const docWithTex = mergeContextTextures(baseDoc, res.context.textures)
  const relatedClips = collectRelatedClips(res)
  const extraClips = parseControllerOrEntityClips(res.assetKind, res.text, relatedClips)
  const mergedClips =
    res.assetKind === 'animation'
      ? extraClips
      : docWithTex.animations.length > 0
        ? docWithTex.animations
        : extraClips
  const relatedControllers = collectRelatedControllers(res)
  const mergedControllers =
    res.assetKind === 'animation_controller'
      ? decodeBedrockControllers(res.text).controllers
      : relatedControllers.length > 0
        ? relatedControllers
        : docWithTex.controllers
  const finalDoc: SceneDocument = {
    ...docWithTex,
    animations: mergedClips,
    controllers: mergedControllers
  }
  const profile = getFormatProfile(finalDoc.formatId)
  return {
    doc: finalDoc,
    profile,
    clips: mergedClips,
    controllers: mergedControllers,
    activeClipId: mergedClips[0]?.id ?? null,
    writableTarget: resolveWritableTarget(res.assetKind)
  }
}

export function serializeParsedSession(parsed: ParsedModelSession, rawText: string): string | null {
  if (parsed.writableTarget === 'animation') {
    return encodeBedrockAnimation(parsed.clips, { preserveJsonc: true, rawText }).text
  }
  if (parsed.writableTarget === 'controller') {
    return encodeBedrockControllers(parsed.controllers).text
  }
  if (parsed.writableTarget === 'scene') {
    const docToWrite: SceneDocument = {
      ...parsed.doc,
      animations: parsed.clips,
      controllers: parsed.controllers,
      rawSource: { text: rawText, formatId: parsed.doc.formatId }
    }
    return encodeSceneByFormat(docToWrite, { preserveJsonc: true, rawText }).text
  }
  return null
}

/** 安全解析侧车 JSON 文本。 */
export function parseRpcSidecarJson(raw: string | null): RigSidecarDocument | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as RigSidecarDocument) : null
  } catch {
    return null
  }
}

/** 从动作 JSON 文本按名称（或默认第一段）提取动作剪辑。 */
export function resolveRpcClipFromText(
  text: string | null,
  name?: string | null
): AnimationClip | null {
  if (!text) return null
  const clips = decodeBedrockAnimation(text).animations
  if (!name) return clips[0] ?? null
  const lower = name.toLowerCase()
  return clips.find((c) => c.name.toLowerCase() === lower || c.id === name) ?? clips[0] ?? null
}

/** 按文件扩展名解码模型场景文档（用于 RPC 离屏加载）。 */
export function decodeRpcModelDoc(filePath: string, text: string): SceneDocument {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.bbmodel')) return decodeSceneByFormat('generic_mesh', text).document
  if (lower.endsWith('.geo.json')) {
    const geo = decodeSceneByFormat('bedrock_entity', text).document
    return Object.keys(geo.nodes).length > 0 ? geo : decodeSceneByFormat('geckolib4', text).document
  }
  return decodeSceneByFormat('java_block', text).document
}
