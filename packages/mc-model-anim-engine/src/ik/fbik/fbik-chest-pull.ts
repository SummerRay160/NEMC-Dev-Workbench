/** 上胸牵引（Chest Pull）缓冲编码、单段/双段脊柱弯曲、手部球面钉住钳制与骨盆溢出位移计算。 */
import { rotateScratchVec17ByQuat } from '../joint-limits'
import {
  SC_CHEST_PULL_ACTIVE,
  SC_EFF_COUNT,
  SC_EFF_SLOT,
  SC_LOCK_PELVIS_LEGS,
  SC_SHOULDER_IDX,
  SC_SHOULDER_REACH
} from './fbik-scratch-layout'
import {
  applyAxisDeltaToBone,
  applyCoupledAxisAngle,
  writeCross12x18ToSb35
} from './fbik-spine-pass'
import { getSpineBoneIndices, updateSubtreeFkFast } from './fbik-torso-follow'
import type { FbikRigContext, FbikSolveOptions, FbikWorkspace } from './fbik-types'

const clamp01 = (v: number | undefined, fb: number): number =>
  v === undefined || !Number.isFinite(v) ? fb : v < 0 ? 0 : v > 1 ? 1 : v

const copyVec3 = (dst: Float64Array, off: number, src?: readonly number[]): number => {
  for (let k = 0; k < 3; k++) dst[off + k] = src ? (src[k] as number) : 0
  return src ? 1 : 0
}

/** 将上胸牵引配置编码进 chestPull 紧凑缓冲，供骨盆与四肢约束零分配读取。 */
export function encodeChestPullBuffer(
  ctx: FbikRigContext,
  opts: FbikSolveOptions,
  out: Float64Array
): void {
  const cp = opts.chestPull
  const sc = opts.workspace.stepScratch
  if (!cp) {
    out[0] = sc[SC_CHEST_PULL_ACTIVE] = sc[SC_LOCK_PELVIS_LEGS] = 0
    return
  }
  out[0] = sc[SC_CHEST_PULL_ACTIVE] = 1
  out[4] = sc[SC_LOCK_PELVIS_LEGS] = Number(Boolean(cp.lockPelvisAndLegs))
  out[5] = Number(Boolean(cp.leftHandPinned))
  out[6] = Number(Boolean(cp.rightHandPinned))
  out[7] = cp.leftFootPinned ? 1 : 0
  out[8] = cp.rightFootPinned ? 1 : 0
  out[9] = copyVec3(out, 10, cp.initialLeftFootWorldPos)
  out[13] = copyVec3(out, 14, cp.initialRightFootWorldPos)
  out[17] = clamp01(cp.spineComplianceWeight, 0.75)
  out[18] = clamp01(cp.pelvisOverflowWeight, 0.85)
  out[34] = out[35] = 0
  copyVec3(out, 1, cp.targetWorldPos)
  const pair = getSpineBoneIndices(ctx)
  const cIdx = (pair[1] as number) >= 0 ? (pair[1] as number) : (pair[0] as number)
  const wp = opts.workspace.fkWorkspace.worldPos
  const pIdx = ctx.pelvisBoneIndex
  for (let k = 0; k < 3; k++) {
    out[19 + k] = cIdx >= 0 ? (wp[cIdx * 3 + k] as number) : 0
    out[22 + k] = pIdx >= 0 ? (wp[pIdx * 3 + k] as number) : 0
  }
}

/** 读取当前激活的上胸牵引约束缓冲区（未激活则返回 undefined）。 */
export function getChestPullBuffer(ws: FbikWorkspace): Float64Array | undefined {
  const buf = ws.internal.poseControls.chestPull
  return buf[0] === 1 ? buf : undefined
}

function classifyArmSideByName(
  ctx: FbikRigContext,
  effIdx: number,
  shoulderIdx: number
): 0 | 1 | 2 {
  const names = ctx.hierarchy.boneNames
  const effName = (names[effIdx] ?? '').toLowerCase()
  const shName = (names[shoulderIdx] ?? '').toLowerCase()
  if (/(?:^|_)left|arm_l|_l$/i.test(effName) || /(?:^|_)left|arm_l|_l$/i.test(shName)) return 1
  if (/(?:^|_)right|arm_r|_r$/i.test(effName) || /(?:^|_)right|arm_r|_r$/i.test(shName)) return 2
  return 0
}

