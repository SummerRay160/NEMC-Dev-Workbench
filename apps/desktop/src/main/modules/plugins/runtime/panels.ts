/** 插件声明式 UI 与沙箱 iframe 面板桥：静态 schemaPath 读取、动态节点校验与视图状态组装。 */
import { readFile } from 'node:fs/promises'
import {
  validateDeclarativeNode,
  type DeclarativeNode,
  type PluginManifest,
  type PluginViewContribution
} from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { PluginDeclarativeViewState } from '../../../../shared/dto/plugins'
import type { Publish } from '../../../ipc/events'
import type { PluginWorkerHostPort } from '../plugins.ports'
import { isSafeRelSegment, resolveSafeInside, type PersistedPluginRecord } from '../storage'
import type { WorkerManager } from './worker-manager'

export interface PanelBridge {
  setDynamicSchema(pluginId: string, viewId: string, rawSchema: unknown): Result<DeclarativeNode>
  getDynamicSchema(pluginId: string, viewId: string): DeclarativeNode | null
  clearPlugin(pluginId: string): void
  markViewOpen(pluginId: string, viewId: string): void
  markViewClosed(pluginId: string, viewId: string): void
  hasOpenViews(pluginId: string): boolean
  buildViewState(input: {
    readonly record: PersistedPluginRecord
    readonly manifest: PluginManifest
    readonly rootDir: string
    readonly view: PluginViewContribution
    readonly projectId?: string | null
  }): Promise<Result<PluginDeclarativeViewState>>
}

function buildIframeUrl(
  pluginId: string,
  entry: string | undefined,
  projectId?: string | null
): Result<string> {
  if (!entry || !isSafeRelSegment(entry)) {
    return fail('invalid', '插件 iframe 视图入口路径不合法', { code: 'plugin_unsafe_path' })
  }
  const clean = entry.replace(/\\/g, '/').replace(/^\/+/, '')
  const base = `nw-plugin://${encodeURIComponent(pluginId)}/${clean}`
  const url = projectId ? `${base}?projectId=${encodeURIComponent(projectId)}` : base
  return ok(url)
}

async function resolveStaticSchema(
  rootDir: string,
  view: PluginViewContribution
): Promise<Result<DeclarativeNode | null>> {
  if (view.schema) {
    const checked = validateDeclarativeNode(view.schema)
    return checked.ok
      ? ok(checked.value)
      : fail('invalid', '视图内联声明式 Schema 无效', { code: 'plugin_manifest_invalid' })
  }
  if (!view.schemaPath) return ok(null)
  const pathRes = await resolveSafeInside(rootDir, view.schemaPath)
  if (!isOk(pathRes)) return pathRes
  const raw = await readFile(pathRes.value, 'utf8').catch(() => null)
  if (!raw) {
    return fail('invalid', '无法读取插件视图静态 Schema 文件', { code: 'plugin_unsafe_path' })
  }
  try {
    const checked = validateDeclarativeNode(JSON.parse(raw))
    if (!checked.ok) {
      return fail('invalid', '插件静态 Schema 校验未通过', { code: 'plugin_manifest_invalid' })
    }
    return ok(checked.value)
  } catch {
    return fail('invalid', '插件静态 Schema 不是有效 JSON', { code: 'plugin_manifest_invalid' })
  }
}

async function buildViewStateImpl(input: {
  readonly record: PersistedPluginRecord
  readonly rootDir: string
  readonly view: PluginViewContribution
  readonly projectId?: string | null
  readonly dynamic: DeclarativeNode | null
  readonly now: () => number
}): Promise<Result<PluginDeclarativeViewState>> {
  const { record, rootDir, view, projectId, dynamic, now } = input
  const base = {
    pluginId: record.id,
    viewId: view.id,
    title: view.title,
    pluginName: record.name,
    trustLevel: record.trustLevel,
    sourceKind: record.sourceKind,
    loading: false,
    error: record.state === 'faulted' ? record.faultReason : null,
    updatedAt: now()
  }
  if (view.renderer === 'iframe') {
    if (!record.grantedPermissions.includes('ui:webview')) {
      return fail('invalid', '插件未获得 ui:webview 权限', { code: 'plugin_permission_denied' })
    }
    const url = buildIframeUrl(record.id, view.entry, projectId)
    return isOk(url) ? ok({ ...base, renderer: 'iframe', schema: null, iframeUrl: url.value }) : url
  }
  if (dynamic) return ok({ ...base, renderer: 'declarative', schema: dynamic, iframeUrl: null })
  const resolved = await resolveStaticSchema(rootDir, view)
  return isOk(resolved)
    ? ok({ ...base, renderer: 'declarative', schema: resolved.value, iframeUrl: null })
    : resolved
}

