/** 非破坏式单段肢体与躯干弯折扩展器：动态拆分为肘/膝与腰/胸双段，含 Per-Face UV 切分与独立导出构建。 */
import type {
  BoneGroupNode,
  CubeNode,
  RigBoneRole,
  RigIkChain,
  RigJointLimit,
  RigPhysicsMeta,
  SceneDiagnostic,
  SceneDocument,
  SceneNode,
  SceneNodeId,
  Vec3,
  VirtualTorsoExpansionMeta
} from '../../ir'
import type { SingleSegmentBendConfig } from '../../ir/rig'
import { getFormatProfile } from '../../profile'
import { inferRigPhysicsMeta } from '../auto-rig'
import {
  applyTorsoSplit,
  canSplitTorso,
  clampNum,
  finiteOr,
  resolveCubePerFaceMap,
  splitCubeFaces,
  type BendExpandContext
} from './torso-split'

type LimbSpec = readonly [RigBoneRole, RigBoneRole, string, string, boolean]

const ELBOW_LIMIT: RigJointLimit = { min: [0, -10, -10], max: [120, 10, 10], stiffness: 0.7 }
const KNEE_LIMIT: RigJointLimit = { min: [-120, -10, -10], max: [0, 10, 10], stiffness: 0.7 }
const LIMB_SPECS: readonly LimbSpec[] = [
  ['arm_r', 'forearm_r', 'rightForearm', 'rightElbow', true],
  ['arm_l', 'forearm_l', 'leftForearm', 'leftElbow', true],
  ['thigh_r', 'shin_r', 'rightShin', 'rightKnee', false],
  ['thigh_l', 'shin_l', 'leftShin', 'leftKnee', false]
]
const REPARENT_NAME_PAT = /item|hand|foot|paw|claw|blade|weapon|wrist|ankle/i
const REPARENT_ROLES = new Set<RigBoneRole>(['hand_l', 'hand_r', 'foot_l', 'foot_r', 'weapon'])

function findUpperBoneByRole(
  doc: SceneDocument,
  roles: Readonly<Record<string, RigBoneRole>>,
  role: RigBoneRole
): BoneGroupNode | null {
  for (const [name, r] of Object.entries(roles)) {
    if (r !== role) continue
    const node = Object.values(doc.nodes).find(
      (n): n is BoneGroupNode => n.kind === 'group' && n.name.toLowerCase() === name.toLowerCase()
    )
    if (node) return node
  }
  return null
}

function hasLowerLimb(
  doc: SceneDocument,
  roles: Readonly<Record<string, RigBoneRole>>,
  spec: LimbSpec
): boolean {
  if (Object.values(roles).includes(spec[1])) return true
  const target = spec[2].toLowerCase()
  return Object.values(doc.nodes).some((n) => n.kind === 'group' && n.name.toLowerCase() === target)
}

function getLimbCubes(
  nodes: Readonly<Record<SceneNodeId, SceneNode>>,
  upperBone: BoneGroupNode
): CubeNode[] {
  return upperBone.children
    .map((cid) => nodes[cid])
    .filter((n): n is CubeNode => n?.kind === 'cube' && n.to[1] - n.from[1] > 0.5)
}

function splitLimbCube(
  cube: CubeNode,
  opts: {
    readonly lowerBoneId: SceneNodeId
    readonly upperOrigin: Vec3
    readonly hingePivot: Vec3
    readonly ctx: BendExpandContext
  }
) {
  const { lowerBoneId, upperOrigin, hingePivot, ctx } = opts
  const h = Math.max(1e-4, cube.to[1] - cube.from[1])
  const splitY = clampNum(hingePivot[1], cube.from[1] + 0.01, cube.to[1] - 0.01)
  const localRatio = clampNum((cube.to[1] - splitY) / h, 0.05, 0.95)
  const lowerToY = Math.min(cube.to[1], splitY + ctx.seamOverlap)
  const lowerRatio = clampNum((cube.to[1] - lowerToY) / h, 0.01, localRatio)
  const isOuter = cube.inflate >= 0.2
  const faceMap = resolveCubePerFaceMap(cube, ctx.boxUvFloatSize)
  const upperSliced = splitCubeFaces(faceMap, localRatio, isOuter)
  const lowerSliced =
    Math.abs(lowerRatio - localRatio) <= 1e-6
      ? upperSliced
      : splitCubeFaces(faceMap, lowerRatio, isOuter)
  const delta = isOuter ? ctx.outerInflateDelta : ctx.coreInflateDelta
  return {
    upperCube: {
      ...cube,
      from: [cube.from[0], splitY, cube.from[2]] as Vec3,
      origin: upperOrigin,
      boxUv: false,
      mirrorUv: false,
      faces: upperSliced.upper
    },
    lowerCube: {
      ...cube,
      id: `${cube.id}__bend_lower`,
      name: `${cube.name}_lower`,
      parentId: lowerBoneId,
      to: [cube.to[0], lowerToY, cube.to[2]] as Vec3,
      origin: hingePivot,
      inflate: Number((cube.inflate + delta).toFixed(4)),
      boxUv: false,
      mirrorUv: false,
      faces: lowerSliced.lower
    }
  }
}

