/** 与渲染引擎无关的纯 TypeScript 几何数据与 DQS 体素蒙皮构建模块出口。 */
export { buildCubeGeometryData } from './cube-geometry'
export type { CubeFaceGroup, CubeGeometryData, CubeGeometryOptions } from './cube-geometry'
export { buildTextureMeshGeometryData } from './texture-mesh-geometry'
export type { TextureMeshGeometryData, TextureMeshGeometryOptions } from './texture-mesh-geometry'
export { buildMeshSkinningData } from './mesh-skinning'
export type { MeshFaceGroup, MeshGeometryData } from './mesh-skinning'
export {
  blendFourSlotDualQuats,
  buildRelativeBoneDualQuats,
  dualQuatFromQuatTranslation,
  dualQuatIdentity,
  evaluateDqsSkinningCpu,
  mat4ToDualQuat,
  sortAndNormalizeVertexSkinWeights
} from './dqs-skinning'
export type {
  DqsCpuEvalResult,
  DqsCpuOutputTarget,
  DqsRigBindingSpec,
  DqsSkinningInput,
  DqsSkinPlan,
  DqsVertexWeightSample,
  DualQuat,
  SkinnedVoxelMeshData
} from './dqs-skinning'
export { buildSubdividedSkinnedBoxData } from './skinned-voxel-geometry'
export type { SkinnedCubeInput, SkinnedVoxelBuildOptions } from './skinned-voxel-geometry'
export {
  buildSubdividedLimbMesh,
  buildSubdividedTorsoMesh,
  computeBernsteinTorsoWeights,
  computeThreeBoneTorsoWeights,
  computeTwoBoneLimbWeights,
  computeTwoBoneTorsoWeights,
  createHandheldAttachmentPlan,
  createLimbSkinPlan,
  createTorsoSkinPlan,
  resolveHumanoidDqsLimbSpecs,
  smoothstep01
} from './dqs-limb-and-torso'
export type {
  HandheldAttachmentPlanOptions,
  HumanoidLimbDqsSpec,
  LimbSkinPlanOptions,
  TorsoSkinPlanOptions,
  TorsoWeightCurve
} from './dqs-limb-and-torso'
