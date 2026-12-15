/** .bbmodel 工程文件双向无损编解码器（元素、骨骼大纲、纹理、动画、控制器与展示槽位）。 */
import { compareVersions } from '@workbench/shared/version'
import {
  asObject,
  format,
  parseJsonc,
  readNumber,
  readObjects,
  readString,
  type JsonObject
} from '@workbench/shared/jsonc'
import type {
  AnimationController,
  ArmatureBoneNode,
  ArmatureNode,
  BoneGroupNode,
  ModelFormatId,
  RenderSidesMode,
  SceneDiagnostic,
  SceneDocument,
  SceneNode,
  SceneNodeId,
  TextureRenderMode,
  TextureResource,
  TextureWrapMode
} from '../../ir'
import { getFormatProfile } from '../../profile'
import { decodeControllerStates, encodeControllerStates } from '../bedrock/bedrock-controller'
import { decodeDisplaySlotsMap, encodeDisplaySlotsMap, readVec3 } from '../codec-coords'
import type {
  CodecDecodeOptions,
  CodecDecodeResult,
  CodecEncodeOptions,
  CodecEncodeResult
} from '../types'
import { decodeBbAnimations, serializeBbAnimation } from './bbmodel-animations'
import { attachBbOutliner, decodeBbElement } from './bbmodel-elements'
import { encodeBbElement, encodeBbOutlinerEntry } from './bbmodel-elements-encode'

const BB_TO_ENGINE_FORMAT: Readonly<Record<string, ModelFormatId>> = {
  bedrock: 'bedrock_entity',
  bedrock_block: 'bedrock_block',
  bedrock_old: 'bedrock_old',
  java_block: 'java_block',
  modded_entity: 'java_modded_entity',
  geckolib: 'geckolib4',
  optifine_entity: 'optifine_jem',
  free: 'generic_mesh'
}

const ENGINE_TO_BB_FORMAT: Readonly<Record<ModelFormatId, string>> = {
  bedrock_entity: 'bedrock',
  bedrock_block: 'bedrock_block',
  bedrock_old: 'bedrock_old',
  java_block: 'java_block',
  java_modded_entity: 'modded_entity',
  geckolib4: 'geckolib',
  optifine_jem: 'optifine_entity',
  generic_mesh: 'free'
}

function resolveBbFrameCount(
  raw: JsonObject,
  dims: {
    readonly width: number
    readonly height: number
    readonly uvWidth: number
    readonly uvHeight: number
  },
  animatedTextures: boolean
): number {
  const explicit = readNumber(raw['frame_count'])
  if (explicit !== null && explicit >= 1) return Math.trunc(explicit)
  if (
    !animatedTextures ||
    dims.width <= 0 ||
    dims.height <= 0 ||
    dims.uvWidth <= 0 ||
    dims.uvHeight <= 0
  ) {
    return 1
  }
  const ratio = dims.width / dims.height
  const uvRatio = dims.uvWidth / dims.uvHeight
  if (Math.abs(ratio - uvRatio) < 1e-6) return 1
  const frames = Math.ceil(uvRatio / ratio - 0.05)
  return frames > 1 ? frames : 1
}

function readRenderMode(val: unknown): TextureRenderMode | undefined {
  if (val === 'emissive' || val === 'additive' || val === 'layered' || val === 'default') return val
  return undefined
}

function readWrapMode(val: unknown): TextureWrapMode {
  return val === 'repeat' ? 'repeat' : val === 'clamp' ? 'clamp' : 'limited'
}

function readRenderSides(val: unknown): RenderSidesMode {
  return val === 'double' ? 'double' : val === 'back' ? 'back' : 'front'
}

