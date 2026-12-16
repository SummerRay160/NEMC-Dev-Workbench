/** Bedrock .geo.json 骨骼元素（Cube、自动 UV、Locator、_null_、TextureMesh）解码器。 */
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
  type CubeFaceDir,
  type CubeFaceUv,
  type CubeNode,
  type LocatorNode,
  type NullObjectNode,
  type SceneNodeId,
  type TextureMeshNode,
  type UvRotationAngle,
  type Vec2,
  type Vec3,
  type Vec4
} from '../../ir'
import {
  bedrockFaceUvToInternal,
  bedrockOriginSizeToFromTo,
  cleanZero,
  generateDeterministicId,
  invertBedrockPivot,
  invertBedrockRotation,
  normalizeUvRotation,
  readVec2,
  readVec3
} from '../codec-coords'

export interface DecodeCounter {
  index: number
}

function nextNodeId(prefix: string, counter: DecodeCounter): string {
  const id = generateDeterministicId(prefix, counter.index)
  counter.index += 1
  return id
}

function roundAutoDim(v: number): number {
  return Math.round(Math.abs(v) * 100) / 100
}

function resolveFaceDim(dir: CubeFaceDir, size: Vec3, rotation: UvRotationAngle): [number, number] {
  let rawDim: [number, number] = [roundAutoDim(size[0]), roundAutoDim(size[2])]
  if (dir === 'north' || dir === 'south') rawDim = [roundAutoDim(size[0]), roundAutoDim(size[1])]
  else if (dir === 'east' || dir === 'west') rawDim = [roundAutoDim(size[2]), roundAutoDim(size[1])]
  return rotation === 90 || rotation === 270 ? [rawDim[1], rawDim[0]] : rawDim
}

function computeBedrockAutoFaceUv(
  dir: CubeFaceDir,
  uvStart: Vec2,
  ctx: { readonly size: Vec3; readonly texSize: Vec2; readonly rotation: UvRotationAngle }
): Vec4 {
  const [dimW, dimH] = resolveFaceDim(dir, ctx.size, ctx.rotation)
  const texW = Math.max(1, ctx.texSize[0])
  const texH = Math.max(1, ctx.texSize[1])
  const w = Math.min(dimW, texW)
  const h = Math.min(dimH, texH)
  let sx = Math.max(0, uvStart[0])
  let sy = Math.max(0, uvStart[1])
  let endx = sx + w
  let endy = sy + h
  if (endx > texW) {
    sx = Math.max(0, texW - w)
    endx = sx + w
  }
  if (endy > texH) {
    sy = Math.max(0, texH - h)
    endy = sy + h
  }
  const uvSize: Vec2 = [roundAutoDim(endx - sx), roundAutoDim(endy - sy)]
  return bedrockFaceUvToInternal(dir, [sx, sy], uvSize)
}

function decodeCubeFaces(
  facesObj: JsonObject,
  ctx: { readonly size: Vec3; readonly texSize: Vec2 }
): Readonly<Record<CubeFaceDir, CubeFaceUv>> {
  const faces: Record<CubeFaceDir, CubeFaceUv> = { ...createEmptyCubeFaces(null, false) }
  for (const dir of CUBE_FACE_DIRS) {
    const faceObj = asObject(facesObj[dir])
    if (!faceObj) continue
    const uvStart = readVec2(faceObj['uv'], [0, 0])
    const rotation = normalizeUvRotation(faceObj['uv_rotation'])
    const hasExplicitSize = Array.isArray(faceObj['uv_size'])
    const rect = hasExplicitSize
      ? bedrockFaceUvToInternal(dir, uvStart, readVec2(faceObj['uv_size'], [0, 0]))
      : computeBedrockAutoFaceUv(dir, uvStart, { ...ctx, rotation })
    faces[dir] = {
      uv: rect,
      rotation,
      textureId: 'default',
      enabled: true,
      ...(typeof faceObj['material_instance'] === 'string'
        ? { materialInstance: faceObj['material_instance'] }
        : {})
    }
  }
  return faces
}

