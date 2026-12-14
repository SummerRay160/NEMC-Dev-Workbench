/** studio-editor 窗口、文件创建、系统壳文件动作与标签合页分页用例。 */
import { resolve } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  EditorCloseDecision,
  EditorWindowState,
  ProjectAssetSemanticKind
} from '../../../../shared/dto/studio-editor'
import { isFile } from '../../../infra/fs-probe'
import {
  classifyPackAsset,
  createStarterProjectFile,
  createStarterUiFile,
  isBlockedExternalFile,
  isRealPathInsideDir,
  scanProjectUiAssets,
  type UiStarterTemplate
} from '../assets'
import {
  broadcastAllWindows,
  buildWindowState,
  cleanupOrphanSessions,
  ensureProjectWatch,
  getCachedDevPackPath,
  isSessionDirty,
  openSessionForFile,
  type EditorRuntimeContext,
  type EditorSession
} from '../sessions'
import { cancelRendererRpcForTab } from '../sessions/sessions.renderer-rpc'

async function openProjectOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePath?: string }
): Promise<Result<{ readonly windowId: string; readonly tabId: string | null }>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const win =
    ctx.windows.findByProject(proj.id) ?? ctx.windows.create({ id: proj.id, name: proj.name })
  ensureProjectWatch(ctx, proj.id, proj.dir)
  void getCachedDevPackPath(ctx)
  if (input.filePath) {
    return openSessionForFile(ctx, {
      windowId: win.windowId,
      projectId: proj.id,
      filePath: input.filePath
    })
  }
  if (win.tabs.length === 0) {
    const assets = await scanProjectUiAssets(proj)
    if (assets[0]) {
      return openSessionForFile(ctx, {
        windowId: win.windowId,
        projectId: proj.id,
        filePath: assets[0].filePath
      })
    }
  }
  ctx.deps.windows.open(win.windowId)
  await broadcastAllWindows(ctx)
  return ok({ windowId: win.windowId, tabId: win.activeTabId })
}

async function createUiFileOp(
  ctx: EditorRuntimeContext,
  input: {
    readonly windowId: string
    readonly projectId: string
    readonly packRoot: string
    readonly fileName: string
    readonly namespace: string
    readonly template?: UiStarterTemplate
  }
): Promise<Result<{ readonly windowId: string; readonly tabId: string }>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  if (!(await isRealPathInsideDir(proj.dir, input.packRoot, true))) {
    return fail('invalid', '资源包目录不在当前项目内', { code: 'editor_file_outside_project' })
  }
  const created = await createStarterUiFile({
    packRoot: input.packRoot,
    fileName: input.fileName,
    namespace: input.namespace,
    template: input.template,
    markSelfWrite: (filePath) => ctx.deps.watcher.markSelfWrite(filePath)
  })
  if (!isOk(created)) return created
  ctx.assetsCache.delete(proj.id)
  return openSessionForFile(ctx, {
    windowId: input.windowId,
    projectId: proj.id,
    filePath: created.value
  })
}

async function createProjectFileOp(
  ctx: EditorRuntimeContext,
  input: {
    readonly projectId: string
    readonly kind: 'json_config' | 'python_script'
    readonly fileName: string
  }
): Promise<Result<{ readonly filePath: string; readonly relativePath: string }>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const created = await createStarterProjectFile({
    project: projRes.value,
    kind: input.kind,
    fileName: input.fileName,
    markSelfWrite: (filePath) => ctx.deps.watcher.markSelfWrite(filePath)
  })
  if (!isOk(created)) return created
  ctx.assetsCache.delete(projRes.value.id)
  await broadcastAllWindows(ctx)
  return created
}

async function closeTabOp(
  ctx: EditorRuntimeContext,
  input: { readonly windowId: string; readonly tabId: string; readonly force?: boolean }
): Promise<Result<EditorWindowState>> {
  const rec = ctx.windows.get(input.windowId)
  if (!rec) return fail('invalid', '编辑窗口不存在', { code: 'editor_window_not_found' })
  const session = ctx.sessions.get(input.tabId)
  if (!input.force && session && isSessionDirty(session)) {
    return fail('invalid', '当前标签页有未保存的修改', { code: 'editor_tab_dirty' })
  }
  ctx.deps.rendererRpc?.cancelTab?.(input.tabId)
  cancelRendererRpcForTab(ctx.deps.windows, input.tabId)
  ctx.windows.removeTab(input.windowId, input.tabId)
  cleanupOrphanSessions(ctx, [input.tabId])
  const state = await buildWindowState(ctx, rec)
  await broadcastAllWindows(ctx)
  return ok(state)
}

async function windowStateOp(
  ctx: EditorRuntimeContext,
  windowId: string
): Promise<Result<EditorWindowState>> {
  const rec = ctx.windows.get(windowId)
  if (!rec) return fail('invalid', '编辑窗口不存在', { code: 'editor_window_not_found' })
  return ok(await buildWindowState(ctx, rec))
}

async function activateTabOp(
  ctx: EditorRuntimeContext,
  windowId: string,
  tabId: string | null
): Promise<Result<EditorWindowState>> {
  const rec = ctx.windows.activate(windowId, tabId)
  if (!rec) return fail('invalid', '编辑窗口不存在', { code: 'editor_window_not_found' })
  const state = await buildWindowState(ctx, rec)
  await broadcastAllWindows(ctx)
  return ok(state)
}

