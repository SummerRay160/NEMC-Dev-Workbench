/** 插件宿主与 Worker 之间版本化 JSON-RPC v1 信封及宿主回调能力描述符。 */
import type {
  PluginProjectAssetEntry,
  ProjectAssetFilter,
  ProjectSnapshot,
  TaskUpdate,
  TestInstanceInfo
} from './dto'
import type { PluginPermission } from './lifecycle'
import type { DeclarativeNode } from './ui-schema'
import { isNonEmptyString, isRecord } from './validate-helpers'

export const PLUGIN_RPC_VERSION = 1

export const PLUGIN_RPC_CAPABILITIES = [
  'context',
  'projects',
  'testing',
  'tasks',
  'ui',
  'sidecar',
  'storage',
  'lifecycle',
  'panel'
] as const

export type PluginRpcCapability = (typeof PLUGIN_RPC_CAPABILITIES)[number]
export type PluginRpcKind = 'request' | 'response' | 'event'

export interface PluginRpcError {
  readonly code: string
  readonly message: string
  readonly data?: unknown
}

export interface PluginRpcRequest {
  readonly v: 1
  readonly id: string
  readonly kind: 'request'
  readonly capability: PluginRpcCapability
  readonly method: string
  readonly payload?: unknown
}

export interface PluginRpcResponse {
  readonly v: 1
  readonly id: string
  readonly kind: 'response'
  readonly capability: PluginRpcCapability
  readonly method: string
  readonly payload?: unknown
  readonly error?: PluginRpcError
}

export interface PluginRpcEvent {
  readonly v: 1
  readonly id: string
  readonly kind: 'event'
  readonly capability: PluginRpcCapability
  readonly method: string
  readonly payload?: unknown
}

export type PluginRpcMessage = PluginRpcRequest | PluginRpcResponse | PluginRpcEvent

const CAPABILITY_SET: ReadonlySet<string> = new Set(PLUGIN_RPC_CAPABILITIES)
const KINDS_SET: ReadonlySet<string> = new Set(['request', 'response', 'event'])

export function isPluginRpcMessage(raw: unknown): raw is PluginRpcMessage {
  if (!isRecord(raw)) return false
  if (raw['v'] !== PLUGIN_RPC_VERSION) return false
  if (!isNonEmptyString(raw['id']) || !isNonEmptyString(raw['method'])) return false
  if (typeof raw['kind'] !== 'string' || !KINDS_SET.has(raw['kind'])) return false
  return typeof raw['capability'] === 'string' && CAPABILITY_SET.has(raw['capability'])
}

export interface PluginContextApi {
  readonly pluginId: string
  readonly version: string
  readonly dataDir: string
  sharedDir(toolId: string, version: string): Promise<string | null>
  readonly capabilities: {
    has(cap: PluginPermission): boolean
    list(): readonly PluginPermission[]
  }
}

export interface PluginProjectsApi {
  getSnapshot(projectId: string): Promise<ProjectSnapshot | null>
  list(): Promise<readonly ProjectSnapshot[]>
  listAssets(
    projectId: string,
    filter?: ProjectAssetFilter
  ): Promise<readonly PluginProjectAssetEntry[]>
  resolveAssetMedia(projectId: string, relativePath: string): Promise<string | null>
}

export interface PluginTestingLaunchContext {
  readonly projectId: string
  readonly saveId: string
  readonly isolation: 'full' | 'worlds' | 'none'
}

export interface PluginTestingApi {
  listInstances(): Promise<readonly TestInstanceInfo[]>
  readonly mcdkBridge: {
    callTool(
      instanceId: string,
      tool: string,
      args?: Readonly<Record<string, unknown>>
    ): Promise<unknown>
    executeCode(instanceId: string, side: 'client' | 'server', code: string): Promise<unknown>
  }
  registerLaunchHook(hook: (ctx: PluginTestingLaunchContext) => Promise<void> | void): () => void
}

export interface PluginTaskStartSpec {
  readonly title: string
  readonly detail?: string
  readonly viewId?: string
}

export type PluginTaskPatch = Partial<
  Pick<TaskUpdate, 'progress' | 'detail' | 'rateText' | 'title'>
>

export interface PluginTaskFinishOutcome {
  readonly status: 'completed' | 'failed' | 'cancelled'
  readonly detail?: string
}

export interface PluginTasksApi {
  start(spec: PluginTaskStartSpec): Promise<string>
  progress(taskId: string, patch: PluginTaskPatch): Promise<void>
  log(taskId: string, line: string): Promise<void>
  finish(taskId: string, outcome: PluginTaskFinishOutcome): Promise<void>
  onCancel(taskId: string, cb: () => void | Promise<void>): () => void
}

export interface PluginUiApi {
  setViewSchema(viewId: string, schema: DeclarativeNode): Promise<void>
  postIframeMessage(viewId: string, msg: unknown): Promise<void>
  registerMediaArtifact(filePath: string, mimeType: string, viewId?: string): Promise<string>
}

export interface PluginSidecarHandle {
  readonly handleId: string
  readonly pid: number
}

export interface PluginSidecarOutputChunk {
  readonly stream: 'stdout' | 'stderr'
  readonly text: string
}

export interface PluginSidecarApi {
  spawn(specId: string, args?: readonly string[]): Promise<PluginSidecarHandle>
  kill(handleId: string): Promise<void>
  onOutput(handleId: string, cb: (chunk: PluginSidecarOutputChunk) => void): () => void
}

export interface PluginStorageApi {
  getState<T = unknown>(key: string): Promise<T | undefined>
  setState(key: string, val: unknown): Promise<void>
}

export interface PluginHostApi {
  readonly context: PluginContextApi
  readonly projects: PluginProjectsApi
  readonly testing: PluginTestingApi
  readonly tasks: PluginTasksApi
  readonly ui: PluginUiApi
  readonly sidecar: PluginSidecarApi
  readonly storage: PluginStorageApi
}
