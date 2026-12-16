/** 抛物线弧顶与落点逆向弹道求解器（场景像素坐标系，px / px·s⁻¹ / px·s⁻²）。 */
import type { Vec3 } from '../ir'
import { radToDeg } from '../math'

export interface ParabolicArcApexOptions {
  readonly startPos: Vec3
  readonly apexPos: Vec3
  readonly targetPos: Vec3
  readonly gravityY: number
  readonly sampleCount?: number
}

export interface ParabolicArcTargetOptions {
  readonly startPos: Vec3
  readonly targetPos: Vec3
  readonly arcHeightOffset: number
  readonly gravityY: number
  readonly sampleCount?: number
}

export interface ParabolicArcSolution {
  readonly launchVelocity: Vec3
  readonly launchSpeed: number
  readonly flightTimeSec: number
  readonly timeToApexSec: number
  readonly apexPos: Vec3
  readonly elevationDeg: number
  readonly azimuthDeg: number
  readonly previewPoints: readonly Vec3[]
}

const MIN_GRAVITY_MAG = 1e-3
const MIN_APEX_CLEARANCE_PX = 1e-3

function assertFiniteVec3(v: Vec3, label: string): void {
  if (!Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} 必须为有限数值`)
  }
}

function assertValidGravity(gravityY: number): number {
  if (!Number.isFinite(gravityY) || gravityY >= 0) {
    throw new RangeError('gravityY 必须为有限负数')
  }
  return Math.max(MIN_GRAVITY_MAG, Math.abs(gravityY))
}

function sampleArcPreview(opts: {
  readonly startPos: Vec3
  readonly launchVelocity: Vec3
  readonly gravityMag: number
  readonly flightTimeSec: number
  readonly count: number
}): readonly Vec3[] {
  const { startPos, launchVelocity, gravityMag, flightTimeSec, count } = opts
  const points: Vec3[] = []
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? (flightTimeSec * i) / (count - 1) : 0
    points.push([
      startPos[0] + launchVelocity[0] * t,
      startPos[1] + launchVelocity[1] * t - 0.5 * gravityMag * t * t,
      startPos[2] + launchVelocity[2] * t
    ])
  }
  return points
}

/** 给定起点、弧顶与落点，逆向求解发射初速度、飞行时间、发射角与预览采样点。 */
export function solveParabolicArcFromApex(opts: ParabolicArcApexOptions): ParabolicArcSolution {
  assertFiniteVec3(opts.startPos, 'startPos')
  assertFiniteVec3(opts.apexPos, 'apexPos')
  assertFiniteVec3(opts.targetPos, 'targetPos')
  const g = assertValidGravity(opts.gravityY)
  const y0 = opts.startPos[1]
  const y1 = opts.targetPos[1]
  const yApex = Math.max(opts.apexPos[1], Math.max(y0, y1) + MIN_APEX_CLEARANCE_PX)

  const vy = Math.sqrt(2 * g * (yApex - y0))
  const timeToApexSec = vy / g
  const tDown = Math.sqrt((2 * (yApex - y1)) / g)
  const flightTimeSec = Math.max(1e-4, timeToApexSec + tDown)

  const vx = (opts.targetPos[0] - opts.startPos[0]) / flightTimeSec
  const vz = (opts.targetPos[2] - opts.startPos[2]) / flightTimeSec
  const launchVelocity: Vec3 = [vx, vy, vz]
  const horizSpeed = Math.hypot(vx, vz)
  const launchSpeed = Math.hypot(vx, vy, vz)
  const elevationDeg = radToDeg(Math.atan2(vy, horizSpeed))
  const azimuthDeg = radToDeg(Math.atan2(vx, vz))

  const apexPos: Vec3 = [
    opts.startPos[0] + vx * timeToApexSec,
    yApex,
    opts.startPos[2] + vz * timeToApexSec
  ]
  const count = Math.max(2, Math.min(256, Math.round(opts.sampleCount ?? 24)))
  const previewPoints = sampleArcPreview({
    startPos: opts.startPos,
    launchVelocity,
    gravityMag: g,
    flightTimeSec,
    count
  })

  return {
    launchVelocity,
    launchSpeed,
    flightTimeSec,
    timeToApexSec,
    apexPos,
    elevationDeg,
    azimuthDeg,
    previewPoints
  }
}

/** 给定起点、落点与相对弧高偏移量，逆向求解抛物线发射参数与采样轨迹。 */
export function solveParabolicArcFromTarget(opts: ParabolicArcTargetOptions): ParabolicArcSolution {
  if (!Number.isFinite(opts.arcHeightOffset)) {
    throw new RangeError('arcHeightOffset 必须为有限数值')
  }
  const clearance = Math.max(0.01, opts.arcHeightOffset)
  const apexY = Math.max(opts.startPos[1], opts.targetPos[1]) + clearance
  const apexPos: Vec3 = [
    (opts.startPos[0] + opts.targetPos[0]) * 0.5,
    apexY,
    (opts.startPos[2] + opts.targetPos[2]) * 0.5
  ]
  return solveParabolicArcFromApex({
    startPos: opts.startPos,
    apexPos,
    targetPos: opts.targetPos,
    gravityY: opts.gravityY,
    sampleCount: opts.sampleCount
  })
}
