/** studio-editor 服务接口定义：多窗口合页分页、JSON UI 与模型/动作/纹理编辑器用例。 */
import type { Result } from '@workbench/shared'
import type {
  AnimEditTimelineInput,
  AnimEditTimelineResult,
  AnimationFileCreateInput,
  AnimationFileCreateResult,
  AnimationFileSaveInput,
  AnimationFileSaveResult,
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
  EditorCheckpointSummary,
  EditorCloseDecision,
  EditorDesignAssetsResult,
  EditorDesignMockup,
  EditorDesignMockupSummary,
  EditorDraftPreviewResult,
  EditorRendererRpcReply,
  EditorSessionOverview,
  EditorWindowState,
  ExternalPreviewModelResult,
  InspectedSourceNode,
  JsonUiBatchResult,
  JsonUiMutationInput,
  JsonUiNodePreviewView,
  JsonUiSceneView,
  JsonUiScreenshotResult,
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
  StudioFontBundle,
  StudioGlyphSheetAsset,
  StudioTextureAsset,
  SyncAnimMetaInput,
  SyncAnimMetaResult,
  TextureBindResult,
  TextureHistoryResult,
  TextureInspectResult,
  TextureSaveResult,
  VanillaPlayerAssetsResult
} from '../../../shared/dto/studio-editor'
import type { UiStarterTemplate } from './assets'
import type { MockupUpsertInput } from './mockup'
import type { RenderQuery } from './sessions'

export interface StudioEditorModelAnimAgentOps {
  animDraftPreview(tabId: string): Promise<Result<ModelAnimDraftComparison>>
  animDraftApply(input: ModelAnimDraftApplyInput): Promise<Result<ModelAnimDraftApplyResult>>
  animDraftDiscard(input: {
    readonly tabId: string
    readonly notifyRenderer?: boolean
  }): Promise<Result<ModelAnimDraftDiscardResult>>
  animValidateSave(input: AnimValidateSaveInput): Promise<Result<AnimValidateSaveResult>>
  syncAnimMeta(input: SyncAnimMetaInput): Promise<Result<SyncAnimMetaResult>>
  replyRendererRpc(reply: EditorRendererRpcReply): Result<{ readonly accepted: boolean }>
  animSessions(input: AnimSessionsInput): Promise<Result<AnimSessionsResult>>
  animOpen(input: AnimOpenInput): Promise<Result<AnimOpenResult>>
  animInspect(input: AnimInspectInput): Promise<Result<AnimInspectResult>>
  animRenderSheet(input: AnimRenderSheetInput): Promise<Result<AnimRenderSheetResult>>
  animPoseIk(input: AnimPoseIkInput): Promise<Result<AnimPoseIkResult>>
  animSimulatePhysics(input: AnimSimulatePhysicsInput): Promise<Result<AnimSimulatePhysicsResult>>
  animEditTimeline(input: AnimEditTimelineInput): Promise<Result<AnimEditTimelineResult>>
  animRigConfig(input: AnimRigConfigInput): Promise<Result<AnimRigConfigResult>>
}

