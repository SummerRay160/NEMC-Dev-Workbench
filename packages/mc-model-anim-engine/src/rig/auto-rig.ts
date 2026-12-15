/** 启发式词典与几何拓扑双阶段 Auto-Rig 识别器，自动推导骨骼角色、限位、极向量与质量密度。 */
import type {
  BoneGroupNode,
  CubeNode,
  RigBoneRole,
  RigIkChain,
  RigJointLimit,
  RigMassOverride,
  RigPhysicsMeta,
  RigSkeletonKind,
  SceneDocument,
  SceneNodeId,
  Vec3
} from '../ir'
import { solveSceneForwardKinematics, type FkBoneTransform } from '../math'
import type { ModelFormatProfile } from '../profile'

interface BoneSummary {
  readonly node: BoneGroupNode
  readonly worldPos: Vec3
  readonly cubeCount: number
}

const TORSO_LIMIT: RigJointLimit = { min: [-25, -30, -18], max: [30, 30, 18], stiffness: 0.72 }
const ARM_LIMIT: RigJointLimit = { min: [-175, -90, -160], max: [175, 90, 160], stiffness: 0.5 }
const FOREARM_LIMIT: RigJointLimit = { min: [0, -10, -10], max: [120, 10, 10], stiffness: 0.7 }
const THIGH_LIMIT: RigJointLimit = { min: [-125, -45, -60], max: [100, 45, 60], stiffness: 0.6 }
const SHIN_LIMIT: RigJointLimit = { min: [-120, -10, -10], max: [0, 10, 10], stiffness: 0.7 }
const EXTREMITY_LIMIT: RigJointLimit = { min: [-65, -45, -45], max: [65, 45, 45], stiffness: 0.4 }
const DRAPE_LIMIT: RigJointLimit = { min: [-75, -60, -45], max: [75, 60, 45], stiffness: 0.25 }

const DEFAULT_LIMITS: Partial<Record<RigBoneRole, RigJointLimit>> = {
  pelvis: TORSO_LIMIT,
  spine: TORSO_LIMIT,
  chest: TORSO_LIMIT,
  head: { min: [-60, -80, -35], max: [60, 80, 35], stiffness: 0.6 },
  arm_l: ARM_LIMIT,
  arm_r: ARM_LIMIT,
  forearm_l: FOREARM_LIMIT,
  forearm_r: FOREARM_LIMIT,
  hand_l: EXTREMITY_LIMIT,
  hand_r: EXTREMITY_LIMIT,
  thigh_l: THIGH_LIMIT,
  thigh_r: THIGH_LIMIT,
  shin_l: SHIN_LIMIT,
  shin_r: SHIN_LIMIT,
  foot_l: EXTREMITY_LIMIT,
  foot_r: EXTREMITY_LIMIT,
  tail: DRAPE_LIMIT,
  cape: DRAPE_LIMIT
}

const DEFAULT_DENSITY: Partial<Record<RigBoneRole, number>> = {
  pelvis: 1.2,
  spine: 1.2,
  chest: 1.2,
  head: 1.0,
  arm_l: 1.0,
  arm_r: 1.0,
  forearm_l: 1.0,
  forearm_r: 1.0,
  hand_l: 1.0,
  hand_r: 1.0,
  thigh_l: 1.0,
  thigh_r: 1.0,
  shin_l: 1.0,
  shin_r: 1.0,
  foot_l: 1.0,
  foot_r: 1.0,
  cape: 0.35,
  weapon: 0.5
}

const LEFT_PAT = /(?:^|_)(?:left|l)(?:_|$)|^left(?=[a-z])|(?<=[a-z])left$|_fl$|_bl$/
const RIGHT_PAT = /(?:^|_)(?:right|r)(?:_|$)|^right(?=[a-z])|(?<=[a-z])right$|_fr$|_br$/

const SIDE_ROLE_RULES: readonly (readonly [RegExp, RigBoneRole, RigBoneRole, boolean?])[] = [
  [/forearm|lower_?arm|ulna/, 'forearm_l', 'forearm_r'],
  [/elbow/, 'forearm_l', 'forearm_r', true],
  [/hand|wrist|palm/, 'hand_l', 'hand_r'],
  [/arm|shoulder|upper_?arm/, 'arm_l', 'arm_r'],
  [/shin|calf|lower_?leg|tibia/, 'shin_l', 'shin_r'],
  [/knee/, 'shin_l', 'shin_r', true],
  [/foot|feet|paw|hoof|ankle|boot/, 'foot_l', 'foot_r'],
  [/thigh|upper_?leg|femur|leg/, 'thigh_l', 'thigh_r']
]

