/** 纯 TypeScript 3D 向量与 4x4 列主序矩阵运算工具。 */
import type { Mat4Tuple, Vec3 } from '../ir'

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function vec3Scale(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s]
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

export function vec3Length(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2])
}

export function vec3Normalize(v: Vec3): Vec3 {
  const len = vec3Length(v)
  if (len <= 1e-12) return [0, 0, 0]
  return [v[0] / len, v[1] / len, v[2] / len]
}

export function mat4Identity(): Mat4Tuple {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}

/** 列主序 4x4 矩阵乘法（out = a * b）。 */
export function mat4Multiply(a: Mat4Tuple, b: Mat4Tuple): Mat4Tuple {
  const out = new Array<number>(16).fill(0)
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4] ?? 0
    const b1 = b[col * 4 + 1] ?? 0
    const b2 = b[col * 4 + 2] ?? 0
    const b3 = b[col * 4 + 3] ?? 0
    for (let row = 0; row < 4; row++) {
      const a0 = a[row] ?? 0
      const a1 = a[4 + row] ?? 0
      const a2 = a[8 + row] ?? 0
      const a3 = a[12 + row] ?? 0
      out[col * 4 + row] = a0 * b0 + a1 * b1 + a2 * b2 + a3 * b3
    }
  }
  return out as unknown as Mat4Tuple
}

function fillLowerCofactorCol0(m: Mat4Tuple, inv: number[]): void {
  const [, , , , m4, m5, m6, m7, m8, m9, m10, m11, m12, m13, m14, m15] = m
  inv[0] =
    m5 * m10 * m15 -
    m5 * m11 * m14 -
    m9 * m6 * m15 +
    m9 * m7 * m14 +
    m13 * m6 * m11 -
    m13 * m7 * m10
  inv[4] =
    -m4 * m10 * m15 +
    m4 * m11 * m14 +
    m8 * m6 * m15 -
    m8 * m7 * m14 -
    m12 * m6 * m11 +
    m12 * m7 * m10
  inv[8] =
    m4 * m9 * m15 - m4 * m11 * m13 - m8 * m5 * m15 + m8 * m7 * m13 + m12 * m5 * m11 - m12 * m7 * m9
  inv[12] =
    -m4 * m9 * m14 + m4 * m10 * m13 + m8 * m5 * m14 - m8 * m6 * m13 - m12 * m5 * m10 + m12 * m6 * m9
}

function cofactorDeterminant(m: Mat4Tuple, inv: number[]): number {
  fillLowerCofactorCol0(m, inv)
  const [m0, m1, m2, m3, , , , , m8, m9, m10, m11, m12, m13, m14, m15] = m
  inv[1] =
    -m1 * m10 * m15 +
    m1 * m11 * m14 +
    m9 * m2 * m15 -
    m9 * m3 * m14 -
    m13 * m2 * m11 +
    m13 * m3 * m10
  inv[5] =
    m0 * m10 * m15 -
    m0 * m11 * m14 -
    m8 * m2 * m15 +
    m8 * m3 * m14 +
    m12 * m2 * m11 -
    m12 * m3 * m10
  inv[9] =
    -m0 * m9 * m15 + m0 * m11 * m13 + m8 * m1 * m15 - m8 * m3 * m13 - m12 * m1 * m11 + m12 * m3 * m9
  inv[13] =
    m0 * m9 * m14 - m0 * m10 * m13 - m8 * m1 * m14 + m8 * m2 * m13 + m12 * m1 * m10 - m12 * m2 * m9
  return m0 * (inv[0] ?? 0) + m1 * (inv[4] ?? 0) + m2 * (inv[8] ?? 0) + m3 * (inv[12] ?? 0)
}

function fillUpperCofactors(m: Mat4Tuple, inv: number[]): void {
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11, m12, m13, m14, m15] = m
  inv[2] =
    m1 * m6 * m15 - m1 * m7 * m14 - m5 * m2 * m15 + m5 * m3 * m14 + m13 * m2 * m7 - m13 * m3 * m6
  inv[6] =
    -m0 * m6 * m15 + m0 * m7 * m14 + m4 * m2 * m15 - m4 * m3 * m14 - m12 * m2 * m7 + m12 * m3 * m6
  inv[10] =
    m0 * m5 * m15 - m0 * m7 * m13 - m4 * m1 * m15 + m4 * m3 * m13 + m12 * m1 * m7 - m12 * m3 * m5
  inv[14] =
    -m0 * m5 * m14 + m0 * m6 * m13 + m4 * m1 * m14 - m4 * m2 * m13 - m12 * m1 * m6 + m12 * m2 * m5
  inv[3] =
    -m1 * m6 * m11 + m1 * m7 * m10 + m5 * m2 * m11 - m5 * m3 * m10 - m9 * m2 * m7 + m9 * m3 * m6
  inv[7] =
    m0 * m6 * m11 - m0 * m7 * m10 - m4 * m2 * m11 + m4 * m3 * m10 + m8 * m2 * m7 - m8 * m3 * m6
  inv[11] =
    -m0 * m5 * m11 + m0 * m7 * m9 + m4 * m1 * m11 - m4 * m3 * m9 - m8 * m1 * m7 + m8 * m3 * m5
  inv[15] =
    m0 * m5 * m10 - m0 * m6 * m9 - m4 * m1 * m10 + m4 * m2 * m9 + m8 * m1 * m6 - m8 * m2 * m5
}

/** 4x4 矩阵求逆；奇异矩阵返回 null。 */
export function mat4Invert(m: Mat4Tuple): Mat4Tuple | null {
  const inv = new Array<number>(16).fill(0)
  const det = cofactorDeterminant(m, inv)
  if (Math.abs(det) <= 1e-12) return null
  fillUpperCofactors(m, inv)
  const invDet = 1 / det
  return inv.map((v) => v * invDet) as unknown as Mat4Tuple
}

export function mat4TransformPoint(m: Mat4Tuple, p: Vec3): Vec3 {
  const x = p[0]
  const y = p[1]
  const z = p[2]
  const w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1
  return [
    (m[0] * x + m[4] * y + m[8] * z + m[12]) / w,
    (m[1] * x + m[5] * y + m[9] * z + m[13]) / w,
    (m[2] * x + m[6] * y + m[10] * z + m[14]) / w
  ]
}

export function mat4TransformDirection(m: Mat4Tuple, d: Vec3): Vec3 {
  const x = d[0]
  const y = d[1]
  const z = d[2]
  return [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z
  ]
}