function decodeSingleBbTexture(t: JsonObject, idx: number, animated: boolean): TextureResource {
  const width = readNumber(t['width']) ?? 16
  const height = readNumber(t['height']) ?? 16
  const uvWidth = readNumber(t['uv_width']) ?? 16
  const uvHeight = readNumber(t['uv_height']) ?? 16
  const renderMode = readRenderMode(t['render_mode'])
  return {
    id: readString(t['uuid'], String(idx)),
    name: readString(t['name'], `tex_${idx}.png`),
    path: readString(t['path']),
    relativePath: readString(t['relative_path']),
    width,
    height,
    uvWidth,
    uvHeight,
    wrapMode: readWrapMode(t['wrap_mode']),
    renderSides: readRenderSides(t['render_sides']),
    ...(renderMode ? { renderMode } : {}),
    frameCount: resolveBbFrameCount(t, { width, height, uvWidth, uvHeight }, animated),
    frameTime: readNumber(t['frame_time']) ?? 1,
    ...(typeof t['source'] === 'string' ? { dataUrl: t['source'] } : {}),
    ...(t['particle'] === true ? { isParticle: true } : {})
  }
}

function decodeBbTextures(raw: unknown, formatId: ModelFormatId): TextureResource[] {
  const animated = getFormatProfile(formatId).animatedTextures
  return readObjects(raw).map((t, idx) => decodeSingleBbTexture(t, idx, animated))
}

function emptyBbDocument(formatId: ModelFormatId): SceneDocument {
  return {
    id: 'bb-invalid',
    formatId,
    name: 'invalid',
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
  }
}

function collectLooseRoots(
  nodes: Readonly<Record<SceneNodeId, SceneNode>>,
  rootNodes: SceneNodeId[]
): void {
  const existingRoots = new Set(rootNodes)
  for (const node of Object.values(nodes)) {
    if (
      node.kind !== 'group' &&
      node.kind !== 'armature' &&
      node.kind !== 'armature_bone' &&
      node.parentId === null &&
      !existingRoots.has(node.id)
    ) {
      rootNodes.push(node.id)
    }
  }
}

function decodeBbControllers(raw: unknown): AnimationController[] {
  return readObjects(raw).map((c, idx) => ({
    id: readString(c['uuid'], `ctrl-${idx}`),
    name: readString(c['name'], `controller_${idx}`),
    initialState: readString(c['initial_state'], 'default'),
    states: decodeControllerStates(asObject(c['states']))
  }))
}

function buildBbDocument(
  root: JsonObject,
  opts: { readonly formatId: ModelFormatId; readonly legacyInvert: boolean }
): SceneDocument {
  const res = asObject(root['resolution']) ?? {}
  const nodes: Record<SceneNodeId, SceneNode> = {}
  const rootNodes: SceneNodeId[] = []
  readObjects(root['elements']).forEach((el, idx) => {
    const node = decodeBbElement(el, idx)
    if (node) nodes[node.id] = node
  })
  const outliner = Array.isArray(root['outliner']) ? (root['outliner'] as unknown[]) : []
  attachBbOutliner(outliner, null, { nodes, rootNodes })
  collectLooseRoots(nodes, rootNodes)
  const docName = readString(root['name'], 'model')
  const modelId = readString(root['model_identifier'])
  return {
    id: modelId || docName || 'bbmodel',
    formatId: opts.formatId,
    name: docName,
    modelIdentifier: modelId,
    textureWidth: readNumber(res['width']) ?? 16,
    textureHeight: readNumber(res['height']) ?? 16,
    visibleBox: readVec3(root['visible_box'], [1, 1, 1]),
    visibleBoxOffset: [0, 0, 0],
    ambientOcclusion: root['ambientocclusion'] !== false,
    frontGuiLight: root['front_gui_light'] === true,
    rootNodes,
    nodes,
    textures: decodeBbTextures(root['textures'], opts.formatId),
    displaySlots: decodeDisplaySlotsMap(asObject(root['display'])),
    animations: decodeBbAnimations(root['animations'], opts.legacyInvert),
    controllers: decodeBbControllers(root['animation_controllers'])
  }
}

