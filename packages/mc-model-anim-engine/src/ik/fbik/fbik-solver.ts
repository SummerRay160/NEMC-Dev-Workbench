/** 零堆分配全身体逆运动学（FBIK）求解器，支持双骨解析腿部 IK、地面约束、限位与 LookAt。 */
import { solveSceneFkIntoBuffers } from '../../math'
import {
  clampPelvisForChestPull,
  constrainPelvisForGroundedLegs,
  solveChestPullUnpinnedLegs,
  solveTwoBoneLegEffector
} from './fbik-leg-ik'
import { createFbikRigContext, createFbikWorkspace } from './fbik-rig-context'
import type {
  FbikEffector,
  FbikRigContext,
  FbikSolveOptions,
  FbikSolveResult,
  FbikWorkspace
} from './fbik-types'
import {
  applyChestPullPelvisTranslation,
  applyPelvisRotationConstraint,
  computeChestPullSpineAndPelvisTarget,
  encodePoseConstraintsToBuffers,
  hasActivePoseControl,
  runActiveTorsoAimPass,
  stepStabilizedHeadLookAt
} from './fbik-pose-controls'
import { compileFbikEffectorChains, initEffectiveTargets } from './fbik-effector-compile'
import {
  EFF_FLAG_PIN_POS,
  EFF_FLAG_TORSO_FOLLOW,
  EFF_FLAG_TWO_BONE,
  EFF_FLAG_UNDER_SPINE,
  SC_AIM_WEIGHT,
  SC_AUX_SLOT,
  SC_CHEST_PULL_ACTIVE,
  SC_DAMPING,
  SC_EFF_COUNT,
  SC_EFF_SLOT,
  SC_FILTER_MASK,
  SC_GROUND_Y,
  SC_HAS_GROUND_Y,
  SC_LOCK_PELVIS_LEGS,
  SC_MAX_RESIDUAL,
  SC_MEAN_RESIDUAL,
  SC_SPINE_RECOVERY_ACTIVE,
  SC_TOLERANCE
} from './fbik-scratch-layout'
import { runCoupledSpinePass } from './fbik-spine-pass'
import {
  classifyLegEffectorSide,
  isSpineBoundaryBone,
  updateSubtreeFkFast
} from './fbik-torso-follow'
import {
  applyConjugatedDeltaToBuf,
  clampQuatBufferSwingTwist,
  rotateScratchVec17ByQuat,
  writeAntiparallelAxis11
} from '../joint-limits'

export { createFbikRigContext, createFbikWorkspace }

type EffList = readonly FbikEffector[]
type RigCtx = FbikRigContext
type SolveOpts = FbikSolveOptions

function applyAimPairRotation(rigCtx: FbikRigContext, ws: FbikWorkspace, boneIdx: number): void {
  const sc = ws.stepScratch
  const cLen = Math.sqrt(
    (sc[11] as number) ** 2 + (sc[12] as number) ** 2 + (sc[13] as number) ** 2
  )
  const tLen = Math.sqrt(
    (sc[14] as number) ** 2 + (sc[15] as number) ** 2 + (sc[16] as number) ** 2
  )
  if (cLen <= 1e-6 || tLen <= 1e-6) return
  for (let k = 0; k < 3; k++) {
    sc[11 + k] = (sc[11 + k] as number) / cLen
    sc[14 + k] = (sc[14 + k] as number) / tLen
  }
  let rawDot = 0
  for (let k = 0; k < 3; k++) rawDot += (sc[11 + k] as number) * (sc[14 + k] as number)
  const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot
  if (dot > 1 - 1e-10) return
  sc[21] = (sc[12] as number) * (sc[16] as number) - (sc[13] as number) * (sc[15] as number)
  sc[22] = (sc[13] as number) * (sc[14] as number) - (sc[11] as number) * (sc[16] as number)
  sc[23] = (sc[11] as number) * (sc[15] as number) - (sc[12] as number) * (sc[14] as number)
  let aLen = Math.sqrt((sc[21] as number) ** 2 + (sc[22] as number) ** 2 + (sc[23] as number) ** 2)
  if (aLen <= 1e-8) {
    writeAntiparallelAxis11(sc)
    aLen = sc[24] as number
  }
  const half = Math.acos(dot) * (sc[0] as number) * 0.5
  const s = Math.sin(half) / aLen
  for (let k = 0; k < 3; k++) sc[17 + k] = (sc[21 + k] as number) * s
  sc[20] = Math.cos(half)
  sc[29] = boneIdx
  sc[30] = rigCtx.hierarchy.parentIndices[boneIdx] as number
  applyConjugatedDeltaToBuf(ws.localPose.localQuat, ws.fkWorkspace.worldQuats, sc)
  if (rigCtx.limitSpecs[boneIdx])
    clampQuatBufferSwingTwist(ws.localPose.localQuat, boneIdx * 4, rigCtx.limitSpecs[boneIdx])
  updateSubtreeFkFast(rigCtx, ws, boneIdx)
}

