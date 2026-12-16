/** 将定制 TransformGizmo 拖拽增量映射至场景节点或动画关键帧，并支持 60fps 瞬态预览。 */
import {
  DEG_TO_RAD,
  transferCubeOrigin,
  type BoneGroupNode,
  type BoundingBoxNode,
  type CubeNode,
  type SceneDocument,
  type SceneNode,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { computeCubeResize, type GizmoAxis, type TransformDragResult } from '../../gizmo'
import type { AssembledSceneGraph, RenderProfileHints } from '../../rendering'

export {
  applyAnimationGizmoKeyframe,
  applyAnimationPreviewToGraph,
  resolveTargetBoneForAnimation
} from './gizmo-anim-apply'

export type GizmoDragPayload = TransformDragResult & {
  readonly handleSign?: 1 | -1
}

function round4(n: number): number {
  return Number(n.toFixed(4))
}

function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [round4(a[0] + b[0]), round4(a[1] + b[1]), round4(a[2] + b[2])]
}

function dominantAxis(axis: GizmoAxis): 0 | 1 | 2 {
  if (axis.includes('x')) return 0
  if (axis.includes('y')) return 1
  return 2
}

function applyStretchVec(cur: Vec3, d: Vec3, minVal = 0.05): Vec3 {
  return [
    Math.max(minVal, round4(cur[0] * (1 + d[0] * 0.1))),
    Math.max(minVal, round4(cur[1] * (1 + d[1] * 0.1))),
    Math.max(minVal, round4(cur[2] * (1 + d[2] * 0.1)))
  ]
}

function applyCubeDrag(cube: CubeNode, drag: GizmoDragPayload, symmetric: boolean): CubeNode {
  const d = drag.deltaVector
  if (drag.mode === 'move') {
    return {
      ...cube,
      from: addVec3(cube.from, d),
      to: addVec3(cube.to, d),
      origin: addVec3(cube.origin, d)
    }
  }
  if (drag.mode === 'resize') {
    const axisIndex = dominantAxis(drag.axis)
    const sign: 1 | -1 = drag.handleSign ?? 1
    const resized = computeCubeResize(
      { from: cube.from, to: cube.to },
      { axisIndex, sign, delta: d[axisIndex], symmetric }
    )
    return { ...cube, from: resized.from, to: resized.to }
  }
  if (drag.mode === 'rotate') {
    return { ...cube, rotation: addVec3(cube.rotation, d) }
  }
  if (drag.mode === 'pivot') {
    const nextOrigin = addVec3(cube.origin, d)
    const transferred = transferCubeOrigin(
      { from: cube.from, to: cube.to, origin: cube.origin, rotation: cube.rotation },
      nextOrigin
    )
    return { ...cube, origin: transferred.origin, from: transferred.from, to: transferred.to }
  }
  if (drag.mode === 'stretch') {
    return { ...cube, stretch: applyStretchVec(cube.stretch, d) }
  }
  return cube
}

function applyGroupDrag(node: BoneGroupNode, drag: GizmoDragPayload): BoneGroupNode {
  const d = drag.deltaVector
  if (drag.mode === 'rotate') return { ...node, rotation: addVec3(node.rotation, d) }
  if (drag.mode === 'move' || drag.mode === 'pivot') {
    return { ...node, origin: addVec3(node.origin, d) }
  }
  return node
}

function applyBboxDrag(
  node: BoundingBoxNode,
  drag: GizmoDragPayload,
  symmetric: boolean
): BoundingBoxNode {
  const d = drag.deltaVector
  if (drag.mode === 'resize') {
    const axisIndex = dominantAxis(drag.axis)
    const sign: 1 | -1 = drag.handleSign ?? 1
    const resized = computeCubeResize(
      { from: node.from, to: node.to },
      { axisIndex, sign, delta: d[axisIndex], symmetric }
    )
    return { ...node, from: resized.from, to: resized.to }
  }
  if (drag.mode === 'move') {
    return { ...node, from: addVec3(node.from, d), to: addVec3(node.to, d) }
  }
  return node
}

function applyTexMeshDrag(
  node: Extract<SceneNode, { readonly kind: 'texture_mesh' }>,
  drag: GizmoDragPayload
): SceneNode {
  const d = drag.deltaVector
  if (drag.mode === 'rotate') return { ...node, rotation: addVec3(node.rotation, d) }
  if (drag.mode === 'scale' || drag.mode === 'stretch') {
    return { ...node, scale: applyStretchVec(node.scale, d, 0.01) }
  }
  return drag.mode === 'move' || drag.mode === 'pivot'
    ? { ...node, position: addVec3(node.position, d) }
    : node
}