function detectSide(norm: string, xPos: number): 'l' | 'r' | null {
  if (LEFT_PAT.test(norm)) return 'l'
  if (RIGHT_PAT.test(norm)) return 'r'
  if (xPos > 0.5) return 'r'
  return xPos < -0.5 ? 'l' : null
}

function matchCentralRole(norm: string): RigBoneRole | null {
  if (norm === 'root' || norm === 'character' || norm === 'entity') return 'root'
  if (/pelvis|hips?|waist|crotch|groin/.test(norm)) return 'pelvis'
  if (/spine|abdomen|lower_?back/.test(norm)) return 'spine'
  if (/^(?:chest|torso|body|upper_?body|ribcage)$/.test(norm)) return 'chest'
  if (/^(?:head|skull|neck)$/.test(norm)) return 'head'
  if (/tail/.test(norm)) return 'tail'
  if (/cape|cloak/.test(norm)) return 'cape'
  if (/(?:^|_)(?:bow|item)(?:_|$)|weapon|sword|blade|shield|staff|rightitem|leftitem/.test(norm)) {
    return 'weapon'
  }
  return null
}

function matchSidedLimbRole(norm: string, side: 'l' | 'r', cubeCount: number): RigBoneRole | null {
  for (const [pat, left, right, needCube] of SIDE_ROLE_RULES) {
    if (needCube && cubeCount <= 0) continue
    if (pat.test(norm)) return side === 'l' ? left : right
  }
  return null
}

function resolveQuadrupedSide(norm: string, xPos: number): 'l' | 'r' {
  if (LEFT_PAT.test(norm) || norm === 'leg1' || norm === 'leg3') return 'l'
  if (RIGHT_PAT.test(norm) || norm === 'leg0' || norm === 'leg2') return 'r'
  return xPos >= 0 ? 'r' : 'l'
}

function matchQuadrupedNamedLeg(norm: string, xPos: number): RigBoneRole | null {
  if (
    /fore_?arm|forehead|arm|hand|elbow|shin|calf|lower_?leg|knee|foot|feet|paw|hoof|ankle/.test(
      norm
    )
  ) {
    return null
  }
  const isFront = /front|fore|^leg0$|^leg1$|_f[lr]$/.test(norm)
  const isBack = /back|hind|rear|^leg2$|^leg3$|_b[lr]$/.test(norm)
  if (!isFront && !isBack) return null
  const side = resolveQuadrupedSide(norm, xPos)
  return isFront ? (side === 'l' ? 'arm_l' : 'arm_r') : side === 'l' ? 'thigh_l' : 'thigh_r'
}

function summarizeBones(
  doc: SceneDocument,
  fk: ReadonlyMap<SceneNodeId, FkBoneTransform>
): Map<SceneNodeId, BoneSummary> {
  const map = new Map<SceneNodeId, BoneSummary>()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group') continue
    let cubeCount = 0
    for (const cid of node.children) {
      if ((doc.nodes[cid] as CubeNode | undefined)?.kind === 'cube') cubeCount += 1
    }
    map.set(node.id, { node, worldPos: fk.get(node.id)?.worldPos ?? node.origin, cubeCount })
  }
  return map
}

function findSymmetricPairs(summaries: readonly BoneSummary[]): [BoneSummary, BoneSummary][] {
  const used = new Set<SceneNodeId>()
  const pairs: [BoneSummary, BoneSummary][] = []
  for (let i = 0; i < summaries.length; i++) {
    const a = summaries[i]
    if (!a || used.has(a.node.id) || Math.abs(a.worldPos[0]) < 0.5) continue
    for (let j = i + 1; j < summaries.length; j++) {
      const b = summaries[j]
      if (!b || used.has(b.node.id)) continue
      const match =
        Math.abs(a.worldPos[0] + b.worldPos[0]) < 1.5 &&
        Math.abs(a.worldPos[1] - b.worldPos[1]) < 1.5 &&
        Math.abs(a.worldPos[2] - b.worldPos[2]) < 1.5
      if (!match) continue
      used.add(a.node.id)
      used.add(b.node.id)
      pairs.push(a.worldPos[0] < 0 ? [a, b] : [b, a])
      break
    }
  }
  return pairs
}

function assignPairRoles(
  pair: readonly [BoneSummary, BoneSummary] | undefined,
  pairRoles: readonly [RigBoneRole, RigBoneRole],
  roles: Record<string, RigBoneRole>
): void {
  if (!pair) return
  roles[pair[0].node.name] = pairRoles[0]
  roles[pair[1].node.name] = pairRoles[1]
}

