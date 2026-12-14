/** .bbmodel 场景节点元素与大纲树（Outliner）编解码辅助函数。 */
import { asObject, readNumber, type JsonObject, readString } from '@workbench/shared/jsonc'
import {
  CUBE_FACE_DIRS,
  createEmptyCubeFaces,
  type ArmatureBoneNode,
  type ArmatureNode,
  type BoneGroupNode,
  type CubeFaceDir,
  type CubeFaceUv,
  type CubeNode,
  type MeshFace,
  type SceneDocument,
  type SceneNode,
  type SceneNodeId,
  type Vec2,
  type Vec3
} from '../ir'
import { normalizeUvRotation, readVec2, readVec3, readVec4 } from './helpers'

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
    out[dir] = {
      uv: readVec4(face['uv'], [0, 0, 0, 0]),
      rotation: normalizeUvRotation(face['rotation']),
      textureId: typeof tex === 'number' || typeof tex === 'string' ? String(tex) : null,
      enabled: tex !== null,
      ...(typeof face['cullface'] === 'string'
        ? { cullface: face['cullface'] as CubeFaceDir }
        : {}),
      ...(readNumber(face['tint']) !== null ? { tintIndex: readNumber(face['tint']) ?? 0 } : {})
    }
  }
  return out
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
  const vertsRaw = asObject(el['vertices']) ?? {}
  const vertices: Record<string, Vec3> = {}
  for (const [vk, vv] of Object.entries(vertsRaw)) vertices[vk] = readVec3(vv)
  const facesRaw = asObject(el['faces']) ?? {}
  const faces: Record<string, MeshFace> = {}
  for (const [fk, fv] of Object.entries(facesRaw)) {
    const fObj = asObject(fv)
    if (!fObj) continue
    const uvRaw = asObject(fObj['uv']) ?? {}
    const uv: Record<string, Vec2> = {}
    for (const [uk, uvv] of Object.entries(uvRaw)) uv[uk] = readVec2(uvv)
    const texVal = fObj['texture']
    faces[fk] = {
      vertices: Array.isArray(fObj['vertices']) ? fObj['vertices'].map(String) : [],
      uv,
      textureId: typeof texVal === 'number' || typeof texVal === 'string' ? String(texVal) : null
    }
  }
  return {
    kind: 'mesh',
    ...base,
    parentId: null,
    origin: readVec3(el['origin']),
    rotation: readVec3(el['rotation']),
    vertices,
    faces,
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
    const childIds = attachBbOutliner(rawChildren, id, state)
    const group: BoneGroupNode = {
      kind: 'group',
      id,
      name: readString(obj['name'], 'group'),
      parentId,
      origin: readVec3(obj['origin']),
      rotation: readVec3(obj['rotation']),
      ...(typeof obj['bedrock_binding'] === 'string'
        ? { bedrockBinding: obj['bedrock_binding'] }
        : {}),
      mirrorUv: obj['mirror_uv'] === true,
      reset: obj['reset'] === true,
      colorIndex: readNumber(obj['color']) ?? 0,
      visible: obj['visibility'] !== false,
      locked: obj['locked'] === true,
      export: obj['export'] !== false,
      children: childIds
    }
    state.nodes[id] = group
    outIds.push(id)
    if (!parentId) state.rootNodes.push(id)
  }
  return outIds
}

function encodeBbFaceTexture(f: CubeFaceUv): string | number | boolean | null {
  if (f.enabled === false) return null
  if (f.textureId === null) return false
  if (f.textureId === '') return ''
  const texNum = Number(f.textureId)
  return Number.isFinite(texNum) ? texNum : f.textureId
}

function encodeBbCube(node: CubeNode, base: Record<string, unknown>): Record<string, unknown> {
  const faces: Record<string, unknown> = {}
  for (const dir of CUBE_FACE_DIRS) {
    const f = node.faces[dir]
    faces[dir] = {
      uv: [...f.uv],
      rotation: f.rotation,
      texture: encodeBbFaceTexture(f),
      ...(f.cullface ? { cullface: f.cullface } : {}),
      ...(f.tintIndex !== undefined ? { tint: f.tintIndex } : {})
    }
  }
  return {
    ...base,
    type: 'cube',
    from: [...node.from],
    to: [...node.to],
    origin: [...node.origin],
    rotation: [...node.rotation],
    inflate: node.inflate,
    stretch: [...node.stretch],
    box_uv: node.boxUv,
    uv_offset: [...node.uvOffset],
    mirror_uv: node.mirrorUv,
    color: node.colorIndex,
    faces
  }
}

function encodeBbMeshFaces(faces: Readonly<Record<string, MeshFace>>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [fk, f] of Object.entries(faces)) {
    let texture: string | number | null = null
    if (f.textureId !== null) {
      const n = Number(f.textureId)
      texture = f.textureId !== '' && Number.isFinite(n) ? n : f.textureId
    }
    out[fk] = {
      vertices: [...f.vertices],
      uv: f.uv,
      texture,
      ...(f.cullface ? { cullface: f.cullface } : {}),
      ...(f.tintIndex !== undefined ? { tint: f.tintIndex } : {})
    }
  }
  return out
}

export function encodeBbElement(
  node: Exclude<SceneNode, BoneGroupNode | ArmatureNode | ArmatureBoneNode>
): Record<string, unknown> {
  const base = {
    name: node.name,
    uuid: node.id,
    visibility: node.visible,
    locked: node.locked,
    export: node.export
  }
  if (node.kind === 'cube') return encodeBbCube(node, base)
  if (node.kind === 'mesh') {
    return {
      ...base,
      type: 'mesh',
      origin: [...node.origin],
      rotation: [...node.rotation],
      vertices: node.vertices,
      faces: encodeBbMeshFaces(node.faces),
      color: node.colorIndex
    }
  }
  if (node.kind === 'locator') {
    return {
      ...base,
      type: 'locator',
      position: [...node.position],
      rotation: [...node.rotation],
      ignore_inherited_scale: node.ignoreInheritedScale
    }
  }
  if (node.kind === 'null_object') {
    return {
      ...base,
      type: 'null_object',
      position: [...node.position],
      ...(node.ikTarget ? { ik_target: node.ikTarget } : {}),
      ...(node.ikSource ? { ik_source: node.ikSource } : {})
    }
  }
  if (node.kind === 'texture_mesh') {
    return {
      ...base,
      type: 'texture_mesh',
      texture: node.textureId,
      position: [...node.position],
      rotation: [...node.rotation],
      scale: [...node.scale],
      local_pivot: [...node.localPivot]
    }
  }
  return {
    ...base,
    type: 'bounding_box',
    from: [...node.from],
    to: [...node.to],
    color: node.colorIndex
  }
}

export function encodeBbOutlinerEntry(doc: SceneDocument, id: SceneNodeId): unknown {
  const node = doc.nodes[id]
  if (!node) return null
  if (node.kind !== 'group') return node.id
  return {
    name: node.name,
    uuid: node.id,
    origin: [...node.origin],
    rotation: [...node.rotation],
    ...(node.bedrockBinding ? { bedrock_binding: node.bedrockBinding } : {}),
    mirror_uv: node.mirrorUv,
    reset: node.reset,
    color: node.colorIndex,
    visibility: node.visible,
    locked: node.locked,
    export: node.export,
    children: node.children.map((cid) => encodeBbOutlinerEntry(doc, cid)).filter((x) => x !== null)
  }
}
