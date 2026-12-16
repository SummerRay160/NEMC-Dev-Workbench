/** 插件模块依赖端口与跨模块窄适配器类型定义（严禁在模块内直接导入 Electron 或其他业务模块）。 */
import type {
  JsonSchemaObject,
  PluginCommandContribution,
  PluginPermission,
  PluginProjectAssetEntry,
  PluginRpcCapability,
  PluginSidecarHandle,
  PluginSidecarOutputChunk,
  PluginWindowStyleOverride,
  ProjectAssetFilter,
  ProjectSnapshot,
  TestInstanceInfo
} from '@workbench/plugin-contract'
import type { Result } from '@workbench/shared'
import type {
  StudioEditorPluginDockSpec,
  StudioEditorPluginDomainSpec
} from '../../../shared/dto/studio-editor.model-anim'
import type { Logger } from '../../infra/logger'
import type { Publish } from '../../ipc/events'

interface WorkerStartInput {
  readonly pluginId: string
  readonly version: string
  readonly entryPath: string
  readonly dataDir: string
  readonly grantedPermissions: readonly PluginPermission[]
  readonly memoryMb?: number
}

export interface PluginHostCallInput {
  readonly pluginId: string
  readonly capability: PluginRpcCapability
  readonly method: string
  readonly payload: unknown
}

export interface PluginWorkerFaultInfo {
  readonly pluginId: string
  readonly reason: string
  readonly crashCount: number
}

interface PluginWorkerCallInput {
  readonly capability: PluginRpcCapability
  readonly method: string
  readonly payload?: unknown
}

export interface PluginWorkerCallOptions {
  readonly timeoutMs?: number
}

export interface PluginWorkerHostCallbacks {
  readonly maxActiveWorkers?: number
  readonly activateTimeoutMs?: number
  readonly deactivateTimeoutMs?: number
  readonly idleTimeoutMs?: number
  readonly crashWindowMs?: number
  readonly crashThreshold?: number
  readonly isIdle?: (pluginId: string) => boolean
  readonly onHostCall: (call: PluginHostCallInput) => Promise<unknown>
  readonly onPluginEvent?: (event: PluginHostCallInput) => void
  readonly onFaulted?: (fault: PluginWorkerFaultInfo) => void
  readonly onIdleShutdown?: (pluginId: string) => void
  readonly onUnexpectedExit?: (pluginId: string, code: number) => void
}

export interface PluginWorkerHostPort {
  startWorker(options: WorkerStartInput): Promise<{ readonly pid: number | null }>
  stopWorker(pluginId: string): Promise<void>
  callPlugin<T = unknown>(
    pluginId: string,
    call: PluginWorkerCallInput,
    options?: PluginWorkerCallOptions
  ): Promise<T>
  notifyPlugin(pluginId: string, event: PluginWorkerCallInput): void
  touchActivity(pluginId: string): void
  isRunning(pluginId: string): boolean
  workerPid(pluginId: string): number | null
  activePluginIds(): readonly string[]
  activeCount(): number
  resetFault(pluginId: string): void
  killAll(): Promise<void>
  dispose(): void
}

interface NetFetchTextOptions {
  readonly etag?: string | null
  readonly maxBytes?: number
  readonly timeoutMs?: number
  readonly accept?: string
  readonly signal?: AbortSignal
}

interface NetTextResult {
  readonly status: number
  readonly notModified: boolean
  readonly text: string
  readonly etag: string | null
  readonly finalUrl: string
}

interface NetDownloadOptions {
  readonly expectedSha256?: string | null
  readonly maxBytes?: number
  readonly timeoutMs?: number
  readonly onProgress?: (received: number, total: number) => void
  readonly signal?: AbortSignal
}

interface NetDownloadResult {
  readonly size: number
  readonly sha256: string
  readonly finalUrl: string
}

export interface PluginNetPort {
  fetchText(url: string, options?: NetFetchTextOptions): Promise<NetTextResult>
  downloadFile(
    url: string,
    destFile: string,
    options?: NetDownloadOptions
  ): Promise<NetDownloadResult>
}

interface SidecarSpawnOptions {
  readonly pluginId: string
  readonly specId: string
  readonly executablePath: string
  readonly allowedRoots: readonly string[]
  readonly args?: readonly string[]
  readonly cwd?: string
  readonly expectedSha256?: string | null
  readonly onOutput?: (chunk: PluginSidecarOutputChunk) => void
  readonly onExit?: (code: number | null) => void
}

interface PluginSidecarEntry {
  readonly handleId: string
  readonly pluginId: string
  readonly specId: string
  readonly pid: number
}

interface PluginSidecarPort {
  spawn(options: SidecarSpawnOptions): Promise<PluginSidecarHandle>
  kill(handleId: string): Promise<void>
  killForPlugin(pluginId: string): Promise<void>
  killAll(): Promise<void>
  activeCount(pluginId?: string): number
  activeHandles(): readonly PluginSidecarEntry[]
}

interface RegisterMediaArtifactInput {
  readonly pluginId: string
  readonly viewId?: string
  readonly filePath: string
  readonly mimeType: string
  readonly allowedRoots?: readonly string[]
}

interface MediaArtifactFilter {
  readonly pluginId?: string
  readonly viewId?: string
  readonly token?: string
}

interface PluginProtocolsPort {
  setPluginRoots(roots: ReadonlyMap<string, string> | Readonly<Record<string, string>>): void
  setIconRoots(roots: ReadonlyMap<string, string> | Readonly<Record<string, string>>): void
  setPreviewIconRoot(previewId: string, rootDir: string | null): void
  setIconCacheDir(dir: string): void
  registerMediaArtifact(input: RegisterMediaArtifactInput): Promise<string>
  revokeMediaArtifacts(filter?: MediaArtifactFilter): void
}

