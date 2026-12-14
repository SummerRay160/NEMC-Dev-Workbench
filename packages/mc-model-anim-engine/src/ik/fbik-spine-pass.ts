/** Twist-Swing 解耦耦合脊柱求解通道：XZ 偏航优先提取、上胸协同弯曲与弹性回正。 */
import type { FbikEffector, FbikRigContext, FbikWorkspace } from './fbik-types'
import {
  applyElasticSpineRecovery,
  collectPostYawLeanVectors,
  writeFollowWeightForSlot,
  writeTorsoFollowPair
} from './fbik-spine-recovery'
import {
  EFF_FLAG_PIN_POS,
  EFF_FLAG_TORSO_FOLLOW,
  EFF_FLAG_UNDER_SPINE,
  getCompiledEffectorBuffers,
  getSpineBoneIndices,
  updateSubtreeFkFast,
  type CompiledEffectorBuffers
} from './fbik-torso-follow'
import {
  applyConjugatedDeltaToBuf,
  clampQuatBufferSwingTwist,
  mulScratchQuats,
  rotateScratchVec17ByQuat
} from './joint-limits'

type RigCtx = FbikRigContext
type EffList = readonly FbikEffector[]
type F64 = Float64Array
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)
const SPINE_SCRATCH_SYM = Symbol('fbikSpineScratch')
type WsSpine = FbikWorkspace & { [SPINE_SCRATCH_SYM]?: Float64Array }

/** 预分配耦合脊柱求解工作缓冲（56 个 Float64 槽位），确保稳态迭代零堆分配。 */
export function initSpineWorkspaceBuffer(ws: FbikWorkspace): Float64Array {
  const w = ws as WsSpine
  return w[SPINE_SCRATCH_SYM] ?? (w[SPINE_SCRATCH_SYM] = new Float64Array(56))
}

function slotDistToBone(ws: FbikWorkspace, slot: number, boneIdx: number): number {
  const wp = ws.fkWorkspace.worldPos,
    tgts = ws.effectiveTargets,
    s3 = slot * 3,
    b3 = boneIdx * 3
  let sq = 0
  for (let k = 0; k < 3; k++) sq += ((tgts[s3 + k] as number) - (wp[b3 + k] as number)) ** 2
  return Math.sqrt(sq)
}

function hasPinnedPelvisEffector(ctx: RigCtx, ws: FbikWorkspace, flags: Uint8Array): boolean {
  const pIdx = ctx.pelvisBoneIndex
  for (let e = 0; pIdx >= 0 && e < (ws.stepScratch[45] as number); e++) {
    const f = flags[e] as number
    if ((ws.effectorBoneIndices[e] as number) === pIdx && (f & EFF_FLAG_PIN_POS) !== 0) return true
  }
  return false
}

function writeEffectorSpineWeight(ws: FbikWorkspace, eb: CompiledEffectorBuffers, sb: F64): void {
  const slot = sb[53] as number
  const flags = eb.flags[slot] as number
  const baseW = eb.floats[slot * 4] as number
  if ((flags & EFF_FLAG_TORSO_FOLLOW) !== 0) return writeFollowWeightForSlot(ws, eb, sb)
  if (sb[47] !== 1 || (flags & EFF_FLAG_PIN_POS) !== 0) {
    sb[41] = 0
    return
  }
  const effDist = slotDistToBone(ws, slot, ws.effectorBoneIndices[slot] as number)
  if (effDist <= 1e-4) {
    sb[41] = 0
    return
  }
  const sIdx = ws.effectorShoulderIndices[slot] as number
  const maxR = ws.effectorMaxReach[slot] as number
  if (sIdx < 0 || maxR <= 1e-4) {
    sb[41] = baseW * clamp(effDist * 0.5, 0, 1)
    return
  }
  const deficit = clamp((slotDistToBone(ws, slot, sIdx) / maxR - 0.85) / 0.15, 0, 1)
  const distR = clamp(effDist / (maxR * 0.2 > 0.5 ? maxR * 0.2 : 0.5), 0, 1)
  sb[41] = baseW * (deficit > distR ? deficit : distR)
}

