/** Tier 1 Worker 到宿主的 JSON-RPC 回调调度与权限隔离桥。 */
import { isAbsolute, resolve } from 'node:path'
import type {
  PluginManifest,
  PluginPermission,
  PluginTaskFinishOutcome,
  PluginTaskPatch,
  PluginTaskStartSpec,
  ProjectAssetFilter
} from '@workbench/plugin-contract'
import { isOk } from '@workbench/shared'
import type { PluginHostCallInput, PluginsDeps } from '../plugins.ports'
import {
  findInstalledSharedTool,
  isWithinPath,
  pluginDataDir,
  resolveSafeInside,
  type PersistedPluginRecord,
  type PluginKvStore
} from '../storage'
import { emitViewUpdated, type PanelBridge } from './panels'
import { listProjectAssetsForPlugin, resolveProjectAssetMediaForPlugin } from './project-assets'
import type { TaskRegistry } from './tasks'

interface RpcBridgeContext {
  readonly deps: PluginsDeps
  readonly tasks: TaskRegistry
  readonly panels: PanelBridge
  readonly kvStore: PluginKvStore
  readonly getBaseRoot: () => string
  readonly getPlugin: (pluginId: string) => Promise<{
    readonly record: PersistedPluginRecord
    readonly manifest: PluginManifest
    readonly rootDir: string
  } | null>
  readonly notifySidecarOutput: (
    pluginId: string,
    payload: {
      readonly handleId: string
      readonly stream: 'stdout' | 'stderr'
      readonly text: string
    }
  ) => void
}

function requirePermission(record: PersistedPluginRecord, perm: PluginPermission): void {
  if (!record.grantedPermissions.includes(perm)) {
    throw new Error(`插件 ${record.id} 未获得权限 ${perm}`)
  }
}

function requireObj(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('RPC 参数必须为对象')
  }
  return payload as Record<string, unknown>
}

function requireStr(obj: Record<string, unknown>, key: string): string {
  const val = obj[key]
  if (typeof val !== 'string' || val.length === 0) throw new Error(`缺少有效字段 ${key}`)
  return val
}

interface LoadedPluginInfo {
  readonly record: PersistedPluginRecord
  readonly manifest: PluginManifest
  readonly rootDir: string
}

async function handleContextCall(input: {
  readonly ctx: RpcBridgeContext
  readonly info: LoadedPluginInfo
  readonly method: string
  readonly payload: unknown
}): Promise<unknown> {
  if (input.method !== 'sharedDir') throw new Error(`不支持的 context 方法：${input.method}`)
  const obj = requireObj(input.payload)
  const toolId = requireStr(obj, 'toolId')
  const version = requireStr(obj, 'version')
  const declared = input.info.manifest.contributes?.sharedTools?.some(
    (t) => t.id === toolId && t.version === version
  )
  if (!declared) return null
  return findInstalledSharedTool(input.ctx.getBaseRoot(), toolId, version)
}

async function handleTestingCall(input: {
  readonly ctx: RpcBridgeContext
  readonly record: PersistedPluginRecord
  readonly method: string
  readonly payload: unknown
}): Promise<unknown> {
  const { ctx, record, method, payload } = input
  if (method === 'listInstances') {
    const canRead =
      record.grantedPermissions.includes('testing:mcdk-bridge') ||
      record.grantedPermissions.includes('testing:mcdk-execute')
    if (!canRead) throw new Error(`插件 ${record.id} 未获得测试桥接权限`)
    return ctx.deps.testing.listInstances()
  }
  const obj = requireObj(payload)
  if (method === 'mcdkBridge.callTool') {
    requirePermission(record, 'testing:mcdk-bridge')
    const instanceId = requireStr(obj, 'instanceId')
    const tool = requireStr(obj, 'tool')
    const args = obj['args'] as Readonly<Record<string, unknown>> | undefined
    return ctx.deps.testing.callMcdkTool(instanceId, tool, args)
  }
  if (method === 'mcdkBridge.executeCode') {
    requirePermission(record, 'testing:mcdk-execute')
    const instanceId = requireStr(obj, 'instanceId')
    const side = obj['side'] === 'server' ? 'server' : 'client'
    const code = requireStr(obj, 'code')
    return ctx.deps.testing.executeMcdkCode(instanceId, side, code)
  }
  throw new Error(`不支持的 testing 方法：${method}`)
}