function hasBbStructuralFields(root: JsonObject): boolean {
  return (
    asObject(root['meta']) !== null ||
    Array.isArray(root['elements']) ||
    Array.isArray(root['outliner']) ||
    Array.isArray(root['animations']) ||
    Array.isArray(root['textures'])
  )
}

/** 解析 .bbmodel 工程 JSON 为版本中立场景文档（自动兼容 5.0 前后动画符号约定）。 */
export function decodeBbmodel(text: string, options: CodecDecodeOptions = {}): CodecDecodeResult {
  const diagnostics: SceneDiagnostic[] = []
  const root = asObject(parseJsonc(text))
  if (!root) {
    diagnostics.push({
      severity: 'error',
      code: 'bbmodel_invalid_json',
      message: '无法解析 bbmodel JSON'
    })
    return { document: emptyBbDocument(options.formatId ?? 'bedrock_entity'), diagnostics }
  }
  if (!hasBbStructuralFields(root)) {
    diagnostics.push({
      severity: 'warning',
      code: 'bbmodel_invalid_document',
      message: 'JSON 对象缺少 .bbmodel 结构字段 (meta/elements/outliner)'
    })
  }
  const meta = asObject(root['meta']) ?? {}
  const metaVersion = readString(meta['format_version'], '4.10')
  const legacyInvert = compareVersions(metaVersion, '5.0') < 0
  const formatId =
    options.formatId ??
    BB_TO_ENGINE_FORMAT[readString(meta['model_format'], 'bedrock')] ??
    'bedrock_entity'
  return { document: buildBbDocument(root, { formatId, legacyInvert }), diagnostics }
}

/** 序列化场景文档为标准 .bbmodel 5.0 JSON。 */
export function encodeBbmodel(
  doc: SceneDocument,
  _options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const elements = Object.values(doc.nodes)
    .filter(
      (n): n is Exclude<SceneNode, BoneGroupNode | ArmatureNode | ArmatureBoneNode> =>
        n.kind !== 'group' && n.kind !== 'armature' && n.kind !== 'armature_bone'
    )
    .map(encodeBbElement)
  const visited = new Set<SceneNodeId>()
  const outliner = doc.rootNodes
    .map((id) => encodeBbOutlinerEntry(doc, id, visited))
    .filter((x) => x !== null)
  const payload = {
    meta: {
      format_version: '5.0',
      model_format: ENGINE_TO_BB_FORMAT[doc.formatId],
      box_uv: Object.values(doc.nodes).some((n) => n.kind === 'cube' && n.boxUv)
    },
    name: doc.name,
    model_identifier: doc.modelIdentifier,
    visible_box: [...doc.visibleBox],
    ambientocclusion: doc.ambientOcclusion,
    front_gui_light: doc.frontGuiLight,
    resolution: { width: doc.textureWidth, height: doc.textureHeight },
    elements,
    outliner,
    textures: doc.textures.map((t) => ({
      uuid: t.id,
      name: t.name,
      path: t.path,
      relative_path: t.relativePath,
      width: t.width,
      height: t.height,
      uv_width: t.uvWidth,
      uv_height: t.uvHeight,
      wrap_mode: t.wrapMode,
      render_sides: t.renderSides,
      ...(t.renderMode ? { render_mode: t.renderMode } : {}),
      frame_time: t.frameTime,
      ...(t.isParticle ? { particle: true } : {}),
      ...(t.dataUrl ? { source: t.dataUrl } : {})
    })),
    animations: doc.animations.map(serializeBbAnimation),
    ...(doc.controllers.length > 0
      ? {
          animation_controllers: doc.controllers.map((c) => ({
            uuid: c.id,
            name: c.name,
            initial_state: c.initialState,
            states: encodeControllerStates(c.states)
          }))
        }
      : {}),
    display: encodeDisplaySlotsMap(doc.displaySlots)
  }
  return { text: `${format(payload, '')}\n`, diagnostics: [] }
}
