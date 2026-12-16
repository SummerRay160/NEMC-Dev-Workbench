/** 极向量参考空间共线平滑过渡、法平面连续性与本地参考骨骼解析（零堆分配缓冲区与 Vec3 共享）。 */
import type { CubeNode, RigBoneRole, SceneDocument, Vec3 } from '../ir'
import {
  solveSceneFkIntoBuffers,
  vec3Add,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub
} from '../math'
import type { FbikRigContext, FbikWorkspace } from './fbik/fbik-types'

const POLE_COL_LO = 0.02
const POLE_COL_HI = 0.45

export const ROLE_OTHER = 0
export const ROLE_ARM_ROOT = 1
export const ROLE_CHEST = 2
export const ROLE_SPINE = 3
export const ROLE_PELVIS = 4
export const ROLE_ROOT = 5
const ROLE_ARM_LIMB = 6
const ROLE_LEG_LIMB = 7

export const ROLE_TAG_MAP: Readonly<Partial<Record<RigBoneRole, number>>> = {
  arm_l: ROLE_ARM_ROOT,
  arm_r: ROLE_ARM_ROOT,
  forearm_l: ROLE_ARM_LIMB,
  forearm_r: ROLE_ARM_LIMB,
  hand_l: ROLE_ARM_LIMB,
  hand_r: ROLE_ARM_LIMB,
  thigh_l: ROLE_LEG_LIMB,
  thigh_r: ROLE_LEG_LIMB,
  shin_l: ROLE_LEG_LIMB,
  shin_r: ROLE_LEG_LIMB,
  foot_l: ROLE_LEG_LIMB,
  foot_r: ROLE_LEG_LIMB,
  chest: ROLE_CHEST,
  spine: ROLE_SPINE,
  pelvis: ROLE_PELVIS,
  root: ROLE_ROOT
}

export interface PoleBufferState {
  readonly prevBendDirs: Float64Array
  readonly prevBendValid: Uint8Array
  readonly nextBendDirs: Float64Array
  readonly nextBendValid: Uint8Array
}

export interface SmoothPoleBendInput {
  readonly uDir: Vec3
  readonly pole: Vec3
  readonly fallbackDelta: Vec3
  readonly prevBendDir?: Vec3
}

