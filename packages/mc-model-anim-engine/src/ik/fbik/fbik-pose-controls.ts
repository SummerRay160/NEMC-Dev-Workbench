/** 零堆分配主动躯干导向/扭转、上胸牵引、骨盆扭胯与世界 Y-Up 稳定头部注视控制通道。 */
import { DEG_TO_RAD } from '../../math'
import {
  applyConjugatedDeltaToBuf,
  clampQuatBufferSwingTwist,
  mulScratchQuats
} from '../joint-limits'
import {
  applyChestPullPelvisTranslation,
  computeChestPullSpineAndPelvisTarget,
  encodeChestPullBuffer
} from './fbik-chest-pull'
import { SC_POSE_CTRL_MASK } from './fbik-scratch-layout'
import { applyCoupledAxisAngle } from './fbik-spine-pass'
import { getSpineBoneIndices, updateSubtreeFkFast } from './fbik-torso-follow'
import type { FbikRigContext, FbikSolveOptions, FbikWorkspace } from './fbik-types'

export { applyChestPullPelvisTranslation, computeChestPullSpineAndPelvisTarget }

const EULER_AXIS_SEQ = [1, 0, 2] as const

const clamp01 = (v: number | undefined, fb: number): number =>
  v === undefined || !Number.isFinite(v) ? fb : v < 0 ? 0 : v > 1 ? 1 : v

const copyVec3 = (dst: Float64Array, off: number, src?: readonly number[]): number => {
  for (let k = 0; k < 3; k++) dst[off + k] = src ? (src[k] as number) : 0
  return src ? 1 : 0
}

type AimSpec = FbikSolveOptions['torsoAim'] | FbikSolveOptions['pelvisRotate']

function encodeAimOrDelta(buf: Float64Array, spec: AimSpec, hasFwd: boolean): void {
  if (!spec || (!spec.targetPos && !spec.deltaEulerDeg)) {
    buf[0] = 0
    return
  }
  buf[0] = 1
  buf[1] = spec.deltaEulerDeg ? 2 : 1
  buf[2] = clamp01(spec.weight, 1)
  copyVec3(buf, 3, spec.targetPos)
  const dOff = hasFwd ? 9 : 6
  const fwd = 'forwardAxis' in spec ? spec.forwardAxis : undefined
  for (let k = 0; k < 3; k++) {
    if (hasFwd) buf[6 + k] = fwd ? (fwd[k] as number) : k === 2 ? -1 : 0
    buf[dOff + k] = spec.deltaEulerDeg ? (spec.deltaEulerDeg[k] as number) * DEG_TO_RAD : 0
  }
}

/** 查询当前工作区是否激活了主动躯干/骨盆/头部朝向约束。 */
export const hasActivePoseControl = (ws: FbikWorkspace): boolean =>
  (ws.stepScratch[SC_POSE_CTRL_MASK] as number) !== 0

/** 将全部主动姿态控制与上胸牵引约束编码进工作区预分配缓冲区。 */
export function encodePoseConstraintsToBuffers(ctx: FbikRigContext, opts: FbikSolveOptions): void {
  const b = opts.workspace.internal.poseControls
  encodeAimOrDelta(b.torsoAim, opts.torsoAim, true)
  encodeAimOrDelta(b.pelvisRot, opts.pelvisRotate, false)
  encodeChestPullBuffer(ctx, opts, b.chestPull)
  const la = opts.lookAt
  b.lookAt[0] = la ? 1 : 0
  opts.workspace.stepScratch[SC_POSE_CTRL_MASK] =
    (b.torsoAim[0] === 1 ? 1 : 0) | (b.pelvisRot[0] === 1 ? 2 : 0) | (la ? 4 : 0)
  if (!la) return
  b.lookAt[1] = la.boneIndex ?? ctx.headBoneIndex
  b.lookAt[2] = clamp01(la.weight, 1)
  copyVec3(b.lookAt, 3, la.targetPos)
  for (let k = 0; k < 3; k++)
    b.lookAt[6 + k] = la.forwardAxis ? (la.forwardAxis[k] as number) : k === 2 ? -1 : 0
  b.lookAt[9] = (la.rollDeg ?? 0) * DEG_TO_RAD
  b.lookAt[10] = clamp01(la.chestFollowWeight, 0)
}

