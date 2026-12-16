/** Java Block/Item JSON 解码器，含 32 层 parent 继承合并、环路检测与 #texture 链解析。 */
import {
  asObject,
  parseJsonc,
  readNumber,
  readObjects,
  readString,
  type JsonObject
} from '@workbench/shared/jsonc'
import {
  CUBE_FACE_DIRS,
  createEmptyCubeFaces,
  type CubeFaceDir,
  type CubeFaceUv,
  type DisplaySlotId,
  type DisplayTransform,
  type JavaItemOverride,
  type SceneDiagnostic,
  type SceneDocument,
  type SceneNode,
  type SceneNodeId,
  type TextureResource,
  type Vec2,
  type Vec3,
  type Vec4
} from '../../ir'
import {
  decodeDisplaySlotsMap,
  normalizeUvRotation,
  parseCubeFaceDir,
  readVec3,
  readVec4
} from '../codec-coords'
import type { CodecDecodeOptions, CodecDecodeResult, ModelParentLookup } from '../types'

export const JAVA_MAX_PARENT_DEPTH = 32

const SHADE_DIR_TO_NUM: Readonly<Record<string, number>> = {
  up: 0,
  down: 1,
  east: 2,
  west: 3,
  south: 4,
  north: 5
}

function clampPair(a: number, b: number, limit: number): readonly [number, number] {
  let u0 = a
  let u1 = b
  const maxV = Math.max(u0, u1)
  if (maxV > limit) {
    const d = maxV - limit
    u0 -= d
    u1 -= d
  }
  const minV = Math.min(u0, u1)
  if (minV < 0) {
    u0 = Math.min(Math.max(u0 - minV, 0), limit)
    u1 = Math.min(Math.max(u1 - minV, 0), limit)
  }
  return [u0, u1]
}

function computeJavaRelativeAutoUv(
  dir: CubeFaceDir,
  bounds: { readonly from: Vec3; readonly to: Vec3; readonly texSize: Vec2 }
): Vec4 {
  const { from, to, texSize } = bounds
  const [w, h] = texSize
  let raw: readonly [number, number, number, number]
  switch (dir) {
    case 'north':
      raw = [16 - to[0], 16 - to[1], 16 - from[0], 16 - from[1]]
      break
    case 'south':
      raw = [from[0], 16 - to[1], to[0], 16 - from[1]]
      break
    case 'west':
      raw = [from[2], 16 - to[1], to[2], 16 - from[1]]
      break
    case 'east':
      raw = [16 - to[2], 16 - to[1], 16 - from[2], 16 - from[1]]
      break
    case 'up':
      raw = [from[0], from[2], to[0], to[2]]
      break
    case 'down':
      raw = [from[0], 16 - to[2], to[0], 16 - from[2]]
      break
  }
  const [u0, u1] = clampPair(raw[0], raw[2], 16)
  const [v0, v1] = clampPair(raw[1], raw[3], 16)
  return [(u0 * w) / 16, (v0 * h) / 16, (u1 * w) / 16, (v1 * h) / 16]
}

function decodeJavaCubeFaces(
  rawFaces: JsonObject,
  ctx: { readonly from: Vec3; readonly to: Vec3; readonly texSize: Vec2 }
): Readonly<Record<CubeFaceDir, CubeFaceUv>> {
  const faces: Record<CubeFaceDir, CubeFaceUv> = { ...createEmptyCubeFaces(null, false) }
  const [texW, texH] = ctx.texSize
  for (const dir of CUBE_FACE_DIRS) {
    const f = asObject(rawFaces[dir])
    if (!f) continue
    const tint = readNumber(f['tintindex'])
    const rawUv = Array.isArray(f['uv']) ? readVec4(f['uv'], [0, 0, 16, 16]) : null
    const uv: Vec4 = rawUv
      ? [
          (rawUv[0] * texW) / 16,
          (rawUv[1] * texH) / 16,
          (rawUv[2] * texW) / 16,
          (rawUv[3] * texH) / 16
        ]
      : computeJavaRelativeAutoUv(dir, ctx)
    const rawTex = f['texture']
    const textureId = typeof rawTex === 'string' && rawTex !== '#missing' ? rawTex : null
    const cullface = parseCubeFaceDir(f['cullface'])
    faces[dir] = {
      uv,
      rotation: normalizeUvRotation(f['rotation']),
      textureId,
      enabled: true,
      ...(cullface ? { cullface } : {}),
      ...(tint !== null ? { tintIndex: tint } : {})
    }
  }
  return faces
}