function computeHingePivot(
  cubes: readonly CubeNode[],
  splitRatio: number,
  isPosterior: boolean
): Vec3 {
  const core = cubes.filter((c) => c.inflate < 0.2)
  const src = core.length > 0 ? core : cubes
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const c of src) {
    minX = Math.min(minX, c.from[0], c.to[0])
    maxX = Math.max(maxX, c.from[0], c.to[0])
    minY = Math.min(minY, c.from[1], c.to[1])
    maxY = Math.max(maxY, c.from[1], c.to[1])
    minZ = Math.min(minZ, c.from[2], c.to[2])
    maxZ = Math.max(maxZ, c.from[2], c.to[2])
  }
  return [(minX + maxX) * 0.5, maxY - (maxY - minY) * splitRatio, isPosterior ? maxZ : minZ]
}

function shouldReparentChild(
  child: SceneNode,
  ySplit: number,
  roles: Readonly<Record<string, RigBoneRole>>
): boolean {
  if (child.kind === 'locator') return child.position[1] <= ySplit + 1.0
  if (child.kind !== 'group') return false
  const role = roles[child.name]
  if (role && REPARENT_ROLES.has(role)) return true
  return REPARENT_NAME_PAT.test(child.name) || child.origin[1] <= ySplit + 1.0
}

function upgradeIkChainsForLimb(
  chains: readonly RigIkChain[],
  upperName: string,
  lowerName: string
): RigIkChain[] {
  return chains.map((ch) => {
    const idx = ch.bones.findIndex((b) => b.toLowerCase() === upperName.toLowerCase())
    if (idx < 0 || ch.bones.some((b) => b.toLowerCase() === lowerName.toLowerCase())) return ch
    const nextBones = [...ch.bones]
    nextBones.splice(idx + 1, 0, lowerName)
    return {
      ...ch,
      bones: nextBones,
      effector: ch.effector.toLowerCase() === upperName.toLowerCase() ? lowerName : ch.effector
    }
  })
}

function makeBendGroup(
  upperBone: BoneGroupNode,
  hingePivot: Vec3,
  opts: {
    readonly id: string
    readonly name: string
    readonly locked: boolean
    readonly children: readonly SceneNodeId[]
  }
): BoneGroupNode {
  return {
    kind: 'group',
    id: opts.id,
    name: opts.name,
    parentId: upperBone.id,
    origin: hingePivot,
    rotation: [0, 0, 0],
    mirrorUv: false,
    reset: false,
    colorIndex: upperBone.colorIndex,
    visible: upperBone.visible,
    locked: opts.locked,
    export: true,
    children: opts.children
  }
}

function applyBendToLimb(upperBone: BoneGroupNode, spec: LimbSpec, ctx: BendExpandContext): void {
  const [, lowerRole, lowerName, helperName, isPosterior] = spec
  const hingePivot = computeHingePivot(
    getLimbCubes(ctx.nodes, upperBone),
    ctx.splitRatio,
    isPosterior
  )
  const lowerId = `bone:${lowerName}`
  const upperKeep: SceneNodeId[] = []
  const lowerChildren: SceneNodeId[] = []
  for (const cid of upperBone.children) {
    const child = ctx.nodes[cid]
    if (!child) continue
    if (child.kind === 'cube' && child.to[1] - child.from[1] > 0.5) {
      const { upperCube, lowerCube } = splitLimbCube(child, {
        lowerBoneId: lowerId,
        upperOrigin: upperBone.origin,
        hingePivot,
        ctx
      })
      ctx.nodes[upperCube.id] = upperCube
      ctx.nodes[lowerCube.id] = lowerCube
      upperKeep.push(upperCube.id)
      lowerChildren.push(lowerCube.id)
    } else if (shouldReparentChild(child, hingePivot[1], ctx.roles)) {
      ctx.nodes[child.id] = { ...child, parentId: lowerId }
      lowerChildren.push(child.id)
    } else {
      upperKeep.push(child.id)
    }
  }
  if (ctx.includeJointHelpers) {
    const helperId = `bone:${helperName}`
    ctx.nodes[helperId] = makeBendGroup(upperBone, hingePivot, {
      id: helperId,
      name: helperName,
      locked: true,
      children: []
    })
    upperKeep.push(helperId)
    ctx.addedBones.push(helperName)
  }
  ctx.nodes[lowerId] = makeBendGroup(upperBone, hingePivot, {
    id: lowerId,
    name: lowerName,
    locked: false,
    children: lowerChildren
  })
  upperKeep.push(lowerId)
  ctx.nodes[upperBone.id] = { ...upperBone, children: upperKeep }
  ctx.addedBones.push(lowerName)
  ctx.roles[lowerName] = lowerRole
  ctx.limits[lowerName] = ctx.limits[lowerName] ?? (isPosterior ? ELBOW_LIMIT : KNEE_LIMIT)
  ctx.masses[lowerName] = ctx.masses[upperBone.name] ?? { density: 1.0 }
  ctx.chains = upgradeIkChainsForLimb(ctx.chains, upperBone.name, lowerName)
}

