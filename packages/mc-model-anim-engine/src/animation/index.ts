/** 动画求值内核、曲线钳位、欧拉角滤波、多层混合、编辑算子与控制器运行时出口。 */
export {
  clampBezierSegmentHandles,
  evaluateClampedBezier,
  evaluateClampedBezierVec3,
  solveBezierHandlesFromPoint
} from './clamped-bezier'
export type { ClampedBezierOptions, SolvedBezierHandles } from './clamped-bezier'
export { unwrapEulerPair, unwrapEulerTrack } from './euler-filter'
export type { EulerFilterOptions } from './euler-filter'
export { compileAnimationClip, evaluateClipPose } from './evaluator'
export { applyLegacySixBoneCompensation } from './legacy-hierarchy'
export type {
  CompiledAnimationClip,
  CompiledBoneTrack,
  EvaluatedBonePose,
  PoseEvaluateOptions
} from './evaluator'
export { stackAnimations } from './blender'
export type { AnimationBlendLayer, StackAnimationsOptions } from './blender'
export {
  applyIntervalEdit,
  applyPoseLibraryEntry,
  applyTweenBias,
  bakeAdditiveLayer,
  captureClipPoseSnapshot,
  copyKeyframesSelection,
  DEFAULT_MIRROR_RULES,
  mirrorClipPose,
  pasteKeyframesSelection,
  scaleKeyframesTime,
  shiftKeyframesTime,
  snapTimeToFps
} from './edit-ops'
export type {
  FpsSnapTarget,
  IntervalDecayMode,
  IntervalEditOptions,
  KeyframeClipboardItem,
  MirrorBoneRule,
  PoseBoneTransform,
  PoseLibraryEntry,
  TweenBiasOptions
} from './edit-ops'
export {
  collectControllerAndClipMolangVars,
  createControllerRuntime,
  MAX_TRANSITIONS_PER_TICK,
  stepControllerRuntime
} from './controller-runtime'
export type {
  ControllerRuntimeState,
  ControllerStepContext,
  ControllerStepResult,
  ControllerTransitionLogEntry
} from './controller-runtime'
export {
  autoMatchControllerShortNames,
  diagnoseClipBoneMatch,
  diagnoseClipExportCompatibility,
  extractControllerAnimRefs
} from './bone-match'
export type { BoneMatchDiagnosticResult, MissedBoneTrackDiagnostic } from './bone-match'