function classifyArmSide(ctx: FbikRigContext, effIdx: number, shoulderIdx: number): 0 | 1 | 2 {
  const armSides = ctx.internal.armSides
  const effSide = effIdx >= 0 ? (armSides[effIdx] as number) : 0
  if (effSide === 1 || effSide === 2) return effSide
  const shSide = shoulderIdx >= 0 ? (armSides[shoulderIdx] as number) : 0
  if (shSide === 1 || shSide === 2) return shSide
  return classifyArmSideByName(ctx, effIdx, shoulderIdx)
}

function resolvePinnedHandSlot(ctx: FbikRigContext, ws: FbikWorkspace, cp: Float64Array): boolean {
  const slot = ws.stepScratch[SC_EFF_SLOT] as number
  const sIdx = ws.effectorShoulderIndices[slot] as number
  const maxR = ws.effectorMaxReach[slot] as number
  const effIdx = ws.effectorBoneIndices[slot] as number
  if (sIdx < 0 || effIdx < 0 || maxR <= 1e-4) return false
  const side = classifyArmSide(ctx, effIdx, sIdx)
  if ((side !== 1 || cp[5] !== 1) && (side !== 2 || cp[6] !== 1)) return false
  ws.stepScratch[SC_SHOULDER_IDX] = sIdx
  ws.stepScratch[SC_SHOULDER_REACH] = maxR
  return true
}

function clampSinglePinnedHand(ctx: FbikRigContext, ws: FbikWorkspace, cp: Float64Array): void {
  if (!resolvePinnedHandSlot(ctx, ws, cp)) return
  const sc = ws.stepScratch
  const slot = sc[SC_EFF_SLOT] as number
  const sIdx = sc[SC_SHOULDER_IDX] as number
  const maxR = sc[SC_SHOULDER_REACH] as number
  const wp = ws.fkWorkspace.worldPos
  const p3 = ctx.pelvisBoneIndex * 3
  if (cp[34] !== 1) {
    for (let k = 0; k < 3; k++) cp[31 + k] = wp[p3 + k] as number
  }
  let sq = 0
  for (let k = 0; k < 3; k++) {
    const deltaS = (wp[sIdx * 3 + k] as number) - (wp[p3 + k] as number)
    sc[21 + k] = deltaS
    const diff = (cp[31 + k] as number) + deltaS - (ws.effectiveTargets[slot * 3 + k] as number)
    sc[24 + k] = diff
    sq += diff * diff
  }
  const dist = Math.sqrt(sq)
  const reach = maxR * 0.996
  if (dist <= reach || dist <= 1e-6) return
  const scale = reach / dist
  for (let k = 0; k < 3; k++) {
    cp[31 + k] =
      (ws.effectiveTargets[slot * 3 + k] as number) +
      (sc[24 + k] as number) * scale -
      (sc[21 + k] as number)
  }
  cp[34] = 1
}

/** 消费 cp[5]/cp[6] 钉手标志：将骨盆溢出目标钳制在肩关节至钉住手部的手臂球面可达域内。 */
export function clampChestPullForPinnedHands(
  ctx: FbikRigContext,
  ws: FbikWorkspace,
  cp: Float64Array
): void {
  if ((cp[5] !== 1 && cp[6] !== 1) || ctx.pelvisBoneIndex < 0) return
  const effCount = ws.stepScratch[SC_EFF_COUNT] as number
  for (let pass = 0; pass < 2; pass++) {
    for (let e = 0; e < effCount; e++) {
      ws.stepScratch[SC_EFF_SLOT] = e
      clampSinglePinnedHand(ctx, ws, cp)
    }
  }
}