function applyMat3TraceBranch(s: Float64Array): void {
  const m00 = s[4] as number
  const m11 = s[8] as number
  const m22 = s[12] as number
  if (m00 > m11 && m00 > m22) {
    const k = Math.sqrt(1 + m00 - m11 - m22) * 2
    s[0] = 0.25 * k
    s[1] = ((s[5] as number) + (s[7] as number)) / k
    s[2] = ((s[6] as number) + (s[10] as number)) / k
    s[3] = ((s[11] as number) - (s[9] as number)) / k
    return
  }
  const useY = m11 > m22
  const k = Math.sqrt(1 + (useY ? m11 - m00 - m22 : m22 - m00 - m11)) * 2
  const a = useY ? (s[5] as number) + (s[7] as number) : (s[6] as number) + (s[10] as number)
  const b = ((s[9] as number) + (s[11] as number)) / k
  const c = useY ? (s[6] as number) - (s[10] as number) : (s[7] as number) - (s[5] as number)
  s[0] = a / k
  s[1] = useY ? 0.25 * k : b
  s[2] = useY ? b : 0.25 * k
  s[3] = c / k
}

function mat3ToScratchQuat(s: Float64Array): void {
  const trace = (s[4] as number) + (s[8] as number) + (s[12] as number)
  if (trace <= 0) return applyMat3TraceBranch(s)
  const k = Math.sqrt(trace + 1) * 2
  s[0] = ((s[11] as number) - (s[9] as number)) / k
  s[1] = ((s[6] as number) - (s[10] as number)) / k
  s[2] = ((s[7] as number) - (s[5] as number)) / k
  s[3] = 0.25 * k
}

function writeYUpLookQuat(s: Float64Array): boolean {
  const len = Math.sqrt((s[13] as number) ** 2 + (s[14] as number) ** 2 + (s[15] as number) ** 2)
  if (len <= 1e-6) return false
  const zx = -(s[13] as number) / len
  const zy = -(s[14] as number) / len
  const zz = -(s[15] as number) / len
  const rLen = Math.sqrt(zz * zz + zx * zx)
  const rx = rLen <= 1e-5 ? 1 : zz / rLen
  const rz = rLen <= 1e-5 ? 0 : -zx / rLen
  s[4] = rx
  s[5] = zy * rz
  s[6] = zx
  s[7] = 0
  s[8] = zz * rx - zx * rz
  s[9] = zy
  s[10] = rz
  s[11] = -zy * rx
  s[12] = zz
  mat3ToScratchQuat(s)
  return true
}

function applySingleBoneAxisDelta(ctx: FbikRigContext, ws: FbikWorkspace, s: Float64Array): void {
  const bIdx = s[20] as number
  const half = (s[19] as number) * 0.5
  const sn = Math.sin(half)
  const sc = ws.stepScratch
  for (let k = 0; k < 3; k++) sc[17 + k] = (s[16 + k] as number) * sn
  sc[20] = Math.cos(half)
  sc[29] = bIdx
  sc[30] = ctx.hierarchy.parentIndices[bIdx] as number
  applyConjugatedDeltaToBuf(ws.localPose.localQuat, ws.fkWorkspace.worldQuats, sc)
  const spec = ctx.limitSpecs[bIdx]
  if (spec) clampQuatBufferSwingTwist(ws.localPose.localQuat, bIdx * 4, spec)
  updateSubtreeFkFast(ctx, ws, bIdx)
}