export function pickOrthogonalVec3(dir: Vec3): Vec3 {
  const ref: Vec3 = Math.abs(dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  return vec3Normalize(vec3Cross(dir, ref))
}

function projectVec3Orthogonal(v: Vec3, uDir: Vec3): Vec3 | null {
  const proj = vec3Sub(v, vec3Scale(uDir, vec3Dot(v, uDir)))
  return vec3Length(proj) > 1e-6 ? vec3Normalize(proj) : null
}

export function isFiniteVec3(v: Vec3 | undefined): v is Vec3 {
  return v !== undefined && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
}

interface PoleTransitionArgs {
  readonly uDir: Vec3
  readonly fbDir: Vec3
  readonly rawDir: Vec3
  readonly t: number
}

function blendPoleTransitionVec3(args: PoleTransitionArgs): Vec3 {
  const { uDir, fbDir, rawDir, t } = args
  const dot = Math.max(-1, Math.min(1, vec3Dot(rawDir, fbDir)))
  const angle = Math.acos(dot)
  const rotateStep = t * angle
  if (rotateStep <= 1e-9) return fbDir
  const tang = vec3Sub(rawDir, vec3Scale(fbDir, dot))
  const rawSide = vec3Length(tang) > 1e-4 ? tang : vec3Cross(uDir, fbDir)
  const sideLen = vec3Length(rawSide)
  if (sideLen <= 1e-6) return fbDir
  const side = vec3Scale(rawSide, 1 / sideLen)
  const rotated = vec3Add(
    vec3Scale(fbDir, Math.cos(rotateStep)),
    vec3Scale(side, Math.sin(rotateStep))
  )
  return vec3Length(rotated) > 1e-6 ? vec3Normalize(rotated) : fbDir
}

/** 计算共线盲区（POLE_COL_LO..POLE_COL_HI）内平滑过渡的连续折弯方向。 */
export function resolveSmoothPoleBendDir(input: SmoothPoleBendInput): Vec3 {
  const { uDir, pole, fallbackDelta, prevBendDir } = input
  const prevProj = isFiniteVec3(prevBendDir) ? projectVec3Orthogonal(prevBendDir, uDir) : null
  const fbDir = prevProj ?? projectVec3Orthogonal(fallbackDelta, uDir) ?? pickOrthogonalVec3(uDir)
  const poleLen = vec3Length(pole)
  if (poleLen <= 1e-6) return fbDir
  const poleUnit = vec3Scale(pole, 1 / poleLen)
  const perp = vec3Sub(poleUnit, vec3Scale(uDir, vec3Dot(poleUnit, uDir)))
  const sinTheta = vec3Length(perp)
  if (sinTheta >= POLE_COL_HI) return vec3Scale(perp, 1 / sinTheta)
  if (sinTheta <= POLE_COL_LO) return fbDir
  const u = (sinTheta - POLE_COL_LO) / (POLE_COL_HI - POLE_COL_LO)
  return blendPoleTransitionVec3({
    uDir,
    fbDir,
    rawDir: vec3Scale(perp, 1 / sinTheta),
    t: u * (0.5 + 0.5 * u)
  })
}

function normScratchVec3(buf: Float64Array, off: number): boolean {
  const x = buf[off] as number
  const y = buf[off + 1] as number
  const z = buf[off + 2] as number
  const len = Math.sqrt(x * x + y * y + z * z)
  if (len <= 1e-6) return false
  buf[off] = x / len
  buf[off + 1] = y / len
  buf[off + 2] = z / len
  return true
}

function projectScratchOrthogonal(ls: Float64Array, uOff: number, outOff: number): boolean {
  const dot =
    (ls[outOff] as number) * (ls[uOff] as number) +
    (ls[outOff + 1] as number) * (ls[uOff + 1] as number) +
    (ls[outOff + 2] as number) * (ls[uOff + 2] as number)
  for (let k = 0; k < 3; k++) {
    ls[outOff + k] = (ls[outOff + k] as number) - (ls[uOff + k] as number) * dot
  }
  return normScratchVec3(ls, outOff)
}

function writeOrthogonalFallback(ls: Float64Array, outOff: number): void {
  const rx = Math.abs(ls[0] as number) < 0.9 ? 1 : 0
  ls[outOff] = -(ls[2] as number) * (1 - rx)
  ls[outOff + 1] = (ls[2] as number) * rx
  ls[outOff + 2] = (ls[0] as number) * (1 - rx) - (ls[1] as number) * rx
  normScratchVec3(ls, outOff)
}

function writeFallbackToScratch21(ls: Float64Array, state: PoleBufferState, slot: number): void {
  const p3 = slot * 3
  if (state.prevBendValid[slot] === 1) {
    for (let k = 0; k < 3; k++) ls[21 + k] = state.prevBendDirs[p3 + k] as number
    if (projectScratchOrthogonal(ls, 0, 21)) return
  }
  for (let k = 0; k < 3; k++) ls[21 + k] = ls[9 + k] as number
  if (!projectScratchOrthogonal(ls, 0, 21)) writeOrthogonalFallback(ls, 21)
  for (let k = 0; k < 3; k++) state.prevBendDirs[p3 + k] = ls[21 + k] as number
  state.prevBendValid[slot] = 1
}

function writeRotatedScratchBend(ls: Float64Array, rotateStep: number, dot: number): void {
  const fx = ls[21] as number,
    fy = ls[22] as number,
    fz = ls[23] as number
  ls[25] = (ls[12] as number) - fx * dot
  ls[26] = (ls[13] as number) - fy * dot
  ls[27] = (ls[14] as number) - fz * dot
  const tangLen = Math.sqrt(
    (ls[25] as number) ** 2 + (ls[26] as number) ** 2 + (ls[27] as number) ** 2
  )
  if (tangLen <= 1e-4) {
    const ux = ls[0] as number,
      uy = ls[1] as number,
      uz = ls[2] as number
    ls[25] = uy * fz - uz * fy
    ls[26] = uz * fx - ux * fz
    ls[27] = ux * fy - uy * fx
  }
  if (!normScratchVec3(ls, 25)) {
    for (let k = 0; k < 3; k++) ls[3 + k] = ls[21 + k] as number
    return
  }
  const cosR = Math.cos(rotateStep)
  const sinR = Math.sin(rotateStep)
  for (let k = 0; k < 3; k++) {
    ls[3 + k] = (ls[21 + k] as number) * cosR + (ls[25 + k] as number) * sinR
  }
  if (!normScratchVec3(ls, 3)) {
    for (let k = 0; k < 3; k++) ls[3 + k] = ls[21 + k] as number
  }
}

function blendTransitionToScratch3(ls: Float64Array): void {
  const sinTheta = ls[24] as number
  const inv = 1 / sinTheta
  const rx = (ls[12] = (ls[12] as number) * inv)
  const ry = (ls[13] = (ls[13] as number) * inv)
  const rz = (ls[14] = (ls[14] as number) * inv)
  const rawDot = rx * (ls[21] as number) + ry * (ls[22] as number) + rz * (ls[23] as number)
  const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot
  const u = (sinTheta - POLE_COL_LO) / (POLE_COL_HI - POLE_COL_LO)
  const angle = Math.acos(dot)
  const rotateStep = u * (0.5 + 0.5 * u) * angle
  if (rotateStep <= 1e-9) {
    for (let k = 0; k < 3; k++) ls[3 + k] = ls[21 + k] as number
    return
  }
  writeRotatedScratchBend(ls, rotateStep, dot)
}

/** 零堆分配更新 ls[3..5] 折弯法向并记录到 nextBendDirs，消除极轴共线 180° 瞬跳。 */
export function resolveSmoothLegBendScratch(
  ls: Float64Array,
  state: PoleBufferState,
  slot: number
): void {
  let sinTheta = 0
  if (normScratchVec3(ls, 3)) {
    const dotU =
      (ls[3] as number) * (ls[0] as number) +
      (ls[4] as number) * (ls[1] as number) +
      (ls[5] as number) * (ls[2] as number)
    for (let k = 0; k < 3; k++) {
      ls[12 + k] = (ls[3 + k] as number) - (ls[k] as number) * dotU
    }
    sinTheta = Math.sqrt(
      (ls[12] as number) ** 2 + (ls[13] as number) ** 2 + (ls[14] as number) ** 2
    )
  }
  if (sinTheta >= POLE_COL_HI) {
    for (let k = 0; k < 3; k++) ls[3 + k] = (ls[12 + k] as number) / sinTheta
  } else {
    writeFallbackToScratch21(ls, state, slot)
    if (sinTheta <= POLE_COL_LO) {
      for (let k = 0; k < 3; k++) ls[3 + k] = ls[21 + k] as number
    } else {
      ls[24] = sinTheta
      blendTransitionToScratch3(ls)
    }
  }
  const p3 = slot * 3
  for (let k = 0; k < 3; k++) state.nextBendDirs[p3 + k] = ls[3 + k] as number
  state.nextBendValid[slot] = 1
}

function pickArmPoleRef(rigCtx: FbikRigContext, sp: Int32Array | undefined): number {
  const chest = sp ? (sp[1] as number) : -1
  if (chest >= 0) return chest
  const spine = sp ? (sp[0] as number) : -1
  if (spine >= 0) return spine
  if (rigCtx.pelvisBoneIndex >= 0) return rigCtx.pelvisBoneIndex
  const root = sp ? (sp[2] as number) : -1
  return root >= 0 ? root : -1
}

function pickLegPoleRef(rigCtx: FbikRigContext, sp: Int32Array | undefined): number {
  if (rigCtx.pelvisBoneIndex >= 0) return rigCtx.pelvisBoneIndex
  const root = sp ? (sp[2] as number) : -1
  return root >= 0 ? root : -1
}

function classifyPoleKind(
  tags: Uint8Array | undefined,
  ws: FbikWorkspace,
  opts: { readonly slot: number; readonly isUnderSpine: boolean; readonly len: number }
): 'arm' | 'leg' | 'custom' {
  if (opts.isUnderSpine) return 'arm'
  if (!tags) return 'custom'
  const effIdx = ws.effectorBoneIndices[opts.slot] as number
  const effTag = effIdx >= 0 ? (tags[effIdx] as number) & 127 : ROLE_OTHER
  if (effTag === ROLE_ARM_ROOT || effTag === ROLE_ARM_LIMB) return 'arm'
  if (effTag === ROLE_LEG_LIMB) return 'leg'
  const stride = ws.boneCount > 1 ? ws.boneCount : 1
  for (let k = 0; k < opts.len; k++) {
    const t = (tags[ws.chainIndices[opts.slot * stride + k] as number] as number) & 127
    if (t === ROLE_ARM_ROOT || t === ROLE_ARM_LIMB) return 'arm'
    if (t === ROLE_LEG_LIMB) return 'leg'
  }
  return 'custom'
}

/** 解析末端效应器极向量的局部参考骨骼索引（手臂->胸腰，腿->骨盆，自定义->上段父骨骼）。 */
export function resolveChainPoleRefIndex(
  rigCtx: FbikRigContext,
  ws: FbikWorkspace,
  opts: {
    readonly slot: number
    readonly isUnderSpine: boolean
    readonly len: number
    readonly tags: Uint8Array | undefined
    readonly spineTriple: Int32Array | undefined
  }
): number {
  const kind = classifyPoleKind(opts.tags, ws, opts)
  if (kind === 'arm') return pickArmPoleRef(rigCtx, opts.spineTriple)
  if (kind === 'leg') return pickLegPoleRef(rigCtx, opts.spineTriple)
  if (opts.len <= 0) return -1
  const stride = ws.boneCount > 1 ? ws.boneCount : 1
  const upperIdx = ws.chainIndices[opts.slot * stride + opts.len - 1] as number
  return upperIdx >= 0 ? (rigCtx.hierarchy.parentIndices[upperIdx] as number) : -1
}

function updateBoneWorldFromParent(pIdx: number, i: number, ws: FbikWorkspace): void {
  const lpb = ws.localPose,
    fk = ws.fkWorkspace
  const lp = lpb.localPos,
    lq = lpb.localQuat,
    wp = fk.worldPos,
    wq = fk.worldQuats
  const i3 = i * 3,
    i4 = i * 4
  if (pIdx < 0) {
    for (let k = 0; k < 3; k++) wp[i3 + k] = lp[i3 + k] as number
    for (let k = 0; k < 4; k++) wq[i4 + k] = lq[i4 + k] as number
    return
  }
  const p4 = pIdx * 4,
    p3 = pIdx * 3
  const pqx = wq[p4] as number,
    pqy = wq[p4 + 1] as number,
    pqz = wq[p4 + 2] as number,
    pqw = wq[p4 + 3] as number
  const lqx = lq[i4] as number,
    lqy = lq[i4 + 1] as number,
    lqz = lq[i4 + 2] as number,
    lqw = lq[i4 + 3] as number
  wq[i4] = pqw * lqx + pqx * lqw + pqy * lqz - pqz * lqy
  wq[i4 + 1] = pqw * lqy - pqx * lqz + pqy * lqw + pqz * lqx
  wq[i4 + 2] = pqw * lqz + pqx * lqy - pqy * lqx + pqz * lqw
  wq[i4 + 3] = pqw * lqw - pqx * lqx - pqy * lqy - pqz * lqz
  const rLen = Math.sqrt(
    (wq[i4] as number) ** 2 +
      (wq[i4 + 1] as number) ** 2 +
      (wq[i4 + 2] as number) ** 2 +
      (wq[i4 + 3] as number) ** 2
  )
  const invL = 1 / (rLen > 1e-12 ? rLen : 1e-12)
  for (let k = 0; k < 4; k++) wq[i4 + k] = (wq[i4 + k] as number) * invL
  const vx = lp[i3] as number,
    vy = lp[i3 + 1] as number,
    vz = lp[i3 + 2] as number
  const ix = pqw * vx + pqy * vz - pqz * vy,
    iy = pqw * vy + pqz * vx - pqx * vz,
    iz = pqw * vz + pqx * vy - pqy * vx,
    iw = -pqx * vx - pqy * vy - pqz * vz
  wp[i3] = (wp[p3] as number) + (ix * pqw + iw * -pqx + iy * -pqz - iz * -pqy)
  wp[i3 + 1] = (wp[p3 + 1] as number) + (iy * pqw + iw * -pqy + iz * -pqx - ix * -pqz)
  wp[i3 + 2] = (wp[p3 + 2] as number) + (iz * pqw + iw * -pqz + ix * -pqy - iy * -pqx)
}

/** 测算骨骼子立方体在 Z 轴上的鞋底半深（用于脚面接地倾角补偿）。 */
export function resolveBoneSoleHalfDepth(doc: SceneDocument, nodeId: string): number {
  const node = doc.nodes[nodeId]
  if (node?.kind !== 'group') return 0
  let minZ = Infinity
  let maxZ = -Infinity
  for (const cid of node.children) {
    const c = doc.nodes[cid] as CubeNode | undefined
    if (c?.kind !== 'cube') continue
    minZ = Math.min(minZ, c.from[2], c.to[2])
    maxZ = Math.max(maxZ, c.from[2], c.to[2])
  }
  return Number.isFinite(minZ) && maxZ > minZ ? (maxZ - minZ) * 0.5 : 0
}

/** 增量刷新 rootIdx 及其子树世界位姿缓冲区（零堆分配）。 */
export function updateSubtreeFkFast(
  rigCtx: FbikRigContext,
  ws: FbikWorkspace,
  rootIdx: number
): void {
  if (rigCtx.hasCustomScale)
    return solveSceneFkIntoBuffers(rigCtx.hierarchy, ws.localPose, ws.fkWorkspace)
  const { dirtyFlags: dirty, fkWorkspace: fk } = ws
  const parents = rigCtx.hierarchy.parentIndices,
    count = Math.min(rigCtx.hierarchy.boneCount, fk.boneCount)
  dirty.fill(0)
  dirty[rootIdx] = 1
  for (let i = rootIdx; i < count; i++) {
    const pIdx = parents[i] as number
    if (i !== rootIdx && (pIdx < 0 || dirty[pIdx] !== 1)) continue
    dirty[i] = 1
    updateBoneWorldFromParent(pIdx, i, ws)
  }
}