function assignFallbackTopologyRoles(
  summaries: Map<SceneNodeId, BoneSummary>,
  roles: Record<string, RigBoneRole>
): boolean {
  const existing = new Set(Object.values(roles))
  if (
    (existing.has('arm_l') || existing.has('arm_r')) &&
    (existing.has('thigh_l') || existing.has('thigh_r'))
  ) {
    return false
  }
  const unmapped = [...summaries.values()].filter(
    (s) => (!roles[s.node.name] || roles[s.node.name] === 'custom') && s.cubeCount > 0
  )
  const pairs = findSymmetricPairs(unmapped)
  if (pairs.length < 2) return false
  const zSpread =
    Math.max(...pairs.map((p) => p[0].worldPos[2])) -
    Math.min(...pairs.map((p) => p[0].worldPos[2]))
  const isQuad = zSpread > 4 && pairs.every((p) => p[0].worldPos[1] <= 16)
  const sorted = [...pairs].sort((a, b) =>
    isQuad ? a[0].worldPos[2] - b[0].worldPos[2] : a[0].worldPos[1] - b[0].worldPos[1]
  )
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  if (isQuad) {
    assignPairRoles(first, ['arm_l', 'arm_r'], roles)
    if (last !== first) assignPairRoles(last, ['thigh_l', 'thigh_r'], roles)
    return true
  }
  assignPairRoles(first, ['thigh_l', 'thigh_r'], roles)
  if (last !== first) assignPairRoles(last, ['arm_l', 'arm_r'], roles)
  return false
}

const normalizeBoneKey = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')

const isExplicitLowerBone = (role: RigBoneRole | undefined, norm: string): boolean =>
  ((role === 'forearm_l' || role === 'forearm_r') && /forearm|lower_?arm|ulna/.test(norm)) ||
  ((role === 'shin_l' || role === 'shin_r') && /shin|calf|lower_?leg|tibia/.test(norm))

const isAuxJointName = (role: RigBoneRole | undefined, norm: string): boolean =>
  ((role === 'forearm_l' || role === 'forearm_r') && /elbow/.test(norm)) ||
  ((role === 'shin_l' || role === 'shin_r') && /knee/.test(norm))

function demoteAuxiliaryJointRoles(
  summaries: Map<SceneNodeId, BoneSummary>,
  roles: Record<string, RigBoneRole>
): void {
  const explicitLower = new Set<RigBoneRole>()
  for (const s of summaries.values()) {
    const role = roles[s.node.name]
    if (role && isExplicitLowerBone(role, normalizeBoneKey(s.node.name))) explicitLower.add(role)
  }
  for (const s of summaries.values()) {
    const role = roles[s.node.name]
    if (role && explicitLower.has(role) && isAuxJointName(role, normalizeBoneKey(s.node.name))) {
      roles[s.node.name] = 'custom'
    }
  }
}

function assignLexicalRoles(
  summaries: Map<SceneNodeId, BoneSummary>,
  roles: Record<string, RigBoneRole>
): number {
  let quadrupedNamedHits = 0
  for (const s of summaries.values()) {
    const norm = s.node.name
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
    const quadLeg = matchQuadrupedNamedLeg(norm, s.worldPos[0])
    if (quadLeg) {
      roles[s.node.name] = quadLeg
      quadrupedNamedHits += 1
      continue
    }
    const central = matchCentralRole(norm)
    if (central) {
      roles[s.node.name] = central
      continue
    }
    const side = detectSide(norm, s.worldPos[0])
    const limb = side ? matchSidedLimbRole(norm, side, s.cubeCount) : null
    roles[s.node.name] = limb ?? 'custom'
  }
  demoteAuxiliaryJointRoles(summaries, roles)
  return quadrupedNamedHits
}

function promoteCentralFallbackRoles(
  summaries: Map<SceneNodeId, BoneSummary>,
  roles: Record<string, RigBoneRole>
): void {
  const vals = Object.values(roles)
  const topCustoms = [...summaries.values()]
    .filter(
      (s) => roles[s.node.name] === 'custom' && Math.abs(s.worldPos[0]) <= 1.5 && s.cubeCount > 0
    )
    .sort((a, b) => b.worldPos[1] - a.worldPos[1])
  let idx = 0
  const headCandidate = topCustoms[idx]
  if (!vals.includes('head') && headCandidate) {
    roles[headCandidate.node.name] = 'head'
    idx += 1
  }
  const chestCandidate = topCustoms[idx]
  if (!vals.includes('chest') && !vals.includes('pelvis') && chestCandidate) {
    roles[chestCandidate.node.name] = 'chest'
  }
}

