/** studio-editor 模块的外部依赖端口与内部窗口/RPC 抽象接口。 */
import type { Result } from '@workbench/shared'
import type {
  EditorRendererRpcMethod,
  EditorRendererRpcReply,
  EditorRendererRpcRequest,
  RenderContactSheetRpcResult,
  SimulatePhysicsRpcResult,
  StudioEditorPluginDockSpec,
  StudioEditorPluginDomainSpec
} from '../../../shared/dto/studio-editor'
import type { EditorWorkerHost } from '../../infra/editor-worker-host'
import type { FileWatcherPort } from '../../infra/file-watcher'
import type { HtmlPreviewCaptureInput } from '../../infra/html-preview-capture'
import type { Logger } from '../../infra/logger'

export interface WindowRecord {
  readonly windowId: string
  projectId: string | null
  projectName: string | null
  tabs: string[]
  activeTabId: string | null
}

export interface WindowRegistry {
  create(project?: { readonly id: string; readonly name: string }): WindowRecord
  get(windowId: string): WindowRecord | undefined
  all(): readonly WindowRecord[]
  findByProject(projectId: string): WindowRecord | undefined
  windowOfTab(tabId: string): WindowRecord | undefined
  attachTab(windowId: string, tabId: string, activate?: boolean): WindowRecord | undefined
  activate(windowId: string, tabId: string | null): WindowRecord | undefined
  removeTab(windowId: string, tabId: string): WindowRecord | undefined
  detachTab(windowId: string, tabId: string): { from: WindowRecord; to: WindowRecord } | null
  mergeTab(options: {
    readonly fromWindowId: string
    readonly toWindowId: string
    readonly tabId: string
  }): { from: WindowRecord; to: WindowRecord; shouldCloseSource: boolean } | null
  removeWindow(windowId: string): readonly string[]
}

export interface EditorWindowsPort {
  open(windowId: string): void
  focus(windowId: string): boolean
  close(windowId: string, force?: boolean): void
  send(windowId: string, channel: string, payload: unknown): boolean | void
  markRpcReady?(windowId: string): void
  isRpcReady?(windowId: string): boolean
  onClosed(handler: (windowId: string) => void): () => void
  onUnavailable?(handler: (windowId: string) => void): () => void
  setDirtyChecker(checker: (windowId: string) => number): void
  closeAll(): void
}

interface ProjectPackSummary {
  readonly kind: 'behavior' | 'resource' | 'unknown'
  readonly path: string
  readonly name: string
}

export interface ProjectEditorTarget {
  readonly id: string
  readonly name: string
  readonly dir: string
  readonly packs: readonly ProjectPackSummary[]
}

export interface EditorRendererRpcResultMap {
  readonly 'model-anim:render-contact-sheet': RenderContactSheetRpcResult
  readonly 'model-anim:simulate-physics': SimulatePhysicsRpcResult
}

export interface EditorRendererRpcPort {
  request<M extends EditorRendererRpcMethod>(input: {
    readonly windowId: string
    readonly tabId: string
    readonly method: M
    readonly params: Extract<EditorRendererRpcRequest, { readonly method: M }>['params']
    readonly timeoutMs?: number
  }): Promise<Result<EditorRendererRpcResultMap[M]>>
  reply(reply: EditorRendererRpcReply): boolean
  cancelTab?(tabId: string): void
  dispose?(): void
}

export interface StudioEditorDeps {
  readonly windows: EditorWindowsPort
  readonly worker: EditorWorkerHost
  readonly watcher: FileWatcherPort
  readonly rendererRpc?: EditorRendererRpcPort
  readonly projectOf: (projectId: string) => Promise<Result<ProjectEditorTarget>>
  readonly currentDevPackPath: () => Promise<string | null>
  readonly openPath: (filePath: string) => Promise<void>
  readonly revealPath: (filePath: string) => void
  readonly openInBlockbench?: (filePath: string) => Promise<Result<null>>
  readonly pickExternalPreviewModel?: (
    windowId: string
  ) => Promise<Result<{ readonly name: string; readonly text: string }>>
  readonly pickAudioFile?: (
    windowId?: string
  ) => Promise<Result<{ readonly name: string; readonly bytes: Uint8Array }>>
  readonly captureHtmlPreview?: (input: HtmlPreviewCaptureInput) => Promise<string | null>
  /** 已启用插件向编辑器注入的自定义域与停靠面板槽位。 */
  readonly pluginSlots?: () => {
    readonly domains: readonly StudioEditorPluginDomainSpec[]
    readonly dockPanels: readonly StudioEditorPluginDockSpec[]
  }
  readonly onWindowClosed?: (windowId: string) => void
  readonly logger: Logger
}
