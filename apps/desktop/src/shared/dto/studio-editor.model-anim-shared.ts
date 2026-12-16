/** 模型与动作 Agent DTO 共享基础类型。 */

export interface ModelAnimDraftSummary {
  readonly affectedClips: readonly string[]
  readonly affectedBones: readonly string[]
  readonly keyframeDelta: number
  readonly trackDelta?: number
  readonly hasSidecarChanges: boolean
  readonly notes?: string
}

export interface SessionPreviewModelState {
  readonly kind: 'builtin' | 'project' | 'external'
  readonly variant?: 'steve' | 'alex'
  readonly filePath?: string | null
  readonly relativePath?: string | null
  readonly name?: string | null
  readonly contentHash?: string | null
  readonly rawText?: string | null
  readonly fileExt?: '.geo.json' | '.bbmodel' | null
}

export interface SessionAttachmentState {
  readonly id: string
  readonly filePath: string
  readonly targetBone: string
  readonly offset: readonly [number, number, number]
  readonly rotationDeg: readonly [number, number, number]
  readonly scale: readonly [number, number, number]
}

export interface AnimValidationIssue {
  readonly severity: 'error' | 'warning' | 'info'
  readonly code: string
  readonly message: string
  readonly clipName?: string
  readonly boneName?: string
}

export type ContactSheetViewAngle = 'three_quarter' | 'front' | 'side' | 'top'
