/** 多视口、摄像机、网格、参考与动画轨迹/洋葱皮/粒子/地面叠加层公开出口。 */
export {
  createIkRigOverlay,
  type IkRigHandleHit,
  type IkRigOverlayConfig,
  type IkRigOverlayController
} from './ik/ik-rig-overlay'
export { buildMcReferenceGrids, findOutOfBoundsCubeIds } from './mc-grids'
export {
  createMotionTrailOverlay,
  type MotionTrailOverlayConfig,
  type MotionTrailOverlayController,
  type TrailHandleHit
} from './motion-trail/motion-trail-overlay'
export {
  MAX_TRAIL_BONES,
  sampleBoneTrailPoints,
  solveTrailKeyframeDrag,
  solveTrailTangentDrag
} from './motion-trail/motion-trail-solve'
export {
  computeMultiViewportLayout,
  hitTestViewportSlot,
  type ViewportSlotRect
} from './multi-viewport'
export {
  createOnionSkinOverlay,
  MAX_ONION_GHOSTS,
  type OnionSkinOverlayConfig,
  type OnionSkinOverlayController
} from './onion-skin-overlay'
export { MAX_POLAR_ANGLE, MIN_POLAR_ANGLE, StudioOrbitControls } from './orbit-controls'
export { createMovingGround } from './moving-ground'
export { createParticlePreviewController } from './particle-preview'
export {
  createPhysicsGhostOverlay,
  type PhysicsGhostOverlayController,
  type PhysicsGhostOverlayInput
} from './physics-ghost-overlay'
export {
  computeOverlayStyle,
  filterImagesForViewport,
  isAllowedReferenceMediaSrc,
  syncReferenceVideoElement
} from './reference-overlay'
