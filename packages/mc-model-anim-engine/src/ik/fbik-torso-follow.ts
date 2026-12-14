/** 零堆分配脊椎跟随（Torso Follow）可达域阈值计算、脊柱索引与骨骼角色标记缓存。 */
import type { RigPhysicsMeta } from '../ir'
import type { FbikEffector, FbikRigContext, FbikWorkspace } from './fbik-types'
import {
  resolveChainPoleRefIndex,
  ROLE_ARM_ROOT,
  ROLE_CHEST,
  ROLE_OTHER,
  ROLE_PELVIS,
  ROLE_ROOT,
  ROLE_SPINE,
  ROLE_TAG_MAP
} from './ik-pole-math'
export { updateSubtreeFkFast } from './ik-pole-math'

export const EFF_FLAG_UNDER_SPINE = 1
export const EFF_FLAG_TWO_BONE = 2
export const EFF_FLAG_PIN_POS = 4
export const EFF_FLAG_PIN_ROT = 8
export const EFF_FLAG_TORSO_FOLLOW = 16
export const EFF_FLAG_HAS_FLOOR = 32
export const EFF_FLAG_TIP_BONE = 64

export interface CompiledEffectorBuffers {
  flags: Uint8Array
  floats: Float64Array
  poles: Float64Array
  lookAt: Float64Array
  poleRefIndices: Int32Array
  initReach: Float64Array
  baseTargetY: Float64Array
  prevBendDirs: Float64Array
  prevBendValid: Uint8Array
  nextBendDirs: Float64Array
  nextBendValid: Uint8Array
  followWeights: Float64Array
}

type EffList = readonly FbikEffector[]
const ROLE_TAGS_SYM = Symbol('fbikRoleTags')
const SPINE_INDICES_SYM = Symbol('fbikSpineIndices')
const LIMB_INDICES_SYM = Symbol('fbikLimbIndices')
const EFF_BUFFERS_SYM = Symbol('fbikEffBuffers')
const EFF_TOPO_SYM = Symbol('fbikEffTopo')
type CtxCache = FbikRigContext & {
  [ROLE_TAGS_SYM]?: Uint8Array
  [SPINE_INDICES_SYM]?: Int32Array
  [LIMB_INDICES_SYM]?: Int32Array
}
type WsCache = FbikWorkspace & {
  [EFF_BUFFERS_SYM]?: CompiledEffectorBuffers
  [EFF_TOPO_SYM]?: EffectorTopoCache
}
const LEG_ROLES = ['thigh_l', 'shin_l', 'foot_l', 'thigh_r', 'shin_r', 'foot_r'] as const

interface EffectorTopoCache {
  rigCtx: FbikRigContext | null
  count: number
  names: (string | undefined)[]
  indices: (number | undefined)[]
  modes: (string | undefined)[]
  lens: (number | undefined)[]
  follows: (boolean | undefined)[]
  topoFlags: Uint8Array
}

function assignLegRoleOrTip(limbs: Int32Array, nameOrRole: string | undefined, idx: number): void {
  if (!nameOrRole) return
  const lower = nameOrRole.toLowerCase()
  const lSlot = LEG_ROLES.indexOf(lower as (typeof LEG_ROLES)[number])
  if (lSlot >= 0 && (limbs[lSlot] as number) < 0) limbs[lSlot] = idx
  else if (lower === '__ik_tip_left_leg') limbs[2] = idx
  else if (lower === '__ik_tip_right_leg') limbs[5] = idx
}

function resolveRoleEntry(
  bName: string,
  meta: RigPhysicsMeta,
  rolesLower: ReadonlyMap<string, string>
): { readonly role: string | undefined; readonly tag: number } {
  const role = meta.boneRoles[bName] ?? rolesLower.get(bName.toLowerCase())
  const tag = role ? (ROLE_TAG_MAP[role as keyof typeof ROLE_TAG_MAP] ?? ROLE_OTHER) : ROLE_OTHER
  return { role, tag }
}

