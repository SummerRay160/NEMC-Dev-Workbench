/** 模型/动作/纹理编辑器与统一包对象语义的跨进程 DTO。 */
export * from './studio-editor.rig'

export type StudioEditorKind = 'jsonui' | 'model_anim' | 'vfx' | 'map'

export interface StudioEditorPluginDomainSpec {
  readonly id: string
  readonly pluginId: string
  readonly title: string
  readonly iconName?: string
  readonly viewId: string
  readonly renderer: 'declarative' | 'iframe'
}

export interface StudioEditorPluginDockSpec {
  readonly id: string
  readonly pluginId: string
  readonly title: string
  readonly dockSlot: 'leftTop' | 'leftBottom' | 'bottom' | 'right'
  readonly domains: readonly ('jsonui' | 'model_anim' | '*')[]
  readonly viewId: string
  readonly renderer: 'declarative' | 'iframe'
}

export type EditorSubmode = 'model' | 'animation' | 'texture_inspector'

export type ProjectAssetPackKind = 'behavior' | 'resource' | 'project'

export type ProjectAssetSemanticKind =
  | 'ui'
  | 'model'
  | 'animation'
  | 'animation_controller'
  | 'entity'
  | 'attachable'
  | 'bbmodel'
  | 'texture'
  | 'texture_meta'
  | 'font'
  | 'script'
  | 'json'
  | 'other'

export interface ModelAssetTextureBinding {
  readonly textureRef: string
  readonly filePath: string
  readonly bytes: Uint8Array
  readonly sidecarText?: string | null
  readonly packKind: ProjectAssetPackKind | 'devpack'
  readonly packName: string
}

export interface ModelContextRelatedAsset {
  readonly kind: 'model' | 'animation' | 'animation_controller' | 'entity' | 'attachable'
  readonly filePath: string
  readonly relativePath: string
  readonly name: string
  readonly text?: string
}

export interface ModelContextBundle {
  readonly formatFlavor: 'bedrock' | 'java'
  readonly resolvedModelPath: string | null
  readonly resolvedModelText: string | null
  readonly parentChain?: readonly string[]
  readonly textures: readonly ModelAssetTextureBinding[]
  readonly animations: readonly ModelContextRelatedAsset[]
  readonly controllers: readonly ModelContextRelatedAsset[]
  readonly entities: readonly ModelContextRelatedAsset[]
  readonly animationShortNames?: Readonly<Record<string, string>>
}

export interface ModelLoadResult {
  readonly tabId: string
  readonly filePath: string
  readonly relativePath: string
  readonly assetKind: ProjectAssetSemanticKind
  readonly submode: EditorSubmode
  readonly text: string
  readonly dirty: boolean
  readonly externalChanged: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoCount: number
  readonly selectedPath: string | null
  readonly context: ModelContextBundle
  readonly mountedAnim?: MountedAnimBufferSnapshot | null
}

export interface ModelCommitResult {
  readonly tabId: string
  readonly text: string
  readonly selectedPath: string | null
  readonly dirty: boolean
  readonly externalChanged: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoCount: number
}

export interface AssetTextureSearchItem {
  readonly textureRef: string
  readonly packName: string
  readonly packKind: ProjectAssetPackKind | 'devpack'
  readonly packRoot: string
  readonly relativePath: string
  readonly filePath: string
  readonly ext: string
  readonly byteLength: number
  readonly width?: number
  readonly height?: number
  readonly hasSidecar: boolean
}

export interface AssetTextureSearchResult {
  readonly projectId: string
  readonly items: readonly AssetTextureSearchItem[]
}

type AssetTexturePreviewExt = 'png' | 'tga' | 'jpg' | 'jpeg'

export interface AssetTexturePreviewItem {
  readonly filePath: string
  readonly ext: AssetTexturePreviewExt
  readonly bytes: Uint8Array
}

export interface AssetTexturePreviewsResult {
  readonly previews: readonly AssetTexturePreviewItem[]
}

export interface TextureReferenceItem {
  readonly sourceKind: ProjectAssetSemanticKind
  readonly filePath: string
  readonly relativePath: string
  readonly matchField: string
}