function decodeJavaRotation(rotObj: JsonObject | null): Vec3 {
  if (!rotObj) return [0, 0, 0]
  if (typeof rotObj['axis'] === 'string') {
    const angle = readNumber(rotObj['angle']) ?? 0
    if (rotObj['axis'] === 'x') return [angle, 0, 0]
    if (rotObj['axis'] === 'z') return [0, 0, angle]
    return [0, angle, 0]
  }
  if (rotObj['x'] !== undefined || rotObj['y'] !== undefined || rotObj['z'] !== undefined) {
    return [
      readNumber(rotObj['x']) ?? 0,
      readNumber(rotObj['y']) ?? 0,
      readNumber(rotObj['z']) ?? 0
    ]
  }
  return [0, 0, 0]
}

function decodeShadeDirection(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string') return SHADE_DIR_TO_NUM[val]
  return undefined
}

function decodeJavaElements(
  rawElements: readonly JsonObject[],
  texSize: Vec2
): { readonly nodes: Record<SceneNodeId, SceneNode>; readonly rootNodes: SceneNodeId[] } {
  const nodes: Record<SceneNodeId, SceneNode> = {}
  const rootNodes: SceneNodeId[] = []
  rawElements.forEach((el, idx) => {
    const id = `java-cube-${idx}`
    const rotObj = asObject(el['rotation'])
    const from = readVec3(el['from'], [0, 0, 0])
    const to = readVec3(el['to'], [16, 16, 16])
    const lightEmission = readNumber(el['light_emission'])
    const shadeOverride = decodeShadeDirection(el['shade_direction_override'])
    nodes[id] = {
      kind: 'cube',
      id,
      name: readString(el['name'], `element_${idx}`),
      parentId: null,
      from,
      to,
      origin: readVec3(rotObj?.['origin'], [8, 8, 8]),
      rotation: decodeJavaRotation(rotObj),
      inflate: 0,
      stretch: [1, 1, 1],
      boxUv: false,
      uvOffset: [0, 0],
      mirrorUv: false,
      faces: decodeJavaCubeFaces(asObject(el['faces']) ?? {}, { from, to, texSize }),
      shade: el['shade'] !== false,
      ...(shadeOverride !== undefined ? { shadeDirectionOverride: shadeOverride } : {}),
      ...(lightEmission !== null ? { lightEmission } : {}),
      ...(rotObj?.['rescale'] === true ? { rescale: true } : {}),
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true
    }
    rootNodes.push(id)
  })
  return { nodes, rootNodes }
}

/** 沿 Java textures 映射表解析 #var 引用链（含环路保护）。 */
export function resolveJavaTextureRef(
  ref: string,
  textures: Readonly<Record<string, string>>,
  maxHops = 16
): string {
  let curr = ref
  const seen = new Set<string>()
  for (let i = 0; i < maxHops; i++) {
    if (!curr.startsWith('#')) return curr
    const key = curr.slice(1)
    if (seen.has(key)) return curr
    seen.add(key)
    const next = textures[key]
    if (!next) return curr
    curr = next
  }
  return curr
}

function loadParentJson(
  parentId: string,
  lookup: ModelParentLookup,
  diagnostics: SceneDiagnostic[]
): JsonObject | null {
  const raw = lookup(parentId)
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') {
    const parsed = asObject(parseJsonc(raw))
    if (!parsed) {
      diagnostics.push({
        severity: 'warning',
        code: 'java_parent_invalid_json',
        message: `父模型 ${parentId} JSON 无效`
      })
    }
    return parsed
  }
  return asObject(raw)
}

function collectInheritanceChain(
  leaf: JsonObject,
  options: CodecDecodeOptions,
  diagnostics: SceneDiagnostic[]
): JsonObject[] {
  const chain: JsonObject[] = [leaf]
  const lookup = options.parentLookup
  const maxDepth = Math.min(JAVA_MAX_PARENT_DEPTH, options.maxParentDepth ?? JAVA_MAX_PARENT_DEPTH)
  if (!lookup) return chain
  const visited = new Set<string>()
  let curr: JsonObject = leaf
  for (let depth = 0; depth < maxDepth; depth++) {
    const parentId = readString(curr['parent'])
    if (!parentId) return chain
    if (visited.has(parentId)) {
      diagnostics.push({
        severity: 'error',
        code: 'java_parent_cycle',
        message: `检测到 Java 模型 parent 循环引用: ${parentId}`
      })
      return chain
    }
    visited.add(parentId)
    const parentObj = loadParentJson(parentId, lookup, diagnostics)
    if (!parentObj) return chain
    chain.push(parentObj)
    curr = parentObj
  }
  if (readString(curr['parent'])) {
    diagnostics.push({
      severity: 'error',
      code: 'java_parent_depth_exceeded',
      message: `Java 模型 parent 继承超过上限 ${maxDepth} 层`
    })
  }
  return chain
}

function mergeStringMap(target: Record<string, string>, raw: JsonObject | null): void {
  if (!raw) return
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') target[k] = v
  }
}

