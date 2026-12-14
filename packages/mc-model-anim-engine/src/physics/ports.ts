/** 纯 TypeScript 物理求解器端口契约与 Bedrock 像素单位换算常量。 */
import type { Vec3, Vec4 } from '../ir'

export const DEFAULT_PX_PER_METER = 16
export const DEFAULT_MC_GRAVITY_PX_S2 = -512
export const DEFAULT_EARTH_GRAVITY_PX_S2 = -156.96

export interface PhysicsCompoundBox {
  readonly halfExtents: Vec3
  readonly centerOffset: Vec3
}

export interface PhysicsObbBodySpec {
  readonly id: string
  readonly mass: number
  readonly halfExtents: Vec3
  readonly centerOffset: Vec3
  readonly compoundBoxes?: readonly PhysicsCompoundBox[]
  readonly initialPos: Vec3
  readonly initialQuat: Vec4
  readonly initialLinearVel: Vec3
  readonly initialAngularVel: Vec3
  readonly restitution: number
  readonly friction: number
  readonly linearDamping: number
  readonly angularDamping: number
}

export interface PhysicsWorldConfig {
  readonly gravity: Vec3
  readonly pxPerMeter?: number
  readonly groundY: number
  readonly groundFriction: number
  readonly groundRestitution: number
  readonly substeps: number
}

export interface PhysicsStepSample {
  readonly time: number
  readonly position: Vec3
  readonly quaternion: Vec4
  readonly linearVel: Vec3
  readonly angularVel: Vec3
  readonly contactCount: number
  readonly sleeping: boolean
}

export interface PhysicsSimulationRequest {
  readonly world: PhysicsWorldConfig
  readonly body: PhysicsObbBodySpec
  readonly maxDurationSec: number
  readonly dt: number
  readonly sleepSpeedThreshold?: number
  readonly sleepMinTimeSec?: number
}

export interface PhysicsWorldPort {
  simulateObbBody(req: PhysicsSimulationRequest): Promise<readonly PhysicsStepSample[]>
}