function isTopPivotedSingleTorso(ctx: FbikRigContext, wp: Float64Array, chestIdx: number): boolean {
  if (ctx.pelvisBoneIndex >= 0) return false
  if (ctx.headBoneIndex >= 0) {
    return (wp[ctx.headBoneIndex * 3 + 1] as number) <= (wp[chestIdx * 3 + 1] as number) + 0.5
  }
  const chestY = wp[chestIdx * 3 + 1] as number
  return Boolean(getSpineBoneIndices(ctx) && chestY > 12)
}

function resolveChestPullSpineAxis(ctx: FbikRigContext, ws: FbikWorkspace, sb: Float64Array): void {
  const wp = ws.fkWorkspace.worldPos
  const waistIdx = sb[44] as number
  const chestIdx = sb[45] as number
  const ref = waistIdx >= 0 && waistIdx !== chestIdx ? waistIdx : ctx.pelvisBoneIndex
  if (ref >= 0 && ref !== chestIdx) {
    let sq = 0
    for (let k = 0; k < 3; k++)
      sq += (sb[12 + k] = (wp[chestIdx * 3 + k] as number) - (wp[ref * 3 + k] as number)) ** 2
    const len = Math.sqrt(sq)
    if (len > 1e-4) {
      for (let k = 0; k < 3; k++) sb[12 + k] = (sb[12 + k] as number) / len
      sb[39] = len
      return
    }
  }
  const sc = ws.stepScratch
  sc[17] = sc[19] = 0
  // 单段未拆分躯干枢轴位于颈肩顶部，几何主体向下延伸，弯折方向需以向下轴为基准
  sc[18] = isTopPivotedSingleTorso(ctx, wp, chestIdx) ? -1 : 1
  sc[20] = 1
  rotateScratchVec17ByQuat(ws.fkWorkspace.worldQuats, chestIdx * 4, sc)
  const len =
    Math.sqrt((sc[17] as number) ** 2 + (sc[18] as number) ** 2 + (sc[19] as number) ** 2) || 1
  for (let k = 0; k < 3; k++) sb[12 + k] = (sc[17 + k] as number) / len
  sb[39] = 4
}

function applyChestPullJointAngles(ctx: FbikRigContext, ws: FbikWorkspace, sb: Float64Array): void {
  const waistIdx = sb[44] as number
  const chestIdx = sb[45] as number
  if (waistIdx >= 0 && waistIdx !== chestIdx) {
    if (sb[52] === 1) {
      sb[42] = 0.55
      sb[43] = 0.45
      return applyCoupledAxisAngle(ctx, ws, sb)
    }
    const wg = (sb[53] as number) * 1.15
    sb[49] = waistIdx
    sb[50] = (sb[54] as number) * (wg < 1.3 ? wg : 1.3)
    applyAxisDeltaToBone(ctx, ws, sb)
    sb[49] = chestIdx
    sb[50] = (sb[54] as number) * ((sb[53] as number) * 0.65) + (sb[50] as number) * 0.5
    return applyAxisDeltaToBone(ctx, ws, sb)
  }
  if ((ctx.stiffness[chestIdx] as number) >= 0.999) return
  sb[49] = chestIdx
  sb[50] = (sb[54] as number) * (sb[53] as number)
  applyAxisDeltaToBone(ctx, ws, sb)
}

function applyChestPullSpineBend(
  ctx: FbikRigContext,
  ws: FbikWorkspace,
  cp: Float64Array
): Float64Array | null {
  const pair = getSpineBoneIndices(ctx)
  const waistIdx = pair[0] as number
  const chestIdx = (pair[1] as number) >= 0 ? (pair[1] as number) : waistIdx
  if (chestIdx < 0) return null
  const sb = ws.internal.spineScratch
  sb[44] = waistIdx
  sb[45] = chestIdx
  resolveChestPullSpineAxis(ctx, ws, sb)
  let dPar = 0
  for (let k = 0; k < 3; k++) {
    sb[15 + k] = (cp[1 + k] as number) - (cp[19 + k] as number)
    dPar += (sb[15 + k] as number) * (sb[12 + k] as number)
  }
  sb[38] = dPar
  for (let k = 0; k < 3; k++) sb[18 + k] = (sb[15 + k] as number) - (sb[12 + k] as number) * dPar
  const perpLen = Math.sqrt(
    (sb[18] as number) ** 2 + (sb[19] as number) ** 2 + (sb[20] as number) ** 2
  )
  if (perpLen <= 1e-6 || !writeCross12x18ToSb35(sb)) return sb
  const sLen = (sb[39] as number) > 3.0 ? (sb[39] as number) : 3.0
  sb[54] = Math.atan2(perpLen, sLen)
  sb[52] = cp[4] as number
  sb[53] = cp[4] === 1 ? 1.0 : (cp[17] as number)
  applyChestPullJointAngles(ctx, ws, sb)
  return sb
}