function createExpandContext(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  config: SingleSegmentBendConfig
): BendExpandContext {
  return {
    nodes: { ...doc.nodes },
    roles: { ...meta.boneRoles },
    limits: { ...meta.jointLimits },
    masses: { ...meta.massOverrides },
    rootNodes: [...doc.rootNodes],
    chains: [...meta.ikChains],
    addedBones: [],
    diagnostics: [],
    splitRatio: clampNum(finiteOr(config.splitRatio, 0.5), 0.3, 0.7),
    seamOverlap: clampNum(finiteOr(config.seamOverlap, 0.25), 0, 3.0),
    adaptiveSeamOverlap: config.adaptiveSeamOverlap ?? false,
    coreInflateDelta: finiteOr(config.coreInflateDelta, -0.012),
    outerInflateDelta: finiteOr(config.outerInflateDelta, -0.015),
    includeJointHelpers: config.includeJointHelpers ?? false,
    boxUvFloatSize: getFormatProfile(doc.formatId).boxUvFloatSize
  }
}

/** 判定场景文档是否包含可进行单段弯折或双段躯干拆分的人偶骨骼。 */
export function canExpandSingleSegmentBendRig(
  doc: SceneDocument,
  meta?: RigPhysicsMeta,
  config?: SingleSegmentBendConfig
): boolean {
  const effectiveMeta = meta ?? inferRigPhysicsMeta(doc)
  for (const spec of LIMB_SPECS) {
    if (hasLowerLimb(doc, effectiveMeta.boneRoles, spec)) continue
    const upper = findUpperBoneByRole(doc, effectiveMeta.boneRoles, spec[0])
    if (upper && getLimbCubes(doc.nodes, upper).length > 0) return true
  }
  return Boolean(config?.splitTorso && canSplitTorso(doc, effectiveMeta))
}

/** 在不修改源文档的前提下，动态生成带肘/膝与可选多段躯干骨骼及切片 UV 的渲染场景副本。 */
export function expandSingleSegmentBendRig(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  config: SingleSegmentBendConfig
): {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly applied: boolean
  readonly addedBones: readonly string[]
  readonly diagnostics?: readonly SceneDiagnostic[]
} {
  if (!config.enabled || !canExpandSingleSegmentBendRig(doc, meta, config)) {
    return { doc, rigMeta: meta, applied: false, addedBones: [] }
  }
  const ctx = createExpandContext(doc, meta, config)
  for (const spec of LIMB_SPECS) {
    if (hasLowerLimb(doc, ctx.roles, spec)) continue
    const upper = findUpperBoneByRole(doc, ctx.roles, spec[0])
    if (upper && getLimbCubes(doc.nodes, upper).length > 0) applyBendToLimb(upper, spec, ctx)
  }
  const virtualTorsoMeta: VirtualTorsoExpansionMeta | null =
    config.splitTorso === true ? applyTorsoSplit(ctx, config) : null
  if (ctx.addedBones.length === 0) return { doc, rigMeta: meta, applied: false, addedBones: [] }
  const rigMeta: RigPhysicsMeta = {
    ...meta,
    skeletonKind: meta.skeletonKind === 'humanoid_6' ? 'humanoid_14' : meta.skeletonKind,
    boneRoles: ctx.roles,
    ikChains: ctx.chains,
    jointLimits: ctx.limits,
    massOverrides: ctx.masses
  }
  return {
    doc: {
      ...doc,
      rootNodes: ctx.rootNodes,
      nodes: ctx.nodes,
      rigMeta,
      ...(virtualTorsoMeta ? { virtualTorsoMeta } : {})
    },
    rigMeta,
    applied: true,
    addedBones: ctx.addedBones,
    ...(ctx.diagnostics.length > 0 ? { diagnostics: ctx.diagnostics } : {})
  }
}

/** 生成用于独立导出 .geo.json 的单段弯折场景文档（清除运行时元信息以确保完整写回新骨树）。 */
export function buildBendGeoDocument(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  config: SingleSegmentBendConfig
): SceneDocument {
  const expanded = expandSingleSegmentBendRig(doc, meta, { ...config, enabled: true })
  return {
    ...expanded.doc,
    rawSource: undefined,
    rigMeta: undefined,
    virtualTorsoMeta: undefined
  }
}