function writePinnedPelvisPair(ws: FbikWorkspace, sb: Float64Array): void {
  const ew = sb[41] as number
  const slot = sb[53] as number
  const sc = ws.stepScratch
  const f3 = (ws.effectorBoneIndices[slot] as number) * 3
  const e3 = slot * 3
  for (let k = 0; k < 3; k++) {
    sc[11 + k] = (ws.fkWorkspace.worldPos[f3 + k] as number) - (sb[38 + k] as number)
    sc[14 + k] = (ws.effectiveTargets[e3 + k] as number) - (sb[38 + k] as number)
  }
  const cLen = Math.sqrt(
    (sc[11] as number) ** 2 + (sc[12] as number) ** 2 + (sc[13] as number) ** 2
  )
  const tLen = Math.sqrt(
    (sc[14] as number) ** 2 + (sc[15] as number) ** 2 + (sc[16] as number) ** 2
  )
  if (cLen <= 1e-6 || tLen <= 1e-6) return
  for (let k = 0; k < 3; k++) {
    sb[k] = (sb[k] as number) + (ew * (sc[11 + k] as number)) / cLen
    sb[3 + k] = (sb[3 + k] as number) + (ew * (sc[14 + k] as number)) / tLen
  }
}

function aggregateSpineVectors(rigCtx: FbikRigContext, ws: FbikWorkspace, sb: Float64Array): void {
  const eb = getCompiledEffectorBuffers(ws)
  sb.fill(0, 0, 12)
  sb[23] = sb[34] = sb[41] = 0
  sb[24] = 0.5
  if (!eb) return
  sb[47] = hasPinnedPelvisEffector(rigCtx, ws, eb.flags) ? 1 : 0
  let maxWeight = 0
  for (let e = 0; e < (sb[46] as number); e++) {
    const f = eb.flags[e] as number
    if ((f & EFF_FLAG_UNDER_SPINE) === 0 || (ws.effectorBoneIndices[e] as number) < 0) continue
    const isFollow = (f & EFF_FLAG_TORSO_FOLLOW) !== 0
    if (isFollow) {
      sb[23] = 1
      sb[24] = eb.floats[e * 4 + 2] as number
    }
    sb[53] = e
    writeEffectorSpineWeight(ws, eb, sb)
    const ew = (eb.followWeights[e] = sb[41] as number)
    if (ew <= 1e-6) continue
    const fGain = isFollow ? 1 - (eb.floats[e * 4 + 2] as number) * 0.7 : 1
    if (fGain > (sb[34] as number)) sb[34] = fGain
    if (isFollow) writeTorsoFollowPair(ws, sb)
    else writePinnedPelvisPair(ws, sb)
    if (ew > maxWeight) maxWeight = ew
  }
  sb[41] = maxWeight
}

function dampTargetDirFromInit(sb: Float64Array): void {
  const gain = sb[34] as number
  if (gain <= 0 || gain >= 0.9999) return
  let ix = sb[31] as number,
    iy = sb[32] as number,
    iz = sb[33] as number
  if (sb[23] === 1) {
    const iXz = Math.sqrt(ix * ix + iz * iz)
    if (iXz <= 1e-6) return
    ix /= iXz
    iy = 0
    iz /= iXz
  }
  const rawDot = ix * (sb[9] as number) + iy * (sb[10] as number) + iz * (sb[11] as number)
  const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot
  const sinT = dot * dot < 1 ? Math.sqrt(1 - dot * dot) : 0
  if (sinT <= 1e-6) return
  const theta = Math.atan2(sinT, dot)
  const a = Math.sin((1 - gain) * theta) / sinT
  const b = Math.sin(gain * theta) / sinT
  sb[9] = ix * a + (sb[9] as number) * b
  sb[10] = iy * a + (sb[10] as number) * b
  sb[11] = iz * a + (sb[11] as number) * b
  const len = Math.sqrt((sb[9] as number) ** 2 + (sb[10] as number) ** 2 + (sb[11] as number) ** 2)
  if (len > 1e-6) for (let k = 0; k < 3; k++) sb[9 + k] = (sb[9 + k] as number) / len
}

function normalizePairToDirs(sb: Float64Array): boolean {
  const cLen = Math.sqrt((sb[0] as number) ** 2 + (sb[1] as number) ** 2 + (sb[2] as number) ** 2)
  const tLen = Math.sqrt((sb[3] as number) ** 2 + (sb[4] as number) ** 2 + (sb[5] as number) ** 2)
  if (cLen <= 1e-6 || tLen <= 1e-6) return false
  for (let k = 0; k < 3; k++) {
    sb[6 + k] = (sb[k] as number) / cLen
    sb[9 + k] = (sb[3 + k] as number) / tLen
  }
  dampTargetDirFromInit(sb)
  return true
}

function computeWorldQuatDeltaToSb(ws: FbikWorkspace, boneIdx: number, sb: Float64Array): void {
  const q4 = boneIdx * 4
  const sc = ws.stepScratch
  for (let k = 0; k < 4; k++) {
    sc[21 + k] = ws.fkWorkspace.worldQuats[q4 + k] as number
    sc[25 + k] = (k < 3 ? -1 : 1) * (sb[(sb[51] as number) + k] as number)
  }
  mulScratchQuats(sc, 21, 25)
  for (let k = 0; k < 4; k++) sb[(sb[52] as number) + k] = sc[21 + k] as number
}

