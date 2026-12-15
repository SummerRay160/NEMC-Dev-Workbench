/** 场景文档结构值比较与 Three.js 场景图增量修补：避免撤销重做及局部编辑触发全量重建。 */
import {
  CUBE_FACE_DIRS,
  type BoneGroupNode,
  type CubeNode,
  type MeshNode,
  type SceneDocument,
  type SceneNode,
  type TextureResource
} from '@workbench/mc-model-anim-engine'
import type { AssembledSceneGraph } from '../../rendering'

export interface IncrementalPatchResult {
  readonly handled: boolean
  readonly animationsChanged: boolean
  readonly poseDirty: boolean
  readonly selectionNeedsSync: boolean
}

type NodeDiffKind = 'unchanged' | 'patch_transform' | 'rebuild_cube' | 'rebuild'

export interface NodePatchPlan {
  readonly patches: readonly { readonly prev: SceneNode; readonly next: SceneNode }[]
  readonly cubeRebuilds: readonly CubeNode[]
}

type VecKey<T> = {
  [K in keyof T]-?: NonNullable<T[K]> extends readonly number[] ? K : never
}[keyof T]

export function arrayEqual<T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function keysEqual<T extends object>(a: T, b: T, keys: readonly (keyof T)[]): boolean {
  for (const k of keys) if (a[k] !== b[k]) return false
  return true
}

function vecKeysEqual<T extends object>(a: T, b: T, keys: readonly VecKey<T>[]): boolean {
  for (const k of keys) {
    const va = a[k] as readonly number[] | undefined
    const vb = b[k] as readonly number[] | undefined
    if (!arrayEqual(va, vb)) return false
  }
  return true
}

const TEX_SCALAR_KEYS =
  'id name path relativePath width height uvWidth uvHeight frameCount frameTime renderSides renderMode wrapMode layerRole isParticle dataUrl'.split(
    ' '
  ) as (keyof TextureResource)[]

function singleTextureEqual(a: TextureResource, b: TextureResource): boolean {
  if (a === b) return true
  if (!keysEqual(a, b, TEX_SCALAR_KEYS) || !arrayEqual(a.frameOrder, b.frameOrder)) return false
  return (
    a.pbrSet === b.pbrSet || JSON.stringify(a.pbrSet ?? null) === JSON.stringify(b.pbrSet ?? null)
  )
}

function texturesEqual(a: readonly TextureResource[], b: readonly TextureResource[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const ta = a[i]
    const tb = b[i]
    if (!ta || !tb || !singleTextureEqual(ta, tb)) return false
  }
  return true
}

function displaySlotsEqual(
  a: SceneDocument['displaySlots'],
  b: SceneDocument['displaySlots']
): boolean {
  if (a === b) return true
  const keysA = Object.keys(a) as (keyof SceneDocument['displaySlots'])[]
  if (keysA.length !== Object.keys(b).length) return false
  for (const k of keysA) {
    const ta = a[k]
    const tb = b[k]
    if (ta === tb) continue
    if (!ta || !tb || ta.mirror !== tb.mirror || ta.fitToFrame !== tb.fitToFrame) return false
    if (!vecKeysEqual(ta, tb, ['translation', 'rotation', 'scale'])) return false
  }
  return true
}

export function docStructureEqual(prev: SceneDocument, next: SceneDocument): boolean {
  if (prev === next) return true
  const scalarOk = keysEqual(prev, next, [
    'formatId',
    'textureWidth',
    'textureHeight',
    'ambientOcclusion',
    'frontGuiLight'
  ])
  if (!scalarOk || !arrayEqual(prev.rootNodes, next.rootNodes)) return false
  return (
    texturesEqual(prev.textures, next.textures) &&
    displaySlotsEqual(prev.displaySlots, next.displaySlots)
  )
}

function facesEqual(a: CubeNode['faces'], b: CubeNode['faces']): boolean {
  if (a === b) return true
  for (const dir of CUBE_FACE_DIRS) {
    const fa = a[dir]
    const fb = b[dir]
    if (fa === fb) continue
    const scalarsOk = keysEqual(fa, fb, [
      'rotation',
      'textureId',
      'materialInstance',
      'cullface',
      'tintIndex'
    ])
    if (!scalarsOk || (fa.enabled ?? true) !== (fb.enabled ?? true) || !arrayEqual(fa.uv, fb.uv)) {
      return false
    }
  }
  return true
}

function cubeOptEqual(a: CubeNode, b: CubeNode): boolean {
  const shadeOk = (a.shade ?? true) === (b.shade ?? true)
  const dirOk = (a.shadeDirectionOverride ?? null) === (b.shadeDirectionOverride ?? null)
  return (
    (a.colorIndex ?? 0) === (b.colorIndex ?? 0) &&
    shadeOk &&
    dirOk &&
    (a.lightEmission ?? 0) === (b.lightEmission ?? 0)
  )
}

function cubeGeometryEqual(a: CubeNode, b: CubeNode): boolean {
  if (!vecKeysEqual(a, b, ['from', 'to', 'origin', 'stretch', 'uvOffset'])) return false
  if (!keysEqual(a, b, ['inflate', 'boxUv', 'mirrorUv'])) return false
  return cubeOptEqual(a, b) && facesEqual(a.faces, b.faces)
}

