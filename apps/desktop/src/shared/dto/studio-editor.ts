/** 编辑器平台跨进程 DTO：窗口编排、标签会话、JSON UI 节点树、场景快照与变更命令。 */

import type {
  EditorSubmode,
  ProjectAssetPackKind,
  ProjectAssetSemanticKind,
  StudioEditorKind
} from './studio-editor.model-anim'

export * from './studio-editor.model-anim'
export * from './studio-editor.model-anim-agent'

type JsonUiEditTarget = 'live' | 'draft'

export type JsonUiAnchor =
  | 'top_left'
  | 'top_middle'
  | 'top_right'
  | 'left_middle'
  | 'center'
  | 'right_middle'
  | 'bottom_left'
  | 'bottom_middle'
  | 'bottom_right'

export const JSON_UI_CONTROL_KINDS = [
  'screen',
  'base_screen',
  'panel',
  'stack_panel',
  'input_panel',
  'button',
  'image',
  'label',
  'edit_box',
  'slider',
  'toggle',
  'paper_doll',
  'netease_paper_doll',
  'item_renderer',
  'gradient',
  'progress_bar',
  'scroll_view',
  'grid',
  'selection_wheel',
  'custom',
  'unknown'
] as const

export type JsonUiControlKind = (typeof JSON_UI_CONTROL_KINDS)[number]

export type ProjectAssetCategory = 'ui' | 'texture' | 'font' | 'script' | 'json' | 'other'

export interface ProjectAssetEntry {
  readonly filePath: string
  readonly relativePath: string
  readonly dir: string
  readonly name: string
  readonly category: ProjectAssetCategory
  readonly packKind: ProjectAssetPackKind
  readonly packRoot: string
  readonly packName: string
  readonly assetKind: ProjectAssetSemanticKind
  readonly openableInStudio: boolean
}

export interface ProjectUiAsset {
  readonly filePath: string
  readonly relativePath: string
  readonly packRoot: string
  readonly packName: string
  readonly name: string
}

export interface EditorTabSummary {
  readonly tabId: string
  readonly kind: StudioEditorKind
  readonly editorSubmode?: EditorSubmode
  readonly projectId: string
  readonly projectName: string
  readonly filePath: string
  readonly relativePath: string
  readonly title: string
  readonly dirty: boolean
  readonly externalChanged: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoCount: number
  readonly hasDraft?: boolean
  readonly draftLabel?: string | null
}

export interface EditorWindowPeer {
  readonly windowId: string
  readonly tabCount: number
  readonly activeTitle: string | null
}

export interface EditorWindowState {
  readonly windowId: string
  readonly projectId: string | null
  readonly projectName: string | null
  readonly defaultPackRoot: string | null
  readonly tabs: readonly EditorTabSummary[]
  readonly activeTabId: string | null
  readonly assets: readonly ProjectUiAsset[]
  readonly projectFiles: readonly ProjectAssetEntry[]
  readonly peers: readonly EditorWindowPeer[]
}

export interface JsonUiEditableNode {
  readonly id: string
  readonly path: string
  readonly key: string
  readonly name: string
  readonly extendsRef: string
  readonly type: JsonUiControlKind
  readonly inheritsBaseScreen?: boolean
  readonly visible: boolean
  readonly props: Readonly<Record<string, unknown>>
  readonly children: readonly JsonUiEditableNode[]
}

export interface JsonUiSceneNode {
  readonly id: string
  readonly path: string
  readonly parentPath: string | null
  readonly name: string
  readonly type: JsonUiControlKind
  readonly rect: readonly [number, number, number, number]
  readonly clip: readonly [number, number, number, number] | null
  readonly layer: number
  readonly anchorFrom: JsonUiAnchor
  readonly anchorTo: JsonUiAnchor
  readonly offset: readonly [number, number]
  readonly visible: boolean
  readonly inheritedFrom: string
  readonly sourceRef?: string
  readonly sourceFile?: string
  readonly sourcePath?: string
  readonly sourceWritable?: boolean
  readonly templateFile?: string
  readonly templateWritable?: boolean
  readonly texture?: string
  readonly text?: string
}

export interface InspectedSourceNode {
  readonly filePath: string
  readonly relativePath: string
  readonly dirty: boolean
  readonly node: JsonUiEditableNode
}

