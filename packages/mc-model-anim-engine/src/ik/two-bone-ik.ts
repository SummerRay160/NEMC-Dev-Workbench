/** 解析双骨 IK（余弦定理 + 极向量对齐）与单骨 Aim-IK 退化求解器。 */
import type { EulerOrder, RigJointLimit, Vec3, Vec4 } from '../ir'
import {
  RAD_TO_DEG,
  eulerFromQuat,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  vec3Add,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub
} from '../math'
import { isFiniteVec3, pickOrthogonalVec3, resolveSmoothPoleBendDir } from './ik-pole-math'
import { clampRotationSwingTwist } from './joint-limits'

export interface TwoBoneIkInput {
  readonly rootPos: Vec3
  readonly midPos: Vec3
  readonly endPos: Vec3
  readonly targetPos: Vec3
  readonly poleVector?: Vec3
  readonly prevBendDir?: Vec3
  readonly parentWorldQuat?: Vec4
  readonly upperCurrentWorldQuat?: Vec4
  readonly lowerCurrentWorldQuat?: Vec4
  readonly upperBaseLocalQuat?: Vec4
  readonly lowerBaseLocalQuat?: Vec4
  readonly upperLimit?: RigJointLimit
  readonly lowerLimit?: RigJointLimit
  readonly eulerOrder?: EulerOrder
  readonly maxExtensionRatio?: number
}

export interface TwoBoneIkResult {
  readonly upperWorldQuat: Vec4
  readonly lowerWorldQuat: Vec4
  readonly upperLocalQuat: Vec4
  readonly lowerLocalQuat: Vec4
  readonly upperPoseQuat: Vec4
  readonly lowerPoseQuat: Vec4
  readonly upperEulerDeg: Vec3
  readonly lowerEulerDeg: Vec3
  readonly solvedMidPos: Vec3
  readonly solvedEndPos: Vec3
  readonly hingeAngleDeg: number
  readonly residual: number
  readonly clamped: boolean
}

export interface SingleBoneAimIkInput {
  readonly rootPos: Vec3
  readonly endPos: Vec3
  readonly targetPos: Vec3
  readonly parentWorldQuat?: Vec4
  readonly currentWorldQuat?: Vec4
  readonly baseLocalQuat?: Vec4
  readonly limit?: RigJointLimit
  readonly eulerOrder?: EulerOrder
}

export interface SingleBoneAimIkResult {
  readonly worldQuat: Vec4
  readonly localQuat: Vec4
  readonly poseQuat: Vec4
  readonly eulerDeg: Vec3
  readonly solvedEndPos: Vec3
  readonly residual: number
  readonly clamped: boolean
}

const IDENTITY_QUAT: Vec4 = [0, 0, 0, 1]
const ZERO_VEC3: Vec3 = [0, 0, 0]
const clampVal = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
const quatConj = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]
const isFiniteQuatOpt = (q: Vec4 | undefined): boolean =>
  q === undefined ||
  (Number.isFinite(q[0]) && Number.isFinite(q[1]) && Number.isFinite(q[2]) && Number.isFinite(q[3]))
const safeVec3 = (v: Vec3): Vec3 => (isFiniteVec3(v) ? v : ZERO_VEC3)
const safeQuat = (q: Vec4 | undefined): Vec4 =>
  q !== undefined && isFiniteQuatOpt(q) ? quatNormalize(q) : IDENTITY_QUAT

function buildTwoBoneFallback(input: TwoBoneIkInput): TwoBoneIkResult {
  const order = input.eulerOrder ?? 'ZYX'
  const uq = safeQuat(input.upperCurrentWorldQuat)
  const lq = safeQuat(input.lowerCurrentWorldQuat)
  const qp = safeQuat(input.parentWorldQuat)
  const upperLocalQuat = quatNormalize(quatMultiply(quatConj(qp), uq))
  const lowerLocalQuat = quatNormalize(quatMultiply(quatConj(uq), lq))
  const uBase = safeQuat(input.upperBaseLocalQuat)
  const lBase = safeQuat(input.lowerBaseLocalQuat)
  return {
    upperWorldQuat: uq,
    lowerWorldQuat: lq,
    upperLocalQuat,
    lowerLocalQuat,
    upperPoseQuat: quatNormalize(quatMultiply(quatConj(uBase), upperLocalQuat)),
    lowerPoseQuat: quatNormalize(quatMultiply(quatConj(lBase), lowerLocalQuat)),
    upperEulerDeg: eulerFromQuat(upperLocalQuat, order),
    lowerEulerDeg: eulerFromQuat(lowerLocalQuat, order),
    solvedMidPos: safeVec3(input.midPos),
    solvedEndPos: safeVec3(input.endPos),
    hingeAngleDeg: 0,
    residual: 0,
    clamped: false
  }
}

