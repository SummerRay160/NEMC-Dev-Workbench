/** Java Modded Entity（1.17+ LayerDefinition 与 1.19+ AnimationDefinition）编解码器。 */
import {
  asObject,
  format,
  parseJsonc,
  readNumber,
  readObjects,
  readString,
  type JsonObject
} from '@workbench/shared/jsonc'
import {
  createEmptyCubeFaces,
  type AnimationClip,
  type BoneGroupNode,
  type BoneTrack,
  type CubeNode,
  type Keyframe,
  type SceneDiagnostic,
  type SceneDocument,
  type SceneNode,
  type SceneNodeId,
  type Vec3
} from '../ir'
import { cleanZero, fromToToBedrockOriginSize, readVec2, readVec3 } from './helpers'
import type { CodecDecodeResult, CodecEncodeOptions, CodecEncodeResult } from './types'

export interface JavaModdedEntityPayload {
  readonly format: 'java_modded_entity'
  readonly className: string
  readonly textureWidth: number
  readonly textureHeight: number
  readonly parts: readonly {
    readonly name: string
    readonly parent: string | null
    readonly pose: {
      readonly x: number
      readonly y: number
      readonly z: number
      readonly rx: number
      readonly ry: number
      readonly rz: number
    }
    readonly cubes: readonly {
      readonly texOffX: number
      readonly texOffY: number
      readonly origin: Vec3
      readonly dimensions: Vec3
      readonly mirror: boolean
      readonly inflate: number
    }[]
  }[]
  readonly animations: readonly {
    readonly name: string
    readonly lengthInSeconds: number
    readonly looping: boolean
    readonly boneAnimations: readonly {
      readonly boneName: string
      readonly target: 'position' | 'rotation' | 'scale'
      readonly keyframes: readonly {
        readonly timestamp: number
        readonly target: Vec3
        readonly interpolation: 'linear' | 'catmullrom'
      }[]
    }[]
  }[]
}

function decodePartCubes(
  rawCubes: unknown,
  partMeta: { readonly partId: SceneNodeId; readonly partName: string; readonly boneOrigin: Vec3 },
  state: { readonly nodes: Record<SceneNodeId, SceneNode>; readonly children: SceneNodeId[] }
): void {
  readObjects(rawCubes).forEach((c, cIdx) => {
    const origin = readVec3(c['origin'], [0, 0, 0])
    const dims = readVec3(c['dimensions'], [1, 1, 1])
    const from: Vec3 = [
      cleanZero(-(partMeta.boneOrigin[0] + origin[0] + dims[0])),
      cleanZero(partMeta.boneOrigin[1] - origin[1] - dims[1]),
      cleanZero(partMeta.boneOrigin[2] + origin[2])
    ]
    const cubeId = `${partMeta.partId}:cube:${cIdx}`
    const cube: CubeNode = {
      kind: 'cube',
      id: cubeId,
      name: `${partMeta.partName}_cube_${cIdx}`,
      parentId: partMeta.partId,
      from,
      to: [from[0] + dims[0], from[1] + dims[1], from[2] + dims[2]],
      origin: partMeta.boneOrigin,
      rotation: [0, 0, 0],
      inflate: readNumber(c['inflate']) ?? 0,
      stretch: [1, 1, 1],
      boxUv: true,
      uvOffset: readVec2([c['texOffX'], c['texOffY']], [0, 0]),
      mirrorUv: c['mirror'] === true,
      faces: createEmptyCubeFaces(null),
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true
    }
    state.nodes[cubeId] = cube
    state.children.push(cubeId)
  })
}

const radToDegNum = (rad: unknown): number => (readNumber(rad) ?? 0) * (180 / Math.PI)

function decodePartEntry(
  p: JsonObject,
  idx: number,
  state: {
    readonly partMap: Map<string, SceneNodeId>
    readonly childLists: Map<SceneNodeId, SceneNodeId[]>
    readonly nodes: Record<SceneNodeId, SceneNode>
    readonly rootNodes: SceneNodeId[]
  }
): void {
  const name = readString(p['name'], `part_${idx}`)
  const id = state.partMap.get(name) ?? `part:${name}`
  const parentName = readString(p['parent'])
  const parentId = parentName ? (state.partMap.get(parentName) ?? null) : null
  if (parentId) state.childLists.get(parentId)?.push(id)
  else state.rootNodes.push(id)
  const pose = asObject(p['pose']) ?? {}
  const boneOrigin: Vec3 = [
    readNumber(pose['x']) ?? 0,
    24 - (readNumber(pose['y']) ?? 0),
    readNumber(pose['z']) ?? 0
  ]
  const boneRot: Vec3 = [
    cleanZero(-radToDegNum(pose['rx'])),
    cleanZero(-radToDegNum(pose['ry'])),
    cleanZero(radToDegNum(pose['rz']))
  ]
  const children = state.childLists.get(id) ?? []
  decodePartCubes(
    p['cubes'],
    { partId: id, partName: name, boneOrigin },
    { nodes: state.nodes, children }
  )
  state.nodes[id] = {
    kind: 'group',
    id,
    name,
    parentId,
    origin: boneOrigin,
    rotation: boneRot,
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    children
  }
}

