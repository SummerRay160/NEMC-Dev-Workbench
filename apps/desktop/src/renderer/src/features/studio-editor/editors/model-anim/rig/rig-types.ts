/** 模型装配与 IK 界面共享 Props / Overlay 契约类型定义。 */
import type { DeformationMode, RigSkeletonKind } from '@workbench/mc-model-anim-engine'
import type { MovingGroundConfig } from '../state-machine/use-controller-preview'
import type { MotionTrailOverlayConfig, OnionSkinOverlayConfig } from '../viewport'

export interface RigOverlayUiState {
  readonly ikEnabled: boolean
  readonly showPoleVectors: boolean
  readonly showJointLimits: boolean
  readonly bendEnabled: boolean
  readonly deformationMode?: DeformationMode
  readonly torsoFollow?: boolean
  readonly torsoFollowStiffness?: number
  readonly headLookAt?: boolean
}

export interface ActionBarOverlayState {
  readonly trailConfig: MotionTrailOverlayConfig
  readonly onionConfig: OnionSkinOverlayConfig
  readonly unlockTrailPosition: boolean
  readonly movingGround: MovingGroundConfig
  readonly trackedTrailCount: number
  readonly rigOverlay?: RigOverlayUiState
  readonly hasModel?: boolean
  readonly hasActiveClip?: boolean
  readonly canBend?: boolean
  readonly bendAvailableReason?: string
}

export interface InspectorRigSummaryProps {
  readonly skeletonKind: RigSkeletonKind
  readonly boneCount: number
  readonly ikChainCount: number
  readonly jointLimitCount: number
  readonly bendEnabled: boolean
  readonly bendApplied: boolean
  readonly canBend: boolean
}
