/** 编辑器平台 IPC 契约：窗口合页分页、项目资产浏览、JSON UI 渲染与节点树编辑。 */
import type {
  EditorCheckpointSummary,
  EditorCloseDecision,
  EditorCloseRequestedEvent,
  EditorDesignAssetsResult,
  EditorDesignMockup,
  EditorDesignMockupSummary,
  EditorDraftPreviewResult,
  EditorExternalChangeEvent,
  EditorMockupChangedEvent,
  EditorSceneChangedEvent,
  EditorSessionOverview,
  EditorWindowChangedEvent,
  EditorWindowState,
  InspectedSourceNode,
  JsonUiBatchResult,
  JsonUiMutationInput,
  JsonUiNodePreviewView,
  JsonUiRenderQuery,
  JsonUiSceneView,
  JsonUiScreenshotResult,
  StudioFontBundle,
  StudioGlyphSheetAsset,
  StudioTextureAsset
} from '../../dto/studio-editor'
import {
  STUDIO_EDITOR_MODEL_ANIM_CHANNELS,
  STUDIO_EDITOR_MODEL_ANIM_EVENT_CHANNELS,
  type StudioEditorModelAnimContract,
  type StudioEditorModelAnimEvents
} from './studio-editor.model-anim'

export interface StudioEditorContract extends StudioEditorModelAnimContract {
  'studio-editor:open-project': {
    request: { readonly projectId: string; readonly filePath?: string }
    response: { readonly windowId: string; readonly tabId: string | null }
  }
  'studio-editor:window-state': {
    request: { readonly windowId: string }
    response: EditorWindowState
  }
  'studio-editor:open-file': {
    request: {
      readonly windowId: string
      readonly projectId: string
      readonly filePath: string
      readonly initialSelectedPath?: string
    }
    response: { readonly windowId: string; readonly tabId: string }
  }
  'studio-editor:create-ui-file': {
    request: {
      readonly windowId: string
      readonly projectId: string
      readonly packRoot: string
      readonly fileName: string
      readonly namespace: string
      readonly template?: 'panel' | 'base_screen' | 'dialog'
    }
    response: { readonly windowId: string; readonly tabId: string }
  }
  'studio-editor:create-project-file': {
    request: {
      readonly projectId: string
      readonly kind: 'json_config' | 'python_script'
      readonly fileName: string
    }
    response: { readonly filePath: string; readonly relativePath: string }
  }
  'studio-editor:tab-activate': {
    request: { readonly windowId: string; readonly tabId: string | null }
    response: EditorWindowState
  }
  'studio-editor:tab-close': {
    request: { readonly windowId: string; readonly tabId: string; readonly force?: boolean }
    response: EditorWindowState
  }
  'studio-editor:tab-detach': {
    request: { readonly windowId: string; readonly tabId: string }
    response: { readonly newWindowId: string; readonly tabId: string }
  }
  'studio-editor:tab-merge': {
    request: { readonly fromWindowId: string; readonly toWindowId: string; readonly tabId: string }
    response: EditorWindowState
  }
  'studio-editor:jsonui-render': {
    request: JsonUiRenderQuery
    response: JsonUiSceneView
  }
  'studio-editor:jsonui-node-preview': {
    request: JsonUiRenderQuery & { readonly nodePath: string }
    response: JsonUiNodePreviewView
  }
  'studio-editor:jsonui-mutate': {
    request: JsonUiRenderQuery & {
      readonly mutation: JsonUiMutationInput
      readonly targetFile?: string
      readonly notifyRenderer?: boolean
    }
    response: JsonUiSceneView
  }
  'studio-editor:jsonui-batch': {
    request: JsonUiRenderQuery & {
      readonly mutations: readonly JsonUiMutationInput[]
      readonly notifyRenderer?: boolean
    }
    response: JsonUiBatchResult
  }
  'studio-editor:jsonui-screenshot': {
    request: JsonUiRenderQuery
    response: JsonUiScreenshotResult
  }
  'studio-editor:draft-preview': {
    request: Omit<JsonUiRenderQuery, 'target'>
    response: EditorDraftPreviewResult
  }
  'studio-editor:draft-apply': {
    request: Omit<JsonUiRenderQuery, 'target'> & {
      readonly notifyRenderer?: boolean
    }
    response: JsonUiSceneView
  }
  'studio-editor:draft-discard': {
    request: { readonly tabId: string; readonly notifyRenderer?: boolean }
    response: { readonly tabId: string; readonly discarded: boolean }
  }
  'studio-editor:mockup-upsert': {
    request: {
      readonly tabId: string
      readonly variantId?: string
      readonly title: string
      readonly width?: number
      readonly height?: number
      readonly html: string
      readonly css?: string
      readonly notes?: string
    }
    response: EditorDesignMockup
  }
  'studio-editor:mockup-list': {
    request: { readonly tabId: string }
    response: readonly EditorDesignMockupSummary[]
  }
  'studio-editor:mockup-get': {
    request: { readonly tabId: string; readonly mockupId: string }
    response: EditorDesignMockup
  }
  'studio-editor:mockup-delete': {
    request: { readonly tabId: string; readonly mockupId: string }
    response: { readonly tabId: string; readonly deleted: boolean }
  }
  'studio-editor:design-assets': {
    request: {
      readonly tabId: string
      readonly query?: string
      readonly kind?: 'all' | 'textures' | 'controls'
      readonly limit?: number
    }
    response: EditorDesignAssetsResult
  }
  'studio-editor:list-sessions': {
    request: null
    response: EditorSessionOverview
  }
  'studio-editor:checkpoint-create': {
    request: { readonly tabId: string; readonly label?: string }
    response: EditorCheckpointSummary
  }
  'studio-editor:checkpoint-list': {
    request: { readonly tabId: string }
    response: readonly EditorCheckpointSummary[]
  }
  'studio-editor:checkpoint-restore': {
    request: Omit<JsonUiRenderQuery, 'target'> & {
      readonly checkpointId: string
      readonly notifyRenderer?: boolean
    }
    response: JsonUiSceneView
  }
  'studio-editor:inspect-source-node': {
    request: {
      readonly projectId: string
      readonly filePath: string
      readonly nodePath: string
    }
    response: InspectedSourceNode
  }
  'studio-editor:save-source-file': {
    request: { readonly projectId: string; readonly filePath: string }
    response: { readonly filePath: string; readonly dirty: boolean }
  }
  'studio-editor:history-undo': {
    request: Omit<JsonUiRenderQuery, 'target'> & {
      readonly notifyRenderer?: boolean
    }
    response: JsonUiSceneView
  }
  'studio-editor:history-redo': {
    request: Omit<JsonUiRenderQuery, 'target'> & {
      readonly notifyRenderer?: boolean
    }
    response: JsonUiSceneView
  }
  'studio-editor:session-save': {
    request: { readonly tabId: string }
    response: { readonly tabId: string; readonly dirty: boolean }
  }
  'studio-editor:session-reload': {
    request: Omit<JsonUiRenderQuery, 'target'>
    response: JsonUiSceneView
  }
  'studio-editor:project-fonts': {
    request: { readonly projectId: string; readonly names?: readonly string[] }
    response: StudioFontBundle
  }
  'studio-editor:glyph-sheets': {
    request: { readonly projectId: string; readonly pages: readonly string[] }
    response: readonly StudioGlyphSheetAsset[]
  }
  'studio-editor:textures': {
    request: { readonly projectId: string; readonly textures: readonly string[] }
    response: readonly StudioTextureAsset[]
  }
  'studio-editor:reveal-file': {
    request: { readonly projectId: string; readonly filePath: string }
    response: null
  }
  'studio-editor:open-external': {
    request: { readonly projectId: string; readonly filePath: string }
    response: null
  }
  'studio-editor:open-in-blockbench': {
    request: { readonly projectId: string; readonly filePath: string }
    response: null
  }
  'studio-editor:window-close-confirm': {
    request: { readonly windowId: string; readonly action: EditorCloseDecision }
    response: null
  }
}