function applyAxisFromCtrl(rigCtx: FbikRigContext, ws: FbikWorkspace, s: Float64Array): void {
  if ((s[20] as number) >= 0) return applySingleBoneAxisDelta(rigCtx, ws, s)
  const sb = ws.internal.spineScratch
  for (let k = 0; k < 3; k++) sb[35 + k] = s[16 + k] as number
  const pair = getSpineBoneIndices(rigCtx)
  const wIdx = pair[0] as number
  const cIdx = pair[1] as number
  const useW = wIdx >= 0 && (rigCtx.stiffness[wIdx] as number) < 0.999
  const useC = cIdx >= 0 && (rigCtx.stiffness[cIdx] as number) < 0.999
  if (!useW && !useC) return
  sb[42] = useW ? (useC ? 0.42 : 1) : 0
  sb[43] = useC ? (useW ? 0.58 : 1) : 0
  sb[44] = wIdx
  sb[45] = cIdx
  sb[54] = s[19] as number
  applyCoupledAxisAngle(rigCtx, ws, sb)
}

function applyForwardAxisOffsetToScratchQuat(
  ws: FbikWorkspace,
  fwdSrc: Float64Array,
  fOff: number
): void {
  const s = ws.internal.poseControls.scratch
  const fx0 = fwdSrc[fOff] as number
  const fy0 = fwdSrc[fOff + 1] as number
  const fz0 = fwdSrc[fOff + 2] as number
  const fLen = Math.sqrt(fx0 * fx0 + fy0 * fy0 + fz0 * fz0)
  if (fLen <= 1e-6) return
  const fx = fx0 / fLen
  const fy = fy0 / fLen
  const fz = fz0 / fLen
  const dot = -fz
  if (dot > 1 - 1e-8) return
  const sc = ws.stepScratch
  for (let k = 0; k < 4; k++) sc[21 + k] = s[k] as number
  if (dot < -1 + 1e-8) {
    sc[25] = 0
    sc[26] = 1
    sc[27] = 0
    sc[28] = 0
  } else {
    const qx = -fy
    const qy = fx
    const qw = 1 + dot
    const inv = 1 / (Math.sqrt(qx * qx + qy * qy + qw * qw) || 1)
    sc[25] = qx * inv
    sc[26] = qy * inv
    sc[27] = 0
    sc[28] = qw * inv
  }
  mulScratchQuats(sc, 21, 25)
  for (let k = 0; k < 4; k++) s[k] = sc[21 + k] as number
}

function computeDeltaQuatAxisAngle(ws: FbikWorkspace, boneIdx: number, s: Float64Array): boolean {
  const sc = ws.stepScratch
  const wq = ws.fkWorkspace.worldQuats
  const t4 = boneIdx * 4
  for (let k = 0; k < 4; k++) {
    sc[21 + k] = s[k] as number
    sc[25 + k] = (k < 3 ? -1 : 1) * (wq[t4 + k] as number)
  }
  mulScratchQuats(sc, 21, 25)
  const sgn = (sc[24] as number) < 0 ? -1 : 1
  for (let k = 0; k < 3; k++) s[16 + k] = (sc[21 + k] as number) * sgn
  s[22] = (sc[24] as number) * sgn
  s[23] = s[17] as number
  const len = Math.sqrt((s[16] as number) ** 2 + (s[17] as number) ** 2 + (s[18] as number) ** 2)
  return (s[21] = len) > 1e-6
}

function applyBoneDeltaFromScratch(ctx: FbikRigContext, ws: FbikWorkspace, s: Float64Array): void {
  const len = s[21] as number
  for (let k = 0; k < 3; k++) s[16 + k] = (s[16 + k] as number) / len
  s[19] = 2 * Math.atan2(len, s[22] as number) * (s[24] as number)
  if (Math.abs(s[19] as number) > 1e-7) applyAxisFromCtrl(ctx, ws, s)
}

