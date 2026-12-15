/** 零堆分配解析式双骨腿部 IK、膝盖极向量对齐、地面约束与骨盆可达域钳制。 */
import {
  applyConjugatedDeltaToBuf,
  clampQuatBufferSwingTwist,
  mulScratchQuats,
  rotateScratchVec17ByQuat
} from '../joint-limits'
import { resolveSmoothLegBendScratch } from '../ik-pole-math'
import { getChestPullBuffer } from './fbik-chest-pull'
import {
  clampPelvisForChestPull,
  constrainPelvisForGroundedLegs,
  writeLegSpan
} from './fbik-leg-clamp'
import {
  EFF_FLAG_HAS_FLOOR,
  EFF_FLAG_PIN_ROT,
  EFF_FLAG_TIP_BONE,
  SC_EFF_SLOT,
  SC_GROUND_Y,
  SC_HAS_GROUND_Y
} from './fbik-scratch-layout'
import { getRigLegIndices, updateSubtreeFkFast } from './fbik-torso-follow'
import type { FbikRigContext, FbikWorkspace } from './fbik-types'

export { clampPelvisForChestPull, constrainPelvisForGroundedLegs }

type RigCtx = FbikRigContext
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)

function normScratch(buf: Float64Array, off: number, dim: number): boolean {
  let sq = 0
  for (let k = 0; k < dim; k++) sq += (buf[off + k] as number) ** 2
  const len = Math.sqrt(sq)
  if (len <= 1e-6) return false
  for (let k = 0; k < dim; k++) buf[off + k] = (buf[off + k] as number) / len
  return true
}

function writeUnitQuatFromScratchVecs(ws: FbikWorkspace, offA: number, offB: number): void {
  const { legScratch: ls, stepScratch: buf } = ws
  let rawDot = 0
  for (let k = 0; k < 3; k++) rawDot += (ls[offA + k] as number) * (ls[offB + k] as number)
  const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot
  if (dot > 1 - 1e-9) {
    buf[17] = buf[18] = buf[19] = 0
    buf[20] = 1
    return
  }
  const rx = Math.abs(ls[offA] as number) < 0.9 ? 1 : 0
  if (dot < -1 + 1e-9) {
    buf[17] = -(ls[offA + 2] as number) * (1 - rx)
    buf[18] = (ls[offA + 2] as number) * rx
    buf[19] = (ls[offA] as number) * (1 - rx) - (ls[offA + 1] as number) * rx
    buf[20] = 0
  } else {
    for (let k = 0; k < 3; k++) {
      const a = (k + 1) % 3,
        b = (k + 2) % 3
      buf[17 + k] =
        (ls[offA + a] as number) * (ls[offB + b] as number) -
        (ls[offA + b] as number) * (ls[offB + a] as number)
    }
    buf[20] = 1 + dot
  }
  normScratch(buf, 17, 4)
}

function projectScratchVecOrthogonal(ls: Float64Array, uOff: number, inOutOff: number): boolean {
  let dot = 0
  for (let k = 0; k < 3; k++) dot += (ls[inOutOff + k] as number) * (ls[uOff + k] as number)
  for (let k = 0; k < 3; k++)
    ls[inOutOff + k] = (ls[inOutOff + k] as number) - (ls[uOff + k] as number) * dot
  return normScratch(ls, inOutOff, 3)
}

function copyRotatedPoleToLs3(ws: FbikWorkspace, refIdx: number): void {
  const { stepScratch: sc, legScratch: ls } = ws
  sc[20] = 1
  if (refIdx >= 0) rotateScratchVec17ByQuat(ws.fkWorkspace.worldQuats, refIdx * 4, sc)
  for (let k = 0; k < 3; k++) ls[3 + k] = sc[17 + k] as number
}

function resolveUnpinnedLegBendDir(ctx: FbikRigContext, ws: FbikWorkspace): void {
  const { stepScratch: sc, legScratch: ls } = ws
  sc[17] = sc[18] = 0
  sc[19] = -1
  copyRotatedPoleToLs3(ws, ctx.pelvisBoneIndex)
  const fwdX = ls[3] as number
  const fwdY = ls[4] as number
  const fwdZ = ls[5] as number
  if (!projectScratchVecOrthogonal(ls, 0, 3)) {
    ls[3] = 0
    ls[4] = 0
    ls[5] = -1
    if (!projectScratchVecOrthogonal(ls, 0, 3)) {
      ls[3] = 0
      ls[4] = 1
      ls[5] = 0
      projectScratchVecOrthogonal(ls, 0, 3)
    }
  }
  const dot = (ls[3] as number) * fwdX + (ls[4] as number) * fwdY + (ls[5] as number) * fwdZ
  if (dot < 0) for (let k = 0; k < 3; k++) ls[3 + k] = -(ls[3 + k] as number)
}

