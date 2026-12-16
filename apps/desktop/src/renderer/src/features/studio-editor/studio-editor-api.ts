/** 编辑器平台 IPC 调用层：渲染进程只经由这里访问主进程 studio-editor 通道。 */
import type {
  AnimationFileCreateInput,
  AnimationFileSaveInput,
  AnimInspectInput,
  AnimValidateSaveInput,
  BendGeoExportInput,
  CombatFramesExportInput,
  EditorCloseDecision,
  EditorCloseRequestedEvent,
  EditorExternalChangeEvent,
  EditorMockupChangedEvent,
  EditorRendererRpcReply,
  EditorRendererRpcRequest,
  EditorSceneChangedEvent,
  EditorWindowChangedEvent,
  JsonUiMutationInput,
  JsonUiRenderQuery,
  ModelAnimDraftApplyInput,
  MountedAnimSyncInput,
  RigMetaLoadInput,
  RigMetaSaveInput,
  SyncAnimMetaInput
} from '../../../../shared/dto/studio-editor'
import type { TestReloadKind } from '../../../../shared/dto/testing'
import { subscribe } from '../../ipc/client'
import { invoke } from '../../ipc/invoke'

export type RenderParams = Omit<JsonUiRenderQuery, 'target' | 'skipRaster'>

export const studioEditorApi = {
  windowState: (windowId: string) => invoke('studio-editor:window-state', { windowId }),
  openFile: (input: {
    readonly windowId: string
    readonly projectId: string
    readonly filePath: string
    readonly initialSelectedPath?: string
  }) => invoke('studio-editor:open-file', input),
  createUiFile: (input: {
    readonly windowId: string
    readonly projectId: string
    readonly packRoot: string
    readonly fileName: string
    readonly namespace: string
    readonly template?: 'panel' | 'base_screen' | 'dialog'
  }) => invoke('studio-editor:create-ui-file', input),
  createProjectFile: (input: {
    readonly projectId: string
    readonly kind: 'json_config' | 'python_script'
    readonly fileName: string
  }) => invoke('studio-editor:create-project-file', input),
  activateTab: (windowId: string, tabId: string | null) =>
    invoke('studio-editor:tab-activate', { windowId, tabId }),
  closeTab: (windowId: string, tabId: string, force = false) =>
    invoke('studio-editor:tab-close', { windowId, tabId, force }),
  detachTab: (windowId: string, tabId: string) =>
    invoke('studio-editor:tab-detach', { windowId, tabId }),
  mergeTab: (fromWindowId: string, toWindowId: string, tabId: string) =>
    invoke('studio-editor:tab-merge', { fromWindowId, toWindowId, tabId }),
  renderJsonUi: (params: RenderParams) =>
    invoke('studio-editor:jsonui-render', { ...params, skipRaster: true }),
  previewJsonUiNode: (params: RenderParams & { readonly nodePath: string }) =>
    invoke('studio-editor:jsonui-node-preview', params),
  mutateJsonUi: (
    params: RenderParams & {
      readonly mutation: JsonUiMutationInput
      readonly targetFile?: string
    }
  ) => invoke('studio-editor:jsonui-mutate', { ...params, skipRaster: true }),
  inspectSourceNode: (input: {
    readonly projectId: string
    readonly filePath: string
    readonly nodePath: string
  }) => invoke('studio-editor:inspect-source-node', input),
  saveSourceFile: (projectId: string, filePath: string) =>
    invoke('studio-editor:save-source-file', { projectId, filePath }),
  undo: (params: RenderParams) =>
    invoke('studio-editor:history-undo', { ...params, skipRaster: true }),
  redo: (params: RenderParams) =>
    invoke('studio-editor:history-redo', { ...params, skipRaster: true }),
  draftPreview: (params: RenderParams) =>
    invoke('studio-editor:draft-preview', { ...params, skipRaster: true }),
  draftApply: (params: RenderParams) =>
    invoke('studio-editor:draft-apply', { ...params, skipRaster: true, notifyRenderer: true }),
  draftDiscard: (tabId: string) =>
    invoke('studio-editor:draft-discard', { tabId, notifyRenderer: true }),
  mockupList: (tabId: string) => invoke('studio-editor:mockup-list', { tabId }),
  mockupGet: (tabId: string, mockupId: string) =>
    invoke('studio-editor:mockup-get', { tabId, mockupId }),
  mockupDelete: (tabId: string, mockupId: string) =>
    invoke('studio-editor:mockup-delete', { tabId, mockupId }),
  saveSession: (tabId: string) => invoke('studio-editor:session-save', { tabId }),
  reloadSession: (params: RenderParams) =>
    invoke('studio-editor:session-reload', { ...params, skipRaster: true }),
  projectFonts: (projectId: string, names?: readonly string[]) =>
    invoke('studio-editor:project-fonts', names ? { projectId, names } : { projectId }),
  glyphSheets: (projectId: string, pages: readonly string[]) =>
    invoke('studio-editor:glyph-sheets', { projectId, pages }),
  projectTextures: (projectId: string, textures: readonly string[]) =>
    invoke('studio-editor:textures', { projectId, textures }),
  revealFile: (projectId: string, filePath: string) =>
    invoke('studio-editor:reveal-file', { projectId, filePath }),
  openExternal: (projectId: string, filePath: string) =>
    invoke('studio-editor:open-external', { projectId, filePath }),
  openInBlockbench: (projectId: string, filePath: string) =>
    invoke('studio-editor:open-in-blockbench', { projectId, filePath }),
  confirmCloseWindow: (windowId: string, action: EditorCloseDecision) =>
    invoke('studio-editor:window-close-confirm', { windowId, action }),
  /** 模型/动作/纹理编辑器与统一包对象语义 IPC 调用。 */
  modelLoad: (tabId: string) => invoke('studio-editor:model-load', { tabId }),
  modelCommit: (input: {
    readonly tabId: string
    readonly nextText: string
    readonly selectedPath?: string | null
    readonly label?: string
    readonly notifyRenderer?: boolean
  }) => invoke('studio-editor:model-commit', input),
  modelHistory: (tabId: string, dir: 'undo' | 'redo', notifyRenderer?: boolean) =>
    invoke(
      'studio-editor:model-history',
      notifyRenderer === undefined ? { tabId, dir } : { tabId, dir, notifyRenderer }
    ),
  assetSearchTextures: (input: {
    readonly projectId: string
    readonly query?: string
    readonly includeBasePacks?: boolean
    readonly limit?: number
    readonly nameHints?: readonly string[]
  }) => invoke('studio-editor:asset-search-textures', input),
  assetTexturePreviews: (input: {
    readonly projectId: string
    readonly filePaths: readonly string[]
  }) => invoke('studio-editor:asset-texture-previews', input),
  textureInspect: (tabId: string) => invoke('studio-editor:texture-inspect', { tabId }),
  textureCommit: (input: {
    readonly tabId: string
    readonly bytes?: Uint8Array
    readonly sidecarText?: string
    readonly selectedPath?: string | null
    readonly notifyRenderer?: boolean
  }) => invoke('studio-editor:texture-commit', input),
  textureHistory: (tabId: string, dir: 'undo' | 'redo', notifyRenderer?: boolean) =>
    invoke(
      'studio-editor:texture-history',
      notifyRenderer === undefined ? { tabId, dir } : { tabId, dir, notifyRenderer }
    ),
  textureSavePng: (input: {
    readonly tabId: string
    readonly pngBytes?: Uint8Array
    readonly sidecarText?: string
  }) => invoke('studio-editor:texture-save-png', input),
  textureBindToTab: (input: {
    readonly sourceTabId?: string
    readonly targetTabId: string
    readonly textureRef: string
    readonly targetNodePath?: string
    readonly targetFace?: string
  }) => invoke('studio-editor:texture-bind-to-tab', input),
  vanillaPlayerAssets: (projectId: string) =>
    invoke('studio-editor:vanilla-player-assets', { projectId }),
  readProjectText: (projectId: string, filePath: string) =>
    invoke('studio-editor:read-project-text', { projectId, filePath }),
  combatFramesExport: (input: CombatFramesExportInput) =>
    invoke('studio-editor:combat-frames-export', input),
  readProjectAudio: (projectId: string, filePath: string) =>
    invoke('studio-editor:read-project-audio', { projectId, filePath }),
  listProjectAudio: (projectId: string) =>
    invoke('studio-editor:list-project-audio', { projectId }),
  importProjectAudio: (input: {
    readonly projectId: string
    readonly windowId?: string
    readonly targetSubDir?: string
    readonly soundEventName?: string
  }) => invoke('studio-editor:import-project-audio', input),
  listPreviewRigCandidates: (projectId: string) =>
    invoke('studio-editor:list-preview-rig-candidates', { projectId }),
  loadPreviewRig: (projectId: string, filePath: string) =>
    invoke('studio-editor:load-preview-rig', { projectId, filePath }),
  pickExternalPreviewModel: (windowId: string) =>
    invoke('studio-editor:pick-external-preview-model', { windowId }),
  createAnimationFile: (input: AnimationFileCreateInput) =>
    invoke('studio-editor:create-animation-file', input),
  saveAnimationFile: (input: AnimationFileSaveInput) =>
    invoke('studio-editor:save-animation-file', input),
  syncMountedAnim: (input: MountedAnimSyncInput) =>
    invoke('studio-editor:sync-mounted-anim', input),
  loadRigMeta: (input: RigMetaLoadInput) => invoke('studio-editor:rig-meta-load', input),
  saveRigMeta: (input: RigMetaSaveInput) => invoke('studio-editor:rig-meta-save', input),
  exportBendGeo: (input: BendGeoExportInput) => invoke('studio-editor:export-bend-geo', input),
  animDraftPreview: (tabId: string) => invoke('studio-editor:anim-draft-preview', { tabId }),
  animDraftApply: (input: ModelAnimDraftApplyInput) =>
    invoke('studio-editor:anim-draft-apply', input),
  animDraftDiscard: (tabId: string, notifyRenderer = true) =>
    invoke('studio-editor:anim-draft-discard', { tabId, notifyRenderer }),
  animValidateSave: (input: AnimValidateSaveInput) =>
    invoke('studio-editor:anim-validate-save', input),
  animInspect: (input: AnimInspectInput) => invoke('studio-editor:anim-inspect', input),
  syncAnimMeta: (input: SyncAnimMetaInput) => invoke('studio-editor:sync-anim-meta', input),
  replyRendererRpc: (reply: EditorRendererRpcReply) =>
    invoke('studio-editor:renderer-rpc-reply', reply),
  testingOverview: (projectId: string | null) => invoke('testing:overview', { projectId }),
  testingReload: (saveId: string, kind: TestReloadKind) =>
    invoke('testing:reload', { saveId, kind }),
  onWindowChanged: (listener: (event: EditorWindowChangedEvent) => void) =>
    subscribe('studio-editor:window-changed', listener),
  onExternalChange: (listener: (event: EditorExternalChangeEvent) => void) =>
    subscribe('studio-editor:external-change', listener),
  onCloseRequested: (listener: (event: EditorCloseRequestedEvent) => void) =>
    subscribe('studio-editor:close-requested', listener),
  onSceneChanged: (listener: (event: EditorSceneChangedEvent) => void) =>
    subscribe('studio-editor:scene-changed', listener),
  onMockupChanged: (listener: (event: EditorMockupChangedEvent) => void) =>
    subscribe('studio-editor:mockup-changed', listener),
  onRendererRpcRequest: (listener: (event: EditorRendererRpcRequest) => void) =>
    subscribe('studio-editor:renderer-rpc-request', listener)
}
