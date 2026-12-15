/** FBIK 效应器链构建、躯干/视线求解选项与骨骼角色查找。 */
import {
  diagnosePoseKinematics,
  fbikTipNameOf,
  needsVirtualDistalTip,
  type BoneGroupNode,
  type EulerOrder,
  type EvaluatedBonePose,
  type FbikEffector,
  type FbikRigContext,
  type FbikSolveOptions,
  type RigBoneRole,
  type RigPhysicsMeta,
  type SceneDocument,
  type SceneNode,
  type SceneNodeId,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import type { AnimPoseIkInput } from '../../../../shared/dto/studio-editor'

function resolveChainEffectorBone(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  chain: 'arm_l' | 'arm_r' | 'leg_l' | 'leg_r'
): {
  readonly boneName: string
  readonly solverMode: 'two_bone' | 'ccd'
  readonly chainLength: number
  readonly poleVector?: Vec3
} | null {
  const chainIdMap = {
    arm_l: 'left_arm',
    arm_r: 'right_arm',
    leg_l: 'left_leg',
    leg_r: 'right_leg'
  }
  const ikChain = meta.ikChains.find((c) => c.id === chainIdMap[chain])
  if (ikChain) {
    const useTip = needsVirtualDistalTip(ikChain)
    const tipName = fbikTipNameOf(ikChain.id)
    const hasTipInDoc = useTip && Boolean(doc.nodes[tipName])
    const isTwoBone = ikChain.bones.length >= 2
    return {
      boneName: hasTipInDoc ? tipName : ikChain.effector,
      solverMode: isTwoBone ? 'two_bone' : 'ccd',
      chainLength: Math.max(1, ikChain.bones.length),
      poleVector: ikChain.poleVector
    }
  }
  const defaultPole: Vec3 = chain.startsWith('arm') ? [0, 0, 1] : [0, 0, -1]
  const roleMap: Record<typeof chain, readonly RigBoneRole[]> = {
    arm_l: ['hand_l', 'forearm_l', 'arm_l'],
    arm_r: ['hand_r', 'forearm_r', 'arm_r'],
    leg_l: ['foot_l', 'shin_l', 'thigh_l'],
    leg_r: ['foot_r', 'shin_r', 'thigh_r']
  }
  for (const role of roleMap[chain]) {
    const hit = Object.entries(meta.boneRoles).find(([, r]) => r === role)?.[0]
    if (hit)
      return { boneName: hit, solverMode: 'two_bone', chainLength: 2, poleVector: defaultPole }
  }
  const fbName = { arm_l: 'leftArm', arm_r: 'rightArm', leg_l: 'leftLeg', leg_r: 'rightLeg' }[
    chain
  ].toLowerCase()
  const fb = Object.values(doc.nodes).find(
    (n): n is BoneGroupNode => n.kind === 'group' && n.name.toLowerCase() === fbName
  )
  return fb ? { boneName: fb.name, solverMode: 'ccd', chainLength: 1 } : null
}

export function buildFbikEffectors(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  opts: {
    readonly limbs: AnimPoseIkInput['limbs']
    readonly lockTorso?: boolean
  }
): FbikEffector[] {
  const out: FbikEffector[] = []
  const torsoFollow = opts.lockTorso === false
  for (const limb of opts.limbs ?? []) {
    const resolved = resolveChainEffectorBone(doc, meta, limb.chain)
    if (!resolved) continue
    const pole = limb.poleDirection ? [...limb.poleDirection] : resolved.poleVector
    out.push({
      boneName: resolved.boneName,
      targetPos: [...limb.targetWorld],
      solverMode: resolved.solverMode,
      chainLength: resolved.chainLength,
      weight: limb.blend ?? 1,
      torsoFollow,
      ...(pole ? { poleVector: [...pole] as Vec3 } : {})
    })
  }
  return out
}

function findGroupNodeByName(doc: SceneDocument, boneName: string): BoneGroupNode | null {
  const lower = boneName.toLowerCase()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'group' && node.name.toLowerCase() === lower) return node
  }
  return null
}

function ancestorChainOf(doc: SceneDocument, nodeId: SceneNodeId): SceneNodeId[] {
  const chain: SceneNodeId[] = []
  let cur: SceneNodeId | null = nodeId
  let guard = 0
  while (cur && guard < 128) {
    chain.push(cur)
    const node: SceneNode | undefined = doc.nodes[cur]
    cur = node?.parentId ?? null
    guard += 1
  }
  chain.reverse()
  return chain
}

