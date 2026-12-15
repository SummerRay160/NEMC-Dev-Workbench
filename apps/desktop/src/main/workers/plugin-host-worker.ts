/** 插件宿主机子进程入口：运行在 Electron UtilityProcess 中，提供沙箱模块加载与双向 RPC 代理。 */
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { getHeapStatistics } from 'node:v8'
import {
  isPluginRpcMessage,
  PLUGIN_RPC_VERSION,
  type PluginHostApi,
  type PluginPermission,
  type PluginRpcCapability,
  type PluginRpcError,
  type PluginRpcEvent,
  type PluginRpcRequest,
  type PluginRpcResponse,
  type PluginSidecarHandle,
  type PluginSidecarOutputChunk,
  type PluginTestingLaunchContext,
  type ProjectSnapshot,
  type TestInstanceInfo
} from '@workbench/plugin-contract'

interface LegacyRequest {
  readonly id: number
  readonly kind: string
  readonly entryPath?: string
  readonly payload?: unknown
}

interface PluginInitPayload {
  readonly pluginId: string
  readonly version: string
  readonly entryPath: string
  readonly dataDir: string
  readonly grantedPermissions: readonly PluginPermission[]
}

interface LoadedPluginModule {
  readonly activate?: (api: PluginHostApi) => unknown
  readonly deactivate?: () => unknown
  readonly onMigrate?: (payload: unknown) => unknown
  readonly migrate?: (payload: unknown) => unknown
  readonly onCommand?: (commandId: string, ctx: { readonly projectId?: string | null }) => unknown
  readonly commands?: Readonly<
    Record<string, (ctx: { readonly projectId?: string | null }) => unknown>
  >
  readonly onViewAction?: (input: {
    readonly viewId: string
    readonly action: string
    readonly payload?: unknown
    readonly projectId?: string | null
  }) => unknown
  readonly onBeforeTestLaunch?: (ctx: PluginTestingLaunchContext) => unknown
  readonly onBeforeWriteBack?: (ctx: unknown) => unknown
  readonly onInstanceEnded?: (ctx: unknown) => unknown
  readonly onMcpToolCall?: (toolName: string, args: unknown) => unknown
  readonly mcpTools?: Readonly<Record<string, (args: unknown) => unknown>>
}

interface WorkerPort {
  on(event: 'message', listener: (event: { readonly data: unknown }) => void): void
  postMessage(message: unknown): void
}

