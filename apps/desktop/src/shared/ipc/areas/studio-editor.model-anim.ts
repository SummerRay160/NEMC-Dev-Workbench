/** 模型、动作与纹理编辑器 IPC 契约与通道清单。 */
import type {
  AnimationFileCreateInput,
  AnimationFileCreateResult,
  AnimationFileSaveInput,
  AnimationFileSaveResult,
  AnimEditTimelineInput,
  AnimEditTimelineResult,
  AnimInspectInput,
  AnimInspectResult,
  AnimOpenInput,
  AnimOpenResult,
  AnimPoseIkInput,
  AnimPoseIkResult,
  AnimRenderSheetInput,
  AnimRenderSheetResult,
  AnimRigConfigInput,
  AnimRigConfigResult,
  AnimSessionsInput,
  AnimSessionsResult,
  AnimSimulatePhysicsInput,
  AnimSimulatePhysicsResult,
  AnimValidateSaveInput,
  AnimValidateSaveResult,
  AssetTexturePreviewsResult,
  AssetTextureSearchResult,
  BendGeoExportInput,
  BendGeoExportResult,
  CombatFramesExportInput,
  CombatFramesExportResult,
  EditorRendererRpcReply,
  EditorRendererRpcRequest,
  ExternalPreviewModelResult,
  ModelAnimDraftApplyInput,
  ModelAnimDraftApplyResult,
  ModelAnimDraftComparison,
  ModelAnimDraftDiscardResult,
  ModelCommitResult,
  ModelLoadResult,
  MountedAnimSyncInput,
  PreviewRigCandidateSummary,
  PreviewRigLoadResult,
  ProjectAudioImportResult,
  ProjectAudioListResult,
  ProjectAudioReadResult,
  ProjectTextReadResult,
  RigMetaLoadInput,
  RigMetaLoadResult,
  RigMetaSaveInput,
  RigMetaSaveResult,
  SyncAnimMetaInput,
  SyncAnimMetaResult,
  TextureBindResult,
  TextureHistoryResult,
  TextureInspectResult,
  TextureSaveResult,
  VanillaPlayerAssetsResult
} from '../../dto/studio-editor'

export interface StudioEditorModelAnimContract {
  'studio-editor:model-load': {
    request: { readonly tabId: string }
    response: ModelLoadResult
  }
  'studio-editor:model-commit': {
    request: {
      readonly tabId: string
      readonly nextText: string
      readonly selectedPath?: string | null
      readonly label?: string
      readonly notifyRenderer?: boolean
    }
    response: ModelCommitResult
  }
  'studio-editor:model-history': {
    request: {
      readonly tabId: string
      readonly dir: 'undo' | 'redo'
      readonly notifyRenderer?: boolean
    }
    response: ModelCommitResult
  }
  'studio-editor:asset-search-textures': {
    request: {
      readonly projectId: string
      readonly query?: string
      readonly includeBasePacks?: boolean
      readonly limit?: number
      readonly nameHints?: readonly string[]
    }
    response: AssetTextureSearchResult
  }
  'studio-editor:asset-texture-previews': {
    request: {
      readonly projectId: string
      readonly filePaths: readonly string[]
    }
    response: AssetTexturePreviewsResult
  }
  'studio-editor:texture-inspect': {
    request: { readonly tabId: string }
    response: TextureInspectResult
  }
  'studio-editor:texture-commit': {
    request: {
      readonly tabId: string
      readonly bytes?: Uint8Array
      readonly sidecarText?: string
      readonly selectedPath?: string | null
      readonly notifyRenderer?: boolean
    }
    response: TextureHistoryResult
  }
  'studio-editor:texture-history': {
    request: {
      readonly tabId: string
      readonly dir: 'undo' | 'redo'
      readonly notifyRenderer?: boolean
    }
    response: TextureHistoryResult
  }
  'studio-editor:texture-save-png': {
    request: {
      readonly tabId: string
      readonly pngBytes?: Uint8Array
      readonly sidecarText?: string
    }
    response: TextureSaveResult
  }
  'studio-editor:texture-bind-to-tab': {
    request: {
      readonly sourceTabId?: string
      readonly targetTabId: string
      readonly textureRef: string
      readonly targetNodePath?: string
      readonly targetFace?: string
    }
    response: TextureBindResult
  }
  'studio-editor:vanilla-player-assets': {
    request: { readonly projectId: string }
    response: VanillaPlayerAssetsResult
  }
  'studio-editor:read-project-text': {
    request: { readonly projectId: string; readonly filePath: string }
    response: ProjectTextReadResult
  }
  'studio-editor:combat-frames-export': {
    request: CombatFramesExportInput
    response: CombatFramesExportResult
  }
  'studio-editor:read-project-audio': {
    request: { readonly projectId: string; readonly filePath: string }
    response: ProjectAudioReadResult
  }
  'studio-editor:list-project-audio': {
    request: { readonly projectId: string }
    response: ProjectAudioListResult
  }
  'studio-editor:import-project-audio': {
    request: {
      readonly projectId: string
      readonly windowId?: string
      readonly targetSubDir?: string
      readonly soundEventName?: string
    }
    response: ProjectAudioImportResult
  }
  'studio-editor:list-preview-rig-candidates': {
    request: { readonly projectId: string }
    response: readonly PreviewRigCandidateSummary[]
  }
  'studio-editor:load-preview-rig': {
    request: { readonly projectId: string; readonly filePath: string }
    response: PreviewRigLoadResult
  }
  'studio-editor:pick-external-preview-model': {
    request: { readonly windowId: string }
    response: ExternalPreviewModelResult
  }
  'studio-editor:create-animation-file': {
    request: AnimationFileCreateInput
    response: AnimationFileCreateResult
  }
  'studio-editor:save-animation-file': {
    request: AnimationFileSaveInput
    response: AnimationFileSaveResult
  }
  'studio-editor:sync-mounted-anim': {
    request: MountedAnimSyncInput
    response: { readonly dirty: boolean }
  }
  'studio-editor:rig-meta-load': {
    request: RigMetaLoadInput
    response: RigMetaLoadResult
  }
  'studio-editor:rig-meta-save': {
    request: RigMetaSaveInput
    response: RigMetaSaveResult
  }
  'studio-editor:export-bend-geo': {
    request: BendGeoExportInput
    response: BendGeoExportResult
  }
  'studio-editor:anim-draft-preview': {
    request: { readonly tabId: string }
    response: ModelAnimDraftComparison
  }
  'studio-editor:anim-draft-apply': {
    request: ModelAnimDraftApplyInput
    response: ModelAnimDraftApplyResult
  }
  'studio-editor:anim-draft-discard': {
    request: { readonly tabId: string; readonly notifyRenderer?: boolean }
    response: ModelAnimDraftDiscardResult
  }
  'studio-editor:anim-validate-save': {
    request: AnimValidateSaveInput
    response: AnimValidateSaveResult
  }
  'studio-editor:sync-anim-meta': {
    request: SyncAnimMetaInput
    response: SyncAnimMetaResult
  }
  'studio-editor:renderer-rpc-reply': {
    request: EditorRendererRpcReply
    response: { readonly accepted: boolean }
  }
  'studio-editor:anim-sessions': {
    request: AnimSessionsInput
    response: AnimSessionsResult
  }
  'studio-editor:anim-open': {
    request: AnimOpenInput
    response: AnimOpenResult
  }
  'studio-editor:anim-inspect': {
    request: AnimInspectInput
    response: AnimInspectResult
  }
  'studio-editor:anim-render-sheet': {
    request: AnimRenderSheetInput
    response: AnimRenderSheetResult
  }
  'studio-editor:anim-pose-ik': {
    request: AnimPoseIkInput
    response: AnimPoseIkResult
  }
  'studio-editor:anim-simulate-physics': {
    request: AnimSimulatePhysicsInput
    response: AnimSimulatePhysicsResult
  }
  'studio-editor:anim-edit-timeline': {
    request: AnimEditTimelineInput
    response: AnimEditTimelineResult
  }
  'studio-editor:anim-rig-config': {
    request: AnimRigConfigInput
    response: AnimRigConfigResult
  }
}