export interface StudioEditorService {
  openProject(input: {
    readonly projectId: string
    readonly filePath?: string
  }): Promise<Result<{ readonly windowId: string; readonly tabId: string | null }>>
  windowState(windowId: string): Promise<Result<EditorWindowState>>
  openFile(input: {
    readonly windowId: string
    readonly projectId: string
    readonly filePath: string
    readonly initialSelectedPath?: string
  }): Promise<Result<{ readonly windowId: string; readonly tabId: string }>>
  createUiFile(input: {
    readonly windowId: string
    readonly projectId: string
    readonly packRoot: string
    readonly fileName: string
    readonly namespace: string
    readonly template?: UiStarterTemplate
  }): Promise<Result<{ readonly windowId: string; readonly tabId: string }>>
  createProjectFile(input: {
    readonly projectId: string
    readonly kind: 'json_config' | 'python_script'
    readonly fileName: string
  }): Promise<Result<{ readonly filePath: string; readonly relativePath: string }>>
  activateTab(windowId: string, tabId: string | null): Promise<Result<EditorWindowState>>
  closeTab(input: {
    readonly windowId: string
    readonly tabId: string
    readonly force?: boolean
  }): Promise<Result<EditorWindowState>>
  detachTab(
    windowId: string,
    tabId: string
  ): Promise<Result<{ readonly newWindowId: string; readonly tabId: string }>>
  mergeTab(input: {
    readonly fromWindowId: string
    readonly toWindowId: string
    readonly tabId: string
  }): Promise<Result<EditorWindowState>>
  renderJsonUi(query: RenderQuery): Promise<Result<JsonUiSceneView>>
  previewJsonUiNode(
    query: RenderQuery & { readonly nodePath: string }
  ): Promise<Result<JsonUiNodePreviewView>>
  mutateJsonUi(
    input: RenderQuery & {
      readonly mutation: JsonUiMutationInput
      readonly targetFile?: string
      readonly notifyRenderer?: boolean
    }
  ): Promise<Result<JsonUiSceneView>>
  batchMutateJsonUi(
    input: RenderQuery & {
      readonly mutations: readonly JsonUiMutationInput[]
      readonly notifyRenderer?: boolean
    }
  ): Promise<Result<JsonUiBatchResult>>
  screenshotJsonUi(query: RenderQuery): Promise<Result<JsonUiScreenshotResult>>
  draftPreview(query: RenderQuery): Promise<Result<EditorDraftPreviewResult>>
  draftApply(
    input: RenderQuery & { readonly notifyRenderer?: boolean }
  ): Promise<Result<JsonUiSceneView>>
  draftDiscard(input: {
    readonly tabId: string
    readonly notifyRenderer?: boolean
  }): Promise<Result<{ readonly tabId: string; readonly discarded: boolean }>>
  mockupUpsert(input: MockupUpsertInput): Promise<Result<EditorDesignMockup>>
  mockupList(tabId: string): Promise<Result<readonly EditorDesignMockupSummary[]>>
  mockupGet(input: {
    readonly tabId: string
    readonly mockupId: string
  }): Promise<Result<EditorDesignMockup>>
  mockupDelete(input: {
    readonly tabId: string
    readonly mockupId: string
  }): Promise<Result<{ readonly tabId: string; readonly deleted: boolean }>>
  designAssets(input: {
    readonly tabId: string
    readonly query?: string
    readonly kind?: 'all' | 'textures' | 'controls'
    readonly limit?: number
  }): Promise<Result<EditorDesignAssetsResult>>
  listSessions(): EditorSessionOverview
  createCheckpoint(input: {
    readonly tabId: string
    readonly label?: string
  }): Promise<Result<EditorCheckpointSummary>>
  listCheckpoints(tabId: string): Promise<Result<readonly EditorCheckpointSummary[]>>
  restoreCheckpoint(
    input: RenderQuery & { readonly checkpointId: string; readonly notifyRenderer?: boolean }
  ): Promise<Result<JsonUiSceneView>>
  inspectSourceNode(input: {
    readonly projectId: string
    readonly filePath: string
    readonly nodePath: string
  }): Promise<Result<InspectedSourceNode>>
  saveSourceFile(input: {
    readonly projectId: string
    readonly filePath: string
  }): Promise<Result<{ readonly filePath: string; readonly dirty: boolean }>>
  undo(query: RenderQuery & { readonly notifyRenderer?: boolean }): Promise<Result<JsonUiSceneView>>
  redo(query: RenderQuery & { readonly notifyRenderer?: boolean }): Promise<Result<JsonUiSceneView>>
  saveSession(tabId: string): Promise<Result<{ readonly tabId: string; readonly dirty: boolean }>>
  reloadSession(query: RenderQuery): Promise<Result<JsonUiSceneView>>
  projectFonts(input: {
    readonly projectId: string
    readonly names?: readonly string[]
  }): Promise<Result<StudioFontBundle>>
  glyphSheets(input: {
    readonly projectId: string
    readonly pages: readonly string[]
  }): Promise<Result<readonly StudioGlyphSheetAsset[]>>
  projectTextures(input: {
    readonly projectId: string
    readonly textures: readonly string[]
  }): Promise<Result<readonly StudioTextureAsset[]>>
  revealFile(input: {
    readonly projectId: string
    readonly filePath: string
  }): Promise<Result<null>>
  openExternal(input: {
    readonly projectId: string
    readonly filePath: string
  }): Promise<Result<null>>
  openInBlockbench(input: {
    readonly projectId: string
    readonly filePath: string
  }): Promise<Result<null>>
  confirmCloseWindow(input: {
    readonly windowId: string
    readonly action: EditorCloseDecision
  }): Promise<Result<null>>
  modelLoad(tabId: string): Promise<Result<ModelLoadResult>>
  modelCommit(input: {
    readonly tabId: string
    readonly nextText: string
    readonly selectedPath?: string | null
    readonly label?: string
    readonly notifyRenderer?: boolean
  }): Promise<Result<ModelCommitResult>>
  modelHistory(input: {
    readonly tabId: string
    readonly dir: 'undo' | 'redo'
    readonly notifyRenderer?: boolean
  }): Promise<Result<ModelCommitResult>>
  assetSearchTextures(input: {
    readonly projectId: string
    readonly query?: string
    readonly includeBasePacks?: boolean
    readonly limit?: number
    readonly nameHints?: readonly string[]
  }): Promise<Result<AssetTextureSearchResult>>
  assetTexturePreviews(input: {
    readonly projectId: string
    readonly filePaths: readonly string[]
  }): Promise<Result<AssetTexturePreviewsResult>>
  textureInspect(tabId: string): Promise<Result<TextureInspectResult>>
  textureCommit(input: {
    readonly tabId: string
    readonly bytes?: Uint8Array
    readonly sidecarText?: string
    readonly selectedPath?: string | null
    readonly notifyRenderer?: boolean
  }): Promise<Result<TextureHistoryResult>>
  textureHistory(input: {
    readonly tabId: string
    readonly dir: 'undo' | 'redo'
    readonly notifyRenderer?: boolean
  }): Promise<Result<TextureHistoryResult>>
  textureSavePng(input: {
    readonly tabId: string
    readonly pngBytes?: Uint8Array
    readonly sidecarText?: string
  }): Promise<Result<TextureSaveResult>>
  textureBindToTab(input: {
    readonly sourceTabId?: string
    readonly targetTabId: string
    readonly textureRef: string
    readonly targetNodePath?: string
    readonly targetFace?: string
  }): Promise<Result<TextureBindResult>>
  vanillaPlayerAssets(projectId: string): Promise<Result<VanillaPlayerAssetsResult>>
  readProjectText(input: {
    readonly projectId: string
    readonly filePath: string
  }): Promise<Result<ProjectTextReadResult>>
  combatFramesExport(input: CombatFramesExportInput): Promise<Result<CombatFramesExportResult>>
  readProjectAudio(input: {
    readonly projectId: string
    readonly filePath: string
  }): Promise<Result<ProjectAudioReadResult>>
  listProjectAudio(projectId: string): Promise<Result<ProjectAudioListResult>>
  importProjectAudio(input: {
    readonly projectId: string
    readonly windowId?: string
    readonly targetSubDir?: string
    readonly soundEventName?: string
  }): Promise<Result<ProjectAudioImportResult>>
  listPreviewRigCandidates(
    projectId: string
  ): Promise<Result<readonly PreviewRigCandidateSummary[]>>
  loadPreviewRig(input: {
    readonly projectId: string
    readonly filePath: string
  }): Promise<Result<PreviewRigLoadResult>>
  pickExternalPreviewModel(windowId: string): Promise<Result<ExternalPreviewModelResult>>
  createAnimationFile(input: AnimationFileCreateInput): Promise<Result<AnimationFileCreateResult>>
  saveAnimationFile(input: AnimationFileSaveInput): Promise<Result<AnimationFileSaveResult>>
  syncMountedAnim(input: MountedAnimSyncInput): Promise<Result<{ readonly dirty: boolean }>>
  rigMetaLoad(input: RigMetaLoadInput): Promise<Result<RigMetaLoadResult>>
  rigMetaSave(input: RigMetaSaveInput): Promise<Result<RigMetaSaveResult>>
  exportBendGeo(input: BendGeoExportInput): Promise<Result<BendGeoExportResult>>
  readonly modelAnimAgentOps?: StudioEditorModelAnimAgentOps
  readonly animDraftPreview?: StudioEditorModelAnimAgentOps['animDraftPreview']
  readonly animDraftApply?: StudioEditorModelAnimAgentOps['animDraftApply']
  readonly animDraftDiscard?: StudioEditorModelAnimAgentOps['animDraftDiscard']
  readonly animValidateSave?: StudioEditorModelAnimAgentOps['animValidateSave']
  readonly syncAnimMeta?: StudioEditorModelAnimAgentOps['syncAnimMeta']
  readonly replyRendererRpc?: StudioEditorModelAnimAgentOps['replyRendererRpc']
  sendToWindow(windowId: string, channel: string, payload: unknown): boolean
  dispose(): void
}
