/** 躯干虚拟拆分与重挂载器：支持向后兼容两段与无裂隙三段（pelvis / waist / chest）切分。 */
import type {
  BoneGroupNode,
  CubeNode,
  RigBoneRole,
  RigJointLimit,
  RigPhysicsMeta,
  SceneDocument,
  SceneNode,
  SceneNodeId,
  TorsoSplitMode,
  Vec3,
  VirtualTorsoExpansionMeta
} from '../../ir'
import type { SingleSegmentBendConfig } from '../../ir/rig'
import { inferRigPhysicsMeta } from '../auto-rig'
import {
  clampNum,
  computeThreeSegTorsoPivots,
  finiteOr,
  resolveCubePerFaceMap,
  splitCubeFaces,
  splitTorsoCubeThreeSeg,
  type BendExpandContext,
  type ThreeSegPivots
} from './torso-split-geom'

export {
  clampNum,
  computeAdaptiveSeamOverlap,
  finiteOr,
  resolveCubePerFaceMap,
  splitCubeFaces,
  type BendExpandContext
} from './torso-split-geom'

const TORSO_LIMIT: RigJointLimit = { min: [-25, -30, -18], max: [30, 30, 18], stiffness: 0.72 }
const UPPER_REPARENT_ROLES = new Set<RigBoneRole>(['head', 'arm_l', 'arm_r'])
const LEG_REPARENT_ROLES = new Set<RigBoneRole>(['thigh_l', 'thigh_r'])

function findBoneByRole(
  nodes: Readonly<Record<SceneNodeId, SceneNode>>,
  roles: Readonly<Record<string, RigBoneRole>>,
  role: RigBoneRole
): BoneGroupNode | null {
  for (const [name, r] of Object.entries(roles)) {
    if (r !== role) continue
    const node = Object.values(nodes).find(
      (n): n is BoneGroupNode => n.kind === 'group' && n.name.toLowerCase() === name.toLowerCase()
    )
    if (node) return node
  }
  return null
}

function getTallCubes(
  nodes: Readonly<Record<SceneNodeId, SceneNode>>,
  bone: BoneGroupNode
): CubeNode[] {
  return bone.children
    .map((cid) => nodes[cid])
    .filter((n): n is CubeNode => n?.kind === 'cube' && n.to[1] - n.from[1] > 0.5)
}

function hasVirtualTorsoCollisions(nodes: Readonly<Record<SceneNodeId, SceneNode>>): boolean {
  return Boolean(nodes['bone:pelvis'] || nodes['bone:waist'] || nodes['bone:chest'])
}

/** 判定场景文档是否包含可进行躯干拆分的人偶胸腹骨骼。 */
export function canSplitTorso(doc: SceneDocument, meta?: RigPhysicsMeta): boolean {
  const effectiveMeta = meta ?? inferRigPhysicsMeta(doc)
  const roles = effectiveMeta.boneRoles
  if (Object.values(roles).some((r) => r === 'pelvis' || r === 'spine')) return false
  if (hasVirtualTorsoCollisions(doc.nodes)) return false
  const bodyBone = findBoneByRole(doc.nodes, roles, 'chest')
  return Boolean(bodyBone && getTallCubes(doc.nodes, bodyBone).length > 0)
}

function computeTwoSegPivots(cubes: readonly CubeNode[], torsoSplitRatio: number) {
  const core = cubes.filter((c) => c.inflate < 0.2)
  const src = core.length > 0 ? core : cubes
  let [minX, maxX, minY, maxY, minZ, maxZ] = [
    Infinity,
    -Infinity,
    Infinity,
    -Infinity,
    Infinity,
    -Infinity
  ]
  for (const c of src) {
    minX = Math.min(minX, c.from[0], c.to[0])
    maxX = Math.max(maxX, c.from[0], c.to[0])
    minY = Math.min(minY, c.from[1], c.to[1])
    maxY = Math.max(maxY, c.from[1], c.to[1])
    minZ = Math.min(minZ, c.from[2], c.to[2])
    maxZ = Math.max(maxZ, c.from[2], c.to[2])
  }
  const splitY = maxY - (maxY - minY) * clampNum(torsoSplitRatio, 0.3, 0.7)
  const [cx, cz] = [(minX + maxX) * 0.5, (minZ + maxZ) * 0.5]
  return {
    splitY,
    pelvisOrigin: [cx, minY, cz] as Vec3,
    chestOrigin: [cx, splitY, cz] as Vec3
  }
}

