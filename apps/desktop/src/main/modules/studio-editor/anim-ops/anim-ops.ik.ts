/** FBIK 效应器链构建、躯干/视线求解选项与骨骼角色查找。 */
import type {
  BoneGroupNode,
  FbikEffector,
  FbikRigContext,
  FbikSolveOptions,
  RigBoneRole,
  RigPhysicsMeta,
  SceneDocument
} from '@workbench/mc-model-anim-engine'
import type { AnimPoseIkInput } from '../../../../shared/dto/studio-editor'

function resolveChainEffectorBone(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  chain: 'arm_l' | 'arm_r' | 'leg_l' | 'leg_r'
) {
  const chainIdMap = {
    arm_l: 'left_arm',
    arm_r: 'right_arm',
    leg_l: 'left_leg',
    leg_r: 'right_leg'
  }
  const ikChain = meta.ikChains.find((c) => c.id === chainIdMap[chain])
  const solverMode = chain.startsWith('leg') ? ('two_bone' as const) : ('ccd' as const)
  if (ikChain) {
    return {
      boneName: ikChain.effector,
      solverMode,
      chainLength: Math.max(2, ikChain.bones.length)
    }
  }
  const roleMap: Record<typeof chain, readonly RigBoneRole[]> = {
    arm_l: ['hand_l', 'forearm_l', 'arm_l'],
    arm_r: ['hand_r', 'forearm_r', 'arm_r'],
    leg_l: ['foot_l', 'shin_l', 'thigh_l'],
    leg_r: ['foot_r', 'shin_r', 'thigh_r']
  }
  for (const role of roleMap[chain]) {
    const hit = Object.entries(meta.boneRoles).find(([, r]) => r === role)?.[0]
    if (hit) return { boneName: hit, solverMode, chainLength: 2 }
  }
  const fbName = { arm_l: 'leftArm', arm_r: 'rightArm', leg_l: 'leftLeg', leg_r: 'rightLeg' }[
    chain
  ].toLowerCase()
  const fb = Object.values(doc.nodes).find(
    (n): n is BoneGroupNode => n.kind === 'group' && n.name.toLowerCase() === fbName
  )
  return fb ? { boneName: fb.name, solverMode: 'ccd' as const, chainLength: 1 } : null
}

export function buildFbikEffectors(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  limbs: AnimPoseIkInput['limbs']
): FbikEffector[] {
  const out: FbikEffector[] = []
  for (const limb of limbs ?? []) {
    const resolved = resolveChainEffectorBone(doc, meta, limb.chain)
    if (!resolved) continue
    out.push({
      boneName: resolved.boneName,
      targetPos: [...limb.targetWorld],
      solverMode: resolved.solverMode,
      chainLength: resolved.chainLength,
      weight: limb.blend ?? 1,
      ...(limb.poleDirection ? { poleVector: [...limb.poleDirection] } : {})
    })
  }
  return out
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
