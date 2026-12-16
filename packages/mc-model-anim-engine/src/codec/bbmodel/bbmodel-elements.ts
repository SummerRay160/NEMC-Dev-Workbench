/** .bbmodel 场景节点元素（含 Mesh 蒙皮权重与 Armature 骨骼树）与 Outliner 编解码辅助函数。 */
import {
  asObject,
  readNumber,
  readObjects,
  readString,
  type JsonObject
} from '@workbench/shared/jsonc'
import {
  CUBE_FACE_DIRS,
  createEmptyCubeFaces,
  type ArmatureBoneNode,
  type ArmatureNode,
  type BoneGroupNode,
  type BoneWeight,
  type CubeFaceDir,
  type CubeFaceUv,
  type MeshFace,
  type SceneNode,
  type SceneNodeId,
  type Vec2,
  type Vec3
} from '../../ir'
import {
  normalizeUvRotation,
  parseCubeFaceDir,
  readVec2,
  readVec3,
  readVec4
} from '../codec-coords'

function decodeBbFaces(
  rawFaces: JsonObject | null,
  defaultEnabled = false
): Readonly<Record<CubeFaceDir, CubeFaceUv>> {
  const out: Record<CubeFaceDir, CubeFaceUv> = { ...createEmptyCubeFaces(null, defaultEnabled) }
  if (!rawFaces) return out
  for (const dir of CUBE_FACE_DIRS) {
    const face = asObject(rawFaces[dir])
    if (!face) continue
    const tex = face['texture']
    const cullface = parseCubeFaceDir(face['cullface'])
    out[dir] = {
      uv: readVec4(face['uv'], [0, 0, 0, 0]),
      rotation: normalizeUvRotation(face['rotation']),
      textureId: typeof tex === 'number' || typeof tex === 'string' ? String(tex) : null,
      enabled: tex !== null,
      ...(cullface ? { cullface } : {}),
      ...(readNumber(face['tint']) !== null ? { tintIndex: readNumber(face['tint']) ?? 0 } : {})
    }
  }
  return out
}