export const STUDIO_EDITOR_CHANNELS = [
  'studio-editor:open-project',
  'studio-editor:window-state',
  'studio-editor:open-file',
  'studio-editor:create-ui-file',
  'studio-editor:create-project-file',
  'studio-editor:tab-activate',
  'studio-editor:tab-close',
  'studio-editor:tab-detach',
  'studio-editor:tab-merge',
  'studio-editor:jsonui-render',
  'studio-editor:jsonui-node-preview',
  'studio-editor:jsonui-mutate',
  'studio-editor:jsonui-batch',
  'studio-editor:jsonui-screenshot',
  'studio-editor:draft-preview',
  'studio-editor:draft-apply',
  'studio-editor:draft-discard',
  'studio-editor:mockup-upsert',
  'studio-editor:mockup-list',
  'studio-editor:mockup-get',
  'studio-editor:mockup-delete',
  'studio-editor:design-assets',
  'studio-editor:list-sessions',
  'studio-editor:checkpoint-create',
  'studio-editor:checkpoint-list',
  'studio-editor:checkpoint-restore',
  'studio-editor:inspect-source-node',
  'studio-editor:save-source-file',
  'studio-editor:history-undo',
  'studio-editor:history-redo',
  'studio-editor:session-save',
  'studio-editor:session-reload',
  'studio-editor:project-fonts',
  'studio-editor:glyph-sheets',
  'studio-editor:textures',
  'studio-editor:reveal-file',
  'studio-editor:open-external',
  'studio-editor:open-in-blockbench',
  'studio-editor:window-close-confirm',
  ...STUDIO_EDITOR_MODEL_ANIM_CHANNELS
] as const satisfies readonly (keyof StudioEditorContract)[]

export interface StudioEditorEvents extends StudioEditorModelAnimEvents {
  'studio-editor:window-changed': EditorWindowChangedEvent
  'studio-editor:external-change': EditorExternalChangeEvent
  'studio-editor:close-requested': EditorCloseRequestedEvent
  'studio-editor:scene-changed': EditorSceneChangedEvent
  'studio-editor:mockup-changed': EditorMockupChangedEvent
}

export const STUDIO_EDITOR_EVENT_CHANNELS = [
  'studio-editor:window-changed',
  'studio-editor:external-change',
  'studio-editor:close-requested',
  'studio-editor:scene-changed',
  'studio-editor:mockup-changed',
  ...STUDIO_EDITOR_MODEL_ANIM_EVENT_CHANNELS
] as const satisfies readonly (keyof StudioEditorEvents)[]
