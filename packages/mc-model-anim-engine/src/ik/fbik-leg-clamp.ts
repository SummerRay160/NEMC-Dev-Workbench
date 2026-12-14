/** 双骨腿部 IK 骨盆双球可达域钳制与上胸牵引地面下界约束。 */
import { clampChestPullForPinnedHands, getChestPullBuffer } from './fbik-chest-pull'
import type { FbikEffector, FbikRigContext, FbikWorkspace } from './fbik-types'
import {
  classifyLegEffectorSide,
  EFF_FLAG_HAS_FLOOR,
  EFF_FLAG_PIN_POS,
  EFF_FLAG_PIN_ROT,
  EFF_FLAG_TIP_BONE,
  EFF_FLAG_TWO_BONE,
  EFF_FLAG_UNDER_SPINE,
  getCompiledEffectorBuffers,
  type CompiledEffectorBuffers
} from './fbik-torso-follow'

type EffList = readonly FbikEffector[]
type RigCtx = FbikRigContext
const TIP_PIN_MASK = EFF_FLAG_TIP_BONE | EFF_FLAG_PIN_ROT
const LEG_CORE_SYM = Symbol('fbikLegCore')
type WsLeg = FbikWorkspace & { [LEG_CORE_SYM]?: Float64Array }

/** 获取或创建当前工作区复用的腿链索引与长度缓存缓冲。 */
export function getLegCore(ws: FbikWorkspace): Float64Array {
  const w = ws as WsLeg
  return w[LEG_CORE_SYM] ?? (w[LEG_CORE_SYM] = new Float64Array(8))
}

function writeLegSpanWithCore(ws: FbikWorkspace, slot: number, lc: Float64Array): boolean {
  if (slot >= 0) {
    const base = slot * (ws.boneCount > 1 ? ws.boneCount : 1)
    lc[0] = ws.chainIndices[base + 1] as number
    lc[1] = ws.chainIndices[base] as number
    lc[2] = ws.effectorBoneIndices[slot] as number
  }
  if ((lc[0] as number) < 0 || (lc[1] as number) < 0 || (lc[2] as number) < 0) return false
  const wp = ws.fkWorkspace.worldPos
  let sq1 = 0
  let sq2 = 0
  for (let k = 0; k < 3; k++) {
    const lowV = wp[(lc[1] as number) * 3 + k] as number
    sq1 += (lowV - (wp[(lc[0] as number) * 3 + k] as number)) ** 2
    sq2 += ((wp[(lc[2] as number) * 3 + k] as number) - lowV) ** 2
  }
  const l1 = (ws.legScratch[37] = Math.sqrt(sq1))
  const l2 = (ws.legScratch[38] = Math.sqrt(sq2))
  return (ws.legScratch[43] = (l1 + l2) * 0.996) > 1e-4
}

/** 计算双骨腿链上/下段骨长并写入 legScratch[37..38, 43]。 */
export function writeLegSpan(ws: FbikWorkspace, slot: number): boolean {
  return writeLegSpanWithCore(ws, slot, getLegCore(ws))
}

function writeLegMinReachTo39(ctx: FbikRigContext, ws: FbikWorkspace, ebFlags: Uint8Array): void {
  const slot = ws.stepScratch[31] as number
  const ls = ws.legScratch
  const lowIdx = ws.chainIndices[slot * Math.max(1, ws.boneCount)] as number
  const lim = ctx.limitSpecs[lowIdx]
  const deg = lim ? Math.min(179, Math.max(Math.abs(lim.minX), Math.abs(lim.maxX))) : 179
  const l1 = ls[37] as number
  const l2 = ls[38] as number
  const c = l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos((deg * Math.PI) / 180)
  const effIdx = ws.effectorBoneIndices[slot] as number
  const sole = (ctx.soleHalfDepths[effIdx] as number) || (ctx.soleHalfDepths[lowIdx] as number)
  const add =
    sole > 1e-5 && ((ebFlags[slot] as number) & TIP_PIN_MASK) === TIP_PIN_MASK ? sole * 0.88 : 0
  ls[39] = (c > 0 ? Math.sqrt(c) : 0) * 1.004 + add
}

