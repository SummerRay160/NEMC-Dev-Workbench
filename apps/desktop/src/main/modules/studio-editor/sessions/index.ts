/** studio-editor 会话子模块出口：会话注册表、状态渲染、草稿提案、源控件编辑、文件打开与渲染器 RPC 桥。 */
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
  stepHistoryOp,
  type ModelAnimHostSaveHooks
} from './sessions.agent'
export { applyDraftOp, discardDraftOp, draftPreviewOp, emitSceneChanged } from './sessions.draft'
export { writeBytesAtomically } from './sessions.extras'
export { computeVisualBounds, previewNodeOp } from './sessions.node-preview'
export {
  ensureProjectWatch,
  openSessionForFile,
  readProjectTextOp,
  vanillaPlayerAssetsOp
} from './sessions.open'
export {
  isVirtualBuiltinPath,
  parseVirtualBuiltinVariant,
  virtualBuiltinPath
} from './sessions.records'
export {
  createAnimationFileOp,
  normalizeBedrockAnimTextForDisk,
  saveAnimationFileOp,
  syncMountedAnimOp
} from './sessions.preview'
export {
  createSessionRegistry,
  isSessionDirty,
  normalizePathKey,
  type EditorSession
} from './sessions.registry'
export { cancelRendererRpcForTab, createEditorRendererRpc } from './sessions.rpc'
export {
  inspectSourceNodeOp,
  mutateSourceFileOp,
  saveDetachedDirtySources,
  saveSourceFileOp
} from './sessions.source'
export {
  broadcastAllWindows,
  buildWindowState,
  cleanupOrphanSessions,
  collectDirtyDocs,
  getCachedDevPackPath,
  getCachedProjectAssets,
  invalidatePackRuntime,
  renderSessionView,
  type EditorRuntimeContext,
  type RenderQuery
} from './sessions.state'