function classifySkeletonKind(
  roles: Readonly<Record<string, RigBoneRole>>,
  quadrupedSignals: boolean
): RigSkeletonKind {
  const roleSet = new Set(Object.values(roles))
  const hasArms = roleSet.has('arm_l') && roleSet.has('arm_r')
  const hasLegs = roleSet.has('thigh_l') && roleSet.has('thigh_r')
  if (quadrupedSignals && hasArms && hasLegs) return 'quadruped'
  const hasLowerSeg =
    roleSet.has('forearm_l') ||
    roleSet.has('forearm_r') ||
    roleSet.has('shin_l') ||
    roleSet.has('shin_r')
  if (hasArms && hasLegs) return hasLowerSeg ? 'humanoid_14' : 'humanoid_6'
  return 'custom'
}

function findRoleBone(
  roles: Readonly<Record<string, RigBoneRole>>,
  role: RigBoneRole
): string | undefined {
  for (const [name, r] of Object.entries(roles)) {
    if (r === role) return name
  }
  return undefined
}

function buildCustomChains(doc: SceneDocument): RigIkChain[] {
  const chains: RigIkChain[] = []
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group' || chains.length >= 4) continue
    const child = node.children
      .map((cid) => doc.nodes[cid])
      .find((c): c is BoneGroupNode => c?.kind === 'group')
    if (!child) continue
    const grand = child.children
      .map((cid) => doc.nodes[cid])
      .find((c): c is BoneGroupNode => c?.kind === 'group')
    chains.push({
      id: `chain_${chains.length}`,
      name: node.name,
      bones: grand ? [node.name, child.name] : [node.name],
      effector: grand ? grand.name : child.name,
      poleVector: [0, 0, 1]
    })
  }
  return chains
}

type ChainSpecTuple = readonly [string, string, RigBoneRole, RigBoneRole, RigBoneRole, Vec3]

function buildIkChains(
  doc: SceneDocument,
  roles: Readonly<Record<string, RigBoneRole>>,
  kind: RigSkeletonKind
): RigIkChain[] {
  if (kind === 'custom') return buildCustomChains(doc)
  const q = kind === 'quadruped'
  const specs: readonly ChainSpecTuple[] = [
    ['left_arm', q ? 'Front Left Leg' : 'Left Arm', 'arm_l', 'forearm_l', 'hand_l', [0, 0, 1]],
    ['right_arm', q ? 'Front Right Leg' : 'Right Arm', 'arm_r', 'forearm_r', 'hand_r', [0, 0, 1]],
    ['left_leg', q ? 'Back Left Leg' : 'Left Leg', 'thigh_l', 'shin_l', 'foot_l', [0, 0, -1]],
    ['right_leg', q ? 'Back Right Leg' : 'Right Leg', 'thigh_r', 'shin_r', 'foot_r', [0, 0, -1]]
  ]
  const chains: RigIkChain[] = []
  for (const [id, name, up, low, tip, poleVector] of specs) {
    const upper = findRoleBone(roles, up)
    if (!upper) continue
    const lower = findRoleBone(roles, low)
    const tipBone = findRoleBone(roles, tip)
    chains.push({
      id,
      name,
      bones: lower ? [upper, lower] : [upper],
      effector: tipBone ?? lower ?? upper,
      poleVector
    })
  }
  return chains
}

/** 根据模型骨骼命名与几何拓扑自动推导 RigPhysicsMeta（分类、IK 链、限位与质量密度）。 */
export function inferRigPhysicsMeta(
  doc: SceneDocument,
  profile?: ModelFormatProfile
): RigPhysicsMeta {
  const fk = solveSceneForwardKinematics(doc, { eulerOrder: profile?.eulerOrder })
  const summaries = summarizeBones(doc, fk)
  const boneRoles: Record<string, RigBoneRole> = {}
  const quadNamed = assignLexicalRoles(summaries, boneRoles)
  const quadTopo = assignFallbackTopologyRoles(summaries, boneRoles)
  promoteCentralFallbackRoles(summaries, boneRoles)
  const skeletonKind = classifySkeletonKind(boneRoles, quadNamed >= 4 || quadTopo)
  const ikChains = buildIkChains(doc, boneRoles, skeletonKind)
  const jointLimits: Record<string, RigJointLimit> = {}
  const massOverrides: Record<string, RigMassOverride> = {}
  for (const [boneName, role] of Object.entries(boneRoles)) {
    const limit = DEFAULT_LIMITS[role]
    if (limit) jointLimits[boneName] = limit
    const density = DEFAULT_DENSITY[role]
    if (density !== undefined) massOverrides[boneName] = { density }
  }
  return {
    version: 1,
    skeletonKind,
    boneRoles,
    ikChains,
    jointLimits,
    massOverrides,
    fulcrumSensitivity: 0.5
  }
}