export const STUDIO_EDITOR_MODEL_ANIM_CHANNELS = [
  'studio-editor:model-load',
  'studio-editor:model-commit',
  'studio-editor:model-history',
  'studio-editor:asset-search-textures',
  'studio-editor:asset-texture-previews',
  'studio-editor:texture-inspect',
  'studio-editor:texture-commit',
  'studio-editor:texture-history',
  'studio-editor:texture-save-png',
  'studio-editor:texture-bind-to-tab',
  'studio-editor:vanilla-player-assets',
  'studio-editor:read-project-text',
  'studio-editor:combat-frames-export',
  'studio-editor:read-project-audio',
  'studio-editor:list-project-audio',
  'studio-editor:import-project-audio',
  'studio-editor:list-preview-rig-candidates',
  'studio-editor:load-preview-rig',
  'studio-editor:pick-external-preview-model',
  'studio-editor:create-animation-file',
  'studio-editor:save-animation-file',
  'studio-editor:sync-mounted-anim',
  'studio-editor:rig-meta-load',
  'studio-editor:rig-meta-save',
  'studio-editor:export-bend-geo',
  'studio-editor:anim-draft-preview',
  'studio-editor:anim-draft-apply',
  'studio-editor:anim-draft-discard',
  'studio-editor:anim-validate-save',
  'studio-editor:sync-anim-meta',
  'studio-editor:renderer-rpc-reply',
  'studio-editor:anim-sessions',
  'studio-editor:anim-open',
  'studio-editor:anim-inspect',
  'studio-editor:anim-render-sheet',
  'studio-editor:anim-pose-ik',
  'studio-editor:anim-simulate-physics',
  'studio-editor:anim-edit-timeline',
  'studio-editor:anim-rig-config'
] as const satisfies readonly (keyof StudioEditorModelAnimContract)[]

export interface StudioEditorModelAnimEvents {
  'studio-editor:renderer-rpc-request': EditorRendererRpcRequest
}

export const STUDIO_EDITOR_MODEL_ANIM_EVENT_CHANNELS = [
  'studio-editor:renderer-rpc-request'
] as const satisfies readonly (keyof StudioEditorModelAnimEvents)[]