function buildSingleBoneFallback(input: SingleBoneAimIkInput): SingleBoneAimIkResult {
  const order = input.eulerOrder ?? 'ZYX'
  const qp = safeQuat(input.parentWorldQuat)
  const qc = safeQuat(input.currentWorldQuat)
  const localQuat = quatNormalize(quatMultiply(quatConj(qp), qc))
  const base = safeQuat(input.baseLocalQuat)
  return {
    worldQuat: qc,
    localQuat,
    poseQuat: quatNormalize(quatMultiply(quatConj(base), localQuat)),
    eulerDeg: eulerFromQuat(localQuat, order),
    solvedEndPos: safeVec3(input.endPos),
    residual: 0,
    clamped: false
  }
}

function quatEqual(a: Vec4, b: Vec4, tol = 1e-6): boolean {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  return dot >= 1 - tol
}

function quatFromUnitVectors(fromDir: Vec3, toDir: Vec3): Vec4 {
  const f = vec3Normalize(fromDir)
  const t = vec3Normalize(toDir)
  if (vec3Length(f) <= 1e-9 || vec3Length(t) <= 1e-9) return IDENTITY_QUAT
  const d = clampVal(vec3Dot(f, t), -1, 1)
  if (d > 1 - 1e-9) return IDENTITY_QUAT
  if (d < -1 + 1e-9) {
    const ortho = pickOrthogonalVec3(f)
    return [ortho[0], ortho[1], ortho[2], 0]
  }
  const c = vec3Cross(f, t)
  return quatNormalize([c[0], c[1], c[2], 1 + d])
}

function alignUpperHingeTwist(
  qUpper: Vec4,
  ctx: {
    readonly v1Dir: Vec3
    readonly uDir: Vec3
    readonly bendDir: Vec3
    readonly preStepDist: number
    readonly sinAlpha: number
    readonly lowerLimit?: RigJointLimit
  }
): Vec4 {
  if (ctx.preStepDist <= 1e-3 || ctx.sinAlpha <= 0.02) return qUpper
  const lim = ctx.lowerLimit
  if (!lim || lim.max[1] - lim.min[1] >= 45 || lim.max[2] - lim.min[2] >= 45) return qUpper
  const rawAxis = vec3Cross(ctx.uDir, ctx.bendDir)
  if (vec3Length(rawAxis) <= 1e-6) return qUpper
  const sign = lim.min[0] >= -1e-4 ? -1 : 1
  const targetX = vec3Normalize(
    vec3Sub(vec3Scale(rawAxis, sign), vec3Scale(ctx.v1Dir, vec3Dot(rawAxis, ctx.v1Dir) * sign))
  )
  if (vec3Length(targetX) <= 1e-6) return qUpper
  const curX = vec3Normalize(
    vec3Sub(
      quatRotateVec3(qUpper, [1, 0, 0]),
      vec3Scale(ctx.v1Dir, vec3Dot(quatRotateVec3(qUpper, [1, 0, 0]), ctx.v1Dir))
    )
  )
  if (vec3Length(curX) <= 1e-6) return qUpper
  return quatNormalize(quatMultiply(quatFromUnitVectors(curX, targetX), qUpper))
}

