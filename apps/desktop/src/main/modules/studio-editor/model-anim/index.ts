/** 模型与动作运行时子域公开出口。 */
export {
  animRenderSheetOp,
  isAnimFilePath,
  resolveModelAnimContext,
  type ResolvedModelAnimContext
} from './model-anim.context'
export { computeModelAnimDraftDiff } from './model-anim.diff'
export {
  animDraftApplyOp,
  animDraftDiscardOp,
  animDraftPreviewOp,
  writeAnimEditResult
} from './model-anim.draft'
export { modelAnimModuleRoutes } from './model-anim.ipc'
export { modelCommitOp, modelHistoryOp, modelLoadOp } from './model-anim.load'
export {
  listPreviewRigCandidatesOp,
  loadPreviewRigOp,
  pickExternalPreviewModelOp
} from './model-anim.preview-rig'
export {
  animValidateSaveOp,
  buildValidationIssues,
  modelAnimHostSaveHooks
} from './model-anim.save'
export {
  attachExternalPreviewForRpc,
  ensureModelAnimRuntime,
  openVirtualBuiltinSessionOp,
  setSessionActiveClip,
  stripExternalPreviewRawText,
  syncAnimMetaOp
} from './model-anim.virtual'
