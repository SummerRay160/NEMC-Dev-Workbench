/** 脊柱弹性回正正则化（Rest-Pose Regularization）：无状态向静止姿态收敛，消除单向驼背棘轮效应。 */
import { clampQuatBufferSwingTwist, rotateScratchVec17ByQuat } from '../joint-limits'
import {
  EFF_FLAG_TORSO_FOLLOW,
  EFF_FLAG_UNDER_SPINE,
  SC_DAMPING,
  SC_SPINE_RECOVERY_ACTIVE,
  type CompiledEffectorBuffers
} from './fbik-scratch-layout'
import { updateSubtreeFkFast } from './fbik-torso-follow'
import type { FbikRigContext, FbikWorkspace } from './fbik-types'

const LEAN_DEADZONE = 0.96
const LEAN_GAIN = 0.28

function recoverSingleSpineBone(
  rigCtx: FbikRigContext,
  ws: FbikWorkspace,
  sb: Float64Array
): boolean {
  const boneIdx = sb[49] as number
  const alpha = sb[50] as number
  if (boneIdx < 0 || (rigCtx.stiffness[boneIdx] as number) >= 0.999) return false
  const lq = ws.localPose.localQuat
  const rq = rigCtx.restLocalQuats
  const b4 = boneIdx * 4
  const cx = lq[b4] as number
  const cy = lq[b4 + 1] as number
  const cz = lq[b4 + 2] as number
  const cw = lq[b4 + 3] as number
  let rx = rq[b4] as number
  let ry = rq[b4 + 1] as number
  let rz = rq[b4 + 2] as number
  let rw = rq[b4 + 3] as number
  let dot = cx * rx + cy * ry + cz * rz + cw * rw
  if (dot < 0) {
    rx = -rx
    ry = -ry
    rz = -rz
    rw = -rw
    dot = -dot
  }
  if (dot >= 1 - 1e-10) return false
  const wCur = 1 - alpha
  const nx = cx * wCur + rx * alpha
  const ny = cy * wCur + ry * alpha
  const nz = cz * wCur + rz * alpha
  const nw = cw * wCur + rw * alpha
  const inv = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw) || 1)
  lq[b4] = nx * inv
  lq[b4 + 1] = ny * inv
  lq[b4 + 2] = nz * inv
  lq[b4 + 3] = nw * inv
  const spec = rigCtx.limitSpecs[boneIdx]
  if (spec) clampQuatBufferSwingTwist(lq, b4, spec)
  if ((sb[41] as number) <= 1e-4) {
    const dotAfter = Math.abs(
      (lq[b4] as number) * rx +
        (lq[b4 + 1] as number) * ry +
        (lq[b4 + 2] as number) * rz +
        (lq[b4 + 3] as number) * rw
    )
    if (dotAfter < 1 - 1.25e-7) ws.stepScratch[SC_SPINE_RECOVERY_ACTIVE] = 1
  }
  return true
}

/** 对开启 torsoFollow 的场景施加无状态弹性回正力，仅作用于腰椎与胸椎。 */
export function applyElasticSpineRecovery(
  rigCtx: FbikRigContext,
  ws: FbikWorkspace,
  sb: Float64Array
): boolean {
  const maxW = sb[41] as number
  const stiff = sb[24] as number
  sb[50] =
    maxW <= 1e-4 ? 0.28 : 0.04 * (1 - maxW * 0.5) * (0.4 + Math.max(0, Math.min(1, stiff)) * 0.6)
  const waistIdx = sb[44] as number
  const chestIdx = sb[45] as number
  sb[49] = waistIdx
  const wChanged = recoverSingleSpineBone(rigCtx, ws, sb)
  sb[49] = chestIdx
  const cChanged = recoverSingleSpineBone(rigCtx, ws, sb)
  if (wChanged) updateSubtreeFkFast(rigCtx, ws, waistIdx)
  else if (cChanged) updateSubtreeFkFast(rigCtx, ws, chestIdx)
  return wChanged || cChanged
}

/** 计算单个 torsoFollow 末端的柔和伸展权重（死区 0.88，含脊柱刚度阻尼）并写入 sb[41]。 */
export function writeFollowWeightForSlot(
  ws: FbikWorkspace,
  eb: CompiledEffectorBuffers,
  sb: Float64Array
): void {
  const slot = sb[53] as number
  const f4 = slot * 4
  const baseW = eb.floats[f4] as number
  const sIdx = ws.effectorShoulderIndices[slot] as number
  if (sIdx < 0) {
    sb[41] = baseW
    return
  }
  const maxReach = Math.max(1e-4, ws.effectorMaxReach[slot] as number)
  let dSq = 0
  for (let k = 0; k < 3; k++) {
    const d =
      (ws.effectiveTargets[slot * 3 + k] as number) -
      (ws.fkWorkspace.worldPos[sIdx * 3 + k] as number)
    dSq += d * d
  }
  const th = eb.floats[f4 + 1] as number
  const ratio = Math.sqrt(dSq) / maxReach
  if (ratio <= th) {
    sb[41] = 0
    return
  }
  const u = Math.max(0, Math.min(1, (ratio - th) / (1 - th)))
  sb[41] = baseW * u * u * (3 - 2 * u) * (1 - (eb.floats[f4 + 2] as number) * 0.7)
}