function applyHelperDrag(node: SceneNode, drag: GizmoDragPayload): SceneNode {
  if (node.kind === 'texture_mesh') return applyTexMeshDrag(node, drag)
  const d = drag.deltaVector
  const isTranslate = drag.mode === 'move' || drag.mode === 'pivot'
  if (node.kind === 'locator') {
    if (drag.mode === 'rotate') return { ...node, rotation: addVec3(node.rotation, d) }
    return isTranslate ? { ...node, position: addVec3(node.position, d) } : node
  }
  if (node.kind === 'null_object') {
    return isTranslate ? { ...node, position: addVec3(node.position, d) } : node
  }
  if (node.kind === 'mesh') {
    if (drag.mode === 'rotate') return { ...node, rotation: addVec3(node.rotation, d) }
    if (isTranslate) return { ...node, origin: addVec3(node.origin, d) }
  }
  return node
}

function applyNodeDrag(node: SceneNode, drag: GizmoDragPayload, symmetric: boolean): SceneNode {
  if (node.kind === 'cube') return applyCubeDrag(node, drag, symmetric)
  if (node.kind === 'group') return applyGroupDrag(node, drag)
  if (node.kind === 'bounding_box') return applyBboxDrag(node, drag, symmetric)
  return applyHelperDrag(node, drag)
}

export function applyGizmoDragToDocument(
  doc: SceneDocument,
  selectedIds: readonly string[],
  opts: { readonly drag: GizmoDragPayload; readonly symmetric?: boolean }
): SceneDocument {
  if (selectedIds.length === 0) return doc
  const nextNodes = { ...doc.nodes }
  let changed = false
  for (const id of selectedIds) {
    const cur = nextNodes[id]
    if (!cur || cur.locked) continue
    const updated = applyNodeDrag(cur, opts.drag, opts.symmetric ?? false)
    if (updated !== cur) {
      nextNodes[id] = updated
      changed = true
    }
  }
  return changed ? { ...doc, nodes: nextNodes } : doc
}

function parentOriginOf(doc: SceneDocument, node: SceneNode): Vec3 {
  if (!node.parentId) return [0, 0, 0]
  const parent = doc.nodes[node.parentId]
  if (!parent) return [0, 0, 0]
  if (parent.kind === 'group' || parent.kind === 'mesh' || parent.kind === 'armature') {
    return parent.origin
  }
  return [0, 0, 0]
}

function nodeLocalAnchor(node: SceneNode): Vec3 | null {
  if (
    node.kind === 'cube' ||
    node.kind === 'group' ||
    node.kind === 'mesh' ||
    node.kind === 'armature'
  ) {
    return node.origin
  }
  if (node.kind === 'locator' || node.kind === 'null_object' || node.kind === 'texture_mesh') {
    return node.position
  }
  return null
}

function getRescalingFactor(angleDeg: number): number {
  let angle = Math.abs(angleDeg)
  if (angle > 45) angle = 90 - angle
  return 1 / Math.cos(angle * DEG_TO_RAD)
}

function cubeRescaleVec(node: CubeNode, profile?: RenderProfileHints | null): Vec3 {
  const allowRescale = profile ? profile.rotateCubes : true
  if (!allowRescale || node.rescale !== true) return [1, 1, 1]
  const rx = getRescalingFactor(node.rotation[0])
  const ry = getRescalingFactor(node.rotation[1])
  const rz = getRescalingFactor(node.rotation[2])
  return [ry * rz, rx * rz, rx * ry]
}

function syncCubeResizePreview(ctx: {
  readonly obj: THREE.Object3D
  readonly base: CubeNode
  readonly next: CubeNode
  readonly profile?: RenderProfileHints | null
}): void {
  const { obj, base, next, profile } = ctx
  const bSize: Vec3 = [
    Math.max(0.001, base.to[0] - base.from[0]),
    Math.max(0.001, base.to[1] - base.from[1]),
    Math.max(0.001, base.to[2] - base.from[2])
  ]
  const nSize: Vec3 = [
    Math.max(0.001, next.to[0] - next.from[0]),
    Math.max(0.001, next.to[1] - next.from[1]),
    Math.max(0.001, next.to[2] - next.from[2])
  ]
  const sx = (nSize[0] / bSize[0]) * (next.stretch[0] / Math.max(0.01, base.stretch[0]))
  const sy = (nSize[1] / bSize[1]) * (next.stretch[1] / Math.max(0.01, base.stretch[1]))
  const sz = (nSize[2] / bSize[2]) * (next.stretch[2] / Math.max(0.01, base.stretch[2]))
  const res = cubeRescaleVec(next, profile)
  obj.scale.set(sx * res[0], sy * res[1], sz * res[2])
  const bCenter: Vec3 = [
    (base.from[0] + base.to[0]) * 0.5 - base.origin[0],
    (base.from[1] + base.to[1]) * 0.5 - base.origin[1],
    (base.from[2] + base.to[2]) * 0.5 - base.origin[2]
  ]
  const nCenter: Vec3 = [
    (next.from[0] + next.to[0]) * 0.5 - next.origin[0],
    (next.from[1] + next.to[1]) * 0.5 - next.origin[1],
    (next.from[2] + next.to[2]) * 0.5 - next.origin[2]
  ]
  const localDelta = new THREE.Vector3(
    (nCenter[0] - bCenter[0] * sx) * res[0],
    (nCenter[1] - bCenter[1] * sy) * res[1],
    (nCenter[2] - bCenter[2] * sz) * res[2]
  ).applyQuaternion(obj.quaternion)
  obj.position.add(localDelta)
}

