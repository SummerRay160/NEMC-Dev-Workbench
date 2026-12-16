/** 单骨 Aim-IK 退化求解器（用于未开启弯折拆分的单段肢体直接朝向目标点）与共享双骨几何辅助函数。 */
import type { EulerOrder, RigJointLimit, Vec3, Vec4 } from '../ir'
import {
  eulerFromQuat,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  vec3Add,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Sub
} from '../math'
import { isFiniteVec3, pickOrthogonalVec3 } from './ik-pole-math'
import { clampRotationSwingTwist } from './joint-limits'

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

export const IK_IDENTITY_QUAT: Vec4 = [0, 0, 0, 1]
const IK_ZERO_VEC3: Vec3 = [0, 0, 0]
export const clampIkVal = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v))
export const quatConjugate = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]
export const isFiniteQuatOpt = (q: Vec4 | undefined): boolean =>
  q === undefined ||
  (Number.isFinite(q[0]) && Number.isFinite(q[1]) && Number.isFinite(q[2]) && Number.isFinite(q[3]))
export const safeIkVec3 = (v: Vec3): Vec3 => (isFiniteVec3(v) ? v : IK_ZERO_VEC3)
export const safeIkQuat = (q: Vec4 | undefined): Vec4 =>
  q !== undefined && isFiniteQuatOpt(q) ? quatNormalize(q) : IK_IDENTITY_QUAT

function quatEqual(a: Vec4, b: Vec4, tol = 1e-6): boolean {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  return dot >= 1 - tol
}

/** 计算将单位向量 fromDir 旋转至 toDir 的最短四元数。 */
export function quatFromUnitVectors(fromDir: Vec3, toDir: Vec3): Vec4 {
  const f = vec3Normalize(fromDir)
  const t = vec3Normalize(toDir)
  if (vec3Length(f) <= 1e-9 || vec3Length(t) <= 1e-9) return IK_IDENTITY_QUAT
  const d = clampIkVal(vec3Dot(f, t), -1, 1)
  if (d > 1 - 1e-9) return IK_IDENTITY_QUAT
  if (d < -1 + 1e-9) {
    const ortho = pickOrthogonalVec3(f)
    return [ortho[0], ortho[1], ortho[2], 0]
  }
  const c = vec3Cross(f, t)
  return quatNormalize([c[0], c[1], c[2], 1 + d])
}

/** 对局部四元数应用 Swing-Twist 关节限位并返回是否发生钳制。 */
export function applyBoneLimit(
  localQuat: Vec4,
  limit: RigJointLimit | undefined,
  opts: { readonly boneAxis: Vec3; readonly order: EulerOrder }
): { readonly quat: Vec4; readonly clamped: boolean } {
  if (!limit) return { quat: localQuat, clamped: false }
  const out = clampRotationSwingTwist(localQuat, limit, opts)
  return { quat: out, clamped: !quatEqual(localQuat, out) }
}

function buildSingleBoneFallback(input: SingleBoneAimIkInput): SingleBoneAimIkResult {
  const order = input.eulerOrder ?? 'ZYX'
  const qp = safeIkQuat(input.parentWorldQuat)
  const qc = safeIkQuat(input.currentWorldQuat)
  const localQuat = quatNormalize(quatMultiply(quatConjugate(qp), qc))
  const base = safeIkQuat(input.baseLocalQuat)
  return {
    worldQuat: qc,
    localQuat,
    poseQuat: quatNormalize(quatMultiply(quatConjugate(base), localQuat)),
    eulerDeg: eulerFromQuat(localQuat, order),
    solvedEndPos: safeIkVec3(input.endPos),
    residual: 0,
    clamped: false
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
  const qParent = quatNormalize(input.parentWorldQuat ?? IK_IDENTITY_QUAT)
  const qCur0 = quatNormalize(input.currentWorldQuat ?? IK_IDENTITY_QUAT)
  const vWorld0 = vec3Sub(input.endPos, input.rootPos)
  const vLocal = quatRotateVec3(quatConjugate(qCur0), vWorld0)
  const targetDelta = vec3Sub(input.targetPos, input.rootPos)
  const toDir = vec3Length(targetDelta) > 1e-7 ? vec3Normalize(targetDelta) : vec3Normalize(vWorld0)
  const qAligned = quatNormalize(quatMultiply(quatFromUnitVectors(vWorld0, toDir), qCur0))
  const localRaw = quatNormalize(quatMultiply(quatConjugate(qParent), qAligned))
  const limRes = applyBoneLimit(localRaw, input.limit, {
    boneAxis: vec3Normalize(vLocal),
    order
  })
  const worldQuat = quatNormalize(quatMultiply(qParent, limRes.quat))
  const solvedEndPos = vec3Add(input.rootPos, quatRotateVec3(worldQuat, vLocal))
  const base = quatNormalize(input.baseLocalQuat ?? IK_IDENTITY_QUAT)
  return {
    worldQuat,
    localQuat: limRes.quat,
    poseQuat: quatNormalize(quatMultiply(quatConjugate(base), limRes.quat)),
    eulerDeg: eulerFromQuat(limRes.quat, order),
    solvedEndPos,
    residual: vec3Length(vec3Sub(input.targetPos, solvedEndPos)),
    clamped: limRes.clamped
  }
}