export interface JsonUiSceneLabel {
  readonly nodePath: string
  readonly text: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly color: readonly [number, number, number, number]
  readonly align: 'left' | 'center' | 'right'
  readonly shadow: boolean
  readonly fontScale: number
  readonly fontType: string
  readonly resolvedFontType?: string
  readonly linePadding: number
  readonly clip: readonly [number, number, number, number] | null
  readonly layer: number
}

export type JsonUiSceneDrawOp =
  | {
      readonly kind: 'image'
      readonly texture: string
      readonly src: readonly [number, number, number, number]
      readonly dst: readonly [number, number, number, number]
      readonly flipX?: boolean
      readonly flipY?: boolean
      readonly tint: readonly [number, number, number, number] | null
      readonly alpha: number
      readonly clip: readonly [number, number, number, number] | null
    }
  | {
      readonly kind: 'gradient'
      readonly dst: readonly [number, number, number, number]
      readonly color1: readonly [number, number, number, number]
      readonly color2: readonly [number, number, number, number]
      readonly horizontal: boolean
      readonly clip: readonly [number, number, number, number] | null
    }
  | {
      readonly kind: 'label'
      readonly labelIndex: number
    }

export interface StudioGlyphSheetAsset {
  readonly page: string
  readonly bytes: Uint8Array
}

export interface StudioTextureAsset {
  readonly texture: string
  readonly bytes: Uint8Array
}

export interface StudioFontFaceAsset {
  readonly name: string
  readonly cssFamily: string
  readonly bytes: Uint8Array
}

export interface StudioFontBundle {
  readonly faces: readonly StudioFontFaceAsset[]
  readonly aliases: Readonly<Record<string, readonly string[]>>
}

export interface JsonUiDiagnostic {
  readonly severity: 'error' | 'warning' | 'info'
  readonly code: string
  readonly nodePath: string
  readonly message: string
}

export interface JsonUiNodePreviewView {
  readonly nodePath: string
  readonly ref: string
  readonly width: number
  readonly height: number
  readonly bounds: readonly [number, number, number, number] | null
  readonly sceneNode: JsonUiSceneNode | null
  readonly labels: readonly JsonUiSceneLabel[]
  readonly drawOps: readonly JsonUiSceneDrawOp[]
}

export interface JsonUiSceneView {
  readonly tabId: string
  readonly rgba: Uint8Array
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly namespace: string
  readonly ref: string
  readonly refs: readonly string[]
  readonly scenarios: readonly string[]
  readonly tree: readonly JsonUiEditableNode[]
  readonly nodes: readonly JsonUiSceneNode[]
  readonly labels: readonly JsonUiSceneLabel[]
  readonly drawOps?: readonly JsonUiSceneDrawOp[]
  readonly diagnostics: readonly JsonUiDiagnostic[]
  readonly renderMs: number
  readonly selectedPath: string | null
  readonly dirty: boolean
  readonly externalChanged: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoCount: number
  readonly hasDraft?: boolean
  readonly draftLabel?: string | null
  readonly target?: JsonUiEditTarget
}

type JsonUiRenderPreset = '' | 'desktop' | 'mobile' | 'mobile_safezone'

/** JSON UI 离线渲染与变更有共用的视口/目标查询参数。 */
export interface JsonUiRenderQuery {
  readonly tabId: string
  readonly target?: JsonUiEditTarget
  readonly ref?: string
  readonly width?: number
  readonly height?: number
  readonly preset?: JsonUiRenderPreset
  readonly safezoneInsets?: readonly [number, number]
  readonly scenario?: string
  readonly skipRaster?: boolean
}

export type JsonUiMutationInput =
  | { readonly kind: 'add'; readonly parentPath: string; readonly controlType: JsonUiControlKind }
  | { readonly kind: 'delete'; readonly targetPath: string }
  | { readonly kind: 'duplicate'; readonly targetPath: string }
  | { readonly kind: 'rename'; readonly targetPath: string; readonly nextName: string }
  | {
      readonly kind: 'setProps'
      readonly targetPath: string
      readonly patch: Record<string, unknown>
    }
  | { readonly kind: 'toggleVisible'; readonly targetPath: string }
  | { readonly kind: 'setBaseScreen'; readonly targetPath: string; readonly inherit: boolean }
  | {
      readonly kind: 'paste'
      readonly parentPath: string
      readonly key: string
      readonly control: Record<string, unknown>
    }
  | {
      readonly kind: 'move'
      readonly targetPath: string
      readonly newParentPath: string
      readonly index?: number
    }

