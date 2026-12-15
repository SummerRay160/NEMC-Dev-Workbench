/** Bedrock .geo.json（1.8.0–1.21.110）解码器，含旧版识别、环路检测与大小写无关骨骼索引。 */
import { compareVersions } from '@workbench/shared/version'
import {
  asObject,
  parseJsonc,
  readNumber,
  readObjects,
  readString,
  type JsonObject
} from '@workbench/shared/jsonc'
import type {
  BoneGroupNode,
  ModelFormatId,
  SceneDiagnostic,
  SceneDocument,
  SceneNode,
  SceneNodeId,
  Vec2
} from '../../ir'
import {
  decodeDisplaySlotsMap,
  invertBedrockPivot,
  invertBedrockRotation,
  readVec3
} from '../codec-coords'
import type { CodecDecodeOptions, CodecDecodeResult } from '../types'
import {
  decodeBedrockCube,
  decodeBedrockLocators,
  decodeTextureMeshes,
  type DecodeCounter
} from './bedrock-geo-elements'

function pickModernEntry(
  modernList: readonly JsonObject[],
  options: CodecDecodeOptions
): {
  readonly geo: JsonObject | null
  readonly identifier: string
  readonly formatId: ModelFormatId
} {
  const byId =
    options.geometryIdentifier !== undefined
      ? modernList.findIndex(
          (g) =>
            readString(asObject(g['description'])?.['identifier']) === options.geometryIdentifier
        )
      : -1
  const idx = byId >= 0 ? byId : Math.min(options.geometryIndex ?? 0, modernList.length - 1)
  const geo = modernList[idx] ?? null
  return {
    geo,
    identifier: readString(asObject(geo?.['description'])?.['identifier'], 'geometry.model'),
    formatId: options.formatId ?? 'bedrock_entity'
  }
}

function pickLegacyKey(
  root: JsonObject,
  legacyKeys: readonly string[],
  options: CodecDecodeOptions
): string {
  const targetId = options.geometryIdentifier
  if (targetId !== undefined) {
    if (root[targetId]) return targetId
    return legacyKeys.find((k) => k.startsWith(`${targetId}:`)) ?? ''
  }
  return legacyKeys[options.geometryIndex ?? 0] ?? ''
}

function pickGeometryEntry(
  root: JsonObject,
  options: CodecDecodeOptions
): {
  readonly geo: JsonObject | null
  readonly identifier: string
  readonly formatId: ModelFormatId
} {
  const modernList = readObjects(root['minecraft:geometry'])
  if (modernList.length > 0) return pickModernEntry(modernList, options)
  const rawFv = typeof root['format_version'] === 'string' ? root['format_version'].trim() : ''
  const legacyKeys = Object.keys(root).filter((k) => k.startsWith('geometry.'))
  const key = pickLegacyKey(root, legacyKeys, options)
  const isLegacy = legacyKeys.length > 0 && (!rawFv || compareVersions(rawFv, '1.12.0') < 0)
  return {
    geo: key ? asObject(root[key]) : null,
    identifier: key || 'geometry.legacy',
    formatId: options.formatId ?? (isLegacy ? 'bedrock_old' : 'bedrock_entity')
  }
}

function appendBoneChildren(params: {
  readonly raw: JsonObject
  readonly boneId: SceneNodeId
  readonly mirrorUv: boolean
  readonly bonePivotY: number
  readonly texSize: Vec2
  readonly counter: DecodeCounter
  readonly nodes: Record<SceneNodeId, SceneNode>
  readonly childIds: SceneNodeId[]
}): void {
  const { raw, boneId, mirrorUv, bonePivotY, texSize, counter, nodes, childIds } = params
  for (const rawCube of readObjects(raw['cubes'])) {
    const cube = decodeBedrockCube({
      rawCube,
      parentId: boneId,
      boneMirror: mirrorUv,
      texSize,
      counter
    })
    nodes[cube.id] = cube
    childIds.push(cube.id)
  }
  for (const loc of decodeBedrockLocators(asObject(raw['locators']), boneId, counter)) {
    nodes[loc.id] = loc
    childIds.push(loc.id)
  }
  for (const tm of decodeTextureMeshes({
    rawMeshes: raw['texture_meshes'],
    bonePivotY,
    parentId: boneId,
    counter
  })) {
    nodes[tm.id] = tm
    childIds.push(tm.id)
  }
}

function resolveAcyclicParentId(
  entry: { readonly id: SceneNodeId; readonly name: string },
  parentById: Map<SceneNodeId, SceneNodeId | null>,
  diagnostics: SceneDiagnostic[]
): SceneNodeId | null {
  const visited = new Set<SceneNodeId>([entry.id])
  let cur = parentById.get(entry.id) ?? null
  while (cur) {
    if (visited.has(cur)) {
      parentById.set(entry.id, null)
      diagnostics.push({
        severity: 'warning',
        code: 'geo_bone_cycle',
        message: `检测到骨骼父级循环引用，已自动断开环路: ${entry.name}`,
        path: entry.name
      })
      return null
    }
    visited.add(cur)
    cur = parentById.get(cur) ?? null
  }
  return parentById.get(entry.id) ?? null
}