function solveTriangleAngles(
  len1: number,
  len2: number,
  opts: { readonly dist: number; readonly maxRatio: number }
): { readonly clampedDist: number; readonly cosAlpha: number; readonly hingeAngleDeg: number } {
  const maxReach = (len1 + len2) * clampVal(opts.maxRatio, 0.5, 1)
  const minReach = Math.abs(len1 - len2) + 1e-6
  const clampedDist = clampVal(opts.dist, minReach, Math.max(minReach, maxReach))
  if (clampedDist >= len1 + len2 - 1e-9) {
    return { clampedDist, cosAlpha: 1, hingeAngleDeg: 0 }
  }
  if (clampedDist <= Math.abs(len1 - len2) + 1e-6) {
    return { clampedDist, cosAlpha: len1 >= len2 ? 1 : -1, hingeAngleDeg: 180 }
  }
  const cosAlpha = clampVal(
    (len1 * len1 + clampedDist * clampedDist - len2 * len2) / (2 * len1 * clampedDist),
    -1,
    1
  )
  const cosHinge = clampVal(
    (clampedDist * clampedDist - len1 * len1 - len2 * len2) / (2 * len1 * len2),
    -1,
    1
  )
  return { clampedDist, cosAlpha, hingeAngleDeg: Math.acos(cosHinge) * RAD_TO_DEG }
}

function applyBoneLimit(
  localQuat: Vec4,
  limit: RigJointLimit | undefined,
  opts: { readonly boneAxis: Vec3; readonly order: EulerOrder }
): { readonly quat: Vec4; readonly clamped: boolean } {
  if (!limit) return { quat: localQuat, clamped: false }
  const out = clampRotationSwingTwist(localQuat, limit, opts)
  return { quat: out, clamped: !quatEqual(localQuat, out) }
}

function resolveUpperBoneSolve(
  v1DirTarget: Vec3,
  ctx: {
    readonly v1Local: Vec3
    readonly qParent: Vec4
    readonly qUpper0: Vec4
    readonly uDir: Vec3
    readonly bendDir: Vec3
    readonly preStepDist: number
    readonly sinAlpha: number
    readonly lowerLimit?: RigJointLimit
    readonly upperLimit?: RigJointLimit
    readonly order: EulerOrder
  }
) {
  const v1Cur = quatRotateVec3(ctx.qUpper0, ctx.v1Local)
  const qAlign = quatFromUnitVectors(v1Cur, v1DirTarget)
  const qUpperAligned = alignUpperHingeTwist(quatNormalize(quatMultiply(qAlign, ctx.qUpper0)), {
    v1Dir: v1DirTarget,
    uDir: ctx.uDir,
    bendDir: ctx.bendDir,
    preStepDist: ctx.preStepDist,
    sinAlpha: ctx.sinAlpha,
    lowerLimit: ctx.lowerLimit
  })
  const upperLocalRaw = quatNormalize(quatMultiply(quatConj(ctx.qParent), qUpperAligned))
  const upperRes = applyBoneLimit(upperLocalRaw, ctx.upperLimit, {
    boneAxis: vec3Normalize(ctx.v1Local),
    order: ctx.order
  })
  const upperWorldQuat = quatNormalize(quatMultiply(ctx.qParent, upperRes.quat))
  const v1Final = quatRotateVec3(upperWorldQuat, ctx.v1Local)
  return {
    upperLocalQuat: upperRes.quat,
    upperWorldQuat,
    v1Final,
    clamped: upperRes.clamped
  }
}

function resolveLowerBoneSolve(
  targetPos: Vec3,
  solvedMidPos: Vec3,
  ctx: {
    readonly v2Local: Vec3
    readonly upperWorldQuat: Vec4
    readonly qLower0Local: Vec4
    readonly lowerLimit?: RigJointLimit
    readonly order: EulerOrder
  }
) {
  const qLowerBefore = quatNormalize(quatMultiply(ctx.upperWorldQuat, ctx.qLower0Local))
  const v2Before = quatRotateVec3(qLowerBefore, ctx.v2Local)
  const toTarget = vec3Sub(targetPos, solvedMidPos)
  const v2TargetDir =
    vec3Length(toTarget) > 1e-9 ? vec3Normalize(toTarget) : vec3Normalize(v2Before)
  const qAlign2 = quatFromUnitVectors(v2Before, v2TargetDir)
  const qLowerAligned = quatNormalize(quatMultiply(qAlign2, qLowerBefore))
  const lowerLocalRaw = quatNormalize(quatMultiply(quatConj(ctx.upperWorldQuat), qLowerAligned))
  const lowerRes = applyBoneLimit(lowerLocalRaw, ctx.lowerLimit, {
    boneAxis: vec3Normalize(ctx.v2Local),
    order: ctx.order
  })
  const lowerWorldQuat = quatNormalize(quatMultiply(ctx.upperWorldQuat, lowerRes.quat))
  const solvedEndPos = vec3Add(solvedMidPos, quatRotateVec3(lowerWorldQuat, ctx.v2Local))
  return {
    lowerLocalQuat: lowerRes.quat,
    lowerWorldQuat,
    solvedEndPos,
    clamped: lowerRes.clamped
  }
}