async function detachTabOp(
  ctx: EditorRuntimeContext,
  windowId: string,
  tabId: string
): Promise<Result<{ readonly newWindowId: string; readonly tabId: string }>> {
  const moved = ctx.windows.detachTab(windowId, tabId)
  if (!moved) return fail('invalid', '无法分页该标签页', { code: 'editor_tab_not_found' })
  ctx.deps.windows.open(moved.to.windowId)
  await broadcastAllWindows(ctx)
  return ok({ newWindowId: moved.to.windowId, tabId })
}

async function mergeTabOp(
  ctx: EditorRuntimeContext,
  input: { readonly fromWindowId: string; readonly toWindowId: string; readonly tabId: string }
): Promise<Result<EditorWindowState>> {
  const merged = ctx.windows.mergeTab(input)
  if (!merged) return fail('invalid', '无法合页到目标窗口', { code: 'editor_window_not_found' })
  if (merged.shouldCloseSource) ctx.deps.windows.close(merged.from.windowId, true)
  ctx.deps.windows.focus(merged.to.windowId)
  const state = await buildWindowState(ctx, merged.to)
  await broadcastAllWindows(ctx)
  return ok(state)
}

export async function projectFileActionOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePath: string },
  mode: 'reveal' | 'open'
): Promise<Result<null>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const absFile = resolve(input.filePath)
  if (!(await isRealPathInsideDir(projRes.value.dir, absFile))) {
    return fail('invalid', '目标文件不在当前项目目录内', { code: 'editor_file_outside_project' })
  }
  if (mode === 'open' && isBlockedExternalFile(absFile)) {
    return fail('invalid', '安全策略禁止直接打开可执行程序或脚本文件', {
      code: 'editor_file_outside_project'
    })
  }
  if (mode === 'reveal') ctx.deps.revealPath(absFile)
  else await ctx.deps.openPath(absFile)
  return ok(null)
}

const BLOCKBENCH_ALLOWED_ASSET_KINDS = new Set<ProjectAssetSemanticKind>([
  'model',
  'animation',
  'animation_controller',
  'entity',
  'attachable',
  'bbmodel',
  'texture'
])

export async function openInBlockbenchOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePath: string }
): Promise<Result<null>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const absFile = resolve(input.filePath)
  if (!(await isRealPathInsideDir(projRes.value.dir, absFile))) {
    return fail('invalid', '目标文件不在当前项目目录内', { code: 'editor_file_outside_project' })
  }
  if (!(await isFile(absFile))) {
    return fail('invalid', '目标路径不是有效文件', { code: 'editor_file_unreadable' })
  }
  if (isBlockedExternalFile(absFile)) {
    return fail('invalid', '安全策略禁止直接打开可执行程序或脚本文件', {
      code: 'editor_file_outside_project'
    })
  }
  const { assetKind } = classifyPackAsset(projRes.value, absFile)
  if (!BLOCKBENCH_ALLOWED_ASSET_KINDS.has(assetKind)) {
    return fail('invalid', '当前文件类型不支持在 Blockbench 中打开', {
      code: 'blockbench_unsupported_file'
    })
  }
  if (!ctx.deps.openInBlockbench) {
    return fail('invalid', '没有找到 Blockbench', { code: 'blockbench_missing' })
  }
  return ctx.deps.openInBlockbench(absFile)
}

export async function confirmCloseWindowOp(
  ctx: EditorRuntimeContext,
  input: { readonly windowId: string; readonly action: EditorCloseDecision },
  saveTab: (session: EditorSession) => Promise<Result<unknown>>
): Promise<Result<null>> {
  const rec = ctx.windows.get(input.windowId)
  if (!rec) return ok(null)
  if (input.action !== 'save-and-close') {
    ctx.deps.windows.close(input.windowId, true)
    return ok(null)
  }
  for (const tabId of rec.tabs) {
    const session = ctx.sessions.get(tabId)
    if (!session || !isSessionDirty(session)) continue
    const saved = await saveTab(session)
    if (!isOk(saved)) return saved
  }
  ctx.deps.windows.close(input.windowId, true)
  return ok(null)
}

export function createWindowOps(ctx: EditorRuntimeContext) {
  return {
    openProject: (input: Parameters<typeof openProjectOp>[1]) => openProjectOp(ctx, input),
    windowState: (windowId: string) => windowStateOp(ctx, windowId),
    openFile: (input: Parameters<typeof openSessionForFile>[1]) => openSessionForFile(ctx, input),
    createUiFile: (input: Parameters<typeof createUiFileOp>[1]) => createUiFileOp(ctx, input),
    createProjectFile: (input: Parameters<typeof createProjectFileOp>[1]) =>
      createProjectFileOp(ctx, input),
    activateTab: (windowId: string, tabId: string | null) => activateTabOp(ctx, windowId, tabId),
    closeTab: (input: Parameters<typeof closeTabOp>[1]) => closeTabOp(ctx, input),
    detachTab: (windowId: string, tabId: string) => detachTabOp(ctx, windowId, tabId),
    mergeTab: (input: Parameters<typeof mergeTabOp>[1]) => mergeTabOp(ctx, input)
  }
}
