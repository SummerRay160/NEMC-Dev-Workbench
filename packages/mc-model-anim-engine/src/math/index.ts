/** 引擎数学模块出口：向量矩阵、四元数欧拉角、曲线插值、Box/Per-Face UV 与枢轴补偿。 */
export {
  mat4Identity,
  mat4Invert,
  mat4Multiply,
  mat4TransformDirection,
  mat4TransformPoint,
  vec3Add,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub
} from './vec-mat'
export {
  DEG_TO_RAD,
  RAD_TO_DEG,
  degToRad,
  eulerFromQuat,
  mat4FromQuat,
  mat4FromTranslationRotationScale,
  quatFromEuler,
  quatIdentity,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  quatSlerp,
  radToDeg
} from './quat-euler'
export {
  evaluateBezierSegment,
  evaluateBezierVec3,
  interpolateCatmullRom,
  interpolateCatmullRomVec3,
  interpolateLinear,
  interpolateLinearVec3,
  interpolateStep,
  resolveCatmullNeighbors,
  solveBezierParameter
} from './curves'
export type { BezierSegment } from './curves'
export {
  computeBoxFacePixelRects,
  computeBoxFaceUvs,
  insetAndNormalizeRect,
  rotateFaceUvCorners
} from './uv'
export type { BoxUvOptions } from './uv'
export { transferCubeOrigin } from './pivot'
export type { CubePivotTarget, TransferredCubeGeometry } from './pivot'
export {
  compileFkHierarchy,
  createFkBufferWorkspace,
  createFkLocalPoseBuffers,
  solveSceneFkIntoBuffers,
  solveSceneForwardKinematics
} from './scene-fk'
export type {
  FkBonePoseInput,
  FkBoneTransform,
  FkBufferWorkspace,
  FkCompiledHierarchy,
  FkLocalPoseBuffers,
  SolveSceneFkOptions
} from './scene-fk'