function decodeJavaEntityAnimations(raw: unknown): AnimationClip[] {
  return readObjects(raw).map((a, aIdx) => {
    const tracks: BoneTrack[] = readObjects(a['boneAnimations']).map((ba) => {
      const target = (readString(ba['target'], 'rotation') as BoneTrack['channel']) ?? 'rotation'
      const keyframes: Keyframe[] = readObjects(ba['keyframes']).map((kf, kIdx) => ({
        id: `jkf-${aIdx}-${kIdx}`,
        time: readNumber(kf['timestamp']) ?? 0,
        interpolation: kf['interpolation'] === 'catmullrom' ? 'catmullrom' : 'linear',
        uniform: false,
        dataPoints: [{ pre: readVec3(kf['target'], [0, 0, 0]) }]
      }))
      return { boneName: readString(ba['boneName']), channel: target, keyframes }
    })
    return {
      id: `janim-${aIdx}`,
      name: readString(a['name'], `anim_${aIdx}`),
      loop: a['looping'] === true ? 'loop' : 'once',
      override: false,
      length: readNumber(a['lengthInSeconds']) ?? 0,
      snapping: 24,
      tracks,
      effects: []
    }
  })
}

function emptyJavaEntityDoc(): SceneDocument {
  return {
    id: 'java-entity-invalid',
    formatId: 'java_modded_entity',
    name: 'invalid',
    modelIdentifier: '',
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

/** 解析 Java Modded Entity 结构化 JSON 定义（LayerDefinition + AnimationDefinition）。 */
export function decodeJavaModdedEntity(text: string): CodecDecodeResult {
  const diagnostics: SceneDiagnostic[] = []
  const root = asObject(parseJsonc(text))
  if (!root) {
    diagnostics.push({
      severity: 'error',
      code: 'java_entity_invalid_json',
      message: '无法解析实体定义 JSON'
    })
    return { document: emptyJavaEntityDoc(), diagnostics }
  }
  const className = readString(root['className'], 'CustomEntityModel')
  const nodes: Record<SceneNodeId, SceneNode> = {}
  const rootNodes: SceneNodeId[] = []
  const partMap = new Map<string, SceneNodeId>()
  const childLists = new Map<SceneNodeId, SceneNodeId[]>()
  const parts = readObjects(root['parts'])
  parts.forEach((p, idx) => {
    const pName = readString(p['name'], `part_${idx}`)
    const id = `part:${pName}`
    partMap.set(pName, id)
    childLists.set(id, [])
  })
  parts.forEach((p, idx) => decodePartEntry(p, idx, { partMap, childLists, nodes, rootNodes }))
  return {
    document: {
      id: className,
      formatId: 'java_modded_entity',
      name: className,
      modelIdentifier: className,
      textureWidth: readNumber(root['textureWidth']) ?? 64,
      textureHeight: readNumber(root['textureHeight']) ?? 64,
      visibleBox: [1, 1, 1],
      visibleBoxOffset: [0, 0, 0],
      ambientOcclusion: true,
      frontGuiLight: false,
      rootNodes,
      nodes,
      textures: [],
      displaySlots: {},
      animations: decodeJavaEntityAnimations(root['animations']),
      controllers: []
    },
    diagnostics
  }
}

function encodeEntityPart(
  doc: SceneDocument,
  group: BoneGroupNode
): JavaModdedEntityPayload['parts'][number] {
  const parent = group.parentId ? (doc.nodes[group.parentId]?.name ?? null) : null
  const cubes = group.children
    .map((cid) => doc.nodes[cid])
    .filter((c): c is CubeNode => Boolean(c && c.kind === 'cube'))
    .map((cube) => {
      const { size } = fromToToBedrockOriginSize(cube.from, cube.to)
      return {
        texOffX: cube.uvOffset[0],
        texOffY: cube.uvOffset[1],
        origin: [
          cleanZero(-group.origin[0] - cube.to[0]),
          cleanZero(group.origin[1] - cube.to[1]),
          cleanZero(cube.from[2] - group.origin[2])
        ] as Vec3,
        dimensions: size,
        mirror: cube.mirrorUv,
        inflate: cube.inflate
      }
    })
  return {
    name: group.name,
    parent,
    pose: {
      x: cleanZero(group.origin[0]),
      y: cleanZero(24 - group.origin[1]),
      z: cleanZero(group.origin[2]),
      rx: cleanZero(-(group.rotation[0] * Math.PI) / 180),
      ry: cleanZero(-(group.rotation[1] * Math.PI) / 180),
      rz: cleanZero((group.rotation[2] * Math.PI) / 180)
    },
    cubes
  }
}

/** 导出场景为 Java LayerDefinition + AnimationDefinition 结构化 JSON。 */
export function encodeJavaModdedEntity(
  doc: SceneDocument,
  _options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const parts = Object.values(doc.nodes)
    .filter((n): n is BoneGroupNode => n.kind === 'group')
    .map((group) => encodeEntityPart(doc, group))
  const payload: JavaModdedEntityPayload = {
    format: 'java_modded_entity',
    className: doc.modelIdentifier || doc.name || 'CustomEntityModel',
    textureWidth: doc.textureWidth,
    textureHeight: doc.textureHeight,
    parts,
    animations: doc.animations.map((a) => ({
      name: a.name,
      lengthInSeconds: a.length,
      looping: a.loop === 'loop',
      boneAnimations: a.tracks.map((tr) => ({
        boneName: tr.boneName,
        target: tr.channel,
        keyframes: tr.keyframes.map((kf) => {
          const dp = kf.dataPoints[0]?.pre ?? [0, 0, 0]
          return {
            timestamp: kf.time,
            target: [Number(dp[0]) || 0, Number(dp[1]) || 0, Number(dp[2]) || 0],
            interpolation: kf.interpolation === 'catmullrom' ? 'catmullrom' : 'linear'
          }
        })
      }))
    }))
  }
  return { text: `${format(payload, '')}\n`, diagnostics: [] }
}