/** 预编码骨架角色标记与脊柱/双腿关节索引至紧凑缓冲区，供稳态求解零堆分配查询。 */
export function registerRigContextRoleTags(rigCtx: FbikRigContext, meta: RigPhysicsMeta): void {
  const { boneCount, boneNames } = rigCtx.hierarchy
  const tags = new Uint8Array(boneCount)
  const spineTriple = new Int32Array(3).fill(-1)
  const limbs = new Int32Array(6).fill(-1)
  const rolesLower = new Map<string, string>()
  for (const [k, r] of Object.entries(meta.boneRoles)) rolesLower.set(k.toLowerCase(), r)
  for (let i = 0; i < boneCount; i++) {
    const bName = boneNames[i] as string
    const { role, tag } = resolveRoleEntry(bName, meta, rolesLower)
    const baseTag = i === rigCtx.pelvisBoneIndex ? ROLE_PELVIS : tag
    tags[i] = bName.startsWith('__ik_tip_') ? baseTag | 128 : baseTag
    if (tag === ROLE_SPINE && (spineTriple[0] as number) < 0) spineTriple[0] = i
    if (tag === ROLE_CHEST && (spineTriple[1] as number) < 0) spineTriple[1] = i
    if (tag === ROLE_ROOT && (spineTriple[2] as number) < 0) spineTriple[2] = i
    assignLegRoleOrTip(limbs, role, i)
    assignLegRoleOrTip(limbs, bName, i)
  }
  const c = rigCtx as CtxCache
  c[ROLE_TAGS_SYM] = tags
  c[SPINE_INDICES_SYM] = spineTriple
  c[LIMB_INDICES_SYM] = limbs
}

/** 读取预缓存的 [waist/spineIdx, chestIdx, rootIdx] 索引组（无则返回 undefined）。 */
export function getSpineBoneIndices(rigCtx: FbikRigContext): Int32Array | undefined {
  return (rigCtx as CtxCache)[SPINE_INDICES_SYM]
}

/** 读取预缓存的双腿骨骼索引组 [thighL, shinL, footL, thighR, shinR, footR]。 */
export function getRigLegIndices(rigCtx: FbikRigContext): Int32Array | undefined {
  return (rigCtx as CtxCache)[LIMB_INDICES_SYM]
}

const ROLE_LEG_TAG = ROLE_TAG_MAP.thigh_l ?? 7
const isLegTag = (tags: Uint8Array | undefined, idx: number): boolean =>
  Boolean(tags && idx >= 0 && ((tags[idx] as number) & 127) === ROLE_LEG_TAG)

/** 判断指定末端槽位是否作用于左/右腿部链（0=非腿，1=左腿，2=右腿）。 */
export function classifyLegEffectorSide(
  rigCtx: FbikRigContext,
  ws: FbikWorkspace,
  slot: number
): 0 | 1 | 2 {
  const c = rigCtx as CtxCache
  const legs = c[LIMB_INDICES_SYM]
  const effIdx = ws.effectorBoneIndices[slot] as number
  if (!legs || effIdx < 0) return 0
  const direct = legs.indexOf(effIdx)
  if (direct >= 0) return direct < 3 ? 1 : 2
  const tags = c[ROLE_TAGS_SYM]
  const first =
    (ws.chainLengths[slot] as number) > 0
      ? (ws.chainIndices[slot * (ws.boneCount > 1 ? ws.boneCount : 1)] as number)
      : -1
  if (!isLegTag(tags, effIdx) && !isLegTag(tags, first)) return 0
  return first === legs[3] || first === legs[4] ? 2 : 1
}

function isTorsoBoundaryTag(tag: number): boolean {
  const base = tag & 127
  return base === ROLE_CHEST || base === ROLE_SPINE || base === ROLE_PELVIS || base === ROLE_ROOT
}

/** 判断骨骼是否属于躯干边界（chest / waist / pelvis / root）。 */
export function isSpineBoundaryBone(rigCtx: FbikRigContext, boneIdx: number): boolean {
  if (boneIdx < 0) return false
  if (boneIdx === rigCtx.pelvisBoneIndex) return true
  const tag = (rigCtx as CtxCache)[ROLE_TAGS_SYM]?.[boneIdx] ?? ROLE_OTHER
  return isTorsoBoundaryTag(tag)
}

/** 读取预编译末端效应器标量与标记缓冲区（稳态零堆分配）。 */
export function getCompiledEffectorBuffers(ws: FbikWorkspace): CompiledEffectorBuffers | undefined {
  return (ws as WsCache)[EFF_BUFFERS_SYM]
}

