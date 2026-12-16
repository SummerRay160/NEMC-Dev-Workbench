/** 骨骼绑定元数据、战斗帧与战斗基准姿态跨进程 DTO。 */

type CombatFrameExportTarget = 'modsdk_python' | 'java_arpg'

interface RigCombatFrameDto {
  readonly id: string
  readonly kind: 'windup' | 'active' | 'hitstop' | 'cancel' | 'recovery'
  readonly startTime: number
  readonly endTime: number
  readonly label: string
}

export interface CombatFramesExportInput {
  readonly tabId: string
  readonly clipName: string
  readonly clipLengthSec: number
  readonly target: CombatFrameExportTarget
  readonly outputRelativePath: string
  readonly frames: readonly RigCombatFrameDto[]
}

export interface CombatFramesExportResult {
  readonly tabId: string
  readonly filePath: string
  readonly relativePath: string
  readonly target: CombatFrameExportTarget
  readonly frameCount: number
}

type RigVec3Dto = readonly [number, number, number]
type RigSkeletonKindDto = 'humanoid_6' | 'humanoid_14' | 'quadruped' | 'custom'
type RigBoneRoleDto =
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

interface RigIkChainDto {
  readonly id: string
  readonly name: string
  readonly bones: readonly string[]
  readonly effector: string
  readonly poleVector?: RigVec3Dto
}

interface RigJointLimitDto {
  readonly min: RigVec3Dto
  readonly max: RigVec3Dto
  readonly stiffness?: number
}

interface RigMassOverrideDto {
  readonly density?: number
  readonly mass?: number
}

interface RigPhysicsColliderConfigDto {
  readonly halfExtents: RigVec3Dto
  readonly offset: RigVec3Dto
  readonly restitution: number
  readonly friction: number
  readonly linearDamping: number
  readonly angularDamping: number
  readonly density: number
}

interface RigSecondarySpringChainDto {
  readonly id: string
  readonly rootBoneName: string
  readonly boneNames: readonly string[]
  readonly stiffness: number
  readonly damping: number
  readonly gravityScale: number
  readonly windVec: RigVec3Dto
  readonly dragFactor: number
  readonly maxAngleDeg: number
}

interface RigPhysicsMetaDto {
  readonly version: 1
  readonly skeletonKind: RigSkeletonKindDto
  readonly boneRoles: Readonly<Record<string, RigBoneRoleDto>>
  readonly ikChains: readonly RigIkChainDto[]
  readonly jointLimits: Readonly<Record<string, RigJointLimitDto>>
  readonly massOverrides: Readonly<Record<string, RigMassOverrideDto>>
  readonly fulcrumSensitivity: number
  readonly combatFrames?: readonly RigCombatFrameDto[]
  readonly physicsCollider?: RigPhysicsColliderConfigDto
  readonly secondaryChains?: readonly RigSecondarySpringChainDto[]
}

export interface SingleSegmentBendConfigDto {
  readonly enabled: boolean
  readonly deformationMode?: 'flexible_dqs' | 'rigid_approx'
  readonly splitRatio?: number
  readonly seamOverlap?: number
  readonly adaptiveSeamOverlap?: boolean
  readonly dqsRingCount?: 6 | 7 | 8
  readonly coreInflateDelta?: number
  readonly outerInflateDelta?: number
  readonly includeJointHelpers?: boolean
  readonly splitTorso?: boolean
  readonly torsoSplitMode?: 'two_seg_legacy' | 'three_seg'
  readonly torsoSplitRatio?: number
}

export interface StancePoseBoneOffsetDto {
  readonly position?: RigVec3Dto
  readonly rotation?: RigVec3Dto
}

export interface StanceBasePoseConfigDto {
  readonly enabled: boolean
  readonly squatDepth: number
  readonly armBend?: number
  readonly boneOffsets: Readonly<Record<string, StancePoseBoneOffsetDto>>
}

interface ClipAudioBindingDto {
  readonly filePath: string
  readonly offsetSec: number
  readonly volume: number
  readonly muted: boolean
}

interface PoseBoneTransformDto {
  readonly position?: RigVec3Dto
  readonly rotation?: RigVec3Dto
  readonly scale?: RigVec3Dto
}

interface PoseLibraryEntryDto {
  readonly id: string
  readonly name: string
  readonly category?: string
  readonly bones: Readonly<Record<string, PoseBoneTransformDto>>
}

export interface RigSidecarDocumentDto {
  readonly version: 1
  readonly sourceKind: 'project' | 'builtin' | 'external'
  readonly modelKey: string
  readonly rigMeta: RigPhysicsMetaDto
  readonly combatFramesByClip?: Readonly<Record<string, readonly RigCombatFrameDto[]>>
  readonly bendConfig?: SingleSegmentBendConfigDto
  readonly stanceBasePose?: StanceBasePoseConfigDto
  readonly audioTrackByClip?: Readonly<Record<string, ClipAudioBindingDto>>
  readonly poseLibrary?: readonly PoseLibraryEntryDto[]
}

export type RigSidecarSourceKey =
  | { readonly kind: 'project'; readonly relativePath: string }
  | { readonly kind: 'builtin'; readonly variant: 'steve' | 'alex' }
  | { readonly kind: 'external'; readonly contentHash: string }

export interface RigMetaLoadInput {
  readonly projectId: string | null
  readonly sourceKey: RigSidecarSourceKey
}

export interface RigMetaLoadResult {
  readonly found: boolean
  readonly sidecar: RigSidecarDocumentDto | null
}

export interface RigMetaSaveInput {
  readonly projectId: string | null
  readonly sourceKey: RigSidecarSourceKey
  readonly sidecar: RigSidecarDocumentDto
}

export interface RigMetaSaveResult {
  readonly saved: boolean
  readonly storageMode: 'project_sidecar' | 'memory_only'
  readonly relativePath: string | null
}

export interface BendGeoExportInput {
  readonly projectId: string
  readonly targetRelativePath: string
  readonly content: string
  readonly overwrite?: boolean
}

export interface BendGeoExportResult {
  readonly relativePath: string
  readonly bytesWritten: number
}
