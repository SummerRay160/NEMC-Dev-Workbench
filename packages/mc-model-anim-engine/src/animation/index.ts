/** 动画求值内核、曲线钳位、欧拉角滤波、多层混合、编辑算子与控制器运行时出口。 */
export {
  clampBezierSegmentHandles,
  evaluateClampedBezier,
  evaluateClampedBezierVec3,
  solveBezierHandlesFromPoint
} from './curves/clamped-bezier'
export type { ClampedBezierOptions, SolvedBezierHandles } from './curves/clamped-bezier'
export { unwrapEulerPair, unwrapEulerTrack } from './curves/euler-filter'
export type { EulerFilterOptions } from './curves/euler-filter'
export { compileAnimationClip, evaluateClipPose } from './blend/evaluator'
export { applyLegacySixBoneCompensation } from './blend/legacy-hierarchy'
export type {
  CompiledAnimationClip,
  CompiledBoneTrack,
  EvaluatedBonePose,
  PoseEvaluateOptions
} from './blend/evaluator'
export { stackAnimations } from './blend/blender'
export type { AnimationBlendLayer, StackAnimationsOptions } from './blend/blender'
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
} from './controller/controller-runtime'
export type {
  ControllerRuntimeState,
  ControllerStepContext,
  ControllerStepResult,
  ControllerTransitionLogEntry
} from './controller/controller-runtime'
export {
  autoMatchControllerShortNames,
  diagnoseClipBoneMatch,
  extractControllerAnimRefs
} from './bone-match'
export { diagnoseClipExportCompatibility } from './export-compat'
export type { BoneMatchDiagnosticResult, MissedBoneTrackDiagnostic } from './bone-match'