function getOrAllocEffBuffers(ws: FbikWorkspace): CompiledEffectorBuffers {
  const n = ws.effectorCount > 1 ? ws.effectorCount : 1
  const w = ws as WsCache
  let entry = w[EFF_BUFFERS_SYM]
  if (!entry || entry.flags.length < n) {
    entry = {
      flags: new Uint8Array(n),
      floats: new Float64Array(n * 4),
      poles: new Float64Array(n * 3),
      lookAt: new Float64Array(9),
      poleRefIndices: new Int32Array(n).fill(-1),
      initReach: new Float64Array(n),
      baseTargetY: new Float64Array(n),
      prevBendDirs: new Float64Array(n * 3),
      prevBendValid: new Uint8Array(n),
      nextBendDirs: new Float64Array(n * 3),
      nextBendValid: new Uint8Array(n),
      followWeights: new Float64Array(n)
    }
    w[EFF_BUFFERS_SYM] = entry
  }
  return entry
}

function writeShoulderResult(ws: FbikWorkspace, effSlot: number): void {
  const sc = ws.stepScratch
  const sIdx = sc[46] as number
  const fIdx = sc[48] as number
  ws.effectorShoulderIndices[effSlot] =
    sIdx >= 0 ? sIdx : fIdx >= 0 ? fIdx : (ws.effectorBoneIndices[effSlot] as number)
  ws.effectorMaxReach[effSlot] = sIdx >= 0 ? (sc[47] as number) : fIdx >= 0 ? (sc[49] as number) : 0
}

/** 沿末端骨骼上溯肩关节索引并累加手臂有效最大伸展长度，同时识别是否挂载于胸/腰脊柱之下。 */
function compileUpperLimb(ctx: FbikRigContext, ws: FbikWorkspace, effSlot: number): boolean {
  const effIdx = ws.effectorBoneIndices[effSlot] as number
  const tags = (ctx as CtxCache)[ROLE_TAGS_SYM]
  if (effIdx < 0 || !tags || isTorsoBoundaryTag(tags[effIdx] as number)) return false
  const parents = ctx.hierarchy.parentIndices
  const wp = ws.fkWorkspace.worldPos
  const sc = ws.stepScratch
  let cur = parents[effIdx] as number
  let prev = effIdx
  let distSum = 0
  let step = 0
  sc[46] = tags[effIdx] === ROLE_ARM_ROOT ? effIdx : -1
  sc[47] = sc[49] = 0
  sc[48] = -1
  let underSpine = false
  while (cur >= 0) {
    const c3 = cur * 3,
      p3 = prev * 3
    const dx = (wp[c3] as number) - (wp[p3] as number)
    const dy = (wp[c3 + 1] as number) - (wp[p3 + 1] as number)
    const dz = (wp[c3 + 2] as number) - (wp[p3 + 2] as number)
    distSum += Math.sqrt(dx * dx + dy * dy + dz * dz)
    step += 1
    const tag = tags[cur] as number
    if (tag === ROLE_ARM_ROOT && (sc[46] as number) < 0) {
      sc[46] = cur
      sc[47] = distSum
    } else if (isTorsoBoundaryTag(tag)) {
      underSpine = tag === ROLE_CHEST || tag === ROLE_SPINE
      break
    } else if (step <= 2) {
      sc[48] = cur
      sc[49] = distSum
    }
    prev = cur
    cur = parents[cur] as number
  }
  writeShoulderResult(ws, effSlot)
  return underSpine
}

function resolveEffectorBoneIndex(rigCtx: FbikRigContext, eff: FbikEffector): number {
  if (eff.boneIndex !== undefined) return eff.boneIndex
  const n = eff.boneName
  return n
    ? (rigCtx.indexByName.get(n) ?? rigCtx.hierarchy.indexByNameLower.get(n.toLowerCase()) ?? -1)
    : -1
}

function encodeEffectorMask(eff: FbikEffector): number {
  return (
    (eff.solverMode === 'two_bone' ? EFF_FLAG_TWO_BONE : 0) |
    (eff.pinTranslation === true ? EFF_FLAG_PIN_POS : 0) |
    (eff.pinRotation === true ? EFF_FLAG_PIN_ROT : 0) |
    (eff.torsoFollow === true ? EFF_FLAG_TORSO_FOLLOW : 0) |
    (eff.floorY !== undefined ? EFF_FLAG_HAS_FLOOR : 0)
  )
}

