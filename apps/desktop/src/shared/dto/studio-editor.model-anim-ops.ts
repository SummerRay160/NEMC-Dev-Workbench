/** 模型与动作编辑器 Agent 协同用例请求与响应跨进程 DTO。 */
import type {
  AnimValidationIssue,
  ContactSheetViewAngle,
  ModelAnimDraftSummary,
  SessionAttachmentState,
  SessionPreviewModelState
} from './studio-editor.model-anim-shared'

export interface AnimSessionsInput {
  readonly projectId?: string
}

interface AnimSessionEntry {
  readonly tabId: string
  readonly windowId: string
  readonly projectId: string
  readonly filePath: string
  readonly relativePath: string
  readonly assetKind: string
  readonly subMode: string
  readonly dirty: boolean
  readonly hasDraft: boolean
  readonly draftLabel: string | null
  readonly mountedAnimPath: string | null
  readonly clipNames: readonly string[]
  readonly previewModel: SessionPreviewModelState | null
}

export interface AnimSessionsResult {
  readonly windows: readonly {
    readonly windowId: string
    readonly projectId: string | null
    readonly projectName: string | null
    readonly activeTabId: string | null
    readonly tabIds: readonly string[]
  }[]
  readonly tabs: readonly AnimSessionEntry[]
}

export interface AnimOpenInput {
  readonly projectId: string
  readonly filePath?: string
  readonly animationPath?: string
  readonly builtinVariant?: 'steve' | 'alex'
  readonly clipName?: string
  readonly focus?: boolean
}

export interface AnimOpenResult {
  readonly windowId: string
  readonly tabId: string
  readonly filePath: string
  readonly relativePath: string
  readonly virtualBuiltin: boolean
  readonly mountedAnimPath: string | null
  readonly clipNames: readonly string[]
}

export interface AnimInspectInput {
  readonly tabId: string
  readonly target?: 'live' | 'draft'
  readonly clipName?: string
  readonly timeSec?: number
  readonly includeTracks?: boolean
  readonly includeAllCubes?: boolean
  readonly includeValidation?: boolean
}

export interface AnimInspectResult {
  readonly tabId: string
  readonly target: 'live' | 'draft'
  readonly targetSource: 'session_text' | 'mounted_anim' | 'sidecar_only' | null
  readonly filePath: string
  readonly mountedAnimPath: string | null
  readonly timeSec: number
  readonly bones: readonly Record<string, unknown>[]
  readonly bendConfig: Record<string, unknown> | null
  readonly stanceBasePose: Record<string, unknown> | null
  readonly clips: readonly Record<string, unknown>[]
  readonly activeClipName: string | null
  readonly attachments: readonly SessionAttachmentState[]
  readonly previewModel: SessionPreviewModelState | null
  readonly draftStatus: {
    readonly hasDraft: boolean
    readonly baseChanged: boolean
    readonly draftId: string | null
    readonly draftLabel: string | null
  }
  readonly cubes?: readonly Record<string, unknown>[]
  readonly validation?: readonly AnimValidationIssue[]
}

export interface AnimRenderSheetInput {
  readonly tabId: string
  readonly target?: 'live' | 'draft' | 'overlay'
  readonly clipName?: string
  readonly timestamps?: readonly number[]
  readonly views?: readonly ContactSheetViewAngle[]
  readonly cellWidth?: number
  readonly cellHeight?: number
  readonly showGuides?: boolean
}

export interface AnimRenderSheetResult {
  readonly tabId: string
  readonly clipName: string
  readonly target: 'live' | 'draft' | 'overlay'
  readonly timestamps: readonly number[]
  readonly views: readonly ContactSheetViewAngle[]
  readonly pngBase64: string
  readonly width: number
  readonly height: number
  readonly cellCount: number
  readonly diagnosticsByTime: readonly Record<string, unknown>[]
  readonly summaryIssues: readonly string[]
}

export interface AnimPoseIkInput {
  readonly tabId: string
  readonly target?: 'draft' | 'live'
  readonly clipName?: string
  readonly timeSec?: number
  readonly pelvis?: {
    readonly positionOffset?: readonly [number, number, number]
    readonly rotationDeg?: readonly [number, number, number]
    readonly targetWorld?: readonly [number, number, number]
  }
  readonly chest?: {
    readonly mode: 'chest_move' | 'aim'
    readonly targetWorld?: readonly [number, number, number]
    readonly rotationDeg?: readonly [number, number, number]
    readonly stiffness?: number
  }
  readonly head?: {
    readonly lookAtWorld?: readonly [number, number, number]
    readonly rotationDeg?: readonly [number, number, number]
  }
  readonly limbs?: readonly {
    readonly chain: 'arm_l' | 'arm_r' | 'leg_l' | 'leg_r'
    readonly targetWorld: readonly [number, number, number]
    readonly poleDirection?: readonly [number, number, number]
    readonly blend?: number
  }[]
  readonly groundFeet?: boolean
  readonly lockTorso?: boolean
  readonly mirror?: 'left_to_right' | 'right_to_left' | 'swap'
  readonly resetLocal?: 'all' | 'upper_body' | 'lower_body' | 'limbs'
  readonly interpolation?: 'linear' | 'catmullrom' | 'step' | 'bezier'
}

export interface AnimPoseIkResult {
  readonly tabId: string
  readonly target: 'draft' | 'live'
  readonly clipName: string
  readonly timeSec: number
  readonly solvedBones: readonly string[]
  readonly clampingWarnings: readonly string[]
  readonly pelvisDeltaY: number
  readonly summary: ModelAnimDraftSummary | null
}