async function handleTasksCall(input: {
  readonly ctx: RpcBridgeContext
  readonly record: PersistedPluginRecord
  readonly method: string
  readonly payload: unknown
}): Promise<unknown> {
  const { ctx, record, method, payload } = input
  const obj = requireObj(payload)
  if (method === 'start') {
    return ctx.tasks.start(record.id, record.name, obj as unknown as PluginTaskStartSpec)
  }
  const taskId = requireStr(obj, 'taskId')
  if (method === 'progress') {
    ctx.tasks.progress(record.id, taskId, (obj['patch'] ?? {}) as PluginTaskPatch)
    return null
  }
  if (method === 'log') {
    ctx.tasks.log(record.id, taskId, typeof obj['line'] === 'string' ? obj['line'] : '')
    return null
  }
  if (method === 'finish') {
    ctx.tasks.finish(
      record.id,
      taskId,
      (obj['outcome'] ?? { status: 'completed' }) as PluginTaskFinishOutcome
    )
    return null
  }
  throw new Error(`不支持的 tasks 方法：${method}`)
}

async function handleSetViewSchema(
  ctx: RpcBridgeContext,
  info: LoadedPluginInfo,
  obj: Record<string, unknown>
): Promise<null> {
  const viewId = requireStr(obj, 'viewId')
  const view = info.manifest.contributes?.views?.find((v) => v.id === viewId)
  if (!view) throw new Error(`插件未声明视图 ${viewId}`)
  const setRes = ctx.panels.setDynamicSchema(info.record.id, viewId, obj['schema'])
  if (!isOk(setRes)) throw new Error(setRes.message)
  const state = await ctx.panels.buildViewState({
    record: info.record,
    manifest: info.manifest,
    rootDir: info.rootDir,
    view
  })
  if (isOk(state)) emitViewUpdated(ctx.deps.publish, state.value)
  return null
}

async function handleRegisterMedia(
  ctx: RpcBridgeContext,
  info: LoadedPluginInfo,
  obj: Record<string, unknown>
): Promise<string> {
  const filePath = requireStr(obj, 'filePath')
  const mimeType = requireStr(obj, 'mimeType')
  const dataDir = pluginDataDir(ctx.getBaseRoot(), info.record.id)
  const resolved = isAbsolute(filePath) ? resolve(filePath) : resolve(dataDir, filePath)
  if (!isWithinPath(dataDir, resolved) && !isWithinPath(info.rootDir, resolved)) {
    throw new Error('媒体产物路径必须在插件数据或包目录内')
  }
  const viewId =
    typeof obj['viewId'] === 'string' && obj['viewId'].trim().length > 0 ? obj['viewId'] : undefined
  return ctx.deps.protocols.registerMediaArtifact({
    pluginId: info.record.id,
    ...(viewId ? { viewId } : {}),
    filePath: resolved,
    mimeType,
    allowedRoots: [dataDir, info.rootDir]
  })
}

async function handleUiCall(input: {
  readonly ctx: RpcBridgeContext
  readonly info: LoadedPluginInfo
  readonly method: string
  readonly payload: unknown
}): Promise<unknown> {
  const { ctx, info, method, payload } = input
  const obj = requireObj(payload)
  if (method === 'setViewSchema') return handleSetViewSchema(ctx, info, obj)
  if (method === 'postIframeMessage') {
    ctx.deps.publish('plugins:iframe-message', {
      pluginId: info.record.id,
      viewId: requireStr(obj, 'viewId'),
      message: obj['message']
    })
    return null
  }
  if (method === 'registerMediaArtifact') return handleRegisterMedia(ctx, info, obj)
  throw new Error(`不支持的 ui 方法：${method}`)
}

async function handleSidecarSpawn(input: {
  readonly ctx: RpcBridgeContext
  readonly handleOwners: Map<string, string>
  readonly info: LoadedPluginInfo
  readonly obj: Record<string, unknown>
}): Promise<unknown> {
  const { ctx, handleOwners, info, obj } = input
  const specId = requireStr(obj, 'specId')
  const spec = info.manifest.contributes?.sidecar?.find((s) => s.id === specId)
  if (!spec) throw new Error(`插件未声明 Sidecar：${specId}`)
  const platform = ctx.deps.platform ?? process.platform
  if (spec.platforms && !spec.platforms.includes(platform as 'win32')) {
    throw new Error(`当前平台不支持 Sidecar：${specId}`)
  }
  const exeRes = await resolveSafeInside(info.rootDir, spec.executable)
  if (!isOk(exeRes)) throw new Error(exeRes.message)
  const rawArgs = obj['args']
  const extraArgs = Array.isArray(rawArgs)
    ? rawArgs.filter((a): a is string => typeof a === 'string')
    : []
  const dataDir = pluginDataDir(ctx.getBaseRoot(), info.record.id)
  let spawnedId: string | null = null
  let exitedEarly = false
  const handle = await ctx.deps.sidecar.spawn({
    pluginId: info.record.id,
    specId,
    executablePath: exeRes.value,
    allowedRoots: [info.rootDir],
    args: [...(spec.argsTemplate ?? []), ...extraArgs],
    cwd: dataDir,
    expectedSha256: spec.sha256 ?? null,
    onOutput: (chunk) =>
      ctx.notifySidecarOutput(info.record.id, {
        handleId: spawnedId ?? handle.handleId,
        ...chunk
      }),
    onExit: () => {
      if (spawnedId) handleOwners.delete(spawnedId)
      else exitedEarly = true
    }
  })
  spawnedId = handle.handleId
  if (!exitedEarly) handleOwners.set(handle.handleId, info.record.id)
  return handle
}