function encodeEffectorScalars(
  eb: CompiledEffectorBuffers,
  slot: number,
  eff: FbikEffector
): number {
  const mask = encodeEffectorMask(eff)
  eb.flags[slot] = mask
  const f4 = slot * 4
  const p3 = slot * 3
  const rw = eff.weight
  eb.floats[f4] = rw === undefined ? 1 : rw < 0 ? 0 : rw > 1 ? 1 : rw
  const follow = (mask & EFF_FLAG_TORSO_FOLLOW) !== 0
  eb.floats[f4 + 1] = follow ? Math.max(0.5, Math.min(0.95, eff.reachThreshold ?? 0.88)) : 0.88
  eb.floats[f4 + 2] = follow ? Math.max(0, Math.min(1, eff.torsoStiffness ?? 0.5)) : 0.5
  eb.floats[f4 + 3] = eff.floorY ?? 0
  const pole = eff.poleVector
  for (let k = 0; k < 3; k++) eb.poles[p3 + k] = pole ? (pole[k] as number) : k === 2 ? -1 : 0
  return mask
}

function getOrAllocTopoCache(ws: FbikWorkspace, n: number): EffectorTopoCache {
  const w = ws as WsCache
  let cache = w[EFF_TOPO_SYM]
  if (!cache || cache.topoFlags.length < n) {
    cache = {
      rigCtx: null,
      count: -1,
      names: new Array<string | undefined>(n),
      indices: new Array<number | undefined>(n),
      modes: new Array<string | undefined>(n),
      lens: new Array<number | undefined>(n),
      follows: new Array<boolean | undefined>(n),
      topoFlags: new Uint8Array(n)
    }
    w[EFF_TOPO_SYM] = cache
  }
  return cache
}

function matchesEffTopo(cache: EffectorTopoCache, effs: EffList, effCount: number): boolean {
  for (let e = 0; e < effCount; e++) {
    const eff = effs[e]
    if (!eff) return false
    if (
      eff.boneName !== cache.names[e] ||
      eff.boneIndex !== cache.indices[e] ||
      eff.solverMode !== cache.modes[e] ||
      eff.chainLength !== cache.lens[e] ||
      eff.torsoFollow !== cache.follows[e]
    )
      return false
  }
  return true
}

function resolveEffTopoFlag(ctx: FbikRigContext, ws: FbikWorkspace, eff: FbikEffector): number {
  const slot = ws.stepScratch[44] as number
  const bIdx = ws.effectorBoneIndices[slot] as number
  const tags = (ctx as CtxCache)[ROLE_TAGS_SYM]
  let topoFlag = tags && ((tags[bIdx] as number) & 128) !== 0 ? EFF_FLAG_TIP_BONE : 0
  if (eff.chainLength !== 0 && compileUpperLimb(ctx, ws, slot)) topoFlag |= EFF_FLAG_UNDER_SPINE
  return topoFlag
}

function fillEffChain(ctx: FbikRigContext, ws: FbikWorkspace, eff: FbikEffector): number {
  const slot = ws.stepScratch[44] as number
  const eb = getOrAllocEffBuffers(ws)
  const mask = encodeEffectorScalars(eb, slot, eff)
  const bIdx = ws.effectorBoneIndices[slot] as number
  const stride = ws.boneCount > 1 ? ws.boneCount : 1
  const { boneCount: count, parentIndices: parents } = ctx.hierarchy
  if (bIdx < 0 || bIdx >= count) return 0
  const topoFlag = resolveEffTopoFlag(ctx, ws, eff)
  eb.flags[slot] = mask | topoFlag
  const reqLen = ws.stepScratch[41] as number
  const maxLen = stride < reqLen ? stride : reqLen
  const stopAtTorso = eff.torsoFollow === true || eff.solverMode === 'two_bone'
  let len = 0
  let cur = parents[bIdx] as number
  while (cur >= 0 && len < maxLen) {
    if (stopAtTorso && isSpineBoundaryBone(ctx, cur)) break
    ws.chainIndices[slot * stride + len++] = cur
    cur = parents[cur] as number
  }
  ws.chainLengths[slot] = len
  const c = ctx as CtxCache
  eb.poleRefIndices[slot] = resolveChainPoleRefIndex(ctx, ws, {
    slot,
    isUnderSpine: (topoFlag & EFF_FLAG_UNDER_SPINE) !== 0,
    len,
    tags: c[ROLE_TAGS_SYM],
    spineTriple: c[SPINE_INDICES_SYM]
  })
  return topoFlag
}