function measureResidualsAndCheck(ws: FbikWorkspace): boolean {
  const wp = ws.fkWorkspace.worldPos
  const tgts = ws.effectiveTargets
  const tol = ws.stepScratch[SC_TOLERANCE] as number
  let sum = 0
  let maxRes = 0
  let active = 0
  ws.effectorResiduals.fill(0)
  for (let e = 0; e < (ws.stepScratch[SC_EFF_COUNT] as number); e++) {
    const bIdx = ws.effectorBoneIndices[e] as number
    if (bIdx < 0) continue
    let sq = 0
    for (let k = 0; k < 3; k++)
      sq += ((tgts[e * 3 + k] as number) - (wp[bIdx * 3 + k] as number)) ** 2
    const res = (ws.effectorResiduals[e] = Math.sqrt(sq))
    if (res > maxRes) maxRes = res
    sum += res
    active += 1
  }
  ws.stepScratch[SC_MAX_RESIDUAL] = maxRes
  ws.stepScratch[SC_MEAN_RESIDUAL] = active > 0 ? sum / active : 0
  return maxRes <= tol
}

function applyPinnedTranslation(rigCtx: FbikRigContext, ws: FbikWorkspace, effSlot: number): void {
  const { stepScratch: sc, fkWorkspace: fk, localPose: lp, effectiveTargets: tgts } = ws
  const effIdx = ws.effectorBoneIndices[effSlot] as number
  const eff3 = effIdx * 3
  for (let k = 0; k < 3; k++)
    sc[17 + k] =
      ((tgts[effSlot * 3 + k] as number) - (fk.worldPos[eff3 + k] as number)) * (sc[0] as number)
  const pIdx = rigCtx.hierarchy.parentIndices[effIdx] as number
  sc[20] = -1
  if (pIdx >= 0) rotateScratchVec17ByQuat(fk.worldQuats, pIdx * 4, sc)
  for (let k = 0; k < 3; k++)
    lp.localPos[eff3 + k] = (lp.localPos[eff3 + k] as number) + (sc[17 + k] as number)
  updateSubtreeFkFast(rigCtx, ws, effIdx)
}

function runAimChainPass(rigCtx: FbikRigContext, ws: FbikWorkspace): void {
  const sc = ws.stepScratch,
    index = sc[SC_EFF_SLOT] as number,
    eb = ws.internal.compiledEffectors,
    follow = ((eb.flags[index] as number) & EFF_FLAG_TORSO_FOLLOW) !== 0,
    baseWeight = (eb.floats[index * 4] as number) * (sc[SC_DAMPING] as number),
    stride = ws.boneCount > 1 ? ws.boneCount : 1,
    eff3 = (ws.effectorBoneIndices[index] as number) * 3,
    wp = ws.fkWorkspace.worldPos
  for (let k = 0; k < (ws.chainLengths[index] as number); k++) {
    const bIdx = ws.chainIndices[index * stride + k] as number
    if (follow && isSpineBoundaryBone(rigCtx, bIdx)) break
    const stiff = rigCtx.stiffness[bIdx] as number
    if (stiff >= 0.999) continue
    for (let c = 0; c < 3; c++) {
      sc[11 + c] = (wp[eff3 + c] as number) - (wp[bIdx * 3 + c] as number)
      sc[14 + c] = (ws.effectiveTargets[index * 3 + c] as number) - (wp[bIdx * 3 + c] as number)
    }
    const rw = baseWeight * (1 - stiff * 0.65)
    sc[SC_AIM_WEIGHT] = rw < 0 ? 0 : rw > 1 ? 1 : rw
    applyAimPairRotation(rigCtx, ws, bIdx)
  }
}