async function handleSidecarCall(input: {
  readonly ctx: RpcBridgeContext
  readonly handleOwners: Map<string, string>
  readonly info: LoadedPluginInfo
  readonly method: string
  readonly payload: unknown
}): Promise<unknown> {
  const { ctx, handleOwners, info, method, payload } = input
  requirePermission(info.record, 'sidecar:spawn')
  const obj = requireObj(payload)
  if (method === 'kill') {
    const handleId = requireStr(obj, 'handleId')
    if (handleOwners.get(handleId) !== info.record.id) throw new Error('无权停止该 Sidecar 句柄')
    handleOwners.delete(handleId)
    await ctx.deps.sidecar.kill(handleId)
    return null
  }
  if (method === 'spawn') return handleSidecarSpawn({ ctx, handleOwners, info, obj })
  throw new Error(`不支持的 sidecar 方法：${method}`)
}

async function handleProjectsCall(input: {
  readonly ctx: RpcBridgeContext
  readonly record: PersistedPluginRecord
  readonly method: string
  readonly payload: unknown
}): Promise<unknown> {
  const { ctx, record, method, payload } = input
  requirePermission(record, 'fs:project-read')
  if (method === 'list') {
    return ctx.deps.projects.listSnapshots ? ctx.deps.projects.listSnapshots() : []
  }
  const obj = requireObj(payload)
  const projectId = requireStr(obj, 'projectId')
  if (method === 'getSnapshot') return ctx.deps.projects.getSnapshot(projectId)
  if (method === 'listAssets') {
    const res = await listProjectAssetsForPlugin(
      ctx.deps.projects,
      projectId,
      obj['filter'] as ProjectAssetFilter | undefined
    )
    if (!isOk(res)) throw new Error(res.message)
    return res.value
  }
  if (method === 'resolveAssetMedia') {
    const relativePath = typeof obj['relativePath'] === 'string' ? obj['relativePath'] : ''
    const viewId = typeof obj['viewId'] === 'string' ? obj['viewId'] : undefined
    const res = await resolveProjectAssetMediaForPlugin({
      projects: ctx.deps.projects,
      protocols: ctx.deps.protocols,
      pluginId: record.id,
      projectId,
      relativePath,
      viewId
    })
    if (!isOk(res)) throw new Error(res.message)
    return res.value
  }
  throw new Error(`不支持的 projects 方法：${method}`)
}

export function createHostRpcHandler(
  ctx: RpcBridgeContext
): (call: PluginHostCallInput) => Promise<unknown> {
  const handleOwners = new Map<string, string>()

  return async ({ pluginId, capability, method, payload }) => {
    const loaded = await ctx.getPlugin(pluginId)
    if (!loaded) throw new Error(`插件 ${pluginId} 不存在或未就绪`)
    const { record } = loaded
    if (capability === 'context') return handleContextCall({ ctx, info: loaded, method, payload })
    if (capability === 'projects') return handleProjectsCall({ ctx, record, method, payload })
    if (capability === 'testing') return handleTestingCall({ ctx, record, method, payload })
    if (capability === 'tasks') return handleTasksCall({ ctx, record, method, payload })
    if (capability === 'ui') return handleUiCall({ ctx, info: loaded, method, payload })
    if (capability === 'sidecar') {
      return handleSidecarCall({ ctx, handleOwners, info: loaded, method, payload })
    }
    if (capability === 'storage') {
      requirePermission(record, 'fs:data')
      const obj = requireObj(payload)
      const key = requireStr(obj, 'key')
      if (method === 'getState') return ctx.kvStore.getState(pluginId, key)
      if (method === 'setState') return ctx.kvStore.setState(pluginId, key, obj['value'])
    }
    throw new Error(`不支持的宿主回调能力：${capability}.${method}`)
  }
}