function decodeSkinWeights(raw: unknown): Record<string, BoneWeight[]> | undefined {
  const obj = asObject(raw)
  if (!obj) return undefined
  const out: Record<string, BoneWeight[]> = {}
  for (const [vid, items] of Object.entries(obj)) {
    const list: BoneWeight[] = []
    for (const item of readObjects(items)) {
      const boneId = readString(item['boneId'], readString(item['bone_id']))
      const weight = readNumber(item['weight'])
      if (boneId && weight !== null) list.push({ boneId, weight })
    }
    if (list.length > 0) out[vid] = list
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function decodeMeshFaces(facesRaw: JsonObject): Record<string, MeshFace> {
  const faces: Record<string, MeshFace> = {}
  for (const [fk, fv] of Object.entries(facesRaw)) {
    const fObj = asObject(fv)
    if (!fObj) continue
    const uv: Record<string, Vec2> = {}
    for (const [uk, uvv] of Object.entries(asObject(fObj['uv']) ?? {})) uv[uk] = readVec2(uvv)
    const texVal = fObj['texture']
    const cullface = parseCubeFaceDir(fObj['cullface'])
    const tint = readNumber(fObj['tint'])
    faces[fk] = {
      vertices: Array.isArray(fObj['vertices']) ? fObj['vertices'].map(String) : [],
      uv,
      textureId: typeof texVal === 'number' || typeof texVal === 'string' ? String(texVal) : null,
      ...(cullface ? { cullface } : {}),
      ...(tint !== null ? { tintIndex: tint } : {})
    }
  }
  return faces
}

function decodeBbMeshElement(
  el: JsonObject,
  base: {
    readonly id: string
    readonly name: string
    readonly visible: boolean
    readonly locked: boolean
    readonly export: boolean
  }
): SceneNode {
  const vertices: Record<string, Vec3> = {}
  for (const [vk, vv] of Object.entries(asObject(el['vertices']) ?? {})) {
    vertices[vk] = readVec3(vv)
  }
  const skinWeights = decodeSkinWeights(el['skin_weights'])
  return {
    kind: 'mesh',
    ...base,
    parentId: null,
    origin: readVec3(el['origin']),
    rotation: readVec3(el['rotation']),
    vertices,
    faces: decodeMeshFaces(asObject(el['faces']) ?? {}),
    ...(skinWeights ? { skinWeights } : {}),
    colorIndex: readNumber(el['color']) ?? 0
  }
}

function decodeBbCubeElement(
  el: JsonObject,
  base: {
    readonly id: string
    readonly name: string
    readonly visible: boolean
    readonly locked: boolean
    readonly export: boolean
  }
): SceneNode {
  const boxUv = typeof el['box_uv'] === 'boolean' ? el['box_uv'] : Array.isArray(el['uv_offset'])
  const rawFaces = asObject(el['faces'])
  return {
    kind: 'cube',
    ...base,
    parentId: null,
    from: readVec3(el['from']),
    to: readVec3(el['to'], [1, 1, 1]),
    origin: readVec3(el['origin']),
    rotation: readVec3(el['rotation']),
    inflate: readNumber(el['inflate']) ?? 0,
    stretch: readVec3(el['stretch'], [1, 1, 1]),
    boxUv,
    uvOffset: readVec2(el['uv_offset'], [0, 0]),
    mirrorUv: el['mirror_uv'] === true,
    faces: rawFaces ? decodeBbFaces(rawFaces, boxUv) : createEmptyCubeFaces(null, boxUv),
    ...(typeof el['shade'] === 'boolean' ? { shade: el['shade'] } : {}),
    colorIndex: readNumber(el['color']) ?? 0
  }
}

export function decodeBbElement(el: JsonObject, idx: number): SceneNode | null {
  const base = {
    id: readString(el['uuid'], `el-${idx}`),
    name: readString(el['name'], `element_${idx}`),
    visible: el['visibility'] !== false,
    locked: el['locked'] === true,
    export: el['export'] !== false
  }
  const type = readString(el['type'], 'cube')
  if (type === 'locator') {
    return {
      kind: 'locator',
      ...base,
      parentId: null,
      position: readVec3(el['position']),
      rotation: readVec3(el['rotation']),
      ignoreInheritedScale: el['ignore_inherited_scale'] === true
    }
  }
  if (type === 'null_object') {
    return {
      kind: 'null_object',
      ...base,
      parentId: null,
      position: readVec3(el['position']),
      ...(typeof el['ik_target'] === 'string' ? { ikTarget: el['ik_target'] } : {}),
      ...(typeof el['ik_source'] === 'string' ? { ikSource: el['ik_source'] } : {})
    }
  }
  if (type === 'texture_mesh') {
    return {
      kind: 'texture_mesh',
      ...base,
      parentId: null,
      textureId: String(el['texture'] ?? ''),
      position: readVec3(el['position']),
      rotation: readVec3(el['rotation']),
      scale: readVec3(el['scale'], [1, 1, 1]),
      localPivot: readVec3(el['local_pivot'])
    }
  }
  if (type === 'bounding_box') {
    return {
      kind: 'bounding_box',
      ...base,
      parentId: null,
      from: readVec3(el['from']),
      to: readVec3(el['to']),
      colorIndex: readNumber(el['color']) ?? 0
    }
  }
  return type === 'mesh' ? decodeBbMeshElement(el, base) : decodeBbCubeElement(el, base)
}

function buildOutlinerContainerNode(
  obj: JsonObject,
  id: SceneNodeId,
  links: { readonly parentId: SceneNodeId | null; readonly children: SceneNodeId[] }
): BoneGroupNode | ArmatureNode | ArmatureBoneNode {
  const base = {
    id,
    name: readString(obj['name'], 'group'),
    parentId: links.parentId,
    origin: readVec3(obj['origin']),
    rotation: readVec3(obj['rotation']),
    visible: obj['visibility'] !== false,
    locked: obj['locked'] === true,
    export: obj['export'] !== false,
    children: links.children
  }
  const type = readString(obj['type'])
  if (type === 'armature') return { kind: 'armature', ...base }
  if (type === 'armature_bone') {
    return {
      kind: 'armature_bone',
      ...base,
      length: readNumber(obj['length']) ?? 4,
      width: readNumber(obj['width']) ?? 1,
      connected: obj['connected'] === true
    }
  }
  return {
    kind: 'group',
    ...base,
    ...(typeof obj['bedrock_binding'] === 'string'
      ? { bedrockBinding: obj['bedrock_binding'] }
      : {}),
    mirrorUv: obj['mirror_uv'] === true,
    reset: obj['reset'] === true,
    colorIndex: readNumber(obj['color']) ?? 0
  }
}

export function attachBbOutliner(
  entries: readonly unknown[],
  parentId: SceneNodeId | null,
  state: { readonly nodes: Record<SceneNodeId, SceneNode>; readonly rootNodes: SceneNodeId[] }
): SceneNodeId[] {
  const outIds: SceneNodeId[] = []
  for (const entry of entries) {
    if (typeof entry === 'string') {
      const existing = state.nodes[entry]
      if (!existing) continue
      state.nodes[entry] = { ...existing, parentId }
      outIds.push(entry)
      if (!parentId) state.rootNodes.push(entry)
      continue
    }
    const obj = asObject(entry)
    if (!obj) continue
    const id = readString(obj['uuid'], `group-${outIds.length}`)
    const rawChildren = Array.isArray(obj['children']) ? (obj['children'] as unknown[]) : []
    const children = attachBbOutliner(rawChildren, id, state)
    state.nodes[id] = buildOutlinerContainerNode(obj, id, { parentId, children })
    outIds.push(id)
    if (!parentId) state.rootNodes.push(id)
  }
  return outIds
}
