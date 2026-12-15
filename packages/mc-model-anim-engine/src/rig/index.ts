/** 绑定骨架、Auto-Rig、元数据校验归一化、单段弯折扩展与战斗动作帧窗口导出模块出口。 */
export { inferRigPhysicsMeta } from './auto-rig'
export {
  buildBendGeoDocument,
  canExpandSingleSegmentBendRig,
  expandSingleSegmentBendRig
} from './bend/bend-rig'
export { canSplitTorso, computeAdaptiveSeamOverlap } from './bend/torso-split'
export {
  bakeStancePoseToClip,
  composePoseWithStance,
  computeStancePoseFromDepth,
  stanceConfigToBasePoseMap,
  subtractStanceFromBoneDelta
} from './stance-pose'
export { buildCombatFrameExport, validateCombatFrames } from './combat-export'
export type {
  CombatExportTarget,
  CombatFrameValidationIssue,
  JavaArpgCombatExportPayload,
  JavaArpgCombatFrameEntry,
  ModSdkCombatExportPayload,
  ModSdkCombatFrameRow
} from './combat-export'
export { buildProceduralPlayerRigDocument, hasRenderableSceneNodes } from './player-rig'
export { diagnosePoseKinematics } from './kinematics-diagnostics'
export type {
  PoseComDiagnostics,
  PoseJointLimitViolation,
  PoseKinematicsDiagnosticInput,
  PoseKinematicsDiagnostics
} from './kinematics-diagnostics'
export {
  normalizeRigMeta,
  validateRigPhysicsMeta,
  validateRigSidecarDocument
} from './meta/rig-meta'
export { validatePoseLibraryEntries } from './meta/rig-pose-validate'
export type { RigMetaValidationResult } from './meta/rig-meta'