export interface AnimSimulatePhysicsInput {
  readonly tabId: string
  readonly target?: 'draft' | 'live'
  readonly clipName?: string
  readonly mode: 'throw_catch' | 'apex_aim' | 'obb_bounce' | 'secondary_spring' | 'space_switch'
  readonly boneName: string
  readonly startTimeSec?: number
  readonly endTimeSec?: number
  readonly startPos?: readonly [number, number, number]
  readonly apexPos?: readonly [number, number, number]
  readonly targetPos?: readonly [number, number, number]
  readonly arcHeightOffset?: number
  readonly initialVelocity?: readonly [number, number, number]
  readonly initialAngularVelDeg?: readonly [number, number, number]
  readonly gravityY?: number
  readonly groundY?: number
  readonly restitution?: number
  readonly friction?: number
  readonly springChainId?: string
  readonly spaceTarget?: 'world' | 'parent' | 'bone'
  readonly spaceReferenceBone?: string
  readonly posTolerance?: number
  readonly rotToleranceDeg?: number
}

export interface AnimSimulatePhysicsResult {
  readonly tabId: string
  readonly target: 'draft' | 'live'
  readonly clipName: string
  readonly mode: string
  readonly boneName: string
  readonly startTimeSec: number
  readonly endTimeSec: number
  readonly apexTimeSec: number | null
  readonly apexPos: readonly [number, number, number] | null
  readonly bounceTimestampsSec: readonly number[]
  readonly keyframeCount: number
  readonly posTolerance: number
  readonly rotToleranceDeg: number
  readonly draftSummary: ModelAnimDraftSummary | null
}

export interface AnimEditTimelineStep {
  readonly op:
    | 'set_keyframe'
    | 'delete_keyframe'
    | 'set_interpolation'
    | 'set_bezier_handles'
    | 'scale_speed'
    | 'mirror_pose'
    | 'euler_filter'
    | 'set_combat_window'
    | 'delete_combat_window'
    | 'set_effect_event'
    | 'delete_effect_event'
    | 'set_clip_meta'
  readonly boneName?: string
  readonly channel?: 'rotation' | 'position' | 'scale'
  readonly timeSec?: number
  readonly value?: readonly [number, number, number]
  readonly preValue?: readonly [number, number, number]
  readonly postValue?: readonly [number, number, number]
  readonly interpolation?: 'linear' | 'catmullrom' | 'step' | 'bezier'
  readonly bezierIn?: readonly [number, number]
  readonly bezierOut?: readonly [number, number]
  readonly startTimeSec?: number
  readonly endTimeSec?: number
  readonly speedScale?: number
  readonly mirrorMode?: 'left_to_right' | 'right_to_left' | 'swap'
  readonly combatId?: string
  readonly combatKind?: 'windup' | 'active' | 'hitstop' | 'cancel' | 'recovery'
  readonly label?: string
  readonly effectKind?: 'sound_effects' | 'particle_effects' | 'timeline_events'
  readonly effectName?: string
  readonly effectLocator?: string
  readonly effectPreEffectScript?: string
  readonly clipLengthSec?: number
  readonly loopMode?: 'loop' | 'once' | 'hold_on_last_frame'
  readonly overridePreviousAnimation?: boolean
  readonly animTimeUpdate?: string
  readonly blendWeight?: string
  readonly startDelay?: string
  readonly loopDelay?: string
  readonly extraFields?: Readonly<Record<string, unknown>>
}

export interface AnimEditTimelineInput {
  readonly tabId: string
  readonly target?: 'draft' | 'live'
  readonly clipName?: string
  readonly label?: string
  readonly steps: readonly AnimEditTimelineStep[]
}

export interface AnimEditTimelineResult {
  readonly tabId: string
  readonly target: 'draft' | 'live'
  readonly clipName: string
  readonly appliedSteps: number
  readonly summary: ModelAnimDraftSummary | null
}

export interface AnimRigConfigInput {
  readonly tabId: string
  readonly target?: 'draft' | 'live'
  readonly action:
    | 'get'
    | 'auto_rig'
    | 'set_dqs_bend'
    | 'set_stance_pose'
    | 'switch_preview_model'
    | 'attach_prop'
    | 'remove_prop'
    | 'list_poses'
    | 'save_pose'
    | 'apply_pose'
    | 'delete_pose'
  readonly previewVariant?: 'steve' | 'alex'
  readonly previewModelPath?: string
  readonly bendPatch?: {
    readonly enabled?: boolean
    readonly deformationMode?: 'flexible_dqs' | 'rigid_approx'
    readonly splitTorso?: boolean
    readonly torsoSplitMode?: 'two_seg_legacy' | 'three_seg'
    readonly torsoSplitRatio?: number
    readonly dqsRingCount?: number
  }
  readonly stancePatch?: {
    readonly enabled?: boolean
    readonly squatDepth?: number
    readonly armBend?: number
    readonly captureFromClipTimeSec?: number
  }
  readonly propSpec?: {
    readonly id?: string
    readonly filePath: string
    readonly targetBone: string
    readonly offset?: readonly [number, number, number]
    readonly rotationDeg?: readonly [number, number, number]
    readonly scale?: readonly [number, number, number]
  }
  readonly propId?: string
  readonly poseName?: string
  readonly poseScope?: 'all' | 'upper_body' | 'lower_body'
  readonly clipName?: string
  readonly timeSec?: number
}

export type AnimRigConfigResult = Record<string, unknown>