interface PendingHostCall {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

interface HarnessState {
  readonly port: WorkerPort
  readonly pendingHostCalls: Map<string, PendingHostCall>
  readonly launchHooks: Set<(ctx: PluginTestingLaunchContext) => Promise<void> | void>
  readonly taskCancelHandlers: Map<string, Set<() => void | Promise<void>>>
  readonly sidecarOutputHandlers: Map<string, Set<(chunk: PluginSidecarOutputChunk) => void>>
  module: LoadedPluginModule | null
  hostApi: PluginHostApi | null
}

const HOST_CALL_TIMEOUT_MS = 30_000
const makeRpcError = (errCode: string, message: string): PluginRpcError => ({
  code: errCode,
  message
})

function readStats(): Record<string, unknown> {
  const heap = getHeapStatistics()
  return {
    argv: process.argv,
    execArgv: process.execArgv,
    heapSizeLimitBytes: heap.heap_size_limit,
    heapSizeLimitMb: Math.round((heap.heap_size_limit / (1024 * 1024)) * 100) / 100,
    nodeVersion: process.version,
    pid: process.pid
  }
}

function isLegacyRequest(data: unknown): data is LegacyRequest {
  if (!data || typeof data !== 'object') return false
  const candidate = data as { readonly id?: unknown; readonly kind?: unknown }
  return typeof candidate.id === 'number' && typeof candidate.kind === 'string'
}

async function handleLegacyRequest(port: WorkerPort, req: LegacyRequest): Promise<void> {
  const replyOk = (result: unknown): void => port.postMessage({ id: req.id, ok: true, result })
  try {
    if (req.kind === 'ping') return replyOk({ pong: true, pid: process.pid })
    if (req.kind === 'stats') return replyOk(readStats())
    if (req.kind === 'load-external' && req.entryPath) {
      const mod = (await import(/* @vite-ignore */ pathToFileURL(req.entryPath).href)) as {
        readonly run?: (payload: unknown) => unknown
      }
      if (typeof mod.run !== 'function') throw new Error('插件入口未导出 run 函数')
      return replyOk(await mod.run(req.payload))
    }
    if (req.kind === 'shutdown') {
      replyOk(null)
      process.exit(0)
    }
    port.postMessage({ id: req.id, ok: false, error: '未知的子进程指令' })
  } catch (error) {
    port.postMessage({
      id: req.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    })
  }
}

async function loadPluginEntry(entryPath: string): Promise<LoadedPluginModule> {
  const unwrap = (raw: unknown): LoadedPluginModule => {
    const rec = raw as { readonly default?: unknown }
    return (
      rec?.default && typeof rec.default === 'object' ? rec.default : (raw ?? {})
    ) as LoadedPluginModule
  }
  const loadCjs = (): LoadedPluginModule => unwrap(createRequire(import.meta.url)(entryPath))
  if (entryPath.toLowerCase().endsWith('.cjs')) return loadCjs()
  try {
    return unwrap(await import(/* @vite-ignore */ pathToFileURL(entryPath).href))
  } catch (esmError) {
    try {
      return loadCjs()
    } catch {
      throw esmError
    }
  }
}

function callHost<T = unknown>(
  state: HarnessState,
  capability: PluginRpcCapability,
  method: string
): (payload?: unknown) => Promise<T> {
  return (payload?: unknown) => {
    const id = randomUUID()
    const env: PluginRpcRequest = {
      v: PLUGIN_RPC_VERSION,
      id,
      kind: 'request',
      capability,
      method,
      payload
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        state.pendingHostCalls.delete(id)
        reject(new Error(`宿主能力调用超时：${capability}.${method}`))
      }, HOST_CALL_TIMEOUT_MS)
      state.pendingHostCalls.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      try {
        state.port.postMessage(env)
      } catch (error) {
        clearTimeout(timer)
        state.pendingHostCalls.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }
}

function addSubscribedHandler<K, V>(map: Map<K, Set<V>>, key: K, handler: V): () => void {
  const bucket = map.get(key) ?? new Set<V>()
  bucket.add(handler)
  map.set(key, bucket)
  return () => {
    const current = map.get(key)
    if (!current) return
    current.delete(handler)
    if (current.size === 0) map.delete(key)
  }
}

function createHostApi(state: HarnessState, init: PluginInitPayload): PluginHostApi {
  const perms = new Set<PluginPermission>(init.grantedPermissions)
  const invoke = <T = unknown>(cap: PluginRpcCapability, method: string, payload?: unknown) =>
    callHost<T>(state, cap, method)(payload)
  return {
    context: {
      pluginId: init.pluginId,
      version: init.version,
      dataDir: init.dataDir,
      sharedDir: (toolId, version) =>
        invoke<string | null>('context', 'sharedDir', { toolId, version }),
      capabilities: { has: (cap) => perms.has(cap), list: () => [...perms] }
    },
    projects: createProjectsHostApi(invoke),
    testing: {
      listInstances: () => invoke<readonly TestInstanceInfo[]>('testing', 'listInstances'),
      mcdkBridge: {
        callTool: (instanceId, tool, args) =>
          invoke('testing', 'mcdkBridge.callTool', { instanceId, tool, args }),
        executeCode: (instanceId, side, code) =>
          invoke('testing', 'mcdkBridge.executeCode', { instanceId, side, code })
      },
      registerLaunchHook: (hook) => {
        state.launchHooks.add(hook)
        return () => state.launchHooks.delete(hook)
      }
    },
    tasks: createTasksHostApi(state, invoke),
    ui: createUiHostApi(invoke),
    sidecar: {
      spawn: (specId: string, args?: readonly string[]) =>
        invoke<PluginSidecarHandle>('sidecar', 'spawn', { specId, args }),
      kill: (handleId: string) => invoke<void>('sidecar', 'kill', { handleId }),
      onOutput: (handleId, cb) => addSubscribedHandler(state.sidecarOutputHandlers, handleId, cb)
    },
    storage: {
      getState: <T = unknown>(key: string) => invoke<T | undefined>('storage', 'getState', { key }),
      setState: (key: string, val: unknown) =>
        invoke<void>('storage', 'setState', { key, value: val })
    }
  }
}

type HostInvoker = <T = unknown>(
  cap: PluginRpcCapability,
  method: string,
  payload?: unknown
) => Promise<T>

function createTasksHostApi(state: HarnessState, invoke: HostInvoker): PluginHostApi['tasks'] {
  return {
    start: (spec) => invoke('tasks', 'start', spec),
    progress: (taskId, patch) => invoke('tasks', 'progress', { taskId, patch }),
    log: (taskId, line) => invoke('tasks', 'log', { taskId, line }),
    finish: (taskId, outcome) => invoke('tasks', 'finish', { taskId, outcome }),
    onCancel: (taskId, cb) => addSubscribedHandler(state.taskCancelHandlers, taskId, cb)
  }
}

function createUiHostApi(invoke: HostInvoker): PluginHostApi['ui'] {
  return {
    setViewSchema: (viewId, schema) => invoke('ui', 'setViewSchema', { viewId, schema }),
    postIframeMessage: (viewId, message) => invoke('ui', 'postIframeMessage', { viewId, message }),
    registerMediaArtifact: (filePath, mimeType, viewId) =>
      invoke('ui', 'registerMediaArtifact', { filePath, mimeType, ...(viewId ? { viewId } : {}) })
  }
}

function createProjectsHostApi(invoke: HostInvoker): PluginHostApi['projects'] {
  return {
    getSnapshot: (projectId) =>
      invoke<ProjectSnapshot | null>('projects', 'getSnapshot', { projectId }),
    list: () => invoke<readonly ProjectSnapshot[]>('projects', 'list'),
    listAssets: (projectId, filter) => invoke('projects', 'listAssets', { projectId, filter }),
    resolveAssetMedia: (projectId, relativePath) =>
      invoke('projects', 'resolveAssetMedia', { projectId, relativePath })
  }
}

type MethodHandler = (state: HarnessState, payload: unknown) => Promise<unknown> | unknown

const LIFECYCLE_HANDLERS: Readonly<Record<string, MethodHandler>> = {
  async init(state, payload) {
    const init = payload as PluginInitPayload
    state.hostApi = createHostApi(state, init)
    state.module = await loadPluginEntry(init.entryPath)
    return { initialized: true }
  },
  async activate(state) {
    if (!state.hostApi) throw new Error('插件尚未初始化')
    return await state.module?.activate?.(state.hostApi)
  },
  async deactivate(state) {
    const result = await state.module?.deactivate?.()
    state.launchHooks.clear()
    state.taskCancelHandlers.clear()
    state.sidecarOutputHandlers.clear()
    return result
  },
  async migrate(state, payload) {
    const mod = state.module
    return await (mod?.onMigrate ? mod.onMigrate(payload) : mod?.migrate?.(payload))
  },
  async beforeTestLaunch(state, payload) {
    const ctx = payload as PluginTestingLaunchContext
    for (const hook of [...state.launchHooks]) await hook(ctx)
    return await state.module?.onBeforeTestLaunch?.(ctx)
  },
  beforeWriteBack: (state, payload) => state.module?.onBeforeWriteBack?.(payload),
  instanceEnded: (state, payload) => state.module?.onInstanceEnded?.(payload),
  async mcpToolCall(state, payload) {
    const mod = state.module
    const call = payload as { readonly toolName: string; readonly args: unknown }
    if (mod?.onMcpToolCall) return await mod.onMcpToolCall(call.toolName, call.args)
    const fn = mod?.mcpTools?.[call.toolName]
    if (!fn) throw new Error(`插件未实现 MCP 工具：${call.toolName}`)
    return await fn(call.args)
  }
}

const PANEL_HANDLERS: Readonly<Record<string, MethodHandler>> = {
  async command(state, payload) {
    const mod = state.module
    const input = payload as { readonly commandId: string; readonly projectId?: string | null }
    if (mod?.onCommand) return await mod.onCommand(input.commandId, { projectId: input.projectId })
    const fn = mod?.commands?.[input.commandId]
    if (!fn) throw new Error(`插件未注册命令：${input.commandId}`)
    return await fn({ projectId: input.projectId })
  },
  async viewAction(state, payload) {
    const input = payload as {
      readonly viewId: string
      readonly action: string
      readonly payload?: unknown
      readonly projectId?: string | null
    }
    if (!state.module?.onViewAction) throw new Error('插件未实现 onViewAction 处理函数')
    return await state.module.onViewAction(input)
  }
}

async function handleRpcRequest(state: HarnessState, req: PluginRpcRequest): Promise<void> {
  try {
    const table =
      req.capability === 'lifecycle'
        ? LIFECYCLE_HANDLERS
        : req.capability === 'panel'
          ? PANEL_HANDLERS
          : null
    const handler = table?.[req.method]
    if (!handler) throw new Error(`Worker 不支持能力调用：${req.capability}.${req.method}`)
    const payload = await handler(state, req.payload)
    state.port.postMessage({
      v: PLUGIN_RPC_VERSION,
      id: req.id,
      kind: 'response',
      capability: req.capability,
      method: req.method,
      payload
    } satisfies PluginRpcResponse)
  } catch (error) {
    state.port.postMessage({
      v: PLUGIN_RPC_VERSION,
      id: req.id,
      kind: 'response',
      capability: req.capability,
      method: req.method,
      error: makeRpcError('worker_error', error instanceof Error ? error.message : String(error))
    } satisfies PluginRpcResponse)
  }
}

function handleHostResponse(state: HarnessState, res: PluginRpcResponse): void {
  const pending = state.pendingHostCalls.get(res.id)
  if (!pending) return
  clearTimeout(pending.timer)
  state.pendingHostCalls.delete(res.id)
  if (res.error) return pending.reject(new Error(res.error.message || '宿主调用失败'))
  pending.resolve(res.payload)
}

function handleSidecarOutputEvent(state: HarnessState, raw: Record<string, unknown>): void {
  if (
    typeof raw.handleId !== 'string' ||
    (raw.stream !== 'stdout' && raw.stream !== 'stderr') ||
    typeof raw.text !== 'string'
  ) {
    return
  }
  const chunk: PluginSidecarOutputChunk = { stream: raw.stream, text: raw.text }
  for (const cb of [...(state.sidecarOutputHandlers.get(raw.handleId) ?? [])]) cb(chunk)
}

function handleHostEvent(state: HarnessState, ev: PluginRpcEvent): void {
  const raw = (ev.payload ?? {}) as Record<string, unknown>
  if (ev.capability === 'tasks' && ev.method === 'cancelled' && typeof raw.taskId === 'string') {
    for (const cb of [...(state.taskCancelHandlers.get(raw.taskId) ?? [])]) {
      void Promise.resolve(cb()).catch(() => undefined)
    }
    return
  }
  if (ev.capability === 'sidecar' && ev.method === 'output') {
    handleSidecarOutputEvent(state, raw)
  }
}

const parentPort = process.parentPort as WorkerPort | undefined

if (parentPort) {
  const state: HarnessState = {
    port: parentPort,
    pendingHostCalls: new Map(),
    launchHooks: new Set(),
    taskCancelHandlers: new Map(),
    sidecarOutputHandlers: new Map(),
    module: null,
    hostApi: null
  }
  parentPort.on('message', (event) => {
    if (isLegacyRequest(event.data)) return void handleLegacyRequest(parentPort, event.data)
    if (!isPluginRpcMessage(event.data)) return
    if (event.data.kind === 'request') return void handleRpcRequest(state, event.data)
    if (event.data.kind === 'response') return handleHostResponse(state, event.data)
    handleHostEvent(state, event.data)
  })
}