function classifyCubeDiff(a: CubeNode, b: CubeNode): NodeDiffKind {
  if (!cubeGeometryEqual(a, b)) return 'rebuild_cube'
  const rotOk = arrayEqual(a.rotation, b.rotation)
  const flagsOk =
    Boolean(a.rescale) === Boolean(b.rescale) &&
    (a.visible !== false) === (b.visible !== false) &&
    Boolean(a.locked) === Boolean(b.locked)
  return rotOk && flagsOk && a.name === b.name ? 'unchanged' : 'patch_transform'
}

function classifyGroupDiff(
  a: BoneGroupNode,
  b: BoneGroupNode,
  nextDoc: SceneDocument
): NodeDiffKind {
  const staticOk =
    arrayEqual(a.children, b.children) &&
    keysEqual(a, b, ['mirrorUv', 'reset', 'material', 'colorIndex', 'export'])
  if (!staticOk) return 'rebuild'
  if ((a.inflate ?? 0) !== (b.inflate ?? 0)) {
    if (b.children.some((cid) => nextDoc.nodes[cid]?.kind === 'cube')) return 'rebuild'
  }
  const same =
    vecKeysEqual(a, b, ['origin', 'rotation']) &&
    keysEqual(a, b, ['name', 'visible', 'locked']) &&
    (a.bedrockBinding ?? null) === (b.bedrockBinding ?? null)
  return same ? 'unchanged' : 'patch_transform'
}

function classifyTexOrBboxDiff(a: SceneNode, b: SceneNode): NodeDiffKind {
  if (a.kind === 'texture_mesh' && b.kind === 'texture_mesh') {
    const sameStatic = a.textureId === b.textureId && vecKeysEqual(a, b, ['localPivot', 'scale'])
    if (!sameStatic) return 'rebuild'
    return JSON.stringify(a) === JSON.stringify(b) ? 'unchanged' : 'patch_transform'
  }
  if (a.kind === 'bounding_box' && b.kind === 'bounding_box') {
    if (!vecKeysEqual(a, b, ['from', 'to']) || a.colorIndex !== b.colorIndex) return 'rebuild'
    return JSON.stringify(a) === JSON.stringify(b) ? 'unchanged' : 'patch_transform'
  }
  return 'rebuild'
}

function classifyHelperDiff(a: SceneNode, b: SceneNode): NodeDiffKind {
  if (a.kind === 'locator' || a.kind === 'null_object') {
    return JSON.stringify(a) === JSON.stringify(b) ? 'unchanged' : 'patch_transform'
  }
  return classifyTexOrBboxDiff(a, b)
}

function meshStaticEqual(a: MeshNode, b: MeshNode): boolean {
  if ((a.colorIndex ?? 0) !== (b.colorIndex ?? 0)) return false
  if (a.vertices !== b.vertices && JSON.stringify(a.vertices) !== JSON.stringify(b.vertices))
    return false
  if (a.faces !== b.faces && JSON.stringify(a.faces) !== JSON.stringify(b.faces)) return false
  return (
    a.skinWeights === b.skinWeights ||
    JSON.stringify(a.skinWeights ?? null) === JSON.stringify(b.skinWeights ?? null)
  )
}

function meshEqualKind(a: MeshNode, b: MeshNode): NodeDiffKind {
  if (!meshStaticEqual(a, b)) return 'rebuild'
  const visOk = (a.visible ?? true) === (b.visible ?? true)
  const lockOk = (a.locked ?? false) === (b.locked ?? false)
  const same = vecKeysEqual(a, b, ['origin', 'rotation']) && a.name === b.name && visOk && lockOk
  return same ? 'unchanged' : 'patch_transform'
}

function classifyNodeDiff(a: SceneNode, b: SceneNode, nextDoc: SceneDocument): NodeDiffKind {
  if (a === b) return 'unchanged'
  if (a.kind !== b.kind || a.parentId !== b.parentId || a.id !== b.id) return 'rebuild'
  if (a.kind === 'cube' && b.kind === 'cube') return classifyCubeDiff(a, b)
  if (a.kind === 'group' && b.kind === 'group') return classifyGroupDiff(a, b, nextDoc)
  if (a.kind === 'mesh' && b.kind === 'mesh') return meshEqualKind(a, b)
  return classifyHelperDiff(a, b)
}

export function buildIncrementalPlan(
  prevDoc: SceneDocument,
  nextDoc: SceneDocument,
  graph: AssembledSceneGraph
): NodePatchPlan | null {
  const prevCount = Object.keys(prevDoc.nodes).length
  let nextCount = 0
  const patches: { readonly prev: SceneNode; readonly next: SceneNode }[] = []
  const cubeRebuilds: CubeNode[] = []
  for (const id of Object.keys(nextDoc.nodes)) {
    nextCount++
    const nextNode = nextDoc.nodes[id]
    const prevNode = prevDoc.nodes[id]
    if (!prevNode || !nextNode) return null
    const kind = classifyNodeDiff(prevNode, nextNode, nextDoc)
    if (kind === 'rebuild') return null
    if (kind === 'unchanged') continue
    if (!graph.nodeObjects.has(id)) return null
    if (kind === 'rebuild_cube' && nextNode.kind === 'cube') cubeRebuilds.push(nextNode)
    else patches.push({ prev: prevNode, next: nextNode })
  }
  return nextCount === prevCount ? { patches, cubeRebuilds } : null
}
