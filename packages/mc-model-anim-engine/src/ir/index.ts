/** 版本中立场景 IR 模块出口。 */
export { CUBE_FACE_DIRS, DISPLAY_SLOT_IDS } from './types'
export type {
  CubeFaceDir,
  DisplaySlotId,
  DisplayTransform,
  EulerOrder,
  ForwardDirection,
  JavaItemOverride,
  Mat4Tuple,
  ModelFormatId,
  PbrTextureSet,
  RenderSidesMode,
  SceneDiagnostic,
  TextureLayerRole,
  TextureRenderMode,
  TextureResource,
  TextureWrapMode,
  Vec2,
  Vec3,
  Vec4
} from './types'
export { createEmptyCubeFaces } from './nodes'
export type {
  ArmatureBoneNode,
  ArmatureNode,
  BoneGroupNode,
  BoneWeight,
  BoundingBoxNode,
  CubeFaceUv,
  CubeNode,
  LocatorNode,
  MeshFace,
  MeshNode,
  NullObjectNode,
  SceneNode,
  SceneNodeBase,
  SceneNodeId,
  SceneNodeKind,
  TextureMeshNode,
  UvRotationAngle
} from './nodes'
export type {
  AnimationClip,
  AnimationController,
  AnimationLoopMode,
  BoneChannel,
  BoneTrack,
  ControllerAnimationRef,
  ControllerState,
  ControllerTransition,
  EffectChannel,
  EffectKeyframe,
  EffectTrack,
  InterpolationMode,
  Keyframe,
  KeyframeDataPoint,
  MolangScalar,
  MolangVec3
} from './animation'
export type {
  CombatFrameKind,
  DeformationMode,
  RigBoneRole,
  RigCombatFrame,
  RigIkChain,
  RigJointLimit,
  RigMassOverride,
  RigPhysicsMeta,
  RigSidecarDocument,
  RigSkeletonKind,
  SingleSegmentBendConfig,
  StanceBasePoseConfig,
  StancePoseBoneOffset,
  TorsoSplitMode
} from './rig'
export { createEmptySceneDocument, createSceneSnapshot, diffSceneDocuments } from './snapshot'
export { findBoneNode, lookupCaseInsensitive } from './node-lookup'
export type {
  RawSceneSource,
  SceneDiff,
  SceneDocument,
  SceneSnapshot,
  VirtualTorsoExpansionMeta
} from './snapshot'