export interface EditorWindowChangedEvent {
  readonly windowId: string
  readonly state: EditorWindowState
}

export interface EditorExternalChangeEvent {
  readonly tabId: string
  readonly filePath: string
}

export type EditorCloseDecision = 'save-and-close' | 'discard-and-close'

export interface EditorCloseRequestedEvent {
  readonly windowId: string
  readonly dirtyCount: number
}

interface EditorWindowSnapshot {
  readonly windowId: string
  readonly projectId: string | null
  readonly projectName: string | null
  readonly activeTabId: string | null
  readonly tabIds: readonly string[]
}

export interface EditorSessionOverview {
  readonly windows: readonly EditorWindowSnapshot[]
  readonly sessions: readonly EditorTabSummary[]
}

export interface EditorCheckpointSummary {
  readonly id: string
  readonly label: string
  readonly createdAt: number
}

export interface JsonUiBatchResult {
  readonly applied: number
  readonly highlightPaths: readonly string[]
  readonly scene: JsonUiSceneView
}

export interface JsonUiScreenshotResult {
  readonly tabId: string
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly ref: string
  readonly mimeType: 'image/png'
  readonly base64: string
  readonly labels: readonly JsonUiSceneLabel[]
  readonly diagnostics: readonly JsonUiDiagnostic[]
  readonly nodeCount: number
  readonly target?: JsonUiEditTarget
  readonly hasDraft?: boolean
}

export interface EditorDraftPreviewSide {
  readonly dataUrl: string
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly ref: string
  readonly tree: readonly JsonUiEditableNode[]
}

export interface EditorDraftPreviewResult {
  readonly tabId: string
  readonly hasDraft: boolean
  readonly draftId: string | null
  readonly draftLabel: string | null
  readonly createdAt: number | null
  /** 草稿创建后，用户是否又在画布上手动修改过该文件。 */
  readonly baseChanged?: boolean
  readonly live: EditorDraftPreviewSide | null
  readonly draft: EditorDraftPreviewSide | null
}

export interface EditorSceneChangedEvent {
  readonly tabId: string
  readonly selectedPath: string | null
  readonly highlightPaths: readonly string[]
  readonly reason:
    | 'mutate'
    | 'batch'
    | 'undo'
    | 'redo'
    | 'checkpoint'
    | 'reload'
    | 'draft'
    | 'draft_applied'
    | 'draft_discarded'
  readonly scope?: 'scene' | 'draft' | 'sidecar'
  readonly hasDraft?: boolean
}

type EditorDesignMockupWarningCode =
  | 'blocked_external_url'
  | 'missing_pack_asset'
  | 'missing_control_ref'
  | 'sanitized_tag'
  | 'quota_exceeded'

export interface EditorDesignMockupWarning {
  readonly code: EditorDesignMockupWarningCode
  readonly detail: string
}

export interface EditorDesignMockupControlRef {
  readonly ref: string
  readonly width: number
  readonly height: number
  readonly naturalWidth?: number
  readonly naturalHeight?: number
  readonly ok: boolean
}

export interface EditorDesignMockupSummary {
  readonly id: string
  readonly tabId: string
  readonly variantId: string
  readonly title: string
  readonly width: number
  readonly height: number
  readonly notes: string
  readonly controlCount: number
  readonly packAssetCount: number
  readonly warningCount: number
  readonly createdAt: number
  readonly updatedAt: number
}

export interface EditorDesignMockup extends EditorDesignMockupSummary {
  readonly compiledHtml: string
  readonly previewPngBase64?: string
  readonly controls: readonly EditorDesignMockupControlRef[]
  readonly packAssets: readonly string[]
  readonly warnings: readonly EditorDesignMockupWarning[]
}

export interface EditorMockupChangedEvent {
  readonly tabId: string
  readonly mockups: readonly EditorDesignMockupSummary[]
  readonly latestId: string | null
}
