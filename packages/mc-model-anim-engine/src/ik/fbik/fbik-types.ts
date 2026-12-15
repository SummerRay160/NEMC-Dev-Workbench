/** FBIK 求解器共享核心类型定义（与各求解通道解耦以避免循环依赖）。 */
import type { EulerOrder, Vec3 } from '../../ir'
import type {
  FkBonePoseInput,
  FkBufferWorkspace,
  FkCompiledHierarchy,
  FkLocalPoseBuffers
} from '../../math'
import type { BufferJointLimitSpec } from '../joint-limits'
import type { FbikContextInternalState, FbikWorkspaceInternalState } from './fbik-scratch-layout'

export interface FbikRigContext {
  readonly hierarchy: FkCompiledHierarchy
  readonly indexByName: ReadonlyMap<string, number>
  readonly eulerOrder: EulerOrder
  readonly stiffness: Float64Array
  readonly limitSpecs: readonly (BufferJointLimitSpec | null)[]
  readonly baseLocalEulers: Float64Array
  readonly restLocalPos: Float64Array
  readonly restLocalQuats: Float64Array
  readonly restLocalScale: Float64Array
  readonly hasCustomScale: boolean
  readonly headBoneIndex: number
  readonly pelvisBoneIndex: number
  readonly soleHalfDepths: Float64Array
  readonly internal: FbikContextInternalState
}

export interface CreateFbikRigContextOptions {
  readonly eulerOrder?: EulerOrder
  readonly initialPoses?: ReadonlyMap<string, FkBonePoseInput>
}

export interface FbikEffector {
  readonly boneIndex?: number
  readonly boneName?: string
  readonly targetPos: Vec3
  readonly weight?: number
  readonly pinTranslation?: boolean
  readonly chainLength?: number
  readonly poleVector?: Vec3
  readonly solverMode?: 'ccd' | 'two_bone'
  readonly floorY?: number
  readonly pinRotation?: boolean
  readonly torsoFollow?: boolean
  readonly torsoStiffness?: number
  readonly reachThreshold?: number
}

export interface FbikLookAtConstraint {
  readonly targetPos: Vec3
  readonly boneIndex?: number
  readonly forwardAxis?: Vec3
  readonly upAxis?: Vec3
  readonly rollDeg?: number
  readonly chestFollowWeight?: number
  readonly weight?: number
}

export interface FbikTorsoAimConstraint {
  readonly targetPos?: Vec3
  readonly forwardAxis?: Vec3
  readonly deltaEulerDeg?: Vec3
  readonly weight?: number
}

export interface FbikPelvisRotateConstraint {
  readonly targetPos?: Vec3
  readonly deltaEulerDeg?: Vec3
  readonly weight?: number
}

export interface FbikChestPullConstraint {
  readonly targetWorldPos: Vec3
  readonly lockPelvisAndLegs?: boolean
  readonly leftHandPinned?: boolean
  readonly rightHandPinned?: boolean
  readonly leftFootPinned?: boolean
  readonly rightFootPinned?: boolean
  readonly initialLeftFootWorldPos?: Vec3
  readonly initialRightFootWorldPos?: Vec3
  readonly spineComplianceWeight?: number
  readonly pelvisOverflowWeight?: number
}

export interface FbikSolveResult {
  converged: boolean
  iterations: number
  maxResidual: number
  meanResidual: number
  readonly localPos: Float64Array
  readonly localQuats: Float64Array
  readonly worldPos: Float64Array
  readonly worldQuats: Float64Array
  readonly effectorResiduals: Float64Array
}

export interface FbikWorkspace {
  readonly boneCount: number
  readonly effectorCount: number
  readonly fkWorkspace: FkBufferWorkspace
  readonly localPose: FkLocalPoseBuffers
  readonly dirtyFlags: Uint8Array
  readonly limitScratch: Float64Array
  readonly stepScratch: Float64Array
  readonly legScratch: Float64Array
  readonly effectorBoneIndices: Int32Array
  readonly chainIndices: Int32Array
  readonly chainLengths: Int32Array
  readonly effectiveTargets: Float64Array
  readonly effectorShoulderIndices: Int32Array
  readonly effectorMaxReach: Float64Array
  readonly effectorResiduals: Float64Array
  readonly result: FbikSolveResult
  readonly internal: FbikWorkspaceInternalState
}

export interface FbikSolveOptions {
  readonly workspace: FbikWorkspace
  readonly maxIterations?: number
  readonly tolerance?: number
  readonly damping?: number
  readonly initialLocalPos?: Float64Array
  readonly initialLocalQuats?: Float64Array
  readonly lookAt?: FbikLookAtConstraint
  readonly torsoAim?: FbikTorsoAimConstraint
  readonly pelvisRotate?: FbikPelvisRotateConstraint
  readonly chestPull?: FbikChestPullConstraint
  readonly groundY?: number
}