function applySinglePreviewNode(ctx: {
  readonly baseDoc: SceneDocument
  readonly base: SceneNode
  readonly next: SceneNode
  readonly obj: THREE.Object3D
  readonly order: THREE.EulerOrder
  readonly profile?: RenderProfileHints | null
}): void {
  const { baseDoc, base, next, obj, order, profile } = ctx
  const pOrigin = parentOriginOf(baseDoc, next)
  const anchor = nodeLocalAnchor(next)
  if (anchor) {
    obj.position.set(anchor[0] - pOrigin[0], anchor[1] - pOrigin[1], anchor[2] - pOrigin[2])
  }
  if ('rotation' in next) {
    obj.rotation.set(
      next.rotation[0] * DEG_TO_RAD,
      next.rotation[1] * DEG_TO_RAD,
      next.rotation[2] * DEG_TO_RAD,
      order
    )
  }
  if (base.kind === 'cube' && next.kind === 'cube') {
    syncCubeResizePreview({ obj, base, next, profile })
  } else if (base.kind === 'texture_mesh' && next.kind === 'texture_mesh') {
    obj.scale.set(
      next.scale[0] / Math.max(0.01, base.scale[0]),
      next.scale[1] / Math.max(0.01, base.scale[1]),
      next.scale[2] / Math.max(0.01, base.scale[2])
    )
  }
}

/** 将预览节点变换直接同步到 Three.js 场景对象，实现 60fps 无提交拖拽预览。 */
export function applyPreviewNodesToGraph(ctx: {
  readonly graph: AssembledSceneGraph
  readonly baseDoc: SceneDocument
  readonly previewNodes: Readonly<Record<string, SceneNode>>
  readonly ids: readonly string[]
  readonly profile?: RenderProfileHints | null
}): void {
  const order = ctx.profile?.eulerOrder ?? ctx.graph.root.rotation.order
  for (const id of ctx.ids) {
    const base = ctx.baseDoc.nodes[id]
    const next = ctx.previewNodes[id]
    const obj = ctx.graph.nodeObjects.get(id)
    if (!base || !next || !obj) continue
    applySinglePreviewNode({ baseDoc: ctx.baseDoc, base, next, obj, order, profile: ctx.profile })
  }
}

/** 恢复预览前节点在 Three.js 场景图中的基准变换。 */
export function restoreNodesInGraph(
  graph: AssembledSceneGraph,
  baseDoc: SceneDocument,
  target:
    | readonly string[]
    | { readonly ids: readonly string[]; readonly profile?: RenderProfileHints | null }
): void {
  const ids = 'ids' in target ? target.ids : target
  const profile = 'ids' in target ? target.profile : undefined
  const order = profile?.eulerOrder ?? graph.root.rotation.order
  for (const id of ids) {
    const base = baseDoc.nodes[id]
    const obj = graph.nodeObjects.get(id)
    if (!base || !obj) continue
    const pOrigin = parentOriginOf(baseDoc, base)
    const anchor = nodeLocalAnchor(base)
    if (anchor) {
      obj.position.set(anchor[0] - pOrigin[0], anchor[1] - pOrigin[1], anchor[2] - pOrigin[2])
    }
    if ('rotation' in base) {
      obj.rotation.set(
        base.rotation[0] * DEG_TO_RAD,
        base.rotation[1] * DEG_TO_RAD,
        base.rotation[2] * DEG_TO_RAD,
        order
      )
    }
    const res = base.kind === 'cube' ? cubeRescaleVec(base, profile) : ([1, 1, 1] as const)
    obj.scale.set(res[0], res[1], res[2])
  }
}