export function decodeBedrockCube(params: {
  readonly rawCube: JsonObject
  readonly parentId: SceneNodeId
  readonly boneMirror: boolean
  readonly texSize: Vec2
  readonly counter: DecodeCounter
}): CubeNode {
  const { rawCube, parentId, boneMirror, texSize, counter } = params
  const origin = readVec3(rawCube['origin'], [0, 0, 0])
  const size = readVec3(rawCube['size'], [1, 1, 1])
  const { from, to } = bedrockOriginSizeToFromTo(origin, size)
  const pivot =
    rawCube['pivot'] !== undefined
      ? invertBedrockPivot(readVec3(rawCube['pivot']))
      : ([0, 0, 0] as const)
  const rotation =
    rawCube['rotation'] !== undefined
      ? invertBedrockRotation(readVec3(rawCube['rotation']))
      : ([0, 0, 0] as const)
  const uvVal = rawCube['uv']
  const boxUv = Array.isArray(uvVal) || uvVal === undefined
  const uvOffset: Vec2 = Array.isArray(uvVal) ? readVec2(uvVal, [0, 0]) : [0, 0]
  const facesObj = asObject(uvVal)
  return {
    kind: 'cube',
    id: nextNodeId('cube', counter),
    name: readString(rawCube['name'], 'cube'),
    parentId,
    from,
    to,
    origin: pivot,
    rotation,
    inflate: readNumber(rawCube['inflate']) ?? 0,
    stretch: [1, 1, 1],
    boxUv,
    uvOffset,
    mirrorUv: typeof rawCube['mirror'] === 'boolean' ? rawCube['mirror'] : boneMirror,
    faces: facesObj ? decodeCubeFaces(facesObj, { size, texSize }) : createEmptyCubeFaces(null),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true
  }
}

export function decodeBedrockLocators(
  rawLocators: JsonObject | null,
  parentId: SceneNodeId,
  counter: DecodeCounter
): (LocatorNode | NullObjectNode)[] {
  if (!rawLocators) return []
  const out: (LocatorNode | NullObjectNode)[] = []
  for (const [name, value] of Object.entries(rawLocators)) {
    if (Array.isArray(value) && name.startsWith('_null_')) {
      out.push({
        kind: 'null_object',
        id: nextNodeId('null', counter),
        name: name.slice(6),
        parentId,
        position: invertBedrockPivot(readVec3(value)),
        visible: true,
        locked: false,
        export: true
      })
      continue
    }
    if (Array.isArray(value)) {
      out.push({
        kind: 'locator',
        id: nextNodeId('locator', counter),
        name,
        parentId,
        position: invertBedrockPivot(readVec3(value)),
        rotation: [0, 0, 0],
        ignoreInheritedScale: false,
        visible: true,
        locked: false,
        export: true
      })
      continue
    }
    const obj = asObject(value)
    if (!obj) continue
    out.push({
      kind: 'locator',
      id: nextNodeId('locator', counter),
      name,
      parentId,
      position: invertBedrockPivot(readVec3(obj['offset'])),
      rotation: invertBedrockRotation(readVec3(obj['rotation'])),
      ignoreInheritedScale: obj['ignore_inherited_scale'] === true,
      visible: true,
      locked: false,
      export: true
    })
  }
  return out
}

export function decodeTextureMeshes(params: {
  readonly rawMeshes: unknown
  readonly bonePivotY: number
  readonly parentId: SceneNodeId
  readonly counter: DecodeCounter
}): TextureMeshNode[] {
  return readObjects(params.rawMeshes).map((raw) => {
    const pos = readVec3(raw['position'], [0, 0, 0])
    const lp = readVec3(raw['local_pivot'], [0, 0, 0])
    return {
      kind: 'texture_mesh',
      id: nextNodeId('texmesh', params.counter),
      name: readString(raw['texture'], 'texture_mesh'),
      parentId: params.parentId,
      textureId: readString(raw['texture']),
      position: [cleanZero(-pos[0]), cleanZero(-pos[1] + params.bonePivotY), cleanZero(pos[2])],
      rotation: invertBedrockRotation(readVec3(raw['rotation'], [0, 0, 0])),
      scale: readVec3(raw['scale'], [1, 1, 1]),
      localPivot: [cleanZero(lp[0]), cleanZero(lp[1]), cleanZero(-lp[2])],
      visible: true,
      locked: false,
      export: true
    }
  })
}