/** 预编译全部末端效应器的 IK 骨骼链、肩部参考索引、伸展距离与脊柱驱动资格。 */
export function compileFbikEffectorChains(
  ctx: FbikRigContext,
  effs: EffList,
  ws: FbikWorkspace
): number {
  const effCount = effs.length < ws.effectorCount ? effs.length : ws.effectorCount
  const eb = getOrAllocEffBuffers(ws)
  const cache = getOrAllocTopoCache(ws, effCount > 1 ? effCount : 1)
  if (cache.rigCtx === ctx && cache.count === effCount && matchesEffTopo(cache, effs, effCount)) {
    for (let e = 0; e < effCount; e++)
      eb.flags[e] =
        encodeEffectorScalars(eb, e, effs[e] as FbikEffector) | (cache.topoFlags[e] as number)
    return effCount
  }
  const count = ctx.hierarchy.boneCount
  ws.effectorBoneIndices.fill(-1)
  ws.chainLengths.fill(0)
  ws.effectorShoulderIndices.fill(-1)
  ws.effectorMaxReach.fill(0)
  eb.flags.fill(0)
  eb.floats.fill(0)
  eb.poleRefIndices.fill(-1)
  eb.initReach.fill(0)
  eb.baseTargetY.fill(0)
  eb.prevBendValid.fill(0)
  eb.nextBendValid.fill(0)
  for (let e = 0; e < effCount; e++) {
    const eff = effs[e]
    if (!eff) continue
    ws.effectorBoneIndices[e] = resolveEffectorBoneIndex(ctx, eff)
    ws.stepScratch[41] = eff.chainLength ?? count
    ws.stepScratch[44] = e
    cache.names[e] = eff.boneName
    cache.indices[e] = eff.boneIndex
    cache.modes[e] = eff.solverMode
    cache.lens[e] = eff.chainLength
    cache.follows[e] = eff.torsoFollow
    cache.topoFlags[e] = fillEffChain(ctx, ws, eff)
  }
  cache.rigCtx = ctx
  cache.count = effCount
  return effCount
}

/** 初始化有效目标缓冲区并应用单末端 floorY 与全局 groundY（存于 stepScratch[2..3]），同时记录双骨初始伸展距。 */
export function initEffectiveTargets(effs: EffList, effCount: number, ws: FbikWorkspace): void {
  const { effectiveTargets: dst, fkWorkspace: fk, stepScratch: sc } = ws
  const eb = (ws as WsCache)[EFF_BUFFERS_SYM]
  const stride = ws.boneCount > 1 ? ws.boneCount : 1
  const gY = sc[3] === 1 ? (sc[2] as number) : -Infinity
  sc[45] = effCount < ws.effectorCount ? effCount : ws.effectorCount
  for (let e = 0; e < effCount; e++) {
    const eff = effs[e]
    const o = e * 3
    if (!eff) {
      dst[o] = dst[o + 1] = dst[o + 2] = 0
      if (eb) eb.initReach[e] = 0
      continue
    }
    const tx = (dst[o] = eff.targetPos[0])
    const fy = eff.floorY ?? gY
    const ty = (dst[o + 1] = fy > eff.targetPos[1] ? fy : eff.targetPos[1])
    const tz = (dst[o + 2] = eff.targetPos[2])
    if (!eb) continue
    eb.baseTargetY[e] = ty
    if (((eb.flags[e] as number) & EFF_FLAG_TWO_BONE) === 0 || (ws.chainLengths[e] as number) < 2) {
      eb.initReach[e] = 0
      continue
    }
    const u3 = (ws.chainIndices[e * stride + 1] as number) * 3
    const dx = tx - (fk.worldPos[u3] as number)
    const dy = ty - (fk.worldPos[u3 + 1] as number)
    const dz = tz - (fk.worldPos[u3 + 2] as number)
    eb.initReach[e] = Math.sqrt(dx * dx + dy * dy + dz * dz)
  }
}