function writePelvisOverflowFromSpine(wp: Float64Array, sb: Float64Array, cp: Float64Array): void {
  const c3 = (sb[45] as number) * 3
  let rPar = 0
  for (let k = 0; k < 3; k++) {
    sb[15 + k] = (cp[1 + k] as number) - (wp[c3 + k] as number)
    rPar += (sb[15 + k] as number) * (sb[12 + k] as number)
  }
  for (let k = 0; k < 3; k++) sb[18 + k] = (sb[15 + k] as number) - (sb[12 + k] as number) * rPar
  const rPerpLen = Math.sqrt(
    (sb[18] as number) ** 2 + (sb[19] as number) ** 2 + (sb[20] as number) ** 2
  )
  const rDead = ((sb[44] as number) >= 0 && sb[44] !== sb[45] ? 0.35 : 1.5) * (cp[17] as number)
  const overW = cp[18] as number
  const dPar = sb[38] as number
  const pScale = rPerpLen > rDead ? ((rPerpLen - rDead) / rPerpLen) * overW : 0
  const parClamp =
    dPar < 0 ? Math.min(0, rPar) : dPar > 0.15 ? Math.max(0, Math.min(rPar, dPar - 0.15)) : 0
  let m2 = 0
  for (let k = 0; k < 3; k++) {
    const v = (sb[18 + k] as number) * pScale + (sb[12 + k] as number) * parClamp * overW
    m2 += v * v
    cp[31 + k] = (cp[22 + k] as number) + v
  }
  if (m2 > 1e-12) cp[34] = 1
}

/** 求解上胸牵引的腰胸协同弯曲，并计算溢出到骨盆的世界目标位置（存于 cp[31..33]）。 */
export function computeChestPullSpineAndPelvisTarget(ctx: FbikRigContext, ws: FbikWorkspace): void {
  const cp = getChestPullBuffer(ws)
  if (!cp) return
  cp[34] = 0
  let d2 = 0
  for (let k = 0; k < 3; k++) d2 += ((cp[1 + k] as number) - (cp[19 + k] as number)) ** 2
  if (d2 <= 1e-12) return
  const sb = applyChestPullSpineBend(ctx, ws, cp)
  if (sb && cp[4] !== 1 && ctx.pelvisBoneIndex >= 0)
    writePelvisOverflowFromSpine(ws.fkWorkspace.worldPos, sb, cp)
}

/** 将计算并钳制后的上胸牵引骨盆目标位移写入 pelvis 局部位置并刷新子树 FK。 */
export function applyChestPullPelvisTranslation(rigCtx: FbikRigContext, ws: FbikWorkspace): void {
  const cp = getChestPullBuffer(ws)
  const pIdx = rigCtx.pelvisBoneIndex
  if (!cp || cp[4] === 1 || cp[34] !== 1 || pIdx < 0) return
  const sc = ws.stepScratch
  const p3 = pIdx * 3
  for (let k = 0; k < 3; k++)
    sc[17 + k] = (cp[31 + k] as number) - (ws.fkWorkspace.worldPos[p3 + k] as number)
  const parentIdx = rigCtx.hierarchy.parentIndices[pIdx] as number
  sc[20] = -1
  if (parentIdx >= 0) rotateScratchVec17ByQuat(ws.fkWorkspace.worldQuats, parentIdx * 4, sc)
  const lp = ws.localPose.localPos
  for (let k = 0; k < 3; k++) lp[p3 + k] = (lp[p3 + k] as number) + (sc[17 + k] as number)
  updateSubtreeFkFast(rigCtx, ws, pIdx)
}
