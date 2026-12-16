/** .bbmodel 场景节点元素与 Outliner 编码辅助函数。 */
import {
  CUBE_FACE_DIRS,
  type ArmatureBoneNode,
  type ArmatureNode,
  type BoneGroupNode,
  type CubeFaceUv,
  type CubeNode,
  type MeshFace,
  type SceneDocument,
  type SceneNode,
  type SceneNodeId
} from '../../ir'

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
      ...(node.skinWeights ? { skin_weights: node.skinWeights } : {}),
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

export function encodeBbOutlinerEntry(
  doc: SceneDocument,
  id: SceneNodeId,
  visited: Set<SceneNodeId> = new Set()
): unknown {
  if (visited.has(id)) return null
  visited.add(id)
  const node = doc.nodes[id]
  if (!node) return null
  if (node.kind !== 'group' && node.kind !== 'armature' && node.kind !== 'armature_bone') {
    return node.id
  }
  const base = {
    name: node.name,
    uuid: node.id,
    origin: [...node.origin],
    rotation: [...node.rotation],
    visibility: node.visible,
    locked: node.locked,
    export: node.export,
    children: node.children
      .map((cid) => encodeBbOutlinerEntry(doc, cid, visited))
      .filter((x) => x !== null)
  }
  if (node.kind === 'armature') return { ...base, type: 'armature' }
  if (node.kind === 'armature_bone') {
    return {
      ...base,
      type: 'armature_bone',
      length: node.length,
      width: node.width,
      connected: node.connected
    }
  }
  return {
    ...base,
    ...(node.bedrockBinding ? { bedrock_binding: node.bedrockBinding } : {}),
    mirror_uv: node.mirrorUv,
    reset: node.reset,
    color: node.colorIndex
  }
}