export function createPanelBridge(_publish: Publish, now: () => number = Date.now): PanelBridge {
  const schemas = new Map<string, Map<string, DeclarativeNode>>()
  const openViews = new Map<string, Set<string>>()

  const getDynamicSchema = (pluginId: string, viewId: string): DeclarativeNode | null =>
    schemas.get(pluginId)?.get(viewId) ?? null

  return {
    setDynamicSchema(pluginId, viewId, rawSchema) {
      const checked = validateDeclarativeNode(rawSchema)
      if (!checked.ok) {
        return fail('invalid', `声明式节点校验失败：${checked.errors.join('；')}`, {
          code: 'invalid_request'
        })
      }
      const perPlugin = schemas.get(pluginId) ?? new Map<string, DeclarativeNode>()
      perPlugin.set(viewId, checked.value)
      schemas.set(pluginId, perPlugin)
      return ok(checked.value)
    },
    getDynamicSchema,
    clearPlugin(pluginId) {
      schemas.delete(pluginId)
      openViews.delete(pluginId)
    },
    markViewOpen(pluginId, viewId) {
      const set = openViews.get(pluginId) ?? new Set<string>()
      set.add(viewId)
      openViews.set(pluginId, set)
    },
    markViewClosed(pluginId, viewId) {
      openViews.get(pluginId)?.delete(viewId)
    },
    hasOpenViews: (pluginId) => (openViews.get(pluginId)?.size ?? 0) > 0,
    buildViewState: ({ record, rootDir, view, projectId }) =>
      buildViewStateImpl({
        record,
        rootDir,
        view,
        projectId,
        dynamic: getDynamicSchema(record.id, view.id),
        now
      })
  }
}

export function emitViewUpdated(publish: Publish, state: PluginDeclarativeViewState): void {
  publish('plugins:view-updated', {
    pluginId: state.pluginId,
    viewId: state.viewId,
    state
  })
}

export interface PanelActionsDeps {
  readonly getPlugin: (pluginId: string) => Promise<{
    readonly record: PersistedPluginRecord
    readonly manifest: PluginManifest
    readonly rootDir: string
  } | null>
  readonly workerHost: PluginWorkerHostPort
  readonly workerManager: WorkerManager
  readonly panels: PanelBridge
  readonly openToolWindow: (
    pluginId: string,
    viewId: string,
    projectId?: string | null
  ) => Promise<string> | string
  readonly revokeViewMedia?: (pluginId: string, viewId: string) => void
}

function checkRunnablePlugin(record: PersistedPluginRecord): Result<never> | null {
  if (!record.enabled || record.state === 'installed_disabled') {
    return fail('invalid', '插件未启用', { code: 'plugin_disabled' })
  }
  if (record.state === 'faulted') {
    return fail('invalid', record.faultReason ?? '插件处于熔断故障状态', {
      code: 'plugin_faulted'
    })
  }
  if (record.state === 'incompatible') {
    return fail('invalid', '插件与当前环境不兼容', { code: 'plugin_incompatible' })
  }
  return null
}

async function runCommandAction(
  ctx: PanelActionsDeps,
  input: {
    readonly pluginId: string
    readonly commandId: string
    readonly projectId?: string | null
  }
): Promise<Result<unknown>> {
  const loaded = await ctx.getPlugin(input.pluginId)
  if (!loaded) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  const blocked = checkRunnablePlugin(loaded.record)
  if (blocked) return blocked
  const cmd = loaded.manifest.contributes?.commands?.find((c) => c.id === input.commandId)
  if (!cmd) {
    return fail('invalid', '找不到指定的插件命令', { code: 'plugin_command_not_found' })
  }
  if (loaded.manifest.tier === 'declarative') {
    return ok({ executed: true, commandId: input.commandId })
  }
  return ctx.workerManager.call(input.pluginId, {
    capability: 'panel',
    method: 'command',
    payload: { commandId: input.commandId, projectId: input.projectId ?? null }
  })
}