function applyTargetQuatToSpine(rigCtx: FbikRigContext, ws: FbikWorkspace, stepGain: number): void {
  const s = ws.internal.poseControls.scratch
  const pair = getSpineBoneIndices(rigCtx)
  const topIdx = (pair[1] as number) >= 0 ? (pair[1] as number) : (pair[0] as number)
  if (topIdx < 0 || !computeDeltaQuatAxisAngle(ws, topIdx, s)) return
  const rawYaw = 2 * Math.atan2(s[23] as number, s[22] as number) * stepGain
  const yaw = rawYaw < -0.35 ? -0.35 : rawYaw > 0.35 ? 0.35 : rawYaw
  if (Math.abs(yaw) > 1e-6) {
    s[16] = s[18] = 0
    s[17] = 1
    s[19] = yaw
    s[20] = -1
    applyAxisFromCtrl(rigCtx, ws, s)
  }
  if (!computeDeltaQuatAxisAngle(ws, topIdx, s)) return
  s[20] = -1
  s[24] = stepGain
  applyBoneDeltaFromScratch(rigCtx, ws, s)
}

function applyEulerDelta(rigCtx: FbikRigContext, ws: FbikWorkspace, src: Float64Array): void {
  const s = ws.internal.poseControls.scratch
  const w = src[2] as number
  const off = s[21] as number
  for (let i = 0; i < 3; i++) {
    const ax = EULER_AXIS_SEQ[i] as number
    s[16] = s[17] = s[18] = 0
    s[16 + ax] = 1
    s[19] = (src[off + ax] as number) * w
    if (Math.abs(s[19] as number) > 1e-6) applyAxisFromCtrl(rigCtx, ws, s)
  }
}

function applyLookDir(ctx: FbikRigContext, ws: FbikWorkspace, src: Float64Array): void {
  const s = ws.internal.poseControls.scratch
  const boneIdx = s[20] as number
  if (boneIdx < 0) return
  for (let k = 0; k < 3; k++)
    s[13 + k] = (src[3 + k] as number) - (ws.fkWorkspace.worldPos[boneIdx * 3 + k] as number)
  if (!writeYUpLookQuat(s)) return
  if (src.length === 12) applyForwardAxisOffsetToScratchQuat(ws, src, 6)
  const gain = (src[2] as number) * (ws.stepScratch[1] as number)
  if (src.length === 12) applyTargetQuatToSpine(ctx, ws, gain)
  else if (computeDeltaQuatAxisAngle(ws, boneIdx, s)) {
    s[24] = gain
    applyBoneDeltaFromScratch(ctx, ws, s)
  }
}

function solveAimChannel(rigCtx: FbikRigContext, ws: FbikWorkspace, src: Float64Array): boolean {
  if (src[0] !== 1) return false
  const s = ws.internal.poseControls.scratch
  if ((src[2] as number) <= 1e-6) return true
  if (src[1] !== 2) applyLookDir(rigCtx, ws, src)
  else if (ws.result.iterations <= 1) {
    if (src.length === 12) s[20] = -1
    s[21] = src.length === 12 ? 9 : 6
    applyEulerDelta(rigCtx, ws, src)
  }
  return true
}

/** 主动躯干导向/扭转通道：激活时接管脊柱耦合步，返回 true 表示已处理。 */
export function runActiveTorsoAimPass(rigCtx: FbikRigContext, ws: FbikWorkspace): boolean {
  if (((ws.stepScratch[SC_POSE_CTRL_MASK] as number) & 1) === 0) return false
  const ctrl = ws.internal.poseControls
  const pair = getSpineBoneIndices(rigCtx)
  ctrl.scratch[20] = (pair[1] as number) >= 0 ? (pair[1] as number) : (pair[0] as number)
  return solveAimChannel(rigCtx, ws, ctrl.torsoAim)
}

