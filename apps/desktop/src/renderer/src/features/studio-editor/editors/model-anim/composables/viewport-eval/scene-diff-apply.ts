/** 场景图增量修补应用：原地更新组/叶节点姿态与立方体重建，含 DQS 蒙皮冲突全量回退检测。 */
import {
  DEG_TO_RAD,
  type BoneGroupNode,
  type CubeNode,
  type ModelFormatProfile,
  type SceneDocument,
  type SceneNode,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import type { AssembledSceneGraph } from '../../rendering'
import {
  arrayEqual,
  buildIncrementalPlan,
  docStructureEqual,
  type IncrementalPatchResult,
  type NodePatchPlan
} from './scene-diff-plan'

export type { IncrementalPatchResult }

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

/** 尝试对 Three.js 场景图执行无全量销毁的增量更新；结构变化或 DQS 蒙皮冲突时回退全量重建。 */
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
    (plan.cubeRebuilds.length > 0 ||
      plan.patches.some(
        (p) =>
          p.next.kind === 'group' ||
          (p.next.kind === 'cube' && Boolean(graph.dqsController?.entryByCubeId.has(p.next.id)))
      ))
  if (displayModeActive || hasDqsConflict) return UNHANDLED_PATCH
  const groupTouched = applyNodePatches(plan, nextDoc, { profile, graph })
  const poseDirty = animationsChanged || groupTouched
  return { handled: true, animationsChanged, poseDirty, selectionNeedsSync: true }
}
