/** 编辑器协同操作：会话总览、节点修改与历史、原子批量事务、命名检查点回滚、离线 PNG 截图与实时广播。 */
import { readFile } from 'node:fs/promises'
import { applyNodeMutation } from '@etrnex-studio/jsonui-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { writeAtomically } from '../../../infra/json-store'
import type {
  EditorCheckpointSummary,
  EditorSessionOverview,
  JsonUiBatchResult,
  JsonUiMutationInput,
  JsonUiSceneView,
  JsonUiScreenshotResult
} from '../../../../shared/dto/studio-editor'
import { encodeSceneRgbaToPngAsync, toOwnedBytes } from '../assets'
import { emitSceneChanged } from './sessions.draft'
import { writeBytesAtomically } from './sessions.extras'
import { isVirtualBuiltinPath } from './sessions.records'
import { isSessionDirty, type EditorSession } from './sessions.registry'
import {
  broadcastAllWindows,
  invalidatePackRuntime,
  renderSessionView,
  type EditorRuntimeContext,
  type RenderQuery
} from './sessions.state'

export interface ModelAnimHostSaveHooks {
  readonly guardBuiltin: (session: EditorSession) => Result<void>
  readonly saveMountedAndSidecar: (
    ctx: EditorRuntimeContext,
    session: EditorSession
  ) => Promise<Result<{ readonly mountedDirty: boolean; readonly sidecarSaved: boolean }>>
}

export function listSessionsOp(ctx: EditorRuntimeContext): EditorSessionOverview {
  return {
    windows: ctx.windows.all().map((w) => ({
      windowId: w.windowId,
      projectId: w.projectId,
      projectName: w.projectName,
      activeTabId: w.activeTabId,
      tabIds: [...w.tabs]
    })),
    sessions: ctx.sessions.all().map((s) => ctx.sessions.summaryOf(s))
  }
}

function runBatchSteps(
  baseText: string,
  baseSelected: string | null,
  mutations: readonly JsonUiMutationInput[]
): Result<{
  readonly text: string
  readonly selectedPath: string | null
  readonly highlightPaths: readonly string[]
}> {
  let workingText = baseText
  let lastSelected = baseSelected
  const highlights = new Set<string>()
  for (let i = 0; i < mutations.length; i++) {
    const step = mutations[i]
    if (!step) continue
    try {
      const next = applyNodeMutation(workingText, step)
      workingText = next.text
      if (next.selectedPath) {
        lastSelected = next.selectedPath
        highlights.add(next.selectedPath)
      }
      if ('targetPath' in step && step.targetPath && step.kind !== 'delete') {
        highlights.add(step.targetPath)
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return fail('invalid', `第 ${i + 1} 步修改失败，已整体回滚：${msg}`, {
        code: 'editor_mutation_failed'
      })
    }
  }
  return ok({ text: workingText, selectedPath: lastSelected, highlightPaths: [...highlights] })
}

async function commitMutationAndRender(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts: {
    readonly query: RenderQuery
    readonly text: string
    readonly selectedPath: string | null
    readonly highlightPaths: readonly string[]
    readonly notify: boolean
    readonly liveReason: 'mutate' | 'batch'
  }
): Promise<Result<JsonUiSceneView>> {
  const isDraft = opts.query.target === 'draft'
  const hadDraft = session.draft !== null
  const wasDirty = isSessionDirty(session)
  if (isDraft) {
    ctx.sessions.updateDraft(session.tabId, opts.text, opts.selectedPath)
  } else {
    ctx.sessions.pushSnapshot(session.tabId, opts.text, opts.selectedPath)
  }
  const rendered = await renderSessionView(ctx, session, opts.query)
  if (!isOk(rendered)) return rendered
  if (opts.notify) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: opts.selectedPath,
      highlightPaths: opts.highlightPaths,
      reason: isDraft ? 'draft' : opts.liveReason
    })
  }
  const metaChanged = isDraft ? !hadDraft : wasDirty !== isSessionDirty(session)
  if (metaChanged) void broadcastAllWindows(ctx)
  return rendered
}

