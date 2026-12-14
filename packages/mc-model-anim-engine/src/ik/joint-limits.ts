/** Swing-Twist 四元数分解与关节限位钳制工具，求解期纯四元数运算零万向节翻转。 */
import type { EulerOrder, RigJointLimit, Vec3, Vec4 } from '../ir'
import { eulerFromQuat, quatFromEuler, quatMultiply, quatNormalize } from '../math'

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

export interface ClampSwingTwistOptions {
  readonly boneAxis?: Vec3
  readonly order?: EulerOrder
}

export interface BufferJointLimitSpec {
  readonly axisX: number
  readonly axisY: number
  readonly axisZ: number
  readonly minX: number
  readonly minY: number
  readonly minZ: number
  readonly maxX: number
  readonly maxY: number
  readonly maxZ: number
  readonly order: EulerOrder
  readonly scratch: Float64Array
}

const clampScalar = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

function wrapDeg180(deg: number): number {
  const w = ((((deg + 180) % 360) + 360) % 360) - 180
  return w === -180 && deg > 0 ? 180 : w
}

function normalizeAxis(axis: Vec3): Vec3 {
  const len = Math.sqrt(axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2])
  return len <= 1e-12 ? [0, 1, 0] : [axis[0] / len, axis[1] / len, axis[2] / len]
}

function writeBoxSpanToScratch20(spec: BufferJointLimitSpec, dirOff: number): void {
  const sc = spec.scratch
  const dx = sc[dirOff] as number,
    dy = sc[dirOff + 1] as number,
    dz = sc[dirOff + 2] as number
  sc[20] =
    dx * (dx < 0 ? spec.maxX : spec.minX) +
    dy * (dy < 0 ? spec.maxY : spec.minY) +
    dz * (dz < 0 ? spec.maxZ : spec.minZ)
  sc[21] =
    dx * (dx >= 0 ? spec.maxX : spec.minX) +
    dy * (dy >= 0 ? spec.maxY : spec.minY) +
    dz * (dz >= 0 ? spec.maxZ : spec.minZ)
}

function writeDecomposedToScratch(
  buf: Float64Array,
  off: number,
  spec: BufferJointLimitSpec
): void {
  const sc = spec.scratch
  const qx = buf[off] as number
  const qy = buf[off + 1] as number
  const qz = buf[off + 2] as number
  const qw = buf[off + 3] as number
  const invQ = 1 / (Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) || 1)
  const nqx = qx * invQ
  const nqy = qy * invQ
  const nqz = qz * invQ
  const nqw = qw * invQ
  const proj = nqx * spec.axisX + nqy * spec.axisY + nqz * spec.axisZ
  const rtx = spec.axisX * proj
  const rty = spec.axisY * proj
  const rtz = spec.axisZ * proj
  const tLen = Math.sqrt(rtx * rtx + rty * rty + rtz * rtz + nqw * nqw)
  const sgn = tLen > 1e-12 ? (nqw < 0 ? -1 / tLen : 1 / tLen) : 0
  const tx = rtx * sgn
  const ty = rty * sgn
  const tz = rtz * sgn
  const tw = tLen > 1e-12 ? nqw * sgn : 1
  const sx = nqw * -tx + nqx * tw + nqy * -tz - nqz * -ty
  const sy = nqw * -ty - nqx * -tz + nqy * tw + nqz * -tx
  const sz = nqw * -tz + nqx * -ty - nqy * -tx + nqz * tw
  const sw = nqw * tw - nqx * -tx - nqy * -ty - nqz * -tz
  const sFlip = sw < 0 ? -1 : 1
  sc[0] = sx * sFlip
  sc[1] = sy * sFlip
  sc[2] = sz * sFlip
  sc[3] = sw * sFlip
  const rawT = 2 * Math.atan2(tx * spec.axisX + ty * spec.axisY + tz * spec.axisZ, tw) * RAD_TO_DEG
  const wrapT = ((((rawT + 180) % 360) + 360) % 360) - 180
  const tDeg = wrapT === -180 && rawT > 0 ? 180 : wrapT
  sc[17] = spec.axisX
  sc[18] = spec.axisY
  sc[19] = spec.axisZ
  writeBoxSpanToScratch20(spec, 17)
  const halfT = Math.max(sc[20] as number, Math.min(sc[21] as number, tDeg)) * DEG_TO_RAD * 0.5
  const sinCT = Math.sin(halfT)
  sc[4] = spec.axisX * sinCT
  sc[5] = spec.axisY * sinCT
  sc[6] = spec.axisZ * sinCT
  sc[7] = Math.cos(halfT)
}