function runEffectorPass(rigCtx: FbikRigContext, ws: FbikWorkspace): void {
  const sc = ws.stepScratch,
    index = sc[SC_EFF_SLOT] as number
  if (sc[SC_LOCK_PELVIS_LEGS] === 1 && classifyLegEffectorSide(rigCtx, ws, index) !== 0) return
  const eb = ws.internal.compiledEffectors,
    flags = eb.flags[index] as number,
    weight = eb.floats[index * 4] as number
  if ((ws.effectorBoneIndices[index] as number) < 0 || weight <= 1e-6) return
  if ((flags & EFF_FLAG_TWO_BONE) !== 0 && (ws.chainLengths[index] as number) >= 2)
    return solveTwoBoneLegEffector(rigCtx, ws)
  if ((flags & EFF_FLAG_PIN_POS) !== 0) {
    sc[SC_AIM_WEIGHT] = weight * (sc[SC_DAMPING] as number)
    applyPinnedTranslation(rigCtx, ws, index)
  }
  runAimChainPass(rigCtx, ws)
}

function loadInitialFkState(ctx: FbikRigContext, opts: FbikSolveOptions): void {
  const ws = opts.workspace
  const lp = ws.localPose
  lp.localPos.set(opts.initialLocalPos ?? ctx.restLocalPos)
  lp.localQuat.set(opts.initialLocalQuats ?? ctx.restLocalQuats)
  lp.localScale.set(ctx.restLocalScale)
  if (!opts.initialLocalPos && !opts.initialLocalQuats) {
    const restFk = ctx.internal.restFk
    ws.fkWorkspace.worldPos.set(restFk.worldPos)
    ws.fkWorkspace.worldQuats.set(restFk.worldQuats)
    ws.fkWorkspace.worldMats.set(restFk.worldMats)
  } else {
    solveSceneFkIntoBuffers(ctx.hierarchy, lp, ws.fkWorkspace)
  }
}

function prepareFbikIterationBuffers(
  ctx: FbikRigContext,
  effs: EffList,
  opts: FbikSolveOptions
): number {
  const ws = opts.workspace
  const sc = ws.stepScratch
  const rawDamp = opts.damping ?? 0.85
  sc[SC_DAMPING] = rawDamp < 0.05 ? 0.05 : rawDamp > 1 ? 1 : rawDamp
  sc[SC_HAS_GROUND_Y] = opts.groundY !== undefined ? 1 : 0
  sc[SC_GROUND_Y] = opts.groundY ?? 0
  sc[SC_TOLERANCE] = opts.tolerance ?? 1e-3
  loadInitialFkState(ctx, opts)
  const effCount = compileFbikEffectorChains(ctx, effs, ws)
  encodePoseConstraintsToBuffers(ctx, opts)
  initEffectiveTargets(effs, effCount, ws)
  const eb = ws.internal.compiledEffectors
  eb.nextBendValid.fill(0)
  if (!opts.initialLocalPos && !opts.initialLocalQuats) eb.prevBendValid.fill(0)
  constrainPelvisForGroundedLegs(ctx, effs, ws)
  return effCount
}

function commitSolvedBendHistory(ws: FbikWorkspace, effCount: number): void {
  const eb = ws.internal.compiledEffectors
  for (let e = 0; e < effCount; e++) {
    if (eb.nextBendValid[e] !== 1) continue
    const p3 = e * 3
    for (let k = 0; k < 3; k++) eb.prevBendDirs[p3 + k] = eb.nextBendDirs[p3 + k] as number
    eb.prevBendValid[e] = 1
  }
}

