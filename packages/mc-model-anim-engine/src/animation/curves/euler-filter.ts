/** 欧拉角旋转轨道连续解缠滤波器（消除 ±180° 跳变与万向节翻转）。 */
import type { BoneTrack, EulerOrder, Keyframe, MolangVec3, Vec3, Vec4 } from '../../ir'
import { eulerFromQuat, quatFromEuler } from '../../math'

export interface EulerFilterOptions {
  readonly order?: EulerOrder
  readonly referenceEuler?: Vec3
}

function quatDot(a: Vec4, b: Vec4): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
}

function unwrapAxis(prev: number, next: number): number {
  return next + Math.round((prev - next) / 360) * 360
}

function unwrapCandidate(prevDeg: Vec3, cand: Vec3): Vec3 {
  return [
    unwrapAxis(prevDeg[0], cand[0]),
    unwrapAxis(prevDeg[1], cand[1]),
    unwrapAxis(prevDeg[2], cand[2])
  ]
}

function distSq(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0]
  const dy = a[1] - b[1]
  const dz = a[2] - b[2]
  return dx * dx + dy * dy + dz * dz
}

function buildGimbalCandidate(prevDeg: Vec3, alt: Vec3, order: EulerOrder): Vec3 | null {
  if (Math.abs(Math.abs(alt[1]) - 90) >= 1e-2) return null
  const sumMode = (order === 'XYZ' && alt[1] > 0) || (order === 'ZYX' && alt[1] < 0)
  const z = sumMode ? alt[0] + alt[2] - prevDeg[0] : prevDeg[0] - (alt[0] - alt[2])
  return [prevDeg[0], alt[1], z]
}

/** 结合 ±360° 周期平移与等效欧拉角分支，求解与 prevDeg 最接近且四元数等价的欧拉角。 */
export function unwrapEulerPair(prevDeg: Vec3, nextDeg: Vec3, order: EulerOrder = 'ZYX'): Vec3 {
  const qOrig = quatFromEuler(nextDeg, order)
  const alt = eulerFromQuat(qOrig, order)
  const flipped: Vec3 = [alt[0] + 180, 180 - alt[1], alt[2] + 180]
  const gimbal = buildGimbalCandidate(prevDeg, alt, order)
  const rawList: Vec3[] = [nextDeg, alt, flipped]
  if (gimbal) rawList.push(gimbal)

  let best = unwrapCandidate(prevDeg, nextDeg)
  let bestDist = distSq(prevDeg, best)
  for (const raw of rawList) {
    const cand = unwrapCandidate(prevDeg, raw)
    if (Math.abs(quatDot(qOrig, quatFromEuler(cand, order))) <= 0.999999) continue
    const d = distSq(prevDeg, cand)
    if (d < bestDist) {
      best = cand
      bestDist = d
    }
  }
  return best
}

function toNumericVec3(vec: MolangVec3 | undefined): Vec3 | null {
  if (!vec) return null
  const [x, y, z] = vec
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null
  return [x, y, z]
}

function cleanAngle(deg: number): number {
  return Object.is(deg, -0) ? 0 : Number(deg.toFixed(6))
}

function toCleanVec3(v: Vec3): Vec3 {
  return [cleanAngle(v[0]), cleanAngle(v[1]), cleanAngle(v[2])]
}

function unwrapKeyframePair(
  kf: Keyframe,
  prevEuler: Vec3 | null,
  order: EulerOrder
): { readonly kf: Keyframe; readonly nextPrev: Vec3 | null } {
  const dp = kf.dataPoints[0]
  const preVec = toNumericVec3(dp?.pre)
  if (!dp || !preVec) return { kf, nextPrev: prevEuler }

  const unwrappedPre = prevEuler ? unwrapEulerPair(prevEuler, preVec, order) : preVec
  const cleanPre = toCleanVec3(unwrappedPre)
  const postVec = toNumericVec3(dp.post)
  if (!postVec) {
    return {
      kf: { ...kf, dataPoints: [{ ...dp, pre: cleanPre }, ...kf.dataPoints.slice(1)] },
      nextPrev: cleanPre
    }
  }
  const unwrappedPost = unwrapEulerPair(cleanPre, postVec, order)
  const cleanPost = toCleanVec3(unwrappedPost)
  return {
    kf: {
      ...kf,
      dataPoints: [{ ...dp, pre: cleanPre, post: cleanPost }, ...kf.dataPoints.slice(1)]
    },
    nextPrev: cleanPost
  }
}

/** 对旋转关键帧轨道按时间顺序连续解缠，非旋转轨或不足两帧时原样返回。 */
export function unwrapEulerTrack(track: BoneTrack, options?: EulerFilterOptions): BoneTrack {
  if (track.channel !== 'rotation' || track.keyframes.length < 2) return track
  const order = options?.order ?? 'ZYX'
  const indexed = track.keyframes.map((kf, idx) => ({ kf, idx }))
  indexed.sort((a, b) => a.kf.time - b.kf.time)

  const output = new Array<Keyframe>(track.keyframes.length)
  let prevEuler: Vec3 | null = options?.referenceEuler ?? null
  for (const item of indexed) {
    const res = unwrapKeyframePair(item.kf, prevEuler, order)
    output[item.idx] = res.kf
    prevEuler = res.nextPrev
  }
  return { ...track, keyframes: output }
}
