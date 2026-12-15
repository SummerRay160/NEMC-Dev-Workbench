/** IK 双骨解析求解、单骨 Aim-IK 回退与基础 FK 姿态构造辅助。 */
import {
  quatFromEuler,
  solveSceneForwardKinematics,
  solveSingleBoneAimIk,
  solveTwoBoneIk,
  type AnimationClip,
  type BoneGroupNode,
  type EulerOrder,
  type FkBoneTransform,
  type ModelFormatProfile,
  type RigIkChain,
  type RigPhysicsMeta,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import type { EvaluatedBonePose } from '../viewport-eval/animation-pose-eval'
import {
  findFkByBoneName,
  findGroupNodeByName,
  resolveBoneAnimRotationDelta,
  resolveChainDistalEndPos,
  upsertBoneRotationKeyframe,
  type IkSolvedUpdate
} from './ik-keyframe-ops'
import {
  computeOrthogonalBendDir,
  resolveChainPoleRefWorldQuat,
  transformLocalPoleToWorld
} from './ik-pole-space'

interface LimbSolveBaseCtx {
  readonly rigMeta: RigPhysicsMeta
  readonly upperName: string
  readonly upperNode: BoneGroupNode
  readonly upperFk: FkBoneTransform
  readonly parentFk: FkBoneTransform | undefined
  readonly endPos: Vec3
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly targetWorldPos: Vec3
  readonly order: EulerOrder
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly lastDragEulers?: Map<string, Vec3>
}

function solveSingleBoneFallback(ctx: LimbSolveBaseCtx): IkSolvedUpdate {
  const solved = solveSingleBoneAimIk({
    rootPos: ctx.upperFk.worldPos,
    endPos: ctx.endPos,
    targetPos: ctx.targetWorldPos,
    parentWorldQuat: ctx.parentFk?.worldQuat,
    currentWorldQuat: ctx.upperFk.worldQuat,
    baseLocalQuat: quatFromEuler(ctx.upperNode.rotation, ctx.order),
    limit: ctx.rigMeta.jointLimits[ctx.upperName],
    eulerOrder: ctx.order
  })
  const deg = resolveBoneAnimRotationDelta({
    ...ctx,
    boneName: ctx.upperName,
    totalEuler: solved.eulerDeg,
    totalQuat: quatFromEuler(solved.eulerDeg, ctx.order),
    baseEuler: ctx.upperNode.rotation
  })
  return {
    nextClip: upsertBoneRotationKeyframe(ctx.clip, ctx.upperName, { ...ctx, deg }),
    clampedBones: new Set<string>(solved.clamped ? [ctx.upperName] : [])
  }
}

function solveTwoBoneBranch(
  ctx: LimbSolveBaseCtx & {
    readonly doc: SceneDocument
    readonly lowerName: string
    readonly poleVector: Vec3
    readonly prevBendDir?: Vec3
    readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  }
): IkSolvedUpdate | null {
  const lowerNode = findGroupNodeByName(ctx.doc, ctx.lowerName)
  const lowerFk = findFkByBoneName(ctx.fkMap, ctx.lowerName)
  if (!lowerNode || !lowerFk) return null
  const solved = solveTwoBoneIk({
    rootPos: ctx.upperFk.worldPos,
    midPos: lowerFk.worldPos,
    endPos: ctx.endPos,
    targetPos: ctx.targetWorldPos,
    poleVector: ctx.poleVector,
    prevBendDir: ctx.prevBendDir,
    parentWorldQuat: ctx.parentFk?.worldQuat,
    upperCurrentWorldQuat: ctx.upperFk.worldQuat,
    lowerCurrentWorldQuat: lowerFk.worldQuat,
    upperBaseLocalQuat: quatFromEuler(ctx.upperNode.rotation, ctx.order),
    lowerBaseLocalQuat: quatFromEuler(lowerNode.rotation, ctx.order),
    upperLimit: ctx.rigMeta.jointLimits[ctx.upperName],
    lowerLimit: ctx.rigMeta.jointLimits[ctx.lowerName],
    eulerOrder: ctx.order
  })
  const writeRot = (clip: AnimationClip, entry: readonly [string, Vec3, Vec3]) =>
    upsertBoneRotationKeyframe(clip, entry[0], {
      ...ctx,
      deg: resolveBoneAnimRotationDelta({
        ...ctx,
        boneName: entry[0],
        totalEuler: entry[2],
        totalQuat: quatFromEuler(entry[2], ctx.order),
        baseEuler: entry[1]
      })
    })
  const c1 = writeRot(ctx.clip, [ctx.upperName, ctx.upperNode.rotation, solved.upperEulerDeg])
  return {
    nextClip: writeRot(c1, [ctx.lowerName, lowerNode.rotation, solved.lowerEulerDeg]),
    clampedBones: new Set<string>(solved.clamped ? [ctx.upperName, ctx.lowerName] : []),
    solvedBendDir: computeOrthogonalBendDir(
      ctx.upperFk.worldPos,
      solved.solvedMidPos,
      ctx.targetWorldPos
    )
  }
}

export function solveTwoOrAimIkUpdate(ctx: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly chain: RigIkChain
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly targetWorldPos: Vec3
  readonly poleVector: Vec3
  readonly prevBendDir?: Vec3
  readonly order: EulerOrder
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly lastDragEulers?: Map<string, Vec3>
}): IkSolvedUpdate | null {
  const upperName = ctx.chain.bones[0]
  const upperNode = upperName ? findGroupNodeByName(ctx.doc, upperName) : null
  const upperFk = upperName ? findFkByBoneName(ctx.fkMap, upperName) : undefined
  const endPos = resolveChainDistalEndPos(ctx.doc, ctx.fkMap, ctx.chain)
  if (!upperName || !upperNode || !upperFk || !endPos) return null
  const parentFk = upperNode.parentId ? ctx.fkMap.get(upperNode.parentId) : undefined
  const lowerName = ctx.chain.bones[1]
  if (ctx.chain.bones.length < 2 || !lowerName) {
    return solveSingleBoneFallback({ ...ctx, upperName, upperNode, upperFk, parentFk, endPos })
  }
  const refWorldQuat = resolveChainPoleRefWorldQuat({
    doc: ctx.doc,
    rigMeta: ctx.rigMeta,
    fkMap: ctx.fkMap,
    chain: ctx.chain
  })
  return solveTwoBoneBranch({
    ...ctx,
    poleVector: transformLocalPoleToWorld(ctx.poleVector, refWorldQuat),
    upperName,
    lowerName,
    upperNode,
    upperFk,
    parentFk,
    endPos
  })
}

export function buildBaseFkState(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile
  readonly basePoses: ReadonlyMap<string, EvaluatedBonePose>
}) {
  const eulerOrder = opts.profile?.eulerOrder ?? 'ZYX'
  const fkMap = solveSceneForwardKinematics(opts.doc, { poses: opts.basePoses, eulerOrder })
  return { eulerOrder, fkMap }
}