function splitTorsoTallCubeTwoSeg(
  cube: CubeNode,
  opts: { splitY: number; pelvisOrigin: Vec3; chestOrigin: Vec3; ctx: BendExpandContext }
): { readonly upperId: SceneNodeId; readonly lowerId: SceneNodeId } {
  const { splitY, pelvisOrigin, chestOrigin, ctx } = opts
  const clampedY = clampNum(splitY, cube.from[1] + 0.01, cube.to[1] - 0.01)
  const span = Math.max(1e-4, cube.to[1] - cube.from[1])
  const localRatio = clampNum((cube.to[1] - clampedY) / span, 0.05, 0.95)
  const isOuter = cube.inflate >= 0.2
  const sliced = splitCubeFaces(
    resolveCubePerFaceMap(cube, ctx.boxUvFloatSize),
    localRatio,
    isOuter
  )
  const delta = isOuter ? ctx.outerInflateDelta : ctx.coreInflateDelta
  const upperId = cube.id
  const lowerId = `${cube.id}__bend_lower`
  ctx.nodes[upperId] = {
    ...cube,
    parentId: 'bone:chest',
    from: [cube.from[0], clampedY, cube.from[2]],
    origin: chestOrigin,
    boxUv: false,
    mirrorUv: false,
    faces: sliced.upper
  }
  ctx.nodes[lowerId] = {
    ...cube,
    id: lowerId,
    name: `${cube.name}_lower`,
    parentId: 'bone:waist',
    to: [cube.to[0], Math.min(cube.to[1], clampedY + ctx.seamOverlap), cube.to[2]],
    origin: pelvisOrigin,
    inflate: Number((cube.inflate + delta).toFixed(4)),
    boxUv: false,
    mirrorUv: false,
    faces: sliced.lower
  }
  return { upperId, lowerId }
}

function routeBodyChildrenTwoSeg(
  bodyBone: BoneGroupNode,
  opts: { splitY: number; pelvisOrigin: Vec3; chestOrigin: Vec3; ctx: BendExpandContext }
) {
  const chestIds: SceneNodeId[] = []
  const waistIds: SceneNodeId[] = []
  const reparentedChildIds: SceneNodeId[] = []
  for (const cid of bodyBone.children) {
    const child = opts.ctx.nodes[cid]
    if (!child) continue
    if (child.kind !== 'cube') {
      opts.ctx.nodes[child.id] = { ...child, parentId: 'bone:chest' }
      reparentedChildIds.push(child.id)
    } else if (child.to[1] - child.from[1] > 0.5) {
      const split = splitTorsoTallCubeTwoSeg(child, opts)
      chestIds.push(split.upperId)
      waistIds.push(split.lowerId)
    } else {
      const toChest = (child.from[1] + child.to[1]) * 0.5 >= opts.splitY
      opts.ctx.nodes[child.id] = {
        ...child,
        parentId: toChest ? 'bone:chest' : 'bone:waist',
        origin: toChest ? opts.chestOrigin : opts.pelvisOrigin
      }
      ;(toChest ? chestIds : waistIds).push(child.id)
    }
  }
  return { pelvisIds: [] as SceneNodeId[], waistIds, chestIds, reparentedChildIds }
}

function assignThinCubeThreeSeg(
  child: CubeNode,
  pivots: ThreeSegPivots,
  opts: {
    readonly buckets: { pelvisIds: SceneNodeId[]; waistIds: SceneNodeId[]; chestIds: SceneNodeId[] }
    readonly ctx: BendExpandContext
  }
): void {
  const { buckets, ctx } = opts
  const midY = (child.from[1] + child.to[1]) * 0.5
  if (midY >= pivots.c2) {
    ctx.nodes[child.id] = { ...child, parentId: 'bone:chest', origin: pivots.chestOrigin }
    buckets.chestIds.push(child.id)
  } else if (midY >= pivots.c1) {
    ctx.nodes[child.id] = { ...child, parentId: 'bone:waist', origin: pivots.waistOrigin }
    buckets.waistIds.push(child.id)
  } else {
    ctx.nodes[child.id] = { ...child, parentId: 'bone:pelvis', origin: pivots.pelvisOrigin }
    buckets.pelvisIds.push(child.id)
  }
}