export function applyAxisDeltaToBone(ctx: RigCtx, ws: FbikWorkspace, sb: Float64Array): void {
  const boneIdx = sb[49] as number
  const angleRad = sb[50] as number
  sb[50] = 0
  if (Math.abs(angleRad) <= 1e-8) return
  sb[51] = 15
  sb[52] = 27
  const wq = ws.fkWorkspace.worldQuats
  for (let k = 0; k < 4; k++) sb[15 + k] = wq[boneIdx * 4 + k] as number
  const sc = ws.stepScratch
  const half = angleRad * 0.5
  const s = Math.sin(half)
  for (let k = 0; k < 3; k++) sc[17 + k] = (sb[35 + k] as number) * s
  sc[20] = Math.cos(half)
  sc[29] = boneIdx
  sc[30] = ctx.hierarchy.parentIndices[boneIdx] as number
  applyConjugatedDeltaToBuf(ws.localPose.localQuat, wq, sc)
  const spec = ctx.limitSpecs[boneIdx]
  if (spec) clampQuatBufferSwingTwist(ws.localPose.localQuat, boneIdx * 4, spec)
  updateSubtreeFkFast(ctx, ws, boneIdx)
  computeWorldQuatDeltaToSb(ws, boneIdx, sb)
  const sign = (sb[30] as number) < 0 ? -1 : 1
  let dotA = 0
  for (let k = 0; k < 3; k++) dotA += (sb[27 + k] as number) * (sb[35 + k] as number)
  const rem = angleRad - 2 * Math.atan2(dotA * sign, (sb[30] as number) * sign)
  sb[50] = angleRad >= 0 ? clamp(rem, 0, angleRad) : clamp(rem, angleRad, 0)
}

export function applyCoupledAxisAngle(ctx: RigCtx, ws: FbikWorkspace, sb: Float64Array): void {
  const wWaist = sb[42] as number
  const wChest = sb[43] as number
  let overflow = 0
  if (wChest > 0) {
    sb[49] = sb[45] as number
    sb[50] = (sb[54] as number) * wChest
    applyAxisDeltaToBone(ctx, ws, sb)
    overflow = sb[50] as number
  }
  if (wWaist > 0) {
    sb[49] = sb[44] as number
    sb[50] = (sb[54] as number) * wWaist + overflow
    applyAxisDeltaToBone(ctx, ws, sb)
    overflow = sb[50] as number
  }
  if (wChest > 0 && Math.abs(overflow) > 1e-5) {
    sb[49] = sb[45] as number
    sb[50] = overflow
    applyAxisDeltaToBone(ctx, ws, sb)
  }
}

function applyHorizontalYawStep(rigCtx: FbikRigContext, ws: FbikWorkspace, sb: Float64Array): void {
  const topIdx = sb[26] as number
  for (let k = 0; k < 3; k++) sb[12 + k] = sb[6 + k] as number
  const h1 = Math.sqrt((sb[6] as number) ** 2 + (sb[8] as number) ** 2)
  const h2 = Math.sqrt((sb[9] as number) ** 2 + (sb[11] as number) ** 2)
  if (h1 <= 1e-4 || h2 <= 1e-4) return
  const y = (sb[8] as number) * (sb[9] as number) - (sb[6] as number) * (sb[11] as number)
  const x = (sb[6] as number) * (sb[9] as number) + (sb[8] as number) * (sb[11] as number)
  const rawYaw = Math.atan2(y, x) * (sb[48] as number)
  const deltaYaw = rawYaw < -0.28 ? -0.28 : rawYaw > 0.28 ? 0.28 : rawYaw
  if (Math.abs(deltaYaw) <= 1e-7) return
  for (let k = 0; k < 4; k++) sb[19 + k] = ws.fkWorkspace.worldQuats[topIdx * 4 + k] as number
  sb[35] = sb[37] = 0
  sb[36] = 1
  sb[54] = deltaYaw
  applyCoupledAxisAngle(rigCtx, ws, sb)
  sb[51] = 19
  sb[52] = 27
  computeWorldQuatDeltaToSb(ws, topIdx, sb)
  const sc = ws.stepScratch
  for (let k = 0; k < 3; k++) sc[17 + k] = sb[6 + k] as number
  sc[20] = 1
  rotateScratchVec17ByQuat(sb, 27, sc)
  for (let k = 0; k < 3; k++) sb[12 + k] = sc[17 + k] as number
}

