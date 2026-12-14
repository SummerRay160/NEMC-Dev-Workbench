/** 纯 TypeScript 物理接口、弹道逆向瞄准、空间切换与次级弹簧模块出口。 */
export {
  DEFAULT_EARTH_GRAVITY_PX_S2,
  DEFAULT_MC_GRAVITY_PX_S2,
  DEFAULT_PX_PER_METER
} from './ports'
export type {
  PhysicsCompoundBox,
  PhysicsObbBodySpec,
  PhysicsSimulationRequest,
  PhysicsStepSample,
  PhysicsWorldConfig,
  PhysicsWorldPort
} from './ports'
export { solveParabolicArcFromApex, solveParabolicArcFromTarget } from './ballistics'
export type {
  ParabolicArcApexOptions,
  ParabolicArcSolution,
  ParabolicArcTargetOptions
} from './ballistics'
export { bakeBoneTransformSpaceRange, switchBoneTransformSpace } from './space-switch'
export type {
  BakeSpaceRangeOptions,
  BoneTransformSpace,
  SpaceSwitchOptions,
  SpaceSwitchResult
} from './space-switch'
export { simulateSecondarySpringChain } from './secondary-spring'
export { bakeSecondaryChainToClip } from './secondary-spring-bake'
export type {
  SecondarySpringBoneSample,
  SecondarySpringFrameSample,
  SecondarySpringSimOptions,
  SecondarySpringSimResult
} from './secondary-spring'
export { convertWorldSamplesToLocalDelta } from './world-local-convert'
export type {
  LocalPhysicsDeltaSample,
  WorldPhysicsSample,
  WorldToLocalConvertOptions
} from './world-local-convert'
