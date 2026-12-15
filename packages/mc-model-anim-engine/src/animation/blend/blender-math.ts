/** 动画混合零分配四元数/欧拉角内联运算辅助。 */
import type { EulerOrder, Vec3 } from '../../ir'
import { DEG_TO_RAD, RAD_TO_DEG } from '../../math'

export interface MutableQuat {
  x: number
  y: number
  z: number
  w: number
}

export interface MutableBlendBone {
  boneName: string
  hasBasePos: boolean
  bpx: number
  bpy: number
  bpz: number
  hasPos: boolean
  px: number
  py: number
  pz: number
  posWeight: number
  hasBaseRot: boolean
  brx: number
  bry: number
  brz: number
  brw: number
  hasRot: boolean
  rx: number
  ry: number
  rz: number
  rw: number
  rotWeight: number
  hasBaseScale: boolean
  bsx: number
  bsy: number
  bsz: number
  hasScale: boolean
  sx: number
  sy: number
  sz: number
  scaleWeight: number
  finalized: boolean
}

/** 零分配将欧拉角（度）写入目标四元数缓冲。 */
export function eulerToQuatInto(
  euler: { readonly x: number; readonly y: number; readonly z: number },
  order: EulerOrder,
  out: MutableQuat
): void {
  const hx = euler.x * DEG_TO_RAD * 0.5
  const hy = euler.y * DEG_TO_RAD * 0.5
  const hz = euler.z * DEG_TO_RAD * 0.5
  const cx = Math.cos(hx)
  const sx = Math.sin(hx)
  const cy = Math.cos(hy)
  const sy = Math.sin(hy)
  const cz = Math.cos(hz)
  const sz = Math.sin(hz)
  if (order === 'XYZ') {
    out.x = sx * cy * cz + cx * sy * sz
    out.y = cx * sy * cz - sx * cy * sz
    out.z = cx * cy * sz + sx * sy * cz
    out.w = cx * cy * cz - sx * sy * sz
    return
  }
  out.x = sx * cy * cz - cx * sy * sz
  out.y = cx * sy * cz + sx * cy * sz
  out.z = cx * cy * sz - sx * sy * cz
  out.w = cx * cy * cz + sx * sy * sz
}

/** 零分配从单位四元数提取 ZYX/XYZ 欧拉角（度）。 */
export function eulerFromQuatFast(q: MutableQuat, order: EulerOrder): Vec3 {
  const len = Math.hypot(q.x, q.y, q.z, q.w)
  const inv = len > 1e-12 ? 1 / len : 0
  const x = len > 1e-12 ? q.x * inv : 0
  const y = len > 1e-12 ? q.y * inv : 0
  const z = len > 1e-12 ? q.z * inv : 0
  const w = len > 1e-12 ? q.w * inv : 1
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
  const m11 = 1 - (yy + zz)
  const m22 = 1 - (xx + zz)
  const m33 = 1 - (xx + yy)
  const m12 = xy - wz
  const m21 = xy + wz
  const m13 = xz + wy
  const m31 = xz - wy
  const m23 = yz - wx
  const m32 = yz + wx
  if (order === 'XYZ') {
    const ey = Math.asin(Math.max(-1, Math.min(1, m13)))
    const nearPole = Math.abs(m13) >= 0.9999999
    const ex = nearPole ? Math.atan2(m32, m22) : Math.atan2(-m23, m33)
    const ez = nearPole ? 0 : Math.atan2(-m12, m11)
    return [ex * RAD_TO_DEG, ey * RAD_TO_DEG, ez * RAD_TO_DEG]
  }
  const ey = Math.asin(Math.max(-1, Math.min(1, -m31)))
  const nearPole = Math.abs(m31) >= 0.9999999
  const ex = nearPole ? 0 : Math.atan2(m32, m33)
  const ez = nearPole ? Math.atan2(-m12, m22) : Math.atan2(m21, m11)
  return [ex * RAD_TO_DEG, ey * RAD_TO_DEG, ez * RAD_TO_DEG]
}

function normalizeOutQuat(out: MutableQuat): void {
  const len = Math.hypot(out.x, out.y, out.z, out.w)
  if (len <= 1e-12) {
    out.x = 0
    out.y = 0
    out.z = 0
    out.w = 1
    return
  }
  const inv = 1 / len
  out.x *= inv
  out.y *= inv
  out.z *= inv
  out.w *= inv
}

/** 零分配对两个四元数执行球面插值并写回 out。 */
export function slerpQuatsInto(
  a: MutableQuat,
  b: MutableQuat,
  opts: { readonly t: number; readonly shortestPath: boolean; readonly out: MutableQuat }
): void {
  let ax = 0
  let ay = 0
  let az = 0
  let aw = 1
  const lenA = Math.hypot(a.x, a.y, a.z, a.w)
  if (lenA > 1e-12) {
    const ia = 1 / lenA
    ax = a.x * ia
    ay = a.y * ia
    az = a.z * ia
    aw = a.w * ia
  }
  let bx = 0
  let by = 0
  let bz = 0
  let bw = 1
  const lenB = Math.hypot(b.x, b.y, b.z, b.w)
  if (lenB > 1e-12) {
    const ib = 1 / lenB
    bx = b.x * ib
    by = b.y * ib
    bz = b.z * ib
    bw = b.w * ib
  }
  let dot = ax * bx + ay * by + az * bz + aw * bw
  if (opts.shortestPath && dot < 0) {
    bx = -bx
    by = -by
    bz = -bz
    bw = -bw
    dot = -dot
  }
  const clampedDot = Math.min(1, Math.max(-1, dot))
  const t = opts.t
  let s0 = 1 - t
  let s1 = t
  if (clampedDot <= 0.9995) {
    const theta0 = Math.acos(clampedDot)
    const sin0 = Math.sin(theta0)
    if (Math.abs(sin0) > 1e-8) {
      const theta = theta0 * t
      const sinT = Math.sin(theta)
      s0 = Math.cos(theta) - (clampedDot * sinT) / sin0
      s1 = sinT / sin0
    } else {
      s0 = 1
      s1 = 0
    }
  }
  opts.out.x = s0 * ax + s1 * bx
  opts.out.y = s0 * ay + s1 * by
  opts.out.z = s0 * az + s1 * bz
  opts.out.w = s0 * aw + s1 * bw
  if (clampedDot > 0.9995) normalizeOutQuat(opts.out)
}

/** 零分配四元数乘法并归一化写回 out（out = a * b）。 */
export function multiplyQuatsNormInto(a: MutableQuat, b: MutableQuat, out: MutableQuat): void {
  const rx = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y
  const ry = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x
  const rz = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w
  const rw = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
  const len = Math.hypot(rx, ry, rz, rw)
  if (len <= 1e-12) {
    out.x = 0
    out.y = 0
    out.z = 0
    out.w = 1
    return
  }
  const inv = 1 / len
  out.x = rx * inv
  out.y = ry * inv
  out.z = rz * inv
  out.w = rw * inv
}