function writeBasisToScratch(spec: BufferJointLimitSpec): void {
  const sc = spec.scratch
  if (Math.abs(spec.axisY) > 0.999) {
    sc[11] = sc[16] = 1
    sc[12] = sc[13] = sc[14] = sc[15] = 0
    return
  }
  const ux = Math.abs(spec.axisX) < 0.9 ? 1 : 0
  const uy = ux === 1 ? 0 : 1
  const rux = uy * spec.axisZ,
    ruy = -ux * spec.axisZ,
    ruz = ux * spec.axisY - uy * spec.axisX
  const invU = 1 / (Math.sqrt(rux * rux + ruy * ruy + ruz * ruz) || 1)
  const bx = (sc[11] = rux * invU),
    by = (sc[12] = ruy * invU),
    bz = (sc[13] = ruz * invU)
  sc[14] = spec.axisY * bz - spec.axisZ * by
  sc[15] = spec.axisZ * bx - spec.axisX * bz
  sc[16] = spec.axisX * by - spec.axisY * bx
}

function writeEllipticalSwingTo22(sc: Float64Array): void {
  const su = sc[22] as number
  const sv = sc[23] as number
  const uMin = sc[18] as number
  const uMax = sc[19] as number
  const vMin = sc[20] as number
  const vMax = sc[21] as number
  const uLim = Math.max(0, su >= 0 ? uMax : -uMin)
  const vLim = Math.max(0, sv >= 0 ? vMax : -vMin)
  if (uLim <= 1e-6 || vLim <= 1e-6) {
    sc[22] = uLim <= 1e-6 ? clampScalar(0, uMin, uMax) : clampScalar(su, uMin, uMax)
    sc[23] = vLim <= 1e-6 ? clampScalar(0, vMin, vMax) : clampScalar(sv, vMin, vMax)
    return
  }
  const eu = su / uLim
  const ev = sv / vLim
  const ellip = Math.sqrt(eu * eu + ev * ev)
  const scale = ellip > 1 ? 1 / ellip : 1
  sc[22] = clampScalar(su * scale, uMin, uMax)
  sc[23] = clampScalar(sv * scale, vMin, vMax)
}

function writeClampedSwingPairTo22(sc: Float64Array): void {
  const su = sc[22] as number
  const sv = sc[23] as number
  const uMin = sc[18] as number
  const uMax = sc[19] as number
  const vMin = sc[20] as number
  const vMax = sc[21] as number
  const isHinge =
    (vMax - vMin < 45 && uMax - uMin >= 45) ||
    (uMin >= -1e-4 && uMax > 1e-4) ||
    (uMax <= 1e-4 && uMin < -1e-4)
  if (isHinge || uMin > 0 || uMax < 0 || vMin > 0 || vMax < 0) {
    sc[22] = clampScalar(su, uMin, uMax)
    sc[23] = clampScalar(sv, vMin, vMax)
    return
  }
  writeEllipticalSwingTo22(sc)
}

function clampScratchSwing(spec: BufferJointLimitSpec): void {
  const sc = spec.scratch
  const sx = sc[0] as number
  const sy = sc[1] as number
  const sz = sc[2] as number
  const sVecLen = Math.sqrt(sx * sx + sy * sy + sz * sz)
  writeBasisToScratch(spec)
  const ux = sc[11] as number,
    uy = sc[12] as number,
    uz = sc[13] as number,
    vx = sc[14] as number,
    vy = sc[15] as number,
    vz = sc[16] as number
  const angDeg = sVecLen <= 1e-12 ? 0 : 2 * Math.atan2(sVecLen, sc[3] as number) * RAD_TO_DEG
  sc[22] = sVecLen <= 1e-12 ? 0 : ((sx * ux + sy * uy + sz * uz) / sVecLen) * angDeg
  sc[23] = sVecLen <= 1e-12 ? 0 : ((sx * vx + sy * vy + sz * vz) / sVecLen) * angDeg
  writeBoxSpanToScratch20(spec, 11)
  sc[18] = sc[20] as number
  sc[19] = sc[21] as number
  writeBoxSpanToScratch20(spec, 14)
  writeClampedSwingPairTo22(sc)
  const cu = sc[22] as number
  const cv = sc[23] as number
  const outDeg = Math.sqrt(cu * cu + cv * cv)
  if (outDeg <= 1e-9) {
    sc[0] = sc[1] = sc[2] = 0
    sc[3] = 1
    return
  }
  const halfS = outDeg * DEG_TO_RAD * 0.5
  const sinS = Math.sin(halfS) / outDeg
  sc[0] = (cu * ux + cv * vx) * sinS
  sc[1] = (cu * uy + cv * vy) * sinS
  sc[2] = (cu * uz + cv * vz) * sinS
  sc[3] = Math.cos(halfS)
}

