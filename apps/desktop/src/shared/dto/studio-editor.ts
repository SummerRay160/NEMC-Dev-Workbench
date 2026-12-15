/** 编辑器平台跨进程 DTO：窗口编排、标签会话、资产总览与子域重导出。 */

import type {
  EditorSubmode,
  ProjectAssetPackKind,
  ProjectAssetSemanticKind,
  StudioEditorKind,
  StudioEditorPluginDockSpec,
  StudioEditorPluginDomainSpec
} from './studio-editor.model-anim'

export * from './studio-editor.jsonui'
export * from './studio-editor.mockups'
export * from './studio-editor.model-anim'
export * from './studio-editor.model-anim-agent'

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
  readonly pluginDomains?: readonly StudioEditorPluginDomainSpec[]
  readonly pluginDockPanels?: readonly StudioEditorPluginDockSpec[]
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