function resolveLegBendDir(ctx: FbikRigContext, ws: FbikWorkspace, slot: number): void {
  const eb = ws.internal.compiledEffectors
  const { stepScratch: sc, legScratch: ls } = ws
  if (slot < 0) {
    resolveUnpinnedLegBendDir(ctx, ws)
    return
  }
  const p3 = slot * 3
  for (let k = 0; k < 3; k++) sc[17 + k] = eb.poles[p3 + k] as number
  copyRotatedPoleToLs3(ws, eb.poleRefIndices[slot] as number)
  if (normScratch(ls, 3, 3)) {
    let d = 0
    let sSq = 0
    for (let k = 0; k < 3; k++) d += (ls[3 + k] as number) * (ls[k] as number)
    for (let k = 0; k < 3; k++)
      sSq += (ls[18 + k] = (ls[3 + k] as number) - (ls[k] as number) * d) ** 2
    if (sSq >= 0.2025) {
      const inv = 1 / Math.sqrt(sSq)
      for (let k = 0; k < 3; k++) eb.nextBendDirs[p3 + k] = ls[3 + k] = (ls[18 + k] as number) * inv
      eb.nextBendValid[slot] = 1
      return
    }
  }
  resolveSmoothLegBendScratch(ls, eb, slot)
}

function applyBoneWorldAlignDelta(ctx: FbikRigContext, ws: FbikWorkspace, b: number): void {
  ws.stepScratch[29] = b
  ws.stepScratch[30] = ctx.hierarchy.parentIndices[b] as number
  applyConjugatedDeltaToBuf(ws.localPose.localQuat, ws.fkWorkspace.worldQuats, ws.stepScratch)
  if (ctx.limitSpecs[b]) clampQuatBufferSwingTwist(ws.localPose.localQuat, b * 4, ctx.limitSpecs[b])
  updateSubtreeFkFast(ctx, ws, b)
}

function applyHingeTwistAlignment(ctx: FbikRigContext, ws: FbikWorkspace, lc: Float64Array): void {
  const { legScratch: ls, stepScratch: sc } = ws
  if ((ls[44] as number) <= 1e-3 || (ls[33] as number) <= 0.02) return
  const upperIdx = lc[0] as number
  const lim = ctx.limitSpecs[lc[1] as number]
  if (!lim || lim.maxY - lim.minY >= 45 || lim.maxZ - lim.minZ >= 45) return
  const s = lim.minX >= -1e-4 ? -1 : 1
  ls[18] = ((ls[1] as number) * (ls[5] as number) - (ls[2] as number) * (ls[4] as number)) * s
  ls[19] = ((ls[2] as number) * (ls[3] as number) - (ls[0] as number) * (ls[5] as number)) * s
  ls[20] = ((ls[0] as number) * (ls[4] as number) - (ls[1] as number) * (ls[3] as number)) * s
  if (!projectScratchVecOrthogonal(ls, 6, 18)) return
  sc[17] = sc[20] = 1
  sc[18] = sc[19] = 0
  rotateScratchVec17ByQuat(ws.fkWorkspace.worldQuats, upperIdx * 4, sc)
  for (let k = 0; k < 3; k++) ls[15 + k] = sc[17 + k] as number
  if (!projectScratchVecOrthogonal(ls, 6, 15)) return
  writeUnitQuatFromScratchVecs(ws, 15, 18)
  applyBoneWorldAlignDelta(ctx, ws, upperIdx)
}

function lockFootLevelRotation(ctx: FbikRigContext, ws: FbikWorkspace, lc: Float64Array): void {
  const effIdx = lc[2] as number
  const { stepScratch: sc, fkWorkspace: fk, localPose: lp } = ws
  sc[17] = sc[18] = 0
  sc[19] = -1
  sc[20] = 1
  rotateScratchVec17ByQuat(fk.worldQuats, (lc[0] as number) * 4, sc)
  const hx = sc[17] as number
  const hz = sc[19] as number
  const half = (hx * hx + hz * hz > 1e-10 ? Math.atan2(-hx, -hz) : 0) * 0.5
  const pIdx = ctx.hierarchy.parentIndices[effIdx] as number
  sc[25] = sc[27] = 0
  sc[26] = Math.sin(half)
  sc[28] = Math.cos(half)
  if (pIdx >= 0) {
    const pq4 = pIdx * 4
    for (let k = 0; k < 3; k++) sc[21 + k] = -(fk.worldQuats[pq4 + k] as number)
    sc[24] = fk.worldQuats[pq4 + 3] as number
    mulScratchQuats(sc, 21, 25)
    normScratch(sc, 21, 4)
  }
  for (let k = 0; k < 4; k++) lp.localQuat[effIdx * 4 + k] = sc[(pIdx < 0 ? 25 : 21) + k] as number
  if (ctx.limitSpecs[effIdx])
    clampQuatBufferSwingTwist(lp.localQuat, effIdx * 4, ctx.limitSpecs[effIdx])
  updateSubtreeFkFast(ctx, ws, effIdx)
}