function runEffectorsByMask(rigCtx: FbikRigContext, effectors: EffList, ws: FbikWorkspace): void {
  const effCount = ws.stepScratch[SC_EFF_COUNT] as number
  const mask = ws.stepScratch[SC_FILTER_MASK] as number
  const wantSet = ws.stepScratch[SC_AUX_SLOT] === 1
  const flags = ws.internal.compiledEffectors.flags
  for (let e = 0; e < effCount; e++) {
    const has = ((flags[e] as number) & mask) !== 0
    if (!effectors[e] || has !== wantSet) continue
    ws.stepScratch[SC_EFF_SLOT] = e
    runEffectorPass(rigCtx, ws)
  }
}

function runIterationPasses(rigCtx: FbikRigContext, effectors: EffList, ws: FbikWorkspace): void {
  const isCp = ws.stepScratch[SC_CHEST_PULL_ACTIVE] === 1
  let directTorso = true
  if (isCp && ws.result.iterations <= 1) {
    computeChestPullSpineAndPelvisTarget(rigCtx, ws)
    clampPelvisForChestPull(rigCtx, effectors, ws)
    applyChestPullPelvisTranslation(rigCtx, ws)
  } else if (!isCp) {
    ws.stepScratch[SC_FILTER_MASK] = EFF_FLAG_PIN_POS
    ws.stepScratch[SC_AUX_SLOT] = 1
    runEffectorsByMask(rigCtx, effectors, ws)
    applyPelvisRotationConstraint(rigCtx, ws)
    directTorso = runActiveTorsoAimPass(rigCtx, ws)
  }
  ws.stepScratch[SC_FILTER_MASK] = EFF_FLAG_PIN_POS
  ws.stepScratch[SC_AUX_SLOT] = 0
  runEffectorsByMask(rigCtx, effectors, ws)
  if (isCp) solveChestPullUnpinnedLegs(rigCtx, ws)
  else if (!directTorso && runCoupledSpinePass(rigCtx, effectors, ws)) {
    ws.stepScratch[SC_FILTER_MASK] = EFF_FLAG_UNDER_SPINE
    ws.stepScratch[SC_AUX_SLOT] = 1
    runEffectorsByMask(rigCtx, effectors, ws)
  }
  stepStabilizedHeadLookAt(rigCtx, ws)
}

/** 零堆分配全身体 IK 迭代求解器：结果复用 workspace 预分配 TypedArray 缓冲区与结果对象。 */
export function solveFullBodyIk(ctx: RigCtx, effs: EffList, opts: SolveOpts): FbikSolveResult {
  const ws = opts.workspace
  const rawIt = opts.maxIterations ?? 16
  const maxIter = rawIt > 1 ? Math.floor(rawIt) : 1
  ws.stepScratch[SC_EFF_COUNT] = prepareFbikIterationBuffers(ctx, effs, opts)
  const needPoseSettle = hasActivePoseControl(ws)
  ws.result.converged = false
  for (let it = 0; it < maxIter; it++) {
    ws.result.iterations = it + 1
    ws.stepScratch[SC_SPINE_RECOVERY_ACTIVE] = 0
    runIterationPasses(ctx, effs, ws)
    const done = measureResidualsAndCheck(ws)
    if (done && (!needPoseSettle || it >= 6) && ws.stepScratch[SC_SPINE_RECOVERY_ACTIVE] !== 1) {
      ws.result.converged = true
      break
    }
  }
  const res = ws.result
  res.maxResidual = ws.stepScratch[SC_MAX_RESIDUAL] as number
  res.meanResidual = ws.stepScratch[SC_MEAN_RESIDUAL] as number
  commitSolvedBendHistory(ws, ws.stepScratch[SC_EFF_COUNT] as number)
  solveSceneFkIntoBuffers(ctx.hierarchy, ws.localPose, ws.fkWorkspace)
  return res
}