export async function batchMutateSessionOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: RenderQuery & {
    readonly mutations: readonly JsonUiMutationInput[]
    readonly notifyRenderer?: boolean
  }
): Promise<Result<JsonUiBatchResult>> {
  const isDraft = input.target === 'draft'
  const baseText = isDraft ? (session.draft?.text ?? session.currentText) : session.currentText
  const baseSelected = isDraft
    ? (session.draft?.selectedPath ?? session.selectedPath)
    : session.selectedPath
  const applied = runBatchSteps(baseText, baseSelected, input.mutations)
  if (!isOk(applied)) return applied
  const rendered = await commitMutationAndRender(ctx, session, {
    query: input,
    text: applied.value.text,
    selectedPath: applied.value.selectedPath,
    highlightPaths: applied.value.highlightPaths,
    notify: input.notifyRenderer !== false,
    liveReason: 'batch'
  })
  if (!isOk(rendered)) return rendered
  return ok({
    applied: input.mutations.length,
    highlightPaths: applied.value.highlightPaths,
    scene: rendered.value
  })
}

export function createCheckpointOp(
  _ctx: EditorRuntimeContext,
  session: EditorSession,
  label?: string
): Result<EditorCheckpointSummary> {
  const created = _ctx.sessions.createCheckpoint(session.tabId, label)
  if (!created) return fail('invalid', '编辑会话不存在', { code: 'editor_tab_not_found' })
  return ok(created)
}

export function listCheckpointsOp(
  ctx: EditorRuntimeContext,
  session: EditorSession
): Result<readonly EditorCheckpointSummary[]> {
  return ok(ctx.sessions.listCheckpoints(session.tabId))
}

export async function restoreCheckpointOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: RenderQuery & { readonly checkpointId: string; readonly notifyRenderer?: boolean }
): Promise<Result<JsonUiSceneView>> {
  const wasDirty = isSessionDirty(session)
  const restored = ctx.sessions.restoreCheckpoint(session.tabId, input.checkpointId)
  if (!restored) {
    return fail('invalid', `检查点不存在：${input.checkpointId}`, {
      code: 'editor_checkpoint_not_found'
    })
  }
  const rendered = await renderSessionView(ctx, session, input)
  if (!isOk(rendered)) return rendered
  if (input.notifyRenderer !== false) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: session.selectedPath,
      highlightPaths: session.selectedPath ? [session.selectedPath] : [],
      reason: 'checkpoint'
    })
  }
  if (wasDirty !== isSessionDirty(session)) void broadcastAllWindows(ctx)
  return rendered
}

export async function mutateSessionOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: RenderQuery & {
    readonly mutation: JsonUiMutationInput
    readonly notifyRenderer?: boolean
  }
): Promise<Result<JsonUiSceneView>> {
  try {
    const baseText =
      input.target === 'draft' ? (session.draft?.text ?? session.currentText) : session.currentText
    const next = applyNodeMutation(baseText, input.mutation)
    const target =
      next.selectedPath ?? ('targetPath' in input.mutation ? input.mutation.targetPath : null)
    return await commitMutationAndRender(ctx, session, {
      query: input,
      text: next.text,
      selectedPath: next.selectedPath,
      highlightPaths: target ? [target] : [],
      notify: Boolean(input.notifyRenderer),
      liveReason: 'mutate'
    })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return fail('invalid', msg, { code: 'editor_mutation_failed' })
  }
}

export async function stepHistoryOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  step: {
    readonly query: RenderQuery & { readonly notifyRenderer?: boolean }
    readonly dir: 'undo' | 'redo'
  }
): Promise<Result<JsonUiSceneView>> {
  const wasDirty = isSessionDirty(session)
  if (step.dir === 'undo') ctx.sessions.undo(session.tabId)
  else ctx.sessions.redo(session.tabId)
  const rendered = await renderSessionView(ctx, session, step.query)
  if (step.query.notifyRenderer) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: session.selectedPath,
      highlightPaths: session.selectedPath ? [session.selectedPath] : [],
      reason: step.dir
    })
  }
  if (wasDirty !== isSessionDirty(session)) void broadcastAllWindows(ctx)
  return rendered
}

async function saveBinarySession(ctx: EditorRuntimeContext, session: EditorSession): Promise<void> {
  if (session.currentBytes) {
    ctx.deps.watcher.markSelfWrite(session.filePath)
    await writeBytesAtomically(session.filePath, session.currentBytes)
  }
  const sidecarDirty =
    session.sidecarFilePath &&
    session.sidecarCurrentText !== null &&
    session.sidecarCurrentText !== undefined &&
    session.sidecarCurrentText !== session.sidecarSavedText
  if (
    sidecarDirty &&
    session.sidecarFilePath &&
    session.sidecarCurrentText !== undefined &&
    session.sidecarCurrentText !== null
  ) {
    ctx.deps.watcher.markSelfWrite(session.sidecarFilePath)
    await writeAtomically(session.sidecarFilePath, session.sidecarCurrentText)
  }
  ctx.sessions.markBinarySaved(session.tabId, session.currentBytes, session.sidecarCurrentText)
}