function readTextureSize(raw: unknown): Vec2 | null {
  if (!Array.isArray(raw) || raw.length < 2) return null
  const w = readNumber(raw[0])
  const h = readNumber(raw[1])
  if (w === null || h === null) return null
  return [Math.max(1, Math.trunc(w)), Math.max(1, Math.trunc(h))]
}

function mergeJavaChain(chainLeafFirst: readonly JsonObject[]): {
  readonly textures: Record<string, string>
  readonly elements: readonly JsonObject[]
  readonly display: Partial<Record<DisplaySlotId, DisplayTransform>>
  readonly ambientOcclusion: boolean
  readonly frontGuiLight: boolean
  readonly textureSize: Vec2
} {
  const textures: Record<string, string> = {}
  let elements: readonly JsonObject[] = []
  const display: Partial<Record<DisplaySlotId, DisplayTransform>> = {}
  let ambientOcclusion = true
  let frontGuiLight = false
  let textureSize: Vec2 = [16, 16]
  for (let i = chainLeafFirst.length - 1; i >= 0; i--) {
    const layer = chainLeafFirst[i]
    if (!layer) continue
    mergeStringMap(textures, asObject(layer['textures']))
    const rawEls = readObjects(layer['elements'])
    if (rawEls.length > 0) elements = rawEls
    Object.assign(display, decodeDisplaySlotsMap(asObject(layer['display'])))
    if (typeof layer['ambientocclusion'] === 'boolean') ambientOcclusion = layer['ambientocclusion']
    if (typeof layer['gui_light'] === 'string') frontGuiLight = layer['gui_light'] === 'front'
    const ts = readTextureSize(layer['texture_size'])
    if (ts) textureSize = ts
  }
  return { textures, elements, display, ambientOcclusion, frontGuiLight, textureSize }
}

function decodeOverrides(raw: unknown): JavaItemOverride[] | undefined {
  const list = readObjects(raw)
  if (list.length === 0) return undefined
  return list.map((o) => {
    const predRaw = asObject(o['predicate']) ?? {}
    const predicate: Record<string, number> = {}
    for (const [k, v] of Object.entries(predRaw)) {
      const n = readNumber(v)
      if (n !== null) predicate[k] = n
    }
    return { predicate, model: readString(o['model']) }
  })
}

function buildJavaTextureResources(
  textures: Readonly<Record<string, string>>,
  texSize: Vec2
): TextureResource[] {
  return Object.entries(textures).map(([key, ref]) => ({
    id: key,
    name: key,
    path: resolveJavaTextureRef(ref, textures),
    relativePath: ref,
    width: texSize[0],
    height: texSize[1],
    uvWidth: texSize[0],
    uvHeight: texSize[1],
    wrapMode: 'clamp',
    renderSides: 'front',
    frameCount: 1,
    frameTime: 1,
    isParticle: key === 'particle'
  }))
}

const emptyJavaDoc = (): SceneDocument => ({
  id: 'java-invalid',
  formatId: 'java_block',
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
})

/** 解析 Java Block/Item JSON（支持最多 32 层 parent 继承、#texture 链与 texture_size）。 */
export function decodeJavaBlock(text: string, options: CodecDecodeOptions = {}): CodecDecodeResult {
  const diagnostics: SceneDiagnostic[] = []
  const root = asObject(parseJsonc(text))
  if (!root) {
    diagnostics.push({
      severity: 'error',
      code: 'java_invalid_json',
      message: '无法解析 Java 模型 JSON'
    })
    return { document: emptyJavaDoc(), diagnostics }
  }
  const merged = mergeJavaChain(collectInheritanceChain(root, options, diagnostics))
  const { nodes, rootNodes } = decodeJavaElements(merged.elements, merged.textureSize)
  const overrides = decodeOverrides(root['overrides'])
  const parentModelId = readString(root['parent'])
  return {
    document: {
      id: 'java-block',
      formatId: 'java_block',
      name: 'java_block',
      modelIdentifier: parentModelId || 'minecraft:block/cube',
      ...(parentModelId ? { parentModelId } : {}),
      textureWidth: merged.textureSize[0],
      textureHeight: merged.textureSize[1],
      visibleBox: [1, 1, 1],
      visibleBoxOffset: [0, 0, 0],
      ambientOcclusion: merged.ambientOcclusion,
      frontGuiLight: merged.frontGuiLight,
      ...(overrides ? { overrides } : {}),
      rootNodes,
      nodes,
      textures: buildJavaTextureResources(merged.textures, merged.textureSize),
      displaySlots: merged.display,
      animations: [],
      controllers: []
    },
    diagnostics
  }
}

export { encodeJavaBlock } from './java-block-encode'
