/** 场景文档结构值比较与 Three.js 场景图增量修补：避免撤销重做及局部编辑触发全量重建。 */
import {
  CUBE_FACE_DIRS,
  DEG_TO_RAD,
  type BoneGroupNode,
  type CubeNode,
  type MeshNode,
  type ModelFormatProfile,
  type SceneDocument,
  type SceneNode,
  type TextureResource,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import type { AssembledSceneGraph } from '../rendering'

export interface IncrementalPatchResult {
  readonly handled: boolean
  readonly animationsChanged: boolean
  readonly poseDirty: boolean
  readonly selectionNeedsSync: boolean
}

type NodeDiffKind = 'unchanged' | 'patch_transform' | 'rebuild_cube' | 'rebuild'

interface NodePatchPlan {
  readonly patches: readonly { readonly prev: SceneNode; readonly next: SceneNode }[]
  readonly cubeRebuilds: readonly CubeNode[]
}

type VecKey<T> = {
  [K in keyof T]-?: NonNullable<T[K]> extends readonly number[] ? K : never
}[keyof T]

function arrayEqual<T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean {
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

function docStructureEqual(prev: SceneDocument, next: SceneDocument): boolean {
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

function buildIncrementalPlan(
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

function resolveParentContext(
  doc: SceneDocument,
  node: SceneNode
): { readonly parentOrigin: Vec3; readonly groupInflate: number } {
  const parent = node.parentId ? doc.nodes[node.parentId] : undefined
  if (!parent) return { parentOrigin: [0, 0, 0], groupInflate: 0 }
  if (parent.kind === 'group')
    return { parentOrigin: parent.origin, groupInflate: parent.inflate ?? 0 }
  if (parent.kind === 'mesh' || parent.kind === 'armature')
    return { parentOrigin: parent.origin, groupInflate: 0 }
  return { parentOrigin: [0, 0, 0], groupInflate: 0 }
}

function nodeLocalOrigin(node: SceneNode): Vec3 | null {
  if ('origin' in node) return node.origin
  if ('position' in node) return node.position
  if (node.kind === 'bounding_box') {
    return [
      (node.from[0] + node.to[0]) * 0.5,
      (node.from[1] + node.to[1]) * 0.5,
      (node.from[2] + node.to[2]) * 0.5
    ]
  }
  return null
}

function setRelativePosition(obj: THREE.Object3D, pos: Vec3, parentOrigin: Vec3): void {
  obj.position.set(pos[0] - parentOrigin[0], pos[1] - parentOrigin[1], pos[2] - parentOrigin[2])
}

function setEuler(obj: THREE.Object3D, rot: Vec3, order: 'ZYX' | 'XYZ'): void {
  obj.rotation.set(rot[0] * DEG_TO_RAD, rot[1] * DEG_TO_RAD, rot[2] * DEG_TO_RAD, order)
}

function patchGroupInPlace(
  graph: AssembledSceneGraph,
  doc: SceneDocument,
  ctx: {
    readonly prev: BoneGroupNode
    readonly next: BoneGroupNode
    readonly parentOrigin: Vec3
    readonly eulerOrder: 'ZYX' | 'XYZ'
  }
): void {
  const { prev, next, parentOrigin, eulerOrder } = ctx
  const obj = graph.nodeObjects.get(next.id)
  if (!obj) return
  obj.name = next.name
  obj.visible = next.visible
  obj.userData.locked = next.locked
  obj.userData.bedrockBinding = next.bedrockBinding ?? null
  setRelativePosition(obj, next.origin, parentOrigin)
  setEuler(obj, next.rotation, eulerOrder)
  obj.userData.fixPosition = obj.position.clone()
  obj.userData.fixRotation = obj.rotation.clone()
  if (arrayEqual(prev.origin, next.origin)) return
  for (const cid of next.children) {
    const child = doc.nodes[cid]
    const childObj = graph.nodeObjects.get(cid)
    const anchor = child ? nodeLocalOrigin(child) : null
    if (!child || !childObj || !anchor) continue
    setRelativePosition(childObj, anchor, next.origin)
    if (child.kind === 'group' || child.kind === 'locator') {
      childObj.userData.fixPosition = childObj.position.clone()
    }
  }
}

function cubeRescaleVec(node: CubeNode, rotateCubes?: boolean): Vec3 {
  if (!rotateCubes || node.rescale !== true) return [1, 1, 1]
  const f = (deg: number): number => {
    const a = Math.abs(deg)
    return 1 / Math.cos((a > 45 ? 90 - a : a) * DEG_TO_RAD)
  }
  const [rx, ry, rz] = [f(node.rotation[0]), f(node.rotation[1]), f(node.rotation[2])]
  return [ry * rz, rx * rz, rx * ry]
}

function applyLeafKindProps(
  obj: THREE.Object3D,
  next: SceneNode,
  profile: ModelFormatProfile
): void {
  if (next.kind === 'cube') {
    obj.userData.locked = next.locked ?? false
    const res = cubeRescaleVec(next, profile.rotateCubes)
    obj.scale.set(res[0], res[1], res[2])
  } else if (next.kind === 'locator') {
    obj.userData.ignoreInheritedScale = next.ignoreInheritedScale
    obj.userData.fixPosition = obj.position.clone()
  } else if (next.kind === 'null_object') {
    obj.userData.ikTarget = next.ikTarget ?? null
    obj.userData.ikSource = next.ikSource ?? null
    obj.userData.lockToModel = next.lockToModel ?? false
  } else if (next.kind === 'mesh') {
    obj.userData.locked = next.locked ?? false
  }
}

function patchLeafInPlace(
  obj: THREE.Object3D,
  next: SceneNode,
  ctx: { readonly parentOrigin: Vec3; readonly profile: ModelFormatProfile }
): void {
  obj.name = next.name
  obj.visible = next.visible ?? true
  const anchor = nodeLocalOrigin(next)
  const shouldMove = next.kind !== 'cube' && next.kind !== 'bounding_box'
  if (shouldMove && anchor) setRelativePosition(obj, anchor, ctx.parentOrigin)
  if ('rotation' in next) setEuler(obj, next.rotation, ctx.profile.eulerOrder)
  applyLeafKindProps(obj, next, ctx.profile)
}

const UNHANDLED_PATCH: IncrementalPatchResult = {
  handled: false,
  animationsChanged: false,
  poseDirty: false,
  selectionNeedsSync: false
}

function applyNodePatches(
  plan: NodePatchPlan,
  nextDoc: SceneDocument,
  ctx: { readonly profile: ModelFormatProfile; readonly graph: AssembledSceneGraph }
): boolean {
  let groupTouched = false
  for (const { prev, next } of plan.patches) {
    const obj = ctx.graph.nodeObjects.get(next.id)
    if (!obj) continue
    const { parentOrigin } = resolveParentContext(nextDoc, next)
    if (prev.kind === 'group' && next.kind === 'group') {
      const eulerOrder = ctx.profile.eulerOrder
      patchGroupInPlace(ctx.graph, nextDoc, { prev, next, parentOrigin, eulerOrder })
      groupTouched = true
    } else patchLeafInPlace(obj, next, { parentOrigin, profile: ctx.profile })
  }
  ctx.graph.syncDocReference(nextDoc)
  for (const cube of plan.cubeRebuilds)
    ctx.graph.rebuildCubeNode(cube, resolveParentContext(nextDoc, cube))
  return groupTouched
}

/** 尝试对 Three.js 场景图执行无全量销毁的增量更新；结构变化时返回 handled=false 回退全量重建。 */
export function tryIncrementalScenePatch(opts: {
  readonly prevDoc: SceneDocument
  readonly nextDoc: SceneDocument
  readonly profile: ModelFormatProfile
  readonly graph: AssembledSceneGraph
  readonly fpGraph?: AssembledSceneGraph | null
  readonly displayModeActive: boolean
}): IncrementalPatchResult {
  const { prevDoc, nextDoc, profile, graph, fpGraph, displayModeActive } = opts
  if (!docStructureEqual(prevDoc, nextDoc)) return UNHANDLED_PATCH
  const plan = buildIncrementalPlan(prevDoc, nextDoc, graph)
  if (!plan) return UNHANDLED_PATCH
  const animationsChanged =
    prevDoc.animations !== nextDoc.animations || prevDoc.controllers !== nextDoc.controllers
  if (plan.patches.length === 0 && plan.cubeRebuilds.length === 0) {
    graph.syncDocReference(nextDoc)
    fpGraph?.syncDocReference(nextDoc)
    return {
      handled: true,
      animationsChanged,
      poseDirty: animationsChanged,
      selectionNeedsSync: false
    }
  }
  const hasDqsConflict =
    graph.dqsController &&
    (plan.cubeRebuilds.length > 0 || plan.patches.some((p) => p.next.kind === 'group'))
  if (displayModeActive || hasDqsConflict) return UNHANDLED_PATCH
  const groupTouched = applyNodePatches(plan, nextDoc, { profile, graph })
  const poseDirty = animationsChanged || groupTouched
  return { handled: true, animationsChanged, poseDirty, selectionNeedsSync: true }
}
