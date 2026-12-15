/** 纯 TypeScript 四元数、ZYX/XYZ 欧拉角互转与球面插值数学工具。 */
import type { EulerOrder, Mat4Tuple, Vec3, Vec4 } from '../ir'

export const DEG_TO_RAD = Math.PI / 180
export const RAD_TO_DEG = 180 / Math.PI

export function degToRad(deg: number): number {
  return deg * DEG_TO_RAD
}

export function radToDeg(rad: number): number {
  return rad * RAD_TO_DEG
}

export function quatIdentity(): Vec4 {
  return [0, 0, 0, 1]
}

export function quatMultiply(a: Vec4, b: Vec4): Vec4 {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ]
}

export function quatNormalize(q: Vec4): Vec4 {
  const len = Math.hypot(q[0], q[1], q[2], q[3])
  if (len <= 1e-12) return [0, 0, 0, 1]
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len]
}

export function quatFromEuler(eulerDeg: Vec3, order: EulerOrder = 'ZYX'): Vec4 {
  const hx = degToRad(eulerDeg[0]) * 0.5
  const hy = degToRad(eulerDeg[1]) * 0.5
  const hz = degToRad(eulerDeg[2]) * 0.5
  const cx = Math.cos(hx)
  const sx = Math.sin(hx)
  const cy = Math.cos(hy)
  const sy = Math.sin(hy)
  const cz = Math.cos(hz)
  const sz = Math.sin(hz)
  if (order === 'XYZ') {
    return [
      sx * cy * cz + cx * sy * sz,
      cx * sy * cz - sx * cy * sz,
      cx * cy * sz + sx * sy * cz,
      cx * cy * cz - sx * sy * sz
    ]
  }
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz
  ]
}

export function mat4FromQuat(
  q: Vec4,
  translation: Vec3 = [0, 0, 0],
  scale: Vec3 = [1, 1, 1]
): Mat4Tuple {
  const [x, y, z, w] = q
  const x2 = x + x
  const y2 = y + y
  const z2 = z + z
  const xx = x * x2
  const xy = x * y2
  const xz = x * z2
  const yy = y * y2
  const yz = y * z2
  const zz = z * z2
  const wx = w * x2
  const wy = w * y2
  const wz = w * z2
  const [sx, sy, sz] = scale
  return [
    (1 - (yy + zz)) * sx,
    (xy + wz) * sx,
    (xz - wy) * sx,
    0,
    (xy - wz) * sy,
    (1 - (xx + zz)) * sy,
    (yz + wx) * sy,
    0,
    (xz + wy) * sz,
    (yz - wx) * sz,
    (1 - (xx + yy)) * sz,
    0,
    translation[0],
    translation[1],
    translation[2],
    1
  ]
}

export function mat4FromTranslationRotationScale(
  translation: Vec3,
  eulerDeg: Vec3,
  scaleOrOpts: Vec3 | { readonly scale?: Vec3; readonly order?: EulerOrder } = [1, 1, 1]
): Mat4Tuple {
  if (Array.isArray(scaleOrOpts)) {
    return mat4FromQuat(quatFromEuler(eulerDeg, 'ZYX'), translation, scaleOrOpts as Vec3)
  }
  const opts = scaleOrOpts as { readonly scale?: Vec3; readonly order?: EulerOrder }
  return mat4FromQuat(
    quatFromEuler(eulerDeg, opts.order ?? 'ZYX'),
    translation,
    opts.scale ?? [1, 1, 1]
  )
}

export function eulerFromQuat(q: Vec4, order: EulerOrder = 'ZYX'): Vec3 {
  const m = mat4FromQuat(quatNormalize(q))
  const m11 = m[0]
  const m12 = m[4]
  const m13 = m[8]
  const m21 = m[1]
  const m22 = m[5]
  const m23 = m[9]
  const m31 = m[2]
  const m32 = m[6]
  const m33 = m[10]
  if (order === 'XYZ') {
    const y = Math.asin(Math.max(-1, Math.min(1, m13)))
    const nearPole = Math.abs(m13) >= 0.9999999
    const x = nearPole ? Math.atan2(m32, m22) : Math.atan2(-m23, m33)
    const z = nearPole ? 0 : Math.atan2(-m12, m11)
    return [radToDeg(x), radToDeg(y), radToDeg(z)]
  }
  const y = Math.asin(Math.max(-1, Math.min(1, -m31)))
  const nearPole = Math.abs(m31) >= 0.9999999
  const x = nearPole ? 0 : Math.atan2(m32, m33)
  const z = nearPole ? Math.atan2(-m12, m22) : Math.atan2(m21, m11)
  return [radToDeg(x), radToDeg(y), radToDeg(z)]
}

export function quatRotateVec3(q: Vec4, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q
  const [vx, vy, vz] = v
  const ix = qw * vx + qy * vz - qz * vy
  const iy = qw * vy + qz * vx - qx * vz
  const iz = qw * vz + qx * vy - qy * vx
  const iw = -qx * vx - qy * vy - qz * vz
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx
  ]
}

export function quatSlerp(a: Vec4, b: Vec4, t: number): Vec4 {
  const qa = quatNormalize(a)
  let qb = quatNormalize(b)
  let dot = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]
  if (dot < 0) {
    qb = [-qb[0], -qb[1], -qb[2], -qb[3]]
    dot = -dot
  }
  if (dot > 0.9995) {
    return quatNormalize([
      qa[0] + (qb[0] - qa[0]) * t,
      qa[1] + (qb[1] - qa[1]) * t,
      qa[2] + (qb[2] - qa[2]) * t,
      qa[3] + (qb[3] - qa[3]) * t
    ])
  }
  const theta0 = Math.acos(Math.max(-1, Math.min(1, dot)))
  const theta = theta0 * t
  const sinTheta = Math.sin(theta)
  const sinTheta0 = Math.sin(theta0)
  const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0
  const s1 = sinTheta / sinTheta0
  return [
    s0 * qa[0] + s1 * qb[0],
    s0 * qa[1] + s1 * qb[1],
    s0 * qa[2] + s1 * qb[2],
    s0 * qa[3] + s1 * qb[3]
  ]
}