function buildSingleBoneNode(
  meta: { readonly raw: JsonObject; readonly name: string; readonly id: SceneNodeId },
  texSize: Vec2,
  ctx: {
    readonly counter: DecodeCounter
    readonly childrenById: Map<SceneNodeId, SceneNodeId[]>
    readonly parentById: Map<SceneNodeId, SceneNodeId | null>
    readonly nodes: Record<SceneNodeId, SceneNode>
    readonly rootNodes: SceneNodeId[]
    readonly diagnostics: SceneDiagnostic[]
  }
): void {
  const { raw, name, id } = meta
  const parentId = resolveAcyclicParentId({ id, name }, ctx.parentById, ctx.diagnostics)
  if (parentId) ctx.childrenById.get(parentId)?.push(id)
  else ctx.rootNodes.push(id)
  const pivot = invertBedrockPivot(readVec3(raw['pivot'], [0, 0, 0]))
  const mirrorUv = raw['mirror'] === true
  const childIds = ctx.childrenById.get(id) ?? []
  appendBoneChildren({
    raw,
    boneId: id,
    mirrorUv,
    bonePivotY: pivot[1],
    texSize,
    counter: ctx.counter,
    nodes: ctx.nodes,
    childIds
  })
  const inflate = readNumber(raw['inflate'])
  const groupNode: BoneGroupNode = {
    kind: 'group',
    id,
    name,
    parentId,
    origin: pivot,
    rotation: invertBedrockRotation(readVec3(raw['rotation'], [0, 0, 0])),
    ...(typeof raw['binding'] === 'string' ? { bedrockBinding: raw['binding'] } : {}),
    mirrorUv,
    reset: raw['reset'] === true,
    ...(inflate !== null ? { inflate } : {}),
    ...(typeof raw['material'] === 'string' ? { material: raw['material'] } : {}),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    children: childIds
  }
  ctx.nodes[id] = groupNode
}

function buildBoneNodes(
  rawBones: readonly JsonObject[],
  texSize: Vec2,
  state: {
    readonly nodes: Record<SceneNodeId, SceneNode>
    readonly rootNodes: SceneNodeId[]
    readonly diagnostics: SceneDiagnostic[]
  }
): void {
  const counter: DecodeCounter = { index: 0 }
  const boneIdByName = new Map<string, SceneNodeId>()
  const childrenById = new Map<SceneNodeId, SceneNodeId[]>()
  const parentById = new Map<SceneNodeId, SceneNodeId | null>()
  const boneMeta = rawBones.map((raw, idx) => {
    const name = readString(raw['name'], `bone_${idx}`)
    const id = `bone:${name}`
    boneIdByName.set(name.toLowerCase(), id)
    childrenById.set(id, [])
    return { raw, name, id }
  })
  for (const { raw, id } of boneMeta) {
    const parentName = readString(raw['parent'])
    parentById.set(id, parentName ? (boneIdByName.get(parentName.toLowerCase()) ?? null) : null)
  }
  for (const meta of boneMeta) {
    buildSingleBoneNode(meta, texSize, {
      counter,
      childrenById,
      parentById,
      nodes: state.nodes,
      rootNodes: state.rootNodes,
      diagnostics: state.diagnostics
    })
  }
}

function emptyGeoDocument(formatId: ModelFormatId): SceneDocument {
  return {
    id: 'geo-invalid',
    formatId,
    name: 'invalid',
    modelIdentifier: 'geometry.invalid',
    textureWidth: 64,
    textureHeight: 64,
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

function buildDecodedGeoDocument(
  params: {
    readonly text: string
    readonly geo: JsonObject
    readonly identifier: string
    readonly formatId: ModelFormatId
  },
  diagnostics: SceneDiagnostic[]
): SceneDocument {
  const { text, geo, identifier, formatId } = params
  const desc = asObject(geo['description']) ?? geo
  const texW = readNumber(desc['texture_width'] ?? desc['texturewidth']) ?? 64
  const texH = readNumber(desc['texture_height'] ?? desc['textureheight']) ?? 64
  const visW = readNumber(desc['visible_bounds_width']) ?? 1
  const visH = readNumber(desc['visible_bounds_height']) ?? 1
  const nodes: Record<SceneNodeId, SceneNode> = {}
  const rootNodes: SceneNodeId[] = []
  buildBoneNodes(readObjects(geo['bones']), [texW, texH], { nodes, rootNodes, diagnostics })
  return {
    id: identifier,
    formatId,
    name: identifier,
    modelIdentifier: identifier,
    textureWidth: texW,
    textureHeight: texH,
    visibleBox: [visW, visH, visW],
    visibleBoxOffset: readVec3(desc['visible_bounds_offset'], [0, 0, 0]),
    ambientOcclusion: true,
    frontGuiLight: false,
    rootNodes,
    nodes,
    textures: [],
    displaySlots: decodeDisplaySlotsMap(asObject(geo['item_display_transforms'])),
    animations: [],
    controllers: [],
    rawSource: { text, formatId }
  }
}

/** 解析 Bedrock .geo.json（支持 1.8.0 至 1.21.110 及 item_display_transforms）。 */
export function decodeBedrockGeo(
  text: string,
  options: CodecDecodeOptions = {}
): CodecDecodeResult {
  const diagnostics: SceneDiagnostic[] = []
  const root = asObject(parseJsonc(text))
  if (!root) {
    diagnostics.push({
      severity: 'error',
      code: 'geo_invalid_json',
      message: '无法解析几何 JSON 文本'
    })
    return { document: emptyGeoDocument(options.formatId ?? 'bedrock_entity'), diagnostics }
  }
  const picked = pickGeometryEntry(root, options)
  if (!picked.geo) {
    diagnostics.push({
      severity: 'warning',
      code: 'geo_empty',
      message: '未找到有效的 Bedrock 几何体定义'
    })
  }
  return {
    document: buildDecodedGeoDocument(
      {
        text,
        geo: picked.geo ?? {},
        identifier: picked.identifier,
        formatId: picked.formatId
      },
      diagnostics
    ),
    diagnostics
  }
}

export { encodeBedrockGeo, resolveMinimalBedrockGeoVersion } from './bedrock-geo-encode'