/** 主动骨盆扭转/倾角约束（与双腿贴地 IK 同步求解）。 */
export function applyPelvisRotationConstraint(rigCtx: FbikRigContext, ws: FbikWorkspace): void {
  if (((ws.stepScratch[SC_POSE_CTRL_MASK] as number) & 2) === 0 || rigCtx.pelvisBoneIndex < 0)
    return
  const ctrl = ws.internal.poseControls
  ctrl.scratch[20] = rigCtx.pelvisBoneIndex
  solveAimChannel(rigCtx, ws, ctrl.pelvisRot)
}

function resetSpineForLookAt(rigCtx: FbikRigContext, ws: FbikWorkspace): void {
  const pair = getSpineBoneIndices(rigCtx)
  let lowest = -1
  for (let i = 0; i < 2; i++) {
    const idx = pair[i] as number
    if (idx < 0 || (rigCtx.stiffness[idx] as number) >= 0.999) continue
    for (let k = 0; k < 4; k++)
      ws.localPose.localQuat[idx * 4 + k] = rigCtx.restLocalQuats[idx * 4 + k] as number
    if (lowest < 0) lowest = idx
  }
  if (lowest >= 0) updateSubtreeFkFast(rigCtx, ws, lowest)
}

function writeHeadQuatWithRoll(ws: FbikWorkspace, h3: number): boolean {
  const ctrl = ws.internal.poseControls
  const s = ctrl.scratch
  const wp = ws.fkWorkspace.worldPos
  for (let k = 0; k < 3; k++) s[13 + k] = (ctrl.lookAt[3 + k] as number) - (wp[h3 + k] as number)
  if (!writeYUpLookQuat(s)) return false
  applyForwardAxisOffsetToScratchQuat(ws, ctrl.lookAt, 6)
  const rollRad = ctrl.lookAt[9] as number
  if (Math.abs(rollRad) <= 1e-6) return true
  const sc = ws.stepScratch
  const sn =
    Math.sin(rollRad * 0.5) /
    (Math.sqrt((s[13] as number) ** 2 + (s[14] as number) ** 2 + (s[15] as number) ** 2) || 1)
  for (let k = 0; k < 3; k++) sc[21 + k] = -(s[13 + k] as number) * sn
  sc[24] = Math.cos(rollRad * 0.5)
  for (let k = 0; k < 4; k++) sc[25 + k] = s[k] as number
  mulScratchQuats(sc, 21, 25)
  for (let k = 0; k < 4; k++) s[k] = sc[21 + k] as number
  return true
}

/** 世界 Y-Up 稳定头部注视（消除抬头转头时的寄生歪头，支持可选歪头角与轻微胸椎联动）。 */
export function stepStabilizedHeadLookAt(rigCtx: FbikRigContext, ws: FbikWorkspace): void {
  if (((ws.stepScratch[SC_POSE_CTRL_MASK] as number) & 4) === 0) return
  const ctrl = ws.internal.poseControls
  const headIdx = ctrl.lookAt[1] as number
  const weight = ctrl.lookAt[2] as number
  if (headIdx < 0 || headIdx >= rigCtx.hierarchy.boneCount || weight <= 1e-6) return
  const h3 = headIdx * 3
  const chestW = ctrl.lookAt[10] as number
  if (
    ws.result.iterations <= 1 &&
    chestW > 1e-4 &&
    ctrl.torsoAim[0] !== 1 &&
    ctrl.chestPull[0] !== 1
  ) {
    resetSpineForLookAt(rigCtx, ws)
    if (writeHeadQuatWithRoll(ws, h3)) applyTargetQuatToSpine(rigCtx, ws, chestW)
  }
  if (!writeHeadQuatWithRoll(ws, h3) || !computeDeltaQuatAxisAngle(ws, headIdx, ctrl.scratch))
    return
  ctrl.scratch[20] = headIdx
  ctrl.scratch[24] = weight
  applyBoneDeltaFromScratch(rigCtx, ws, ctrl.scratch)
}
