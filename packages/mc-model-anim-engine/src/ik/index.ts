/** 逆向运动学模块出口：Swing-Twist 关节限位、解析双骨 IK、单骨 Aim-IK 与零分配 FBIK 求解器。 */
export {
  clampEulerWithLimit,
  clampQuatBufferSwingTwist,
  clampRotationSwingTwist,
  decomposeSwingTwist
} from './joint-limits'
export type { BufferJointLimitSpec, ClampSwingTwistOptions } from './joint-limits'
export { solveSingleBoneAimIk, solveTwoBoneIk } from './two-bone-ik'
export type {
  SingleBoneAimIkInput,
  SingleBoneAimIkResult,
  TwoBoneIkInput,
  TwoBoneIkResult
} from './two-bone-ik'
export { createFbikRigContext, createFbikWorkspace, solveFullBodyIk } from './fbik-solver'
export type {
  CreateFbikRigContextOptions,
  FbikChestPullConstraint,
  FbikEffector,
  FbikLookAtConstraint,
  FbikPelvisRotateConstraint,
  FbikRigContext,
  FbikSolveOptions,
  FbikSolveResult,
  FbikTorsoAimConstraint,
  FbikWorkspace
} from './fbik-types'