export interface TextureInspectResult {
  readonly tabId: string
  readonly filePath: string
  readonly relativePath: string
  readonly assetKind: 'texture' | 'texture_meta'
  readonly textureRef: string | null
  readonly bytes: Uint8Array | null
  readonly mimeType: string
  readonly width?: number
  readonly height?: number
  readonly sidecarFilePath: string | null
  readonly sidecarKind: 'mcmeta' | 'nineslice' | 'texture_set' | 'flipbook' | null
  readonly sidecarText: string | null
  readonly dirty: boolean
  readonly externalChanged: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoCount: number
  readonly references: readonly TextureReferenceItem[]
}

export interface TextureHistoryResult {
  readonly tabId: string
  readonly bytes: Uint8Array | null
  readonly sidecarText: string | null
  readonly dirty: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoCount: number
  readonly selectedPath: string | null
}

export interface TextureSaveResult {
  readonly tabId: string
  readonly filePath: string
  readonly sidecarFilePath: string | null
  readonly dirty: boolean
}

export interface TextureBindResult {
  readonly sourceTabId: string
  readonly targetTabId: string
  readonly targetKind: StudioEditorKind
  readonly textureRef: string
  readonly applied: boolean
  readonly updatedPaths: readonly string[]
}

export interface EditorDesignAssetsResult {
  readonly tabId: string
  readonly packRoot: string
  readonly textures: readonly string[]
  readonly controls: readonly string[]
}

export interface VanillaPlayerAssetsResult {
  readonly available: boolean
  readonly geometryText?: string
  readonly steveTextureBytes?: Uint8Array
  readonly alexTextureBytes?: Uint8Array
}

export interface ProjectTextReadResult {
  readonly filePath: string
  readonly relativePath: string
  readonly text: string
}

export interface ProjectAudioReadResult {
  readonly filePath: string
  readonly relativePath: string
  readonly mimeType: string
  readonly bytes: Uint8Array
}

export interface ProjectAudioEntry {
  readonly filePath: string
  readonly resourceKey: string
  readonly ext: '.ogg' | '.wav' | '.mp3'
  readonly sizeBytes: number
}

export interface ProjectAudioListResult {
  readonly resourcePackRoot: string | null
  readonly entries: readonly ProjectAudioEntry[]
}

export interface ProjectAudioImportResult {
  readonly entry: ProjectAudioEntry
  readonly soundEventRegistered: string | null
}

export interface ClipAudioBinding {
  readonly filePath: string
  readonly offsetSec: number
  readonly volume: number
  readonly muted: boolean
}

export interface PreviewRigCandidateSummary {
  readonly filePath: string
  readonly relativePath: string
  readonly name: string
  readonly assetKind: 'model' | 'bbmodel' | 'entity' | 'attachable'
  readonly identifier: string
  readonly boneNames: readonly string[]
  readonly linkedGeometryIds: readonly string[]
  readonly linkedAnimationIds: readonly string[]
}

export interface PreviewRigLoadResult {
  readonly filePath: string
  readonly relativePath: string
  readonly assetKind: 'model' | 'bbmodel' | 'entity' | 'attachable'
  readonly modelPath: string | null
  readonly modelText: string | null
  readonly textures: readonly ModelAssetTextureBinding[]
  readonly entities: readonly ModelContextRelatedAsset[]
  readonly animations: readonly ModelContextRelatedAsset[]
  readonly controllers: readonly ModelContextRelatedAsset[]
  readonly animationShortNames: Readonly<Record<string, string>>
}

export interface ExternalPreviewModelResult {
  readonly name: string
  readonly assetKind: 'model' | 'bbmodel'
  readonly text: string
  readonly contentHash?: string
}

export interface AnimationFileCreateInput {
  readonly projectId: string
  readonly packRoot: string
  readonly fileName: string
  readonly clipName?: string
}

export interface AnimationFileCreateResult {
  readonly filePath: string
  readonly relativePath: string
  readonly text: string
}

export interface AnimationFileSaveInput {
  readonly projectId: string
  readonly filePath: string
  readonly text: string
  readonly hostTabId?: string
}

export interface AnimationFileSaveResult {
  readonly filePath: string
  readonly relativePath: string
  readonly dirty: boolean
}

export interface MountedAnimBufferSnapshot {
  readonly filePath: string
  readonly relativePath: string
  readonly savedText: string
  readonly currentText: string
}

export interface MountedAnimSyncInput {
  readonly tabId: string
  readonly mountedAnim: MountedAnimBufferSnapshot | null
}