async function openViewAction(
  ctx: PanelActionsDeps,
  input: {
    readonly pluginId: string
    readonly viewId: string
    readonly mode: 'inline' | 'window'
    readonly projectId?: string | null
  }
): Promise<Result<{ readonly windowId?: string }>> {
  const loaded = await ctx.getPlugin(input.pluginId)
  if (!loaded) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  const blocked = checkRunnablePlugin(loaded.record)
  if (blocked) return blocked
  const view = loaded.manifest.contributes?.views?.find((v) => v.id === input.viewId)
  if (!view) return fail('invalid', '找不到指定的插件视图', { code: 'plugin_view_not_found' })
  ctx.panels.markViewOpen(input.pluginId, input.viewId)
  const onViewEvent = `onView:${input.viewId}` as const
  if (
    loaded.manifest.tier !== 'declarative' &&
    loaded.manifest.activationEvents.includes(onViewEvent)
  ) {
    await ctx.workerManager.ensureActive(input.pluginId, onViewEvent)
  }
  if (input.mode !== 'window') return ok({})
  return ok({
    windowId: await ctx.openToolWindow(input.pluginId, input.viewId, input.projectId ?? null)
  })
}

async function panelStateAction(
  ctx: PanelActionsDeps,
  input: { readonly pluginId: string; readonly viewId: string; readonly projectId?: string | null }
): Promise<Result<PluginDeclarativeViewState>> {
  const loaded = await ctx.getPlugin(input.pluginId)
  if (!loaded) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  const view = loaded.manifest.contributes?.views?.find((v) => v.id === input.viewId)
  if (!view) return fail('invalid', '找不到指定的插件视图', { code: 'plugin_view_not_found' })
  const runnable = checkRunnablePlugin(loaded.record) === null
  if (runnable) {
    ctx.panels.markViewOpen(input.pluginId, input.viewId)
  }
  const onViewEvent = `onView:${input.viewId}` as const
  if (
    runnable &&
    loaded.manifest.tier !== 'declarative' &&
    loaded.manifest.activationEvents.includes(onViewEvent) &&
    !ctx.workerHost.isRunning(input.pluginId)
  ) {
    await ctx.workerManager.ensureActive(input.pluginId, onViewEvent)
  }
  const latest = (await ctx.getPlugin(input.pluginId)) ?? loaded
  return ctx.panels.buildViewState({
    record: latest.record,
    manifest: latest.manifest,
    rootDir: latest.rootDir,
    view,
    projectId: input.projectId
  })
}

async function panelRpcAction(
  ctx: PanelActionsDeps,
  input: {
    readonly pluginId: string
    readonly viewId: string
    readonly action: string
    readonly payload?: unknown
    readonly projectId?: string | null
  }
): Promise<Result<unknown>> {
  const loaded = await ctx.getPlugin(input.pluginId)
  if (!loaded) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  const blocked = checkRunnablePlugin(loaded.record)
  if (blocked) return blocked
  const view = loaded.manifest.contributes?.views?.find((v) => v.id === input.viewId)
  if (!view) return fail('invalid', '找不到指定的插件视图', { code: 'plugin_view_not_found' })
  if (loaded.manifest.tier === 'declarative') {
    return fail('invalid', '纯声明式视图不支持运行时 RPC 动作', { code: 'invalid_request' })
  }
  return ctx.workerManager.call(input.pluginId, {
    capability: 'panel',
    method: 'viewAction',
    payload: {
      viewId: input.viewId,
      action: input.action,
      payload: input.payload,
      projectId: input.projectId ?? null
    }
  })
}

async function panelCloseAction(
  ctx: PanelActionsDeps,
  input: { readonly pluginId: string; readonly viewId: string }
): Promise<Result<null>> {
  ctx.panels.markViewClosed(input.pluginId, input.viewId)
  ctx.revokeViewMedia?.(input.pluginId, input.viewId)
  return ok(null)
}

export function createPanelActions(ctx: PanelActionsDeps) {
  return {
    runCommand: (input: Parameters<typeof runCommandAction>[1]) => runCommandAction(ctx, input),
    openView: (input: Parameters<typeof openViewAction>[1]) => openViewAction(ctx, input),
    panelState: (input: Parameters<typeof panelStateAction>[1]) => panelStateAction(ctx, input),
    panelRpc: (input: Parameters<typeof panelRpcAction>[1]) => panelRpcAction(ctx, input),
    panelClose: (input: Parameters<typeof panelCloseAction>[1]) => panelCloseAction(ctx, input)
  }
}