function routeBodyChildrenThreeSeg(
  bodyBone: BoneGroupNode,
  pivots: ThreeSegPivots,
  ctx: BendExpandContext
) {
  const pelvisIds: SceneNodeId[] = []
  const waistIds: SceneNodeId[] = []
  const chestIds: SceneNodeId[] = []
  const reparentedChildIds: SceneNodeId[] = []
  const buckets = { pelvisIds, waistIds, chestIds }
  for (const cid of bodyBone.children) {
    const child = ctx.nodes[cid]
    if (!child) continue
    if (child.kind !== 'cube') {
      ctx.nodes[child.id] = { ...child, parentId: 'bone:chest' }
      reparentedChildIds.push(child.id)
    } else if (child.to[1] - child.from[1] > 0.5) {
      const split = splitTorsoCubeThreeSeg(child, pivots, ctx)
      pelvisIds.push(split.pelvisId)
      waistIds.push(split.waistId)
      chestIds.push(split.chestId)
    } else {
      assignThinCubeThreeSeg(child, pivots, { buckets, ctx })
    }
  }
  return { pelvisIds, waistIds, chestIds, reparentedChildIds }
}

function reparentSiblingBones(
  bodyBone: BoneGroupNode,
  ctx: BendExpandContext,
  originalOrigins: Record<string, Vec3>
) {
  const upperBoneIds: SceneNodeId[] = []
  const legBoneIds: SceneNodeId[] = []
  const reparentedFromRoot: string[] = []
  const reparentedIdSet = new Set<SceneNodeId>()
  for (const node of Object.values(ctx.nodes)) {
    if (node.kind !== 'group' || node.id === bodyBone.id || node.parentId !== bodyBone.parentId)
      continue
    const role = ctx.roles[node.name]
    if (!role) continue
    if (UPPER_REPARENT_ROLES.has(role)) {
      ctx.nodes[node.id] = { ...node, parentId: 'bone:chest' }
      upperBoneIds.push(node.id)
    } else if (LEG_REPARENT_ROLES.has(role)) {
      ctx.nodes[node.id] = { ...node, parentId: 'bone:pelvis' }
      legBoneIds.push(node.id)
    } else continue
    reparentedIdSet.add(node.id)
    reparentedFromRoot.push(node.name)
    originalOrigins[node.name] = [...node.origin]
  }
  return { upperBoneIds, legBoneIds, reparentedFromRoot, reparentedIdSet }
}

function setTorsoGroup(
  ctx: BendExpandContext,
  tpl: BoneGroupNode,
  spec: readonly [string, SceneNodeId | null, Vec3, readonly SceneNodeId[], boolean?]
): SceneNodeId {
  const [name, parentId, origin, children, locked] = spec
  const id = `bone:${name}`
  ctx.nodes[id] = {
    kind: 'group',
    id,
    name,
    parentId,
    origin,
    rotation: [0, 0, 0],
    mirrorUv: false,
    reset: false,
    colorIndex: tpl.colorIndex,
    visible: tpl.visible,
    locked: locked ?? false,
    export: true,
    children
  }
  return id
}

function replaceBoneListEntry(
  list: readonly SceneNodeId[],
  bodyId: SceneNodeId,
  removeSet: ReadonlySet<SceneNodeId>
): SceneNodeId[] {
  const out: SceneNodeId[] = []
  let inserted = false
  for (const id of list) {
    if (id === bodyId) {
      out.push('bone:pelvis')
      inserted = true
    } else if (!removeSet.has(id)) out.push(id)
  }
  if (!inserted) out.push('bone:pelvis')
  return out
}

interface TorsoHierarchyBuildParts {
  readonly pelvisOrigin: Vec3
  readonly waistOrigin: Vec3
  readonly chestOrigin: Vec3
  readonly pelvisIds: readonly SceneNodeId[]
  readonly waistIds: readonly SceneNodeId[]
  readonly chestIds: readonly SceneNodeId[]
  readonly reparentedChildIds: readonly SceneNodeId[]
  readonly upperBoneIds: readonly SceneNodeId[]
  readonly legBoneIds: readonly SceneNodeId[]
  readonly reparentedIdSet: ReadonlySet<SceneNodeId>
}

function buildTorsoHierarchyNodes(
  bodyBone: BoneGroupNode,
  ctx: BendExpandContext,
  parts: TorsoHierarchyBuildParts
): void {
  const waist: SceneNodeId[] = ['bone:chest', ...parts.waistIds]
  const chest: SceneNodeId[] = [
    ...parts.chestIds,
    ...parts.reparentedChildIds,
    ...parts.upperBoneIds
  ]
  if (ctx.includeJointHelpers) {
    waist.push(
      setTorsoGroup(ctx, bodyBone, ['waistHelper', 'bone:waist', parts.waistOrigin, [], true])
    )
    chest.push(
      setTorsoGroup(ctx, bodyBone, ['chestHelper', 'bone:chest', parts.chestOrigin, [], true])
    )
  }
  const pelvisChildren: SceneNodeId[] = ['bone:waist', ...parts.pelvisIds, ...parts.legBoneIds]
  setTorsoGroup(ctx, bodyBone, ['pelvis', bodyBone.parentId, parts.pelvisOrigin, pelvisChildren])
  setTorsoGroup(ctx, bodyBone, ['waist', 'bone:pelvis', parts.waistOrigin, waist])
  setTorsoGroup(ctx, bodyBone, ['chest', 'bone:waist', parts.chestOrigin, chest])
  if (bodyBone.parentId === null) {
    ctx.rootNodes = replaceBoneListEntry(ctx.rootNodes, bodyBone.id, parts.reparentedIdSet)
  } else {
    const pNode = ctx.nodes[bodyBone.parentId]
    if (pNode?.kind === 'group') {
      ctx.nodes[bodyBone.parentId] = {
        ...pNode,
        children: replaceBoneListEntry(pNode.children, bodyBone.id, parts.reparentedIdSet)
      }
    }
  }
  delete ctx.nodes[bodyBone.id]
}