interface PluginsTestingPort {
  listInstances(): Promise<readonly TestInstanceInfo[]>
  callMcdkTool(
    instanceId: string,
    tool: string,
    args?: Readonly<Record<string, unknown>>
  ): Promise<unknown>
  executeMcdkCode(instanceId: string, side: 'client' | 'server', code: string): Promise<unknown>
  isDllInUse(dllPath: string): Promise<boolean>
}

interface PluginsProjectsPort {
  getSnapshot(projectId: string): Promise<ProjectSnapshot | null>
  listSnapshots?(): Promise<readonly ProjectSnapshot[]>
  listProjectAssets?(
    projectId: string,
    filter?: ProjectAssetFilter
  ): Promise<readonly PluginProjectAssetEntry[]>
  resolveProjectAssetFile?(
    projectId: string,
    relativePath: string
  ): Promise<{ readonly filePath: string; readonly mimeType: string } | null>
}

interface PluginsDialogsPort {
  chooseArchive(): Promise<Result<string>>
  chooseDevDir(): Promise<Result<string>>
}

export interface PluginsDeps {
  readonly createWorkerHost: (callbacks: PluginWorkerHostCallbacks) => PluginWorkerHostPort
  readonly net: PluginNetPort
  readonly sidecar: PluginSidecarPort
  readonly protocols: PluginProtocolsPort
  readonly githubToken?: () => Promise<string | null>
  readonly testing: PluginsTestingPort
  readonly projects: PluginsProjectsPort
  readonly dialogs: PluginsDialogsPort
  readonly openToolWindow: (
    pluginId: string,
    viewId: string,
    projectId?: string | null
  ) => Promise<string> | string
  readonly closePluginWindows?: (pluginId: string) => void
  readonly publish: Publish
  readonly onPluginsChanged?: () => void
  readonly storageRoot: () => Promise<Result<string>>
  readonly userDataDir: string
  readonly logger: Logger
  readonly appVersion: string
  readonly platform?: NodeJS.Platform
  readonly arch?: 'x64' | 'x86' | 'arm64'
  readonly now?: () => number
  readonly marketMirrorPrefix?: () => Promise<string | null>
  readonly marketPublicKeys?: readonly string[]
  readonly mcdkVersion?: () => Promise<string | null>
  readonly devpackVersion?: () => Promise<string | null>
  readonly mcpPermissions?: () => Promise<Readonly<Record<string, 'allow' | 'ask' | 'deny'>>>
  readonly maxActiveWorkers?: number
}

export interface PluginLaunchContextInput {
  readonly projectId: string
  readonly saveId: string
  readonly isolation: 'full' | 'worlds' | 'none'
  readonly mcdkVersion?: string | null
  readonly devpackVersion?: string | null
  readonly safeMode?: boolean
}

export interface ContributedAuxPack {
  readonly pluginId: string
  readonly packId: string
  readonly kind: 'behavior' | 'resource'
  readonly path: string
  readonly worldStateImpact: 'none' | 'ephemeral' | 'mutating'
  readonly hotReload: boolean
}

export interface ContributedMcdkPlugin {
  readonly pluginId: string
  readonly mcdkId: string | null
  readonly dllPath: string
  readonly injectionMode: 'config' | 'env'
  readonly priority: number
  readonly defaultConfig: Readonly<Record<string, unknown>>
}

interface PluginLaunchContributions {
  readonly activePluginIds: readonly string[]
  readonly packs: readonly ContributedAuxPack[]
  readonly mcdkPlugins: readonly ContributedMcdkPlugin[]
  readonly windowStyle: PluginWindowStyleOverride | null
  readonly optionsTxt: Readonly<Record<string, string | number | boolean>>
}

export interface PluginTestEndedInput {
  readonly projectId: string
  readonly saveId: string
  readonly instanceId: string
  readonly exitCode: number | null
  readonly readyCount: number
  readonly stopped: boolean
}

export interface PluginWriteBackContextInput {
  readonly projectId: string
  readonly saveId: string
  readonly usedPluginIds?: readonly string[]
  readonly confirmMutating?: boolean
}

export interface TestingPluginsPort {
  getLaunchContributions(ctx: PluginLaunchContextInput): Promise<Result<PluginLaunchContributions>>
  notifyTestEnded(event: PluginTestEndedInput): Promise<void>
  notifyBeforeWriteBack(
    ctx: PluginWriteBackContextInput
  ): Promise<
    Result<{ readonly hasMutatingPlugin: boolean; readonly mutatingPluginIds: readonly string[] }>
  >
}

export interface DynamicMcpToolDescriptor {
  readonly pluginId: string
  readonly toolName: string
  readonly rawName: string
  readonly title: string
  readonly description: string
  readonly risk: 'read' | 'local' | 'write'
  readonly inputSchema: JsonSchemaObject
}

export interface McpPluginsPort {
  listDynamicMcpTools(): readonly DynamicMcpToolDescriptor[]
  callDynamicMcpTool(pluginId: string, toolName: string, args: unknown): Promise<Result<unknown>>
}

export interface EditorPluginsPort {
  listEditorSlots(): {
    readonly domains: readonly StudioEditorPluginDomainSpec[]
    readonly dockPanels: readonly StudioEditorPluginDockSpec[]
  }
  listCommands(): readonly (PluginCommandContribution & { readonly pluginId: string })[]
}

export interface QuitPluginsPort {
  activeTaskCount(): number
  stopAllTasks(): Promise<void>
}
