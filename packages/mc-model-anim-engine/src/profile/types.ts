/** 模型格式能力声明表类型定义，驱动跨版本渲染、网格、编辑、动画与导出分支。 */
import type {
  EulerOrder,
  ForwardDirection,
  ModelFormatId,
  RenderSidesMode,
  TextureWrapMode
} from '../ir/types'

export type AnimationGroupingMode = 'by_file' | 'custom' | 'disabled'

export interface ModelFormatProfile {
  readonly id: ModelFormatId
  readonly label: string
  readonly isJava: boolean

  // UV 与纹理能力位
  readonly boxUv: boolean
  readonly optionalBoxUv: boolean
  readonly singleTexture: boolean
  readonly singleTextureDefault: boolean
  readonly perGroupTexture: boolean
  readonly perTextureUvSize: boolean
  readonly textureWrapDefault: TextureWrapMode
  readonly perTextureWrapMode: boolean
  readonly uvRotation: boolean
  readonly boxUvFloatSize: boolean
  readonly pbr: boolean
  readonly animatedTextures: boolean
  readonly textureMcmeta: boolean
  readonly textureFolder: boolean
  readonly selectTextureForParticles: boolean
  readonly renderSides: RenderSidesMode

  // 节点与几何能力位
  readonly boneRig: boolean
  readonly armatureRig: boolean
  readonly rotateCubes: boolean
  readonly stretchCubes: boolean
  readonly integerSize: boolean
  readonly meshes: boolean
  readonly splines: boolean
  readonly textureMeshes: boolean
  readonly billboards: boolean
  readonly boundingBoxes: boolean
  readonly locators: boolean
  readonly nullObjects: boolean

  // 坐标系与约束能力位
  readonly centeredGrid: boolean
  readonly blockSize: number
  readonly forwardDirection: ForwardDirection
  readonly eulerOrder: EulerOrder
  readonly rotationLimit: boolean
  readonly rotationSnap: boolean
  readonly supportsRescale: boolean
  readonly cubeBounds: readonly [number, number] | null
  readonly nodeNameRegex: string | null

  // Java 扩展槽位能力位
  readonly parentModelId: boolean
  readonly vertexColorAmbientOcclusion: boolean
  readonly javaFaceProperties: boolean
  readonly javaCubeShadingProperties: boolean
  readonly javaCubeShadeDirectionOverride: boolean
  readonly cullfaces: boolean
  readonly itemOverrides: boolean

  // 编辑模式与动画能力位
  readonly modelIdentifier: boolean
  readonly legacyEditableFileName: boolean
  readonly boneBindingExpression: boolean
  readonly animationFiles: boolean
  readonly animationGrouping: AnimationGroupingMode
  readonly molang: boolean
  readonly displayMode: boolean
  readonly animationMode: boolean
  readonly poseMode: boolean
  readonly animationControllers: boolean
  readonly animationLoopWrapping: boolean
  readonly quaternionInterpolation: boolean
  readonly perAnimatorRotationInterpolation: boolean
  readonly editMode: boolean
  readonly paintMode: boolean
  readonly imageEditor: boolean
}