async function saveTextHost(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts: {
    readonly skipHostWrite: boolean
    readonly guardBuiltin?: (session: EditorSession) => Result<void>
  }
): Promise<Result<void>> {
  if (isVirtualBuiltinPath(session.filePath)) {
    if (session.currentText === session.savedText && opts.skipHostWrite) return ok(undefined)
    return opts.guardBuiltin
      ? opts.guardBuiltin(session)
      : fail('invalid', '内置人偶几何体为只读，无法直接保存覆盖', {
          code: 'studio_anim_builtin_readonly'
        })
  }
  if (session.currentText === session.savedText && opts.skipHostWrite) return ok(undefined)
  ctx.deps.watcher.markSelfWrite(session.filePath)
  await writeAtomically(session.filePath, session.currentText)
  ctx.sessions.markSaved(session.tabId, session.currentText)
  return ok(undefined)
}

async function saveTextSession(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  hooks?: ModelAnimHostSaveHooks
): Promise<Result<void>> {
  let skipHostWrite = false
  if (hooks) {
    const extraRes = await hooks.saveMountedAndSidecar(ctx, session)
    if (!isOk(extraRes)) return extraRes
    skipHostWrite = extraRes.value.mountedDirty || extraRes.value.sidecarSaved
  }
  return saveTextHost(ctx, session, { skipHostWrite, guardBuiltin: hooks?.guardBuiltin })
}

export async function saveHostSessionOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  hooks?: ModelAnimHostSaveHooks
): Promise<Result<{ readonly tabId: string; readonly dirty: boolean }>> {
  try {
    if (session.payloadKind === 'binary') {
      await saveBinarySession(ctx, session)
    } else {
      const textRes = await saveTextSession(ctx, session, hooks)
      if (!isOk(textRes)) return textRes
    }
    await invalidatePackRuntime(ctx, session.packRoot)
    return ok({ tabId: session.tabId, dirty: isSessionDirty(session) })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return fail('internal', `保存文件失败：${msg}`, { code: 'editor_file_unreadable' })
  }
}

export async function reloadSessionOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  query: RenderQuery
): Promise<Result<JsonUiSceneView>> {
  if (session.payloadKind === 'binary') {
    const buf = await readFile(session.filePath).catch(() => null)
    if (!buf) return fail('invalid', '无法重新读取目标文件', { code: 'editor_file_unreadable' })
    const sideText = session.sidecarFilePath
      ? await readFile(session.sidecarFilePath, 'utf8').catch(() => null)
      : undefined
    ctx.sessions.reloadBinary(session.tabId, toOwnedBytes(buf), sideText)
    await invalidatePackRuntime(ctx, session.packRoot)
    await broadcastAllWindows(ctx)
    return fail('invalid', '当前会话类型不支持 JSON UI 场景渲染', {
      code: 'editor_session_kind_mismatch'
    })
  }
  let text: string
  try {
    text = await readFile(session.filePath, 'utf8')
  } catch {
    return fail('invalid', '无法重新读取目标 UI 文件', { code: 'editor_file_unreadable' })
  }
  ctx.sessions.reloadText(session.tabId, text)
  await invalidatePackRuntime(ctx, session.packRoot)
  const rendered = await renderSessionView(ctx, session, query)
  await broadcastAllWindows(ctx)
  return rendered
}

export async function screenshotSessionOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  query: RenderQuery
): Promise<Result<JsonUiScreenshotResult>> {
  const rendered = await renderSessionView(ctx, session, { ...query, includeHeadlessLabels: true })
  if (!isOk(rendered)) return rendered
  const scene = rendered.value
  const png = await encodeSceneRgbaToPngAsync(scene.rgba, {
    width: scene.width,
    height: scene.height,
    scale: scene.scale
  })
  return ok({
    tabId: scene.tabId,
    width: scene.width,
    height: scene.height,
    scale: scene.scale,
    ref: scene.ref,
    mimeType: 'image/png',
    base64: png.toString('base64'),
    labels: scene.labels,
    diagnostics: scene.diagnostics,
    nodeCount: scene.nodes.length,
    target: scene.target,
    hasDraft: scene.hasDraft
  })
}