/** 通道 A：为 torsoFollow 末端写入胸前向与目标肩向的纯 XZ 水平偏航对。 */
export function writeTorsoFollowPair(ws: FbikWorkspace, sb: Float64Array): void {
  const ew = sb[41] as number
  const slot = sb[53] as number
  const sIdx = ws.effectorShoulderIndices[slot] as number
  const topIdx = sb[26] as number
  const sc = ws.stepScratch
  sc[17] = sc[18] = 0
  sc[19] = -1
  sc[20] = 1
  rotateScratchVec17ByQuat(ws.fkWorkspace.worldQuats, topIdx * 4, sc)
  const cx = sc[17] as number
  const cz = sc[19] as number
  const cXzLen = Math.sqrt(cx * cx + cz * cz)
  if (cXzLen <= 1e-4) return
  const s3 = (sIdx >= 0 ? sIdx : (sb[44] as number)) * 3
  const e3 = slot * 3
  const tx = (ws.effectiveTargets[e3] as number) - (ws.fkWorkspace.worldPos[s3] as number)
  const tz = (ws.effectiveTargets[e3 + 2] as number) - (ws.fkWorkspace.worldPos[s3 + 2] as number)
  const tXzLen = Math.sqrt(tx * tx + tz * tz)
  if (tXzLen <= 1e-4) return
  sb[0] = (sb[0] as number) + (ew * cx) / cXzLen
  sb[2] = (sb[2] as number) + (ew * cz) / cXzLen
  sb[3] = (sb[3] as number) + (ew * tx) / tXzLen
  sb[5] = (sb[5] as number) + (ew * tz) / tXzLen
}

function accumulateSlotLean(
  ws: FbikWorkspace,
  eb: CompiledEffectorBuffers,
  sb: Float64Array
): void {
  const slot = sb[53] as number
  const ew = eb.followWeights[slot] as number
  if (ew <= 1e-6) return
  const sIdx = ws.effectorShoulderIndices[slot] as number
  const maxReach = Math.max(1e-4, ws.effectorMaxReach[slot] as number)
  const s3 = (sIdx >= 0 ? sIdx : (sb[44] as number)) * 3
  const e3 = slot * 3
  const tx = (ws.effectiveTargets[e3] as number) - (ws.fkWorkspace.worldPos[s3] as number)
  const ty = (ws.effectiveTargets[e3 + 1] as number) - (ws.fkWorkspace.worldPos[s3 + 1] as number)
  const tz = (ws.effectiveTargets[e3 + 2] as number) - (ws.fkWorkspace.worldPos[s3 + 2] as number)
  const tLen = Math.sqrt(tx * tx + ty * ty + tz * tz)
  if (tLen <= 1e-6) return
  const postRatio = sIdx >= 0 ? tLen / maxReach : 1.5
  if (postRatio <= LEAN_DEADZONE) return
  const u = Math.max(0, Math.min(1, (postRatio - LEAN_DEADZONE) / 0.35))
  const leanW = ew * u * u * (3 - 2 * u)
  if (leanW <= 1e-4) return
  const sc = ws.stepScratch
  sb[0] = (sb[0] as number) + leanW * (sc[17] as number)
  sb[1] = (sb[1] as number) + leanW * (sc[18] as number)
  sb[2] = (sb[2] as number) + leanW * (sc[19] as number)
  sb[3] = (sb[3] as number) + (leanW * tx) / tLen
  sb[4] = (sb[4] as number) + (leanW * ty) / tLen
  sb[5] = (sb[5] as number) + (leanW * tz) / tLen
  if (leanW > (sb[25] as number)) sb[25] = leanW
}

/** 通道 B：仅在水平偏航后仍超过 96% 臂长死区时收集前倾矢量并写入 sb[48]，返回是否需要前倾。 */
export function collectPostYawLeanVectors(ws: FbikWorkspace, sb: Float64Array): boolean {
  const eb = ws.internal.compiledEffectors
  const sc = ws.stepScratch
  sc[17] = sc[18] = 0
  sc[19] = -1
  sc[20] = 1
  rotateScratchVec17ByQuat(ws.fkWorkspace.worldQuats, (sb[26] as number) * 4, sc)
  sb.fill(0, 0, 6)
  sb[25] = 0
  for (let e = 0; e < (sb[46] as number); e++) {
    const f = eb.flags[e] as number
    const activeFollow =
      (f & EFF_FLAG_UNDER_SPINE) !== 0 &&
      (f & EFF_FLAG_TORSO_FOLLOW) !== 0 &&
      (ws.effectorBoneIndices[e] as number) >= 0
    if (!activeFollow) continue
    sb[53] = e
    accumulateSlotLean(ws, eb, sb)
  }
  const maxLeanW = sb[25] as number
  if (maxLeanW <= 1e-4) return false
  const cLen = Math.sqrt((sb[0] as number) ** 2 + (sb[1] as number) ** 2 + (sb[2] as number) ** 2)
  const tLen = Math.sqrt((sb[3] as number) ** 2 + (sb[4] as number) ** 2 + (sb[5] as number) ** 2)
  if (cLen <= 1e-6 || tLen <= 1e-6) return false
  for (let k = 0; k < 3; k++) {
    sb[12 + k] = (sb[k] as number) / cLen
    sb[9 + k] = (sb[3 + k] as number) / tLen
  }
  const gain = LEAN_GAIN * maxLeanW * (ws.stepScratch[SC_DAMPING] as number) * (sb[55] as number)
  sb[48] = Math.max(0, Math.min(1, gain))
  return (sb[48] as number) > 1e-6
}
