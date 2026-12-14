/** 模型与动作编辑域 Agent 协同、草稿提案、运行时元数据同步与渲染器 RPC 跨进程 DTO。 */
import type {
  AnimValidationIssue,
  ContactSheetViewAngle,
  ModelAnimDraftSummary,
  SessionAttachmentState,
  SessionPreviewModelState
} from './studio-editor.model-anim-shared'

export type {
  AnimValidationIssue,
  ContactSheetViewAngle,
  ModelAnimDraftSummary,
  SessionAttachmentState,
  SessionPreviewModelState
}

export interface ModelAnimDraftPayload {
  readonly draftId: string
  readonly createdAt: number
  readonly label: string
  /** 目标来源：直接编辑动画标签页文本、模型标签页挂载的 mountedAnim 文本，或仅编辑 Sidecar 元数据。 */
  readonly targetSource: 'session_text' | 'mounted_anim' | 'sidecar_only'
  readonly mountedFilePath: string | null
  readonly baseAnimText: string | null
  readonly draftAnimText: string | null
  /** 可选附带的 rigSidecar 变更（DQS / stanceBasePose / rigMeta / combatFramesByClip / audioTrackByClip / poseLibrary）。 */
  readonly baseSidecarJson: string | null
  readonly draftSidecarJson: string | null
  /** 关键摘要：受影响剪辑、骨骼、关键帧增量与物理/姿态元数据。 */
  readonly summary: ModelAnimDraftSummary
}

export interface ModelAnimSessionRuntimeState {
  readonly draft: ModelAnimDraftPayload | null
  readonly virtualSource: { readonly kind: 'builtin'; readonly variant: 'steve' | 'alex' } | null
  readonly previewModel: SessionPreviewModelState | null
  readonly attachments: readonly SessionAttachmentState[]
}

export interface ModelAnimDraftDiffEntry {
  readonly clipName: string
  readonly boneName: string
  readonly kind: 'added' | 'removed' | 'modified'
  readonly liveKeyframes: number
  readonly draftKeyframes: number
  readonly details: readonly string[]
}

export interface ModelAnimDraftComparison {
  readonly tabId: string
  readonly hasDraft: boolean
  readonly draftId: string | null
  readonly draftLabel: string | null
  readonly createdAt: number | null
  readonly baseChanged: boolean
  readonly targetSource: 'session_text' | 'mounted_anim' | 'sidecar_only' | null
  readonly mountedFilePath: string | null
  readonly baseAnimText: string | null
  readonly draftAnimText: string | null
  readonly baseSidecarJson: string | null
  readonly draftSidecarJson: string | null
  readonly summary: ModelAnimDraftSummary | null
  readonly diffs: readonly ModelAnimDraftDiffEntry[]
}

export interface ModelAnimDraftApplyInput {
  readonly tabId: string
  readonly overwrite?: boolean
  readonly notifyRenderer?: boolean
}

export interface ModelAnimDraftApplyResult {
  readonly tabId: string
  readonly applied: boolean
  readonly targetSource: 'session_text' | 'mounted_anim' | 'sidecar_only'
  readonly filePath: string | null
  readonly text: string | null
  readonly sidecarApplied: boolean
  readonly dirty: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoCount: number
}

export interface ModelAnimDraftDiscardResult {
  readonly tabId: string
  readonly discarded: boolean
}

export type AnimExportTargetPlatform = 'bedrock' | 'geckolib4' | 'player_animator' | 'all'

export interface AnimValidateSaveInput {
  readonly tabId: string
  readonly targetPlatform?: AnimExportTargetPlatform
  readonly confirmSave?: boolean
  readonly includeDraft?: boolean
  readonly overwrite?: boolean
  readonly mcdkSaveId?: string
}

export interface AnimValidateSaveResult {
  readonly tabId: string
  readonly validated: boolean
  readonly readyToSave: boolean
  readonly saved: boolean
  readonly pendingDraft: boolean
  readonly filesToWrite: readonly string[]
  readonly issues: readonly AnimValidationIssue[]
  readonly mcdkReloadTriggered: boolean
}

export interface SyncAnimMetaInput {
  readonly tabId: string
  readonly previewModel?: SessionPreviewModelState | null
  readonly attachments?: readonly SessionAttachmentState[]
  readonly notifyRenderer?: boolean
}

export interface SyncAnimMetaResult {
  readonly tabId: string
  readonly previewModel: SessionPreviewModelState | null
  readonly attachments: readonly SessionAttachmentState[]
}

export interface RenderContactSheetRpcParams {
  readonly tabId: string
  readonly clipName: string
  readonly targetMode: 'live' | 'draft' | 'overlay'
  readonly animText: string | null
  readonly draftAnimText: string | null
  readonly sidecarJson: string | null
  readonly draftSidecarJson: string | null
  readonly timestamps: readonly number[]
  readonly views: readonly ContactSheetViewAngle[]
  readonly cellWidth: number
  readonly cellHeight: number
  readonly showGuides: boolean
  readonly previewModel: SessionPreviewModelState | null
  readonly attachments: readonly SessionAttachmentState[]
}

export interface RenderContactSheetRpcResult {
  readonly pngBase64: string
  readonly width: number
  readonly height: number
  readonly cellCount: number
}

export interface SimulatePhysicsRpcParams {
  readonly tabId: string
  readonly mode: 'throw_catch' | 'obb_bounce'
  readonly boneName: string
  readonly clipName?: string
  readonly startTimeSec: number
  readonly endTimeSec: number
  readonly startPos?: readonly [number, number, number]
  readonly targetPos?: readonly [number, number, number]
  readonly arcHeightOffset?: number
  readonly initialVelocity?: readonly [number, number, number]
  readonly initialAngularVelDeg?: readonly [number, number, number]
  readonly gravityY?: number
  readonly groundY?: number
  readonly restitution?: number
  readonly friction?: number
  readonly animText: string | null
  readonly sidecarJson: string | null
  readonly previewModel: SessionPreviewModelState | null
}

export interface SimulatePhysicsSample {
  readonly timeSec: number
  readonly position: readonly [number, number, number]
  readonly rotationDeg: readonly [number, number, number]
}

export interface SimulatePhysicsRpcResult {
  readonly samples: readonly SimulatePhysicsSample[]
  readonly apexTimeSec: number | null
  readonly apexPos: readonly [number, number, number] | null
  readonly bounceTimestampsSec: readonly number[]
}

export type EditorRendererRpcMethod =
  'model-anim:render-contact-sheet' | 'model-anim:simulate-physics'

export type EditorRendererRpcRequest =
  | {
      readonly requestId: string
      readonly windowId: string
      readonly tabId: string
      readonly method: 'model-anim:render-contact-sheet'
      readonly params: RenderContactSheetRpcParams
    }
  | {
      readonly requestId: string
      readonly windowId: string
      readonly tabId: string
      readonly method: 'model-anim:simulate-physics'
      readonly params: SimulatePhysicsRpcParams
    }

export interface EditorRendererRpcReply {
  readonly requestId: string
  readonly ok: boolean
  readonly result?: unknown
  readonly errorCode?: string
  readonly errorMessage?: string
}

export * from './studio-editor.model-anim-ops'