function compensateSoleGround(ctx: FbikRigContext, ws: FbikWorkspace, flag: number): void {
  if ((flag & EFF_FLAG_HAS_FLOOR) === 0 && ws.stepScratch[SC_HAS_GROUND_Y] !== 1) return
  const slot = ws.stepScratch[SC_EFF_SLOT] as number
  const lc = ws.internal.legCore
  const eb = ws.internal.compiledEffectors
  const hasFl = (flag & EFF_FLAG_HAS_FLOOR) !== 0
  const fl = hasFl ? (eb.floats[slot * 4 + 3] as number) : (ws.stepScratch[SC_GROUND_Y] as number)
  const l1 = lc[1] as number
  const sole = (ctx.soleHalfDepths[lc[2] as number] as number) || (ctx.soleHalfDepths[l1] as number)
  if (sole <= 1e-5) return
  const q = ws.fkWorkspace.worldQuats
  const l4 = l1 * 4
  const sinT = Math.abs(
    (q[l4 + 1] as number) * (q[l4 + 2] as number) - (q[l4 + 3] as number) * (q[l4] as number)
  )
  const floorY = fl + 2 * sinT * sole
  const baseY = eb.baseTargetY[slot] as number
  ws.effectiveTargets[slot * 3 + 1] = Math.max(baseY, floorY)
}

function solveLowerAndFootPin(ctx: RigCtx, ws: FbikWorkspace, lc: Float64Array): void {
  const { legScratch: ls, fkWorkspace: fk } = ws
  const lowerIdx = lc[1] as number
  const effIdx = lc[2] as number
  const slot = lc[3] as number
  for (let k = 0; k < 3; k++) {
    ls[9 + k] = (fk.worldPos[effIdx * 3 + k] as number) - (fk.worldPos[lowerIdx * 3 + k] as number)
    ls[6 + k] = (lc[5 + k] as number) - (fk.worldPos[lowerIdx * 3 + k] as number)
  }
  if (normScratch(ls, 9, 3) && normScratch(ls, 6, 3)) {
    writeUnitQuatFromScratchVecs(ws, 9, 6)
    applyBoneWorldAlignDelta(ctx, ws, lowerIdx)
  }
  if (slot < 0) return (lc[4] as number) < 0.5 ? lockFootLevelRotation(ctx, ws, lc) : undefined
  const flag = ws.internal.compiledEffectors.flags[slot] ?? 0
  if ((flag & EFF_FLAG_PIN_ROT) === 0) return
  if ((flag & EFF_FLAG_TIP_BONE) === 0) return lockFootLevelRotation(ctx, ws, lc)
  ws.stepScratch[SC_EFF_SLOT] = slot
  compensateSoleGround(ctx, ws, flag)
}

function distToLcTarget(ws: FbikWorkspace, lc: Float64Array, boneIdx: number): number {
  let sq = 0
  for (let k = 0; k < 3; k++)
    sq += ((ws.fkWorkspace.worldPos[boneIdx * 3 + k] as number) - (lc[5 + k] as number)) ** 2
  return Math.sqrt(sq)
}