function prepareTwoBoneContext(input: TwoBoneIkInput) {
  const order = input.eulerOrder ?? 'ZYX'
  const qParent = quatNormalize(input.parentWorldQuat ?? IDENTITY_QUAT)
  const qUpper0 = quatNormalize(input.upperCurrentWorldQuat ?? IDENTITY_QUAT)
  const qLower0 = quatNormalize(input.lowerCurrentWorldQuat ?? IDENTITY_QUAT)
  const qLower0Local = quatNormalize(quatMultiply(quatConj(qUpper0), qLower0))
  const v1World0 = vec3Sub(input.midPos, input.rootPos)
  const v2World0 = vec3Sub(input.endPos, input.midPos)
  const targetDelta = vec3Sub(input.targetPos, input.rootPos)
  const rawDist = vec3Length(targetDelta)
  const uDir =
    rawDist > 1e-7
      ? vec3Normalize(targetDelta)
      : vec3Normalize(vec3Sub(input.endPos, input.rootPos))
  const { cosAlpha, hingeAngleDeg } = solveTriangleAngles(
    Math.max(1e-6, vec3Length(v1World0)),
    Math.max(1e-6, vec3Length(v2World0)),
    { dist: rawDist, maxRatio: input.maxExtensionRatio ?? 1 }
  )
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha))
  const pole =
    input.poleVector && isFiniteVec3(input.poleVector) ? input.poleVector : ([0, 0, 1] as const)
  const bendDir = resolveSmoothPoleBendDir({
    uDir,
    pole,
    fallbackDelta: v1World0,
    prevBendDir: input.prevBendDir
  })
  return {
    order,
    qParent,
    qUpper0,
    qLower0Local,
    v1Local: quatRotateVec3(quatConj(qUpper0), v1World0),
    v2Local: quatRotateVec3(quatConj(qLower0), v2World0),
    uDir,
    bendDir,
    preStepDist: vec3Length(vec3Sub(input.targetPos, input.endPos)),
    sinAlpha,
    v1DirTarget: vec3Normalize(vec3Add(vec3Scale(uDir, cosAlpha), vec3Scale(bendDir, sinAlpha))),
    hingeAngleDeg
  }
}