export function mulScratchQuats(sc: Float64Array, offA: number, offB: number): void {
  const ax = sc[offA] as number,
    ay = sc[offA + 1] as number,
    az = sc[offA + 2] as number,
    aw = sc[offA + 3] as number
  const bx = sc[offB] as number,
    by = sc[offB + 1] as number,
    bz = sc[offB + 2] as number,
    bw = sc[offB + 3] as number
  sc[offA] = aw * bx + ax * bw + ay * bz - az * by
  sc[offA + 1] = aw * by - ax * bz + ay * bw + az * bx
  sc[offA + 2] = aw * bz + ax * by - ay * bx + az * bw
  sc[offA + 3] = aw * bw - ax * bx - ay * by - az * bz
}

export function applyConjugatedDeltaToBuf(
  localQuat: Float64Array,
  worldQuats: Float64Array,
  sc: Float64Array
): void {
  const q4 = (sc[29] as number) * 4
  const pIdx = sc[30] as number
  if (pIdx >= 0) {
    const pq4 = pIdx * 4
    for (let k = 0; k < 4; k++) sc[21 + k] = (k < 3 ? -1 : 1) * (worldQuats[pq4 + k] as number)
    mulScratchQuats(sc, 21, 17)
    for (let k = 0; k < 4; k++) sc[25 + k] = worldQuats[pq4 + k] as number
    mulScratchQuats(sc, 21, 25)
    for (let k = 0; k < 4; k++) sc[17 + k] = sc[21 + k] as number
  }
  for (let k = 0; k < 4; k++) sc[25 + k] = localQuat[q4 + k] as number
  mulScratchQuats(sc, 17, 25)
  const x = sc[17] as number,
    y = sc[18] as number,
    z = sc[19] as number,
    w = sc[20] as number
  const invL = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1)
  for (let k = 0; k < 4; k++) localQuat[q4 + k] = (sc[17 + k] as number) * invL
}

export function writeAntiparallelAxis11(sc: Float64Array): void {
  const ux = sc[11] as number
  const usePole = (sc[7] as number) > 0
  const px = usePole ? (sc[8] as number) : Math.abs(ux) < 0.9 ? 1 : 0
  const py = usePole ? (sc[9] as number) : Math.abs(ux) < 0.9 ? 0 : 1
  const pz = usePole ? (sc[10] as number) : 0
  const x = (sc[12] as number) * pz - (sc[13] as number) * py
  const y = (sc[13] as number) * px - ux * pz
  const z = ux * py - (sc[12] as number) * px
  sc[21] = x
  sc[22] = y
  sc[23] = z
  sc[24] = Math.sqrt(x * x + y * y + z * z) || 1
}

export function createBufferLimitSpec(
  axis: Vec3,
  lim: RigJointLimit,
  order: EulerOrder
): BufferJointLimitSpec {
  return {
    axisX: axis[0],
    axisY: axis[1],
    axisZ: axis[2],
    minX: lim.min[0],
    minY: lim.min[1],
    minZ: lim.min[2],
    maxX: lim.max[0],
    maxY: lim.max[1],
    maxZ: lim.max[2],
    order,
    scratch: new Float64Array(24)
  }
}

export function rotateScratchVec17ByQuat(quats: Float64Array, q4: number, sc: Float64Array): void {
  const sign = sc[20] as number
  const qx = (quats[q4] as number) * sign
  const qy = (quats[q4 + 1] as number) * sign
  const qz = (quats[q4 + 2] as number) * sign
  const qw = quats[q4 + 3] as number
  const vx = sc[17] as number,
    vy = sc[18] as number,
    vz = sc[19] as number
  const ix = qw * vx + qy * vz - qz * vy
  const iy = qw * vy + qz * vx - qx * vz
  const iz = qw * vz + qx * vy - qy * vx
  const iw = -qx * vx - qy * vy - qz * vz
  sc[17] = ix * qw + iw * -qx + iy * -qz - iz * -qy
  sc[18] = iy * qw + iw * -qy + iz * -qx - ix * -qz
  sc[19] = iz * qw + iw * -qz + ix * -qy - iy * -qx
}