function solveTwoBoneLegCore(ctx: RigCtx, ws: FbikWorkspace, lc: Float64Array): void {
  const { fkWorkspace: fk, legScratch: ls } = ws
  const wp = fk.worldPos
  const len1 = ls[37] as number
  const len2 = ls[38] as number
  const u3 = (lc[0] as number) * 3
  let rawSq = 0
  for (let k = 0; k < 3; k++) {
    ls[9 + k] = ((wp[(lc[1] as number) * 3 + k] as number) - (wp[u3 + k] as number)) / len1
    rawSq += (ls[k] = (lc[5 + k] as number) - (wp[u3 + k] as number)) ** 2
  }
  const rawDist = Math.sqrt(rawSq)
  if (rawDist > 1e-7) for (let k = 0; k < 3; k++) ls[k] = (ls[k] as number) / rawDist
  else {
    for (let k = 0; k < 3; k++)
      ls[k] = (wp[(lc[2] as number) * 3 + k] as number) - (wp[u3 + k] as number)
    if (!normScratch(ls, 0, 3)) return
  }
  let dot = 0
  for (let k = 0; k < 3; k++) dot += (ls[9 + k] as number) * (ls[k] as number)
  ls[32] = 1
  ls[33] = 0
  const straight = rawDist >= len1 + len2 - 1e-5 && dot > 0.9999
  if (!straight || Math.abs(rawDist - (lc[4] as number)) > 1e-4) {
    const minR = Math.abs(len1 - len2) + 1e-4
    const maxR0 = (len1 + len2) * 0.9995
    const dist = clamp(rawDist, minR, maxR0 > minR ? maxR0 : minR)
    const cosNum = len1 * len1 + dist * dist - len2 * len2
    const c = (ls[32] = clamp(cosNum / (2 * len1 * dist), -1, 1))
    ls[33] = Math.sqrt(clamp(1 - c * c, 0, 1))
  }
  ls[44] = distToLcTarget(ws, lc, lc[2] as number)
  resolveLegBendDir(ctx, ws, lc[3] as number)
  for (let k = 0; k < 3; k++)
    ls[6 + k] = (ls[k] as number) * (ls[32] as number) + (ls[3 + k] as number) * (ls[33] as number)
  normScratch(ls, 6, 3)
  writeUnitQuatFromScratchVecs(ws, 9, 6)
  applyBoneWorldAlignDelta(ctx, ws, lc[0] as number)
  applyHingeTwistAlignment(ctx, ws, lc)
  solveLowerAndFootPin(ctx, ws, lc)
}

/** 零分配解析式双骨腿部 IK 求解单条双段腿链（含膝极向量与脚底水平/地面补偿）。 */
export function solveTwoBoneLegEffector(ctx: FbikRigContext, ws: FbikWorkspace): void {
  const slot = ws.stepScratch[SC_EFF_SLOT] as number
  if ((ws.chainLengths[slot] as number) < 2 || !writeLegSpan(ws, slot)) return
  const lc = ws.internal.legCore
  lc[3] = slot
  lc[4] = ws.internal.compiledEffectors.initReach[slot] ?? 0
  for (let k = 0; k < 3; k++) lc[5 + k] = ws.effectiveTargets[slot * 3 + k] as number
  solveTwoBoneLegCore(ctx, ws, lc)
}

function solveChestPullLegSide(ctx: FbikRigContext, ws: FbikWorkspace, cp: Float64Array): void {
  const side = ws.stepScratch[SC_EFF_SLOT] as number
  const lc = ws.internal.legCore
  const legs = getRigLegIndices(ctx)
  for (let k = 0; k < 3; k++) {
    lc[k] = legs[side * 3 + k] as number
    lc[5 + k] = cp[10 + side * 4 + k] as number
  }
  if (!writeLegSpan(ws, -1)) return
  const maxR = ws.legScratch[43] as number
  const rawD = distToLcTarget(ws, lc, lc[0] as number)
  const u = rawD > maxR ? clamp((rawD - maxR) / (maxR * 0.6 > 0.5 ? maxR * 0.6 : 0.5), 0, 1) : 0
  const blend = u * u * (3 - 2 * u)
  if (blend > 0)
    for (let k = 0; k < 3; k++)
      lc[5 + k] =
        (lc[5 + k] as number) +
        ((ws.fkWorkspace.worldPos[ctx.pelvisBoneIndex * 3 + k] as number) -
          (cp[22 + k] as number)) *
          blend
  if (ws.stepScratch[SC_HAS_GROUND_Y] === 1)
    lc[6] = Math.max(ws.stepScratch[SC_GROUND_Y] as number, lc[6] as number)
  if (distToLcTarget(ws, lc, lc[2] as number) <= 1e-5) return
  lc[3] = -1
  lc[4] = blend
  solveTwoBoneLegCore(ctx, ws, lc)
}

/** 上胸牵引下求解未固定双腿：在腿长可达内以初始脚位保持踩地屈伸，超出腿长则顺滑抬离随动骨盆。 */
export function solveChestPullUnpinnedLegs(ctx: FbikRigContext, ws: FbikWorkspace): void {
  const cp = getChestPullBuffer(ws)
  if (!cp || cp[4] === 1 || ctx.pelvisBoneIndex < 0) return
  for (let side = 0; side < 2; side++) {
    if (cp[7 + side] === 1 || cp[9 + side * 4] !== 1) continue
    ws.stepScratch[SC_EFF_SLOT] = side
    solveChestPullLegSide(ctx, ws, cp)
  }
}
