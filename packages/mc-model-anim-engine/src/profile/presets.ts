/** 8 个预置模型格式能力档案与查询辅助函数。 */
import type { ModelFormatId, SceneNodeKind } from '../ir'
import type { ModelFormatProfile } from './types'

const BASE_BEDROCK_FLAGS: Omit<ModelFormatProfile, 'id' | 'label'> = {
  isJava: false,
  boxUv: true,
  optionalBoxUv: true,
  singleTexture: false,
  singleTextureDefault: false,
  perGroupTexture: false,
  perTextureUvSize: false,
  textureWrapDefault: 'limited',
  perTextureWrapMode: false,
  uvRotation: true,
  boxUvFloatSize: false,
  pbr: true,
  animatedTextures: true,
  textureMcmeta: false,
  textureFolder: false,
  selectTextureForParticles: false,
  renderSides: 'front',
  boneRig: true,
  armatureRig: false,
  rotateCubes: true,
  stretchCubes: false,
  integerSize: false,
  meshes: false,
  splines: false,
  textureMeshes: true,
  billboards: false,
  boundingBoxes: false,
  locators: true,
  nullObjects: true,
  centeredGrid: true,
  blockSize: 16,
  forwardDirection: '-z',
  eulerOrder: 'ZYX',
  rotationLimit: false,
  rotationSnap: false,
  supportsRescale: false,
  cubeBounds: null,
  nodeNameRegex: null,
  parentModelId: false,
  vertexColorAmbientOcclusion: false,
  javaFaceProperties: false,
  javaCubeShadingProperties: false,
  javaCubeShadeDirectionOverride: false,
  cullfaces: false,
  itemOverrides: false,
  modelIdentifier: true,
  legacyEditableFileName: false,
  boneBindingExpression: true,
  animationFiles: true,
  animationGrouping: 'by_file',
  molang: true,
  displayMode: true,
  animationMode: true,
  poseMode: true,
  animationControllers: true,
  animationLoopWrapping: true,
  quaternionInterpolation: false,
  perAnimatorRotationInterpolation: false,
  editMode: true,
  paintMode: true,
  imageEditor: true
}

const BASE_JAVA_FLAGS: Omit<ModelFormatProfile, 'id' | 'label'> = {
  ...BASE_BEDROCK_FLAGS,
  isJava: true,
  boxUv: false,
  optionalBoxUv: false,
  perTextureUvSize: false,
  textureWrapDefault: 'clamp',
  boxUvFloatSize: false,
  pbr: false,
  textureMcmeta: true,
  textureFolder: true,
  selectTextureForParticles: true,
  boneRig: false,
  textureMeshes: false,
  locators: false,
  nullObjects: false,
  centeredGrid: false,
  eulerOrder: 'XYZ',
  rotationLimit: true,
  rotationSnap: true,
  supportsRescale: true,
  cubeBounds: [-16, 32],
  parentModelId: true,
  vertexColorAmbientOcclusion: true,
  javaFaceProperties: true,
  javaCubeShadingProperties: true,
  javaCubeShadeDirectionOverride: true,
  cullfaces: true,
  itemOverrides: true,
  modelIdentifier: false,
  boneBindingExpression: false,
  animationFiles: false,
  animationGrouping: 'disabled',
  molang: false,
  animationMode: false,
  poseMode: false,
  animationControllers: false,
  animationLoopWrapping: false
}

