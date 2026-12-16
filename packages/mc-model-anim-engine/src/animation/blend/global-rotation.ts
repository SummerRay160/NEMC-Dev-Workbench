/** 全局空间旋转（rotationGlobal）拓扑层级求值与父链 Bind-Pose 逆补偿。 */
import type { BoneGroupNode, EulerOrder, SceneDocument, Vec4 } from '../../ir'
import { eulerFromQuat, quatFromEuler, quatIdentity, quatMultiply, quatNormalize } from '../../math'

interface BoneHierarchyEntry {
  readonly node: BoneGroupNode
  readonly nameLower: string
  readonly parentLower: string | null
  readonly depth: number
}

export interface DocBoneHierarchy {
  readonly byNameLower: ReadonlyMap<string, BoneHierarchyEntry>
}

const HIERARCHY_CACHE = new WeakMap<SceneDocument, DocBoneHierarchy>()

function computeGroupDepth(
  node: BoneGroupNode,
  doc: SceneDocument,
  memo: Map<string, number>
): number {
  const cached = memo.get(node.id)
  if (cached !== undefined) return cached
  let depth = 0
  let parentId = node.parentId
  let guard = 0
  while (parentId && guard < 128) {
    const parent = doc.nodes[parentId]
    if (!parent) break
    if (parent.kind === 'group') depth += 1
    parentId = parent.parentId
    guard += 1
  }
  memo.set(node.id, depth)
  return depth
}

function findParentGroupNameLower(node: BoneGroupNode, doc: SceneDocument): string | null {
  let parentId = node.parentId
  let guard = 0
  while (parentId && guard < 128) {
    const parent = doc.nodes[parentId]
    if (!parent) break
    if (parent.kind === 'group') return parent.name.toLowerCase()
    parentId = parent.parentId
    guard += 1
  }
  return null
}

/** 从 SceneDocument 构建并缓存按小写骨骼名索引的父链深度表。 */
export function getDocBoneHierarchy(doc: SceneDocument): DocBoneHierarchy {
  const hit = HIERARCHY_CACHE.get(doc)
  if (hit) return hit
  const byNameLower = new Map<string, BoneHierarchyEntry>()
  const depthMemo = new Map<string, number>()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group') continue
    const nameLower = node.name.toLowerCase()
    byNameLower.set(nameLower, {
      node,
      nameLower,
      parentLower: findParentGroupNameLower(node, doc),
      depth: computeGroupDepth(node, doc, depthMemo)
    })
  }
  const built: DocBoneHierarchy = { byNameLower }
  HIERARCHY_CACHE.set(doc, built)
  return built
}

function quatInverse(q: Vec4): Vec4 {
  const lenSq = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]
  if (lenSq <= 1e-12) return quatIdentity()
  const inv = 1 / lenSq
  return [-q[0] * inv, -q[1] * inv, -q[2] * inv, q[3] * inv]
}

export interface GlobalRotationResolveContext {
  readonly hierarchy: DocBoneHierarchy | null
  readonly order: EulerOrder
  readonly animRotByLower: ReadonlyMap<string, Vec4>
  readonly worldQuats: Map<string, Vec4>
}

function resolveBoneWorldQuat(nameLower: string | null, ctx: GlobalRotationResolveContext): Vec4 {
  if (!nameLower || !ctx.hierarchy) return quatIdentity()
  const cached = ctx.worldQuats.get(nameLower)
  if (cached) return cached
  const entry = ctx.hierarchy.byNameLower.get(nameLower)
  if (!entry) return quatIdentity()
  const parentWorld = resolveBoneWorldQuat(entry.parentLower, ctx)
  const qBind = quatFromEuler(entry.node.rotation, ctx.order)
  const qAnim = ctx.animRotByLower.get(nameLower) ?? quatIdentity()
  const world = quatNormalize(quatMultiply(quatMultiply(parentWorld, qBind), qAnim))
  ctx.worldQuats.set(nameLower, world)
  return world
}

/** 根据目标全局旋转与父链/自身绑定旋转反算骨骼局部动画四元数与欧拉角。 */
export function solveGlobalToLocalRotation(
  boneKeyLower: string,
  qGlobalTarget: Vec4,
  ctx: GlobalRotationResolveContext
): { readonly rotationQuat: Vec4; readonly rotationDeg: Vec3Tuple } {
  const entry = ctx.hierarchy?.byNameLower.get(boneKeyLower)
  const qParentWorld = entry ? resolveBoneWorldQuat(entry.parentLower, ctx) : quatIdentity()
  const qBindTarget = entry ? quatFromEuler(entry.node.rotation, ctx.order) : quatIdentity()
  const qLocal = quatNormalize(
    quatMultiply(quatInverse(qBindTarget), quatMultiply(quatInverse(qParentWorld), qGlobalTarget))
  )
  ctx.worldQuats.set(boneKeyLower, quatNormalize(qGlobalTarget))
  return {
    rotationQuat: qLocal,
    rotationDeg: eulerFromQuat(qLocal, ctx.order)
  }
}

type Vec3Tuple = readonly [number, number, number]