export function writeCross12x18ToSb35(sb: Float64Array): boolean {
  sb[35] = (sb[13] as number) * (sb[20] as number) - (sb[14] as number) * (sb[19] as number)
  sb[36] = (sb[14] as number) * (sb[18] as number) - (sb[12] as number) * (sb[20] as number)
  sb[37] = (sb[12] as number) * (sb[19] as number) - (sb[13] as number) * (sb[18] as number)
  const aLen = Math.sqrt(
    (sb[35] as number) ** 2 + (sb[36] as number) ** 2 + (sb[37] as number) ** 2
  )
  if (aLen <= 1e-8) return false
  for (let k = 0; k < 3; k++) sb[35 + k] = (sb[35 + k] as number) / aLen
  return true
}

function applyResidualSwingStep(rigCtx: FbikRigContext, ws: FbikWorkspace, sb: Float64Array): void {
  const rawDot =
    (sb[12] as number) * (sb[9] as number) +
    (sb[13] as number) * (sb[10] as number) +
    (sb[14] as number) * (sb[11] as number)
  const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot
  if (dot >= 1 - 1e-10) return
  sb[18] = sb[9] as number
  sb[19] = sb[10] as number
  sb[20] = sb[11] as number
  if (!writeCross12x18ToSb35(sb)) return
  const rawSw = Math.acos(dot) * (sb[48] as number)
  const swingAngle = rawSw < 0.28 ? rawSw : 0.28
  if (swingAngle <= 1e-7) return
  sb[54] = swingAngle
  applyCoupledAxisAngle(rigCtx, ws, sb)
}

function prepareSpineStepWeights(ctx: RigCtx, ws: FbikWorkspace, sb: F64): boolean {
  const waistIdx = sb[44] as number,
    chestIdx = sb[45] as number,
    wStiff = waistIdx >= 0 ? (ctx.stiffness[waistIdx] as number) : 1,
    cStiff = chestIdx >= 0 ? (ctx.stiffness[chestIdx] as number) : 1,
    useW = wStiff < 0.999,
    useC = cStiff < 0.999
  if (!useW && !useC) return false
  const p3 = (useW ? waistIdx : chestIdx) * 3
  for (let k = 0; k < 3; k++) sb[38 + k] = ws.fkWorkspace.worldPos[p3 + k] as number
  const wW = (sb[42] = useW ? (useC ? 0.45 : 1) : 0),
    wC = (sb[43] = useC ? (useW ? 0.55 : 1) : 0)
  sb[26] = wC > 0 ? chestIdx : waistIdx
  sb[55] = clamp(1 - (wStiff * wW + cStiff * wC) * 0.65, 0.05, 1)
  return true
}

function applyYawSwingWeight(ctx: RigCtx, ws: FbikWorkspace, sb: F64): boolean {
  const maxW = sb[41] as number
  if (maxW <= 1e-6 || !normalizePairToDirs(sb)) return false
  const rg = maxW * (ws.stepScratch[1] as number) * (sb[55] as number)
  sb[48] = rg < 0 ? 0 : rg > 1 ? 1 : rg
  applyHorizontalYawStep(ctx, ws, sb)
  return true
}

/** 执行多末端聚合的 Twist-Swing 解耦脊柱步（XZ 偏航优先 + 低权重前倾 + 弹性回正），返回是否发生旋转。 */
export function runCoupledSpinePass(ctx: RigCtx, effs: EffList, ws: FbikWorkspace): boolean {
  const pair = getSpineBoneIndices(ctx)
  if (!pair) return false
  const sb = initSpineWorkspaceBuffer(ws)
  sb[44] = pair[0] as number
  sb[45] = pair[1] as number
  sb[46] = effs.length < ws.effectorCount ? effs.length : ws.effectorCount
  if (!prepareSpineStepWeights(ctx, ws, sb)) return false
  if (ws.result.iterations <= 1) {
    const sc = ws.stepScratch
    sc[17] = sc[18] = 0
    sc[19] = -1
    sc[20] = 1
    rotateScratchVec17ByQuat(ws.fkWorkspace.worldQuats, (sb[26] as number) * 4, sc)
    for (let k = 0; k < 3; k++) sb[31 + k] = sc[17 + k] as number
  }
  aggregateSpineVectors(ctx, ws, sb)
  let pulled = applyYawSwingWeight(ctx, ws, sb)
  if (sb[23] === 1) {
    if (collectPostYawLeanVectors(ws, sb)) {
      applyResidualSwingStep(ctx, ws, sb)
      pulled = true
    }
    return applyElasticSpineRecovery(ctx, ws, sb) || pulled
  }
  if (pulled) applyResidualSwingStep(ctx, ws, sb)
  return pulled
}
