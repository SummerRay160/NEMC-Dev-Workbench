/** 对偶四元数基础类型、4x4 仿射矩阵转换及四元数归一化辅助算子。 */
import type { Mat4Tuple, Vec3, Vec4 } from '../ir'
import { mat4Invert } from '../math'

export interface DualQuat {
  readonly real: readonly [number, number, number, number]
  readonly dual: readonly [number, number, number, number]
}

export const IDENTITY_MAT4: Mat4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
export const NORM_EPSILON = 1e-12
const SCRATCH_PARENT_MAT: number[] = new Array<number>(16).fill(0)

export const n0 = (a: ArrayLike<number>, i: number): number => a[i] ?? 0
export const n1 = (a: ArrayLike<number>, i: number): number => a[i] ?? 1

/** 返回单位对偶四元数（无旋转无平移）。 */
export function dualQuatIdentity(): DualQuat {
  return { real: [0, 0, 0, 1], dual: [0, 0, 0, 0] }
}

function normalizeQuat4(q: Vec4): Vec4 {
  const len = Math.hypot(q[0], q[1], q[2], q[3])
  if (!(len > NORM_EPSILON)) return [0, 0, 0, 1]
  const inv = 1 / len
  return [q[0] * inv, q[1] * inv, q[2] * inv, q[3] * inv]
}

/** 由单位旋转四元数 [qx,qy,qz,qw] 与平移向量构造单位对偶四元数。 */
export function dualQuatFromQuatTranslation(q: Vec4, t: Vec3): DualQuat {
  const [qx, qy, qz, qw] = normalizeQuat4(q)
  const [tx, ty, tz] = t
  return {
    real: [qx, qy, qz, qw],
    dual: [
      0.5 * (tx * qw + ty * qz - tz * qy),
      0.5 * (-tx * qz + ty * qw + tz * qx),
      0.5 * (tx * qy - ty * qx + tz * qw),
      0.5 * (-tx * qx - ty * qy - tz * qz)
    ]
  }
}

function extractNormalizedBasis(m: ArrayLike<number>): readonly number[] | null {
  const [m00, m10, m20] = [n1(m, 0), n0(m, 1), n0(m, 2)]
  const [m01, m11, m21] = [n0(m, 4), n1(m, 5), n0(m, 6)]
  const [m02, m12, m22] = [n0(m, 8), n0(m, 9), n1(m, 10)]
  const sx = Math.hypot(m00, m10, m20)
  const sy = Math.hypot(m01, m11, m21)
  const sz = Math.hypot(m02, m12, m22)
  if (!(sx > NORM_EPSILON && sy > NORM_EPSILON && sz > NORM_EPSILON)) return null
  return [m00 / sx, m10 / sx, m20 / sx, m01 / sy, m11 / sy, m21 / sy, m02 / sz, m12 / sz, m22 / sz]
}

type BasisMat3 = readonly [number, number, number, number, number, number, number, number, number]

function quatFromNormalizedBasis(b: readonly number[]): Vec4 {
  const [r00, r10, r20, r01, r11, r21, r02, r12, r22] = b as BasisMat3
  const trace = r00 + r11 + r22
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1)
    return normalizeQuat4([(r21 - r12) / s, (r02 - r20) / s, (r10 - r01) / s, 0.25 * s])
  }
  if (r00 > r11 && r00 > r22) {
    const s = 2 * Math.sqrt(1 + r00 - r11 - r22)
    return normalizeQuat4([0.25 * s, (r01 + r10) / s, (r02 + r20) / s, (r21 - r12) / s])
  }
  if (r11 > r22) {
    const s = 2 * Math.sqrt(1 + r11 - r00 - r22)
    return normalizeQuat4([(r01 + r10) / s, 0.25 * s, (r12 + r21) / s, (r02 - r20) / s])
  }
  const s = 2 * Math.sqrt(1 + r22 - r00 - r11)
  return normalizeQuat4([(r02 + r20) / s, (r12 + r21) / s, 0.25 * s, (r10 - r01) / s])
}

/** 从列主序 4x4 仿射矩阵提取单位旋转与平移并构造对偶四元数。 */
export function mat4ToDualQuat(m: ArrayLike<number>): DualQuat {
  const basis = extractNormalizedBasis(m)
  const qr: Vec4 = basis ? quatFromNormalizedBasis(basis) : [0, 0, 0, 1]
  return dualQuatFromQuatTranslation(qr, [n0(m, 12), n0(m, 13), n0(m, 14)])
}

export function mulMat4Buffers(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  out: Float64Array
): Float64Array {
  for (let col = 0; col < 4; col++) {
    const b0 = n0(b, col * 4)
    const b1 = n0(b, col * 4 + 1)
    const b2 = n0(b, col * 4 + 2)
    const b3 = n0(b, col * 4 + 3)
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        n0(a, row) * b0 + n0(a, 4 + row) * b1 + n0(a, 8 + row) * b2 + n0(a, 12 + row) * b3
    }
  }
  return out
}

export function resolveParentInvMatrix(
  meshParentWorldMatrixInv?: ArrayLike<number>,
  meshParentWorldMatrix?: ArrayLike<number>
): ArrayLike<number> {
  if (meshParentWorldMatrixInv) return meshParentWorldMatrixInv
  if (!meshParentWorldMatrix) return IDENTITY_MAT4
  for (let i = 0; i < 16; i++) SCRATCH_PARENT_MAT[i] = n0(meshParentWorldMatrix, i)
  return mat4Invert(SCRATCH_PARENT_MAT as unknown as Mat4Tuple) ?? IDENTITY_MAT4
}