/** 使用解析余弦定理与极向量平面求解双骨 IK，保证零反折（hingeAngleDeg >= 0）与关节限位约束。 */
export function solveTwoBoneIk(input: TwoBoneIkInput): TwoBoneIkResult {
  const validPos =
    isFiniteVec3(input.rootPos) &&
    isFiniteVec3(input.midPos) &&
    isFiniteVec3(input.endPos) &&
    isFiniteVec3(input.targetPos)
  const validQuats =
    isFiniteQuatOpt(input.parentWorldQuat) &&
    isFiniteQuatOpt(input.upperCurrentWorldQuat) &&
    isFiniteQuatOpt(input.lowerCurrentWorldQuat)
  if (!validPos || !validQuats) return buildTwoBoneFallback(input)
  const ctx = prepareTwoBoneContext(input)
  const upperOut = resolveUpperBoneSolve(ctx.v1DirTarget, {
    v1Local: ctx.v1Local,
    qParent: ctx.qParent,
    qUpper0: ctx.qUpper0,
    uDir: ctx.uDir,
    bendDir: ctx.bendDir,
    preStepDist: ctx.preStepDist,
    sinAlpha: ctx.sinAlpha,
    lowerLimit: input.lowerLimit,
    upperLimit: input.upperLimit,
    order: ctx.order
  })
  const solvedMidPos = vec3Add(input.rootPos, upperOut.v1Final)
  const lowerOut = resolveLowerBoneSolve(input.targetPos, solvedMidPos, {
    v2Local: ctx.v2Local,
    upperWorldQuat: upperOut.upperWorldQuat,
    qLower0Local: ctx.qLower0Local,
    lowerLimit: input.lowerLimit,
    order: ctx.order
  })
  const upperBase = quatNormalize(input.upperBaseLocalQuat ?? IDENTITY_QUAT)
  const lowerBase = quatNormalize(input.lowerBaseLocalQuat ?? IDENTITY_QUAT)
  return {
    upperWorldQuat: upperOut.upperWorldQuat,
    lowerWorldQuat: lowerOut.lowerWorldQuat,
    upperLocalQuat: upperOut.upperLocalQuat,
    lowerLocalQuat: lowerOut.lowerLocalQuat,
    upperPoseQuat: quatNormalize(quatMultiply(quatConj(upperBase), upperOut.upperLocalQuat)),
    lowerPoseQuat: quatNormalize(quatMultiply(quatConj(lowerBase), lowerOut.lowerLocalQuat)),
    upperEulerDeg: eulerFromQuat(upperOut.upperLocalQuat, ctx.order),
    lowerEulerDeg: eulerFromQuat(lowerOut.lowerLocalQuat, ctx.order),
    solvedMidPos,
    solvedEndPos: lowerOut.solvedEndPos,
    hingeAngleDeg: ctx.hingeAngleDeg,
    residual: vec3Length(vec3Sub(input.targetPos, lowerOut.solvedEndPos)),
    clamped: upperOut.clamped || lowerOut.clamped
  }
}

/** 单骨 Aim-IK 退化求解器：用于未开启弯折拆分的单段肢体直接朝向目标点。 */
export function solveSingleBoneAimIk(input: SingleBoneAimIkInput): SingleBoneAimIkResult {
  const validPos =
    isFiniteVec3(input.rootPos) && isFiniteVec3(input.endPos) && isFiniteVec3(input.targetPos)
  const validQuats =
    isFiniteQuatOpt(input.parentWorldQuat) && isFiniteQuatOpt(input.currentWorldQuat)
  if (!validPos || !validQuats) return buildSingleBoneFallback(input)
  const order = input.eulerOrder ?? 'ZYX'
  const qParent = quatNormalize(input.parentWorldQuat ?? IDENTITY_QUAT)
  const qCur0 = quatNormalize(input.currentWorldQuat ?? IDENTITY_QUAT)
  const vWorld0 = vec3Sub(input.endPos, input.rootPos)
  const vLocal = quatRotateVec3(quatConj(qCur0), vWorld0)
  const targetDelta = vec3Sub(input.targetPos, input.rootPos)
  const toDir = vec3Length(targetDelta) > 1e-7 ? vec3Normalize(targetDelta) : vec3Normalize(vWorld0)
  const qAligned = quatNormalize(quatMultiply(quatFromUnitVectors(vWorld0, toDir), qCur0))
  const localRaw = quatNormalize(quatMultiply(quatConj(qParent), qAligned))
  const limRes = applyBoneLimit(localRaw, input.limit, {
    boneAxis: vec3Normalize(vLocal),
    order
  })
  const worldQuat = quatNormalize(quatMultiply(qParent, limRes.quat))
  const solvedEndPos = vec3Add(input.rootPos, quatRotateVec3(worldQuat, vLocal))
  const base = quatNormalize(input.baseLocalQuat ?? IDENTITY_QUAT)
  return {
    worldQuat,
    localQuat: limRes.quat,
    poseQuat: quatNormalize(quatMultiply(quatConj(base), limRes.quat)),
    eulerDeg: eulerFromQuat(limRes.quat, order),
    solvedEndPos,
    residual: vec3Length(vec3Sub(input.targetPos, solvedEndPos)),
    clamped: limRes.clamped
  }
}
