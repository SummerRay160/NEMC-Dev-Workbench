/** 骨骼角色语义、物理质心限制、IK 链与动作帧窗口 Sidecar 元数据 IR。 */
import type { Vec3 } from './types'

export type RigSkeletonKind = 'humanoid_6' | 'humanoid_14' | 'quadruped' | 'custom'

export type RigBoneRole =
  | 'root'
  | 'pelvis'
  | 'spine'
  | 'chest'
  | 'head'
  | 'arm_l'
  | 'forearm_l'
  | 'hand_l'
  | 'arm_r'
  | 'forearm_r'
  | 'hand_r'
  | 'thigh_l'
  | 'shin_l'
  | 'foot_l'
  | 'thigh_r'
  | 'shin_r'
  | 'foot_r'
  | 'tail'
  | 'cape'
  | 'weapon'
  | 'custom'

export interface RigIkChain {
  readonly id: string
  readonly name: string
  readonly bones: readonly string[]
  readonly effector: string
  readonly poleVector?: Vec3
}

export interface RigJointLimit {
  readonly min: Vec3
  readonly max: Vec3
  readonly stiffness?: number
}

export interface RigMassOverride {
  readonly density?: number
  readonly mass?: number
}

export type CombatFrameKind = 'windup' | 'active' | 'hitstop' | 'cancel' | 'recovery'

export interface RigCombatFrame {
  readonly id: string
  readonly kind: CombatFrameKind
  readonly startTime: number
  readonly endTime: number
  readonly label: string
}

export type DeformationMode = 'flexible_dqs' | 'rigid_approx'
export type TorsoSplitMode = 'two_seg_legacy' | 'three_seg'

export interface SingleSegmentBendConfig {
  readonly enabled: boolean
  readonly deformationMode?: DeformationMode
  readonly splitRatio?: number
  readonly seamOverlap?: number
  readonly adaptiveSeamOverlap?: boolean
  readonly dqsRingCount?: 6 | 7 | 8
  readonly coreInflateDelta?: number
  readonly outerInflateDelta?: number
  readonly includeJointHelpers?: boolean
  /** 是否拆分躯干（默认为 false 以保持纯四肢弯折向后兼容）。 */
  readonly splitTorso?: boolean
  /** 躯干刚性拆分模式（缺省回退为两段向后兼容）。 */
  readonly torsoSplitMode?: TorsoSplitMode
  /** 躯干上下段纵向拆分比例 [0.3, 0.7]（默认 0.5）。 */
  readonly torsoSplitRatio?: number
}

export interface StancePoseBoneOffset {
  readonly position?: Vec3
  readonly rotation?: Vec3
}

export interface StanceBasePoseConfig {
  readonly enabled: boolean
  readonly squatDepth: number
  readonly armBend?: number
  readonly boneOffsets: Readonly<Record<string, StancePoseBoneOffset>>
}

export interface RigPhysicsColliderConfig {
  readonly halfExtents: Vec3
  readonly offset: Vec3
  readonly restitution: number
  readonly friction: number
  readonly linearDamping: number
  readonly angularDamping: number
  readonly density: number
}

export interface RigSecondarySpringChain {
  readonly id: string
  readonly rootBoneName: string
  readonly boneNames: readonly string[]
  readonly stiffness: number
  readonly damping: number
  readonly gravityScale: number
  readonly windVec: Vec3
  readonly dragFactor: number
  readonly maxAngleDeg: number
}

export interface ClipAudioBinding {
  readonly filePath: string
  readonly offsetSec: number
  readonly volume: number
  readonly muted: boolean
}

export interface PoseBoneTransform {
  readonly position?: Vec3
  readonly rotation?: Vec3
  readonly scale?: Vec3
}

export interface PoseLibraryEntry {
  readonly id: string
  readonly name: string
  readonly category?: string
  readonly bones: Readonly<Record<string, PoseBoneTransform>>
}

export interface RigPhysicsMeta {
  readonly version: 1
  readonly skeletonKind: RigSkeletonKind
  readonly boneRoles: Readonly<Record<string, RigBoneRole>>
  readonly ikChains: readonly RigIkChain[]
  readonly jointLimits: Readonly<Record<string, RigJointLimit>>
  readonly massOverrides: Readonly<Record<string, RigMassOverride>>
  readonly fulcrumSensitivity: number
  readonly combatFrames?: readonly RigCombatFrame[]
  readonly physicsCollider?: RigPhysicsColliderConfig
  readonly secondaryChains?: readonly RigSecondarySpringChain[]
}

export interface RigSidecarDocument {
  readonly version: 1
  readonly sourceKind: 'project' | 'builtin' | 'external'
  readonly modelKey: string
  readonly rigMeta: RigPhysicsMeta
  readonly combatFramesByClip?: Readonly<Record<string, readonly RigCombatFrame[]>>
  readonly bendConfig?: SingleSegmentBendConfig
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly audioTrackByClip?: Readonly<Record<string, ClipAudioBinding>>
  readonly poseLibrary?: readonly PoseLibraryEntry[]
}
