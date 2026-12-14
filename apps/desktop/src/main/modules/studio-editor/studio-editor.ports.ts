/** studio-editor 模块的外部依赖端口类型（由组合根 bootstrap-editor.ts 注入）。 */
import type { Result } from '@workbench/shared'
import type {
  EditorRendererRpcMethod,
  EditorRendererRpcReply,
  EditorRendererRpcRequest,
  RenderContactSheetRpcResult,
  SimulatePhysicsRpcResult
} from '../../../shared/dto/studio-editor'
import type { HtmlPreviewCaptureInput } from '../../infra/html-preview-capture'
import type { EditorWorkerHost } from '../../infra/editor-worker-host'
import type { FileWatcherPort } from '../../infra/file-watcher'
import type { Logger } from '../../infra/logger'
import type { EditorWindowsPort } from '../../windows/editor-windows'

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
  readonly onWindowClosed?: (windowId: string) => void
  readonly logger: Logger
}