function clampPelvisToSingleLeg(
  ctx: FbikRigContext,
  ws: FbikWorkspace,
  eb: CompiledEffectorBuffers
): void {
  const slot = ws.stepScratch[31] as number
  const lc = getLegCore(ws)
  if (!writeLegSpanWithCore(ws, slot, lc)) return
  const ebFlags = eb.flags
  const { legScratch: ls, fkWorkspace: fk, effectiveTargets: tgts } = ws
  const initR = eb.initReach[slot] ?? 0
  const maxR = Math.max(ls[43] as number, Math.min((ls[37] as number) + (ls[38] as number), initR))
  writeLegMinReachTo39(ctx, ws, ebFlags)
  const up3 = (ws.chainIndices[slot * Math.max(1, ws.boneCount) + 1] as number) * 3
  const p3 = ctx.pelvisBoneIndex * 3
  for (let k = 0; k < 3; k++) {
    ls[40 + k] = (fk.worldPos[up3 + k] as number) - (fk.worldPos[p3 + k] as number)
    ls[34 + k] = (ls[29 + k] as number) + (ls[40 + k] as number) - (tgts[slot * 3 + k] as number)
  }
  const dist = Math.sqrt(
    (ls[34] as number) ** 2 + (ls[35] as number) ** 2 + (ls[36] as number) ** 2
  )
  if (dist > maxR && dist > 1e-6)
    for (let k = 0; k < 3; k++) {
      const s = (ls[34 + k] = ((ls[34 + k] as number) * maxR) / dist)
      ls[29 + k] = (tgts[slot * 3 + k] as number) + s - (ls[40 + k] as number)
    }
  const hSq = (ls[34] as number) ** 2 + (ls[36] as number) ** 2
  const reqDy = hSq < (ls[39] as number) ** 2 ? Math.sqrt((ls[39] as number) ** 2 - hSq) : 0
  const hasFl = ws.stepScratch[3] === 1 || ((ebFlags[slot] as number) & EFF_FLAG_HAS_FLOOR) !== 0
  const minDy = hasFl ? Math.max(reqDy, 0.5) : reqDy
  if ((ls[35] as number) < minDy)
    ls[30] = (tgts[slot * 3 + 1] as number) + minDy - (ls[41] as number)
}

function isClampLeg(ctx: FbikRigContext, ws: FbikWorkspace, eb: CompiledEffectorBuffers): boolean {
  const e = ws.stepScratch[31] as number
  if ((ws.chainLengths[e] as number) < 2) return false
  if (ws.stepScratch[5] === 1) {
    const cp = getChestPullBuffer(ws)
    if (cp) {
      const s = classifyLegEffectorSide(ctx, ws, e)
      return s !== 0 && cp[6 + s] === 1
    }
  }
  const f = eb.flags[e] ?? 0
  return (f & (EFF_FLAG_TWO_BONE | EFF_FLAG_UNDER_SPINE)) === EFF_FLAG_TWO_BONE
}

function runPelvisClampLoop(ctx: FbikRigContext, ws: FbikWorkspace, cp?: Float64Array): void {
  const eb = getCompiledEffectorBuffers(ws)
  if (!eb) return
  const ls = ws.legScratch
  const src = cp ?? ws.effectiveTargets
  const srcOff = cp ? 31 : (ws.stepScratch[44] as number)
  for (let k = 0; k < 3; k++) ls[29 + k] = src[srcOff + k] as number
  const minY = ws.stepScratch[3] === 1 ? (ws.stepScratch[2] as number) + 0.5 : -Infinity
  if ((ls[30] as number) < minY) ls[30] = minY
  for (let pass = 0; pass < 4; pass++)
    for (let e = 0; e < (ws.stepScratch[45] as number); e++) {
      ws.stepScratch[31] = e
      if (!isClampLeg(ctx, ws, eb)) continue
      clampPelvisToSingleLeg(ctx, ws, eb)
      if ((ls[30] as number) < minY) ls[30] = minY
    }
  for (let k = 0; k < 3; k++) src[srcOff + k] = ls[29 + k] as number
}

/** 骨盆与双腿双球可达域交集钳制：保证站直拖拽不过度拉伸并防止膝限位下蹲穿地。 */
export function constrainPelvisForGroundedLegs(ctx: RigCtx, ef: EffList, ws: FbikWorkspace): void {
  const eb = getCompiledEffectorBuffers(ws)
  const pIdx = ctx.pelvisBoneIndex
  if (ws.stepScratch[5] === 1 || !eb || pIdx < 0) return
  const n = (ws.stepScratch[45] = ef.length < ws.effectorCount ? ef.length : ws.effectorCount)
  for (let e = 0; e < n; e++) {
    const f = eb.flags[e] as number
    if ((ws.effectorBoneIndices[e] as number) === pIdx && (f & EFF_FLAG_PIN_POS) !== 0) {
      ws.stepScratch[44] = e * 3
      return runPelvisClampLoop(ctx, ws)
    }
  }
}

/** 上胸牵引下强制地面下界与钉住手脚对骨盆溢出位移的球面钳制。 */
export function clampPelvisForChestPull(ctx: RigCtx, ef: EffList, ws: FbikWorkspace): void {
  const cp = getChestPullBuffer(ws)
  if (!cp || cp[4] === 1 || ctx.pelvisBoneIndex < 0) return
  ws.stepScratch[45] = ef.length < ws.effectorCount ? ef.length : ws.effectorCount
  clampChestPullForPinnedHands(ctx, ws, cp)
  if (cp[34] !== 1) return
  runPelvisClampLoop(ctx, ws, cp)
}