export const FORMAT_PROFILES: Readonly<Record<ModelFormatId, ModelFormatProfile>> = {
  bedrock_entity: {
    ...BASE_BEDROCK_FLAGS,
    id: 'bedrock_entity',
    label: 'Bedrock Entity'
  },
  bedrock_block: {
    ...BASE_BEDROCK_FLAGS,
    id: 'bedrock_block',
    label: 'Bedrock Block',
    boxUv: false,
    optionalBoxUv: true,
    singleTextureDefault: true,
    displayMode: true,
    cubeBounds: [-30, 30],
    boneBindingExpression: false,
    animationControllers: false
  },
  bedrock_old: {
    ...BASE_BEDROCK_FLAGS,
    id: 'bedrock_old',
    label: 'Bedrock Legacy',
    optionalBoxUv: false,
    singleTexture: true,
    singleTextureDefault: true,
    uvRotation: false,
    boxUvFloatSize: false,
    pbr: false,
    textureMeshes: false,
    nullObjects: false,
    legacyEditableFileName: true,
    displayMode: false,
    animationControllers: false
  },
  java_block: {
    ...BASE_JAVA_FLAGS,
    id: 'java_block',
    label: 'Java Block/Item'
  },
  java_modded_entity: {
    ...BASE_JAVA_FLAGS,
    id: 'java_modded_entity',
    label: 'Java Modded Entity',
    boxUv: true,
    optionalBoxUv: false,
    singleTexture: true,
    singleTextureDefault: true,
    uvRotation: false,
    textureMcmeta: false,
    textureFolder: false,
    selectTextureForParticles: false,
    boneRig: true,
    centeredGrid: true,
    eulerOrder: 'ZYX',
    rotationLimit: false,
    rotationSnap: false,
    supportsRescale: false,
    cubeBounds: null,
    parentModelId: false,
    vertexColorAmbientOcclusion: false,
    javaFaceProperties: false,
    javaCubeShadingProperties: false,
    javaCubeShadeDirectionOverride: false,
    cullfaces: false,
    itemOverrides: false,
    animationFiles: true,
    animationGrouping: 'custom',
    displayMode: false,
    animationMode: true,
    poseMode: true
  },
  geckolib4: {
    ...BASE_BEDROCK_FLAGS,
    id: 'geckolib4',
    label: 'GeckoLib 4',
    isJava: true,
    pbr: false,
    textureMcmeta: true,
    textureFolder: true,
    boneBindingExpression: false,
    animationControllers: false,
    quaternionInterpolation: true,
    perAnimatorRotationInterpolation: true
  },
  optifine_jem: {
    ...BASE_JAVA_FLAGS,
    id: 'optifine_jem',
    label: 'OptiFine JEM',
    boxUv: true,
    optionalBoxUv: true,
    perGroupTexture: true,
    perTextureUvSize: true,
    boneRig: true,
    centeredGrid: true,
    eulerOrder: 'ZYX',
    rotationLimit: false,
    rotationSnap: false,
    supportsRescale: false,
    cubeBounds: null,
    parentModelId: false,
    vertexColorAmbientOcclusion: false,
    javaFaceProperties: false,
    javaCubeShadingProperties: false,
    javaCubeShadeDirectionOverride: false,
    cullfaces: false,
    itemOverrides: false,
    displayMode: false
  },
  generic_mesh: {
    ...BASE_BEDROCK_FLAGS,
    id: 'generic_mesh',
    label: 'Generic Mesh',
    optionalBoxUv: true,
    boxUv: false,
    boxUvFloatSize: true,
    perTextureUvSize: true,
    perTextureWrapMode: true,
    stretchCubes: true,
    meshes: true,
    splines: true,
    billboards: true,
    boundingBoxes: true,
    armatureRig: true,
    eulerOrder: 'XYZ',
    quaternionInterpolation: true,
    perAnimatorRotationInterpolation: true
  }
}

export function getFormatProfile(formatId: ModelFormatId): ModelFormatProfile {
  return FORMAT_PROFILES[formatId]
}

export function listFormatProfiles(
  options: { readonly includeJava?: boolean } = {}
): readonly ModelFormatProfile[] {
  const all = Object.values(FORMAT_PROFILES)
  return options.includeJava ? all : all.filter((profile) => !profile.isJava)
}

export function isBedrockProfile(profile: ModelFormatProfile): boolean {
  return !profile.isJava
}

export function supportsNodeKind(profile: ModelFormatProfile, kind: SceneNodeKind): boolean {
  switch (kind) {
    case 'group':
      return profile.boneRig
    case 'cube':
      return true
    case 'mesh':
      return profile.meshes
    case 'armature':
    case 'armature_bone':
      return profile.armatureRig
    case 'locator':
      return profile.locators
    case 'null_object':
      return profile.nullObjects
    case 'texture_mesh':
      return profile.textureMeshes
    case 'bounding_box':
      return profile.boundingBoxes
  }
}