/** 计算骨盆与左右大腿骨骼的最近公共祖先（标准基岩版骨架即 root），用于全身贴地不穿模。 */
export function findGroundShiftBone(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  pelvisName: string | null
): string | null {
  const thighL = findBoneByRoleOrName({
    doc,
    meta,
    roles: ['thigh_l'],
    fallbackNames: ['leftLeg', 'left_leg']
  })
  const thighR = findBoneByRoleOrName({
    doc,
    meta,
    roles: ['thigh_r'],
    fallbackNames: ['rightLeg', 'right_leg']
  })
  const targetNames = [pelvisName, thighL, thighR].filter((n): n is string => Boolean(n))
  const chains = targetNames
    .map((name) => findGroupNodeByName(doc, name))
    .filter((n): n is BoneGroupNode => n !== null)
    .map((n) => ancestorChainOf(doc, n.id))
  if (chains.length === 0) return pelvisName
  let lcaId: SceneNodeId | null = null
  const firstChain = chains[0] ?? []
  for (let depth = 0; depth < firstChain.length; depth++) {
    const candidate = firstChain[depth]
    if (!candidate || !chains.every((c) => c[depth] === candidate)) break
    lcaId = candidate
  }
  const lcaNode = lcaId ? doc.nodes[lcaId] : null
  return lcaNode?.kind === 'group' ? lcaNode.name : pelvisName
}

const round4 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(4)))

/** 计算脚底最低 Y 并将位移量写回双腿与骨盆的公共祖先骨骼，使双脚贴合地面。 */
export function applyGroundFeetShift(opts: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly groundBoneName: string | null
  readonly poses: Map<string, EvaluatedBonePose>
  readonly order: EulerOrder
}): number {
  if (!opts.groundBoneName) return 0
  const diag = diagnosePoseKinematics({
    doc: opts.doc,
    poses: opts.poses,
    rigMeta: opts.rigMeta,
    stanceBasePose: opts.stanceBasePose,
    eulerOrder: opts.order,
    groundY: 0
  })
  const footMinY = diag.footMinY ?? diag.lowestVertexY
  if (Math.abs(footMinY) <= 1e-4) return 0
  const deltaY = round4(-footMinY)
  const prev = opts.poses.get(opts.groundBoneName)
  const pos = prev?.position ?? [0, 0, 0]
  opts.poses.set(opts.groundBoneName, { ...prev, position: [pos[0], pos[1] + deltaY, pos[2]] })
  return deltaY
}

export function findBoneByRoleOrName(opts: {
  readonly doc: SceneDocument
  readonly meta: RigPhysicsMeta
  readonly roles: readonly RigBoneRole[]
  readonly fallbackNames: readonly string[]
}): string | null {
  for (const role of opts.roles) {
    const found = Object.entries(opts.meta.boneRoles).find(([, r]) => r === role)?.[0]
    if (found) return found
  }
  for (const fb of opts.fallbackNames) {
    const node = Object.values(opts.doc.nodes).find(
      (n): n is BoneGroupNode => n.kind === 'group' && n.name.toLowerCase() === fb.toLowerCase()
    )
    if (node) return node.name
  }
  return null
}

function buildChestSolveOpts(
  chest: NonNullable<AnimPoseIkInput['chest']>
): Partial<FbikSolveOptions> {
  const stiffness = chest.stiffness ?? 0
  if (chest.mode === 'chest_move' && chest.targetWorld) {
    return {
      chestPull: {
        targetWorldPos: [...chest.targetWorld],
        spineComplianceWeight: 1 - (chest.stiffness ?? 0.35)
      }
    }
  }
  if (chest.mode === 'aim' || chest.rotationDeg) {
    return {
      torsoAim: {
        ...(chest.targetWorld ? { targetPos: [...chest.targetWorld] } : {}),
        ...(chest.rotationDeg ? { deltaEulerDeg: [...chest.rotationDeg] } : {}),
        weight: 1 - stiffness
      }
    }
  }
  return {}
}

export function buildSolveOptions(
  input: AnimPoseIkInput,
  ws: FbikSolveOptions['workspace'],
  fbikCtx: FbikRigContext
): FbikSolveOptions {
  const chestOpts = input.chest ? buildChestSolveOpts(input.chest) : {}
  return {
    workspace: ws,
    maxIterations: 24,
    tolerance: 1e-3,
    ...chestOpts,
    ...(input.pelvis?.rotationDeg
      ? { pelvisRotate: { deltaEulerDeg: [...input.pelvis.rotationDeg] } }
      : {}),
    ...(input.head?.lookAtWorld && fbikCtx.headBoneIndex >= 0
      ? { lookAt: { targetPos: [...input.head.lookAtWorld], weight: 1 } }
      : {}),
    ...(input.groundFeet ? { groundY: 0 } : {})
  }
}