/** 零堆分配原地 Swing-Twist 四元数限位钳制，直接读写 Float64Array 姿态缓冲区。 */
export function clampQuatBufferSwingTwist(
  buf: Float64Array,
  off: number,
  spec: BufferJointLimitSpec
): void {
  writeDecomposedToScratch(buf, off, spec)
  clampScratchSwing(spec)
  const sc = spec.scratch
  const csx = sc[0] as number,
    csy = sc[1] as number,
    csz = sc[2] as number,
    csw = sc[3] as number
  const ctx = sc[4] as number,
    cty = sc[5] as number,
    ctz = sc[6] as number,
    ctw = sc[7] as number
  const rx = csw * ctx + csx * ctw + csy * ctz - csz * cty
  const ry = csw * cty - csx * ctz + csy * ctw + csz * ctx
  const rz = csw * ctz + csx * cty - csy * ctx + csz * ctw
  const rw = csw * ctw - csx * ctx - csy * cty - csz * ctz
  const rLen = Math.sqrt(rx * rx + ry * ry + rz * rz + rw * rw) || 1
  buf[off] = rx / rLen
  buf[off + 1] = ry / rLen
  buf[off + 2] = rz / rLen
  buf[off + 3] = rw / rLen
}

function isEulerInLimit(euler: Vec3, limit: RigJointLimit): boolean {
  return (
    euler[0] >= limit.min[0] - 1e-4 &&
    euler[0] <= limit.max[0] + 1e-4 &&
    euler[1] >= limit.min[1] - 1e-4 &&
    euler[1] <= limit.max[1] + 1e-4 &&
    euler[2] >= limit.min[2] - 1e-4 &&
    euler[2] <= limit.max[2] + 1e-4
  )
}

/** 将四元数沿指定扭转轴正交分解为 Swing 与 Twist 分量（满足 q = swing * twist）。 */
export function decomposeSwingTwist(
  q: Vec4,
  twistAxis: Vec3
): { readonly swing: Vec4; readonly twist: Vec4 } {
  const qn = quatNormalize(q)
  const axis = normalizeAxis(twistAxis)
  const proj = qn[0] * axis[0] + qn[1] * axis[1] + qn[2] * axis[2]
  const tx = axis[0] * proj,
    ty = axis[1] * proj,
    tz = axis[2] * proj,
    tw = qn[3]
  const tLen = Math.sqrt(tx * tx + ty * ty + tz * tz + tw * tw)
  if (tLen <= 1e-12) return { swing: qn, twist: [0, 0, 0, 1] }
  const sign = tw < 0 ? -1 / tLen : 1 / tLen
  const twist: Vec4 = [tx * sign, ty * sign, tz * sign, tw * sign]
  const swing = quatNormalize(quatMultiply(qn, [-twist[0], -twist[1], -twist[2], twist[3]]))
  return { swing, twist }
}

/** 将欧拉角（度）归一化并钳制到 RigJointLimit 的 [min, max] 区间内。 */
export function clampEulerWithLimit(eulerDeg: Vec3, limit: RigJointLimit): Vec3 {
  const clampAxis = (v: number, min: number, max: number): number =>
    v >= min && v <= max ? v : clampScalar(wrapDeg180(v), min, max)
  return [
    clampAxis(eulerDeg[0], limit.min[0], limit.max[0]),
    clampAxis(eulerDeg[1], limit.min[1], limit.max[1]),
    clampAxis(eulerDeg[2], limit.min[2], limit.max[2])
  ]
}

/** 使用 Swing-Twist 锥面+扭转钳制并校验欧拉限位，保证输出角度严格满足 [limit.min, limit.max]。 */
export function clampRotationSwingTwist(
  q: Vec4,
  limit: RigJointLimit,
  options: ClampSwingTwistOptions = {}
): Vec4 {
  const order = options.order ?? 'ZYX'
  const axis = normalizeAxis(options.boneAxis ?? [0, 1, 0])
  const buf = new Float64Array(4)
  buf[0] = q[0]
  buf[1] = q[1]
  buf[2] = q[2]
  buf[3] = q[3]
  clampQuatBufferSwingTwist(buf, 0, createBufferLimitSpec(axis, limit, order))
  let out: Vec4 = [buf[0] as number, buf[1] as number, buf[2] as number, buf[3] as number]
  let euler = eulerFromQuat(out, order)
  if (isEulerInLimit(euler, limit)) return out
  out = quatFromEuler(clampEulerWithLimit(euler, limit), order)
  euler = eulerFromQuat(out, order)
  return isEulerInLimit(euler, limit)
    ? out
    : quatFromEuler(clampEulerWithLimit(euler, limit), order)
}
