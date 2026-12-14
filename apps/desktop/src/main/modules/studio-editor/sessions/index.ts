/** studio-editor 会话子模块出口：会话注册表、状态渲染、草稿提案、源控件编辑、模型动作与协同操作。 */
export {
  batchMutateSessionOp,
  createCheckpointOp,
  listCheckpointsOp,
  listSessionsOp,
  mutateSessionOp,
  reloadSessionOp,
  restoreCheckpointOp,
  saveHostSessionOp,
  screenshotSessionOp,
  stepHistoryOp
} from './sessions.agent-ops'
export { applyDraftOp, discardDraftOp, draftPreviewOp, emitSceneChanged } from './sessions.draft'
export { importProjectAudioOp, listProjectAudioOp, readProjectAudioOp } from './sessions.audio'
export { combatFramesExportOp } from './sessions.combat-export'
export { modelCommitOp, modelHistoryOp, modelLoadOp } from './sessions.model-anim'
export {
  animDraftApplyOp,
  animDraftDiscardOp,
  animDraftPreviewOp,
  writeAnimEditResult
} from './sessions.model-anim-draft'
export { animInspectOp, buildModelAnimSceneView } from './sessions.model-anim-inspect'
export { animRenderSheetOp, resolveModelAnimContext } from './sessions.model-anim-ops'
export { animSimulatePhysicsOp } from './sessions.model-anim-physics'
export { solvePoseIkAndCommit } from './sessions.model-anim-pose'
export { animRigConfigOp } from './sessions.model-anim-rig'
export { animValidateSaveOp } from './sessions.model-anim-save'
export { animOpenOp, animSessionsOp } from './sessions.model-anim-sessions'
export { executeTimelineBatch } from './sessions.model-anim-timeline'
export {
  restoreModelAnimCheckpointExtra,
  stepModelAnimHistoryExtra,
  syncAnimMetaOp
} from './sessions.model-anim-virtual'
export { createEditorRendererRpc } from './sessions.renderer-rpc'
export { exportBendGeoOp, loadRigMetaOp, saveRigMetaOp } from './sessions.rig-meta'
export {
  createAnimationFileOp,
  listPreviewRigCandidatesOp,
  loadPreviewRigOp,
  pickExternalPreviewModelOp,
  saveAnimationFileOp,
  syncMountedAnimOp
} from './sessions.preview-rig'
export { computeVisualBounds, previewNodeOp } from './sessions.node-preview'
export {
  createSessionRegistry,
  isSessionDirty,
  normalizePathKey,
  type EditorSession
} from './sessions.registry'
export {
  inspectSourceNodeOp,
  mutateSourceFileOp,
  saveDetachedDirtySources,
  saveSourceFileOp
} from './sessions.source'
export {
  ensureProjectWatch,
  openSessionForFile,
  readProjectTextOp,
  vanillaPlayerAssetsOp
} from './sessions.open'
export {
  broadcastAllWindows,
  buildWindowState,
  cleanupOrphanSessions,
  collectDirtyDocs,
  getCachedDevPackPath,
  getCachedProjectAssets,
  renderSessionView,
  type EditorRuntimeContext,
  type RenderQuery
} from './sessions.state'
export {
  assetSearchTexturesOp,
  assetTexturePreviewsOp,
  textureBindToTabOp
} from './sessions.texture-bind'
export {
  textureCommitOp,
  textureHistoryOp,
  textureInspectOp,
  textureSavePngOp
} from './sessions.texture-ops'