function resolveTorsoSplitMode(
  tallCubes: readonly CubeNode[],
  config: SingleSegmentBendConfig,
  ctx: BendExpandContext
): { readonly mode: TorsoSplitMode; readonly ratio: number; readonly threePivots: ThreeSegPivots } {
  const ratio = finiteOr(config.torsoSplitRatio, 0.5)
  const threePivots = computeThreeSegTorsoPivots(tallCubes, ratio)
  if (config.torsoSplitMode !== 'three_seg') return { mode: 'two_seg_legacy', ratio, threePivots }
  if (threePivots.span >= 6) return { mode: 'three_seg', ratio, threePivots }
  ctx.diagnostics.push({
    severity: 'warning',
    code: 'torso_three_seg_height_fallback',
    message: '躯干高度低于 6 像素，三段拆分已自动回退为两段兼容拆分。'
  })
  return { mode: 'two_seg_legacy', ratio, threePivots }
}

function finalizeTorsoRigMeta(bodyName: string, ctx: BendExpandContext): void {
  delete ctx.roles[bodyName]
  ctx.roles['pelvis'] = 'pelvis'
  ctx.roles['waist'] = 'spine'
  ctx.roles['chest'] = 'chest'
  for (const name of ['pelvis', 'waist', 'chest']) {
    ctx.limits[name] = ctx.limits[name] ?? TORSO_LIMIT
    ctx.masses[name] = ctx.masses[name] ?? { density: 1.2 }
  }
  ctx.addedBones.push('pelvis', 'waist', 'chest')
  if (ctx.includeJointHelpers) ctx.addedBones.push('waistHelper', 'chestHelper')
}

/** 在扩展上下文中非破坏性地拆分躯干并更新虚拟重挂载元数据。 */
export function applyTorsoSplit(
  ctx: BendExpandContext,
  config: SingleSegmentBendConfig
): VirtualTorsoExpansionMeta | null {
  const hasTorso = Object.values(ctx.roles).some((r) => r === 'pelvis' || r === 'spine')
  if (hasTorso || hasVirtualTorsoCollisions(ctx.nodes)) return null
  const bodyBone = findBoneByRole(ctx.nodes, ctx.roles, 'chest')
  const tallCubes = bodyBone ? getTallCubes(ctx.nodes, bodyBone) : []
  if (!bodyBone || tallCubes.length === 0) return null
  const { mode, ratio, threePivots } = resolveTorsoSplitMode(tallCubes, config, ctx)
  const originalOrigins: Record<string, Vec3> = { [bodyBone.name]: [...bodyBone.origin] }
  const twoPivots = computeTwoSegPivots(tallCubes, ratio)
  const routed =
    mode === 'three_seg'
      ? routeBodyChildrenThreeSeg(bodyBone, threePivots, ctx)
      : routeBodyChildrenTwoSeg(bodyBone, { ...twoPivots, ctx })
  const sib = reparentSiblingBones(bodyBone, ctx, originalOrigins)
  buildTorsoHierarchyNodes(bodyBone, ctx, {
    pelvisOrigin: mode === 'three_seg' ? threePivots.pelvisOrigin : twoPivots.pelvisOrigin,
    waistOrigin: mode === 'three_seg' ? threePivots.waistOrigin : twoPivots.pelvisOrigin,
    chestOrigin: mode === 'three_seg' ? threePivots.chestOrigin : twoPivots.chestOrigin,
    ...routed,
    ...sib
  })
  finalizeTorsoRigMeta(bodyBone.name, ctx)
  return {
    legacyBodyName: bodyBone.name,
    pelvisName: 'pelvis',
    waistName: 'waist',
    chestName: 'chest',
    torsoSplitMode: mode,
    reparentedFromRoot: sib.reparentedFromRoot,
    originalOrigins
  }
}
