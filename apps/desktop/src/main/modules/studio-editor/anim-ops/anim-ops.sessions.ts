/** model_anim 会话列举与打开用例（支持内置 steve/alex 虚拟骨架与同步挂载 .animation.json）。 */
import { readFile, stat } from 'node:fs/promises'
import { basename, relative, resolve } from 'node:path'
import { decodeBedrockAnimation } from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimOpenInput,
  AnimOpenResult,
  AnimSessionsInput,
  AnimSessionsResult
} from '../../../../shared/dto/studio-editor'
import { classifyPackAsset, isRealPathInsideDir } from '../assets'
import {
  ensureModelAnimRuntime,
  isAnimFilePath,
  openVirtualBuiltinSessionOp,
  setSessionActiveClip,
  stripExternalPreviewRawText
} from '../model-anim'
import {
  broadcastAllWindows,
  emitSceneChanged,
  isSessionDirty,
  isVirtualBuiltinPath,
  normalizePathKey,
  openSessionForFile,
  type EditorRuntimeContext,
  type EditorSession
} from '../sessions'

function readClipNamesOfSession(s: EditorSession): readonly string[] {
  const rt = s.modelAnimRuntime
  const text =
    rt?.draft?.draftAnimText ??
    s.mountedAnim?.currentText ??
    (isAnimFilePath(s.filePath) ? s.currentText : '')
  if (!text) return []
  return decodeBedrockAnimation(text).animations.map((a) => a.name)
}

function summarizeModelAnimTab(ctx: EditorRuntimeContext, s: EditorSession) {
  const owner = ctx.windows.windowOfTab(s.tabId)
  const rt = s.modelAnimRuntime
  const subMode = s.editorSubmode ?? 'model'
  return {
    tabId: s.tabId,
    windowId: owner ? owner.windowId : '',
    projectId: s.projectId,
    filePath: s.filePath,
    relativePath: s.relativePath,
    assetKind: isVirtualBuiltinPath(s.filePath) ? 'model' : subMode,
    subMode,
    dirty: isSessionDirty(s),
    hasDraft: Boolean(rt?.draft),
    draftLabel: rt ? (rt.draft?.label ?? null) : null,
    mountedAnimPath: s.mountedAnim ? s.mountedAnim.filePath : null,
    clipNames: readClipNamesOfSession(s),
    previewModel: stripExternalPreviewRawText(rt ? rt.previewModel : null)
  }
}

/** 列出当前所有 model_anim 编辑窗口与标签会话摘要。 */
export function animSessionsOp(
  ctx: EditorRuntimeContext,
  input: AnimSessionsInput
): Result<AnimSessionsResult> {
  const filterProj = input.projectId?.trim()
  const modelAnimSessions = ctx.sessions
    .all()
    .filter((s) => s.kind === 'model_anim' && (!filterProj || s.projectId === filterProj))
  const modelAnimIds = new Set(modelAnimSessions.map((s) => s.tabId))
  const windows = ctx.windows
    .all()
    .filter((w) => !filterProj || w.projectId === filterProj)
    .map((w) => {
      const tabIds = w.tabs.filter((id) => modelAnimIds.has(id))
      const activeTabId =
        w.activeTabId && modelAnimIds.has(w.activeTabId) ? w.activeTabId : (tabIds[0] ?? null)
      return {
        windowId: w.windowId,
        projectId: w.projectId,
        projectName: w.projectName,
        activeTabId,
        tabIds
      }
    })
  const tabs = modelAnimSessions.map((s) => summarizeModelAnimTab(ctx, s))
  return ok({ windows, tabs })
}

async function resolveProjectAssetPath(projDir: string, rawPath: string): Promise<Result<string>> {
  const trimmed = rawPath.trim()
  const candidate =
    trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)
      ? resolve(trimmed)
      : resolve(projDir, trimmed)
  if (!(await isRealPathInsideDir(projDir, candidate))) {
    return fail('invalid', '文件不在当前项目目录内', { code: 'editor_file_outside_project' })
  }
  return ok(candidate)
}

function resetStaleMountDraft(session: EditorSession, nextFilePath: string): boolean {
  const rt = ensureModelAnimRuntime(session)
  const prevPath = session.mountedAnim?.filePath ?? null
  const nextPathKey = normalizePathKey(nextFilePath)
  const switchedAnim = prevPath !== null && normalizePathKey(prevPath) !== nextPathKey
  const draftPath = rt.draft?.targetSource === 'mounted_anim' ? rt.draft.mountedFilePath : undefined
  const draftMismatched =
    draftPath !== undefined && (!draftPath || normalizePathKey(draftPath) !== nextPathKey)
  if (switchedAnim || draftMismatched) {
    rt.draft = null
    setSessionActiveClip(session, null)
  }
  return rt.draft !== null
}

async function mountAnimationOnSession(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts: { readonly projDir: string; readonly animPath: string }
): Promise<Result<void>> {
  const pathRes = await resolveProjectAssetPath(opts.projDir, opts.animPath)
  if (!isOk(pathRes)) return pathRes
  const relPath = relative(opts.projDir, pathRes.value).replaceAll('\\', '/')
  if (!isAnimFilePath(relPath)) {
    return fail('invalid', '目标路径不是合法的项目动画文件', {
      code: 'editor_animation_path_invalid'
    })
  }
  const st = await stat(pathRes.value).catch(() => null)
  if (!st?.isFile()) {
    return fail('invalid', `无法读取目标动画文件：${basename(pathRes.value)}`, {
      code: 'editor_file_unreadable'
    })
  }
  const text = await readFile(pathRes.value, 'utf8')
  const hasDraft = resetStaleMountDraft(session, pathRes.value)
  ctx.sessions.syncMountedAnim(session.tabId, {
    filePath: pathRes.value,
    relativePath: relPath,
    savedText: text,
    currentText: text
  })
  emitSceneChanged(ctx, {
    tabId: session.tabId,
    selectedPath: session.selectedPath,
    highlightPaths: [],
    reason: 'reload',
    scope: 'scene',
    hasDraft
  })
  await broadcastAllWindows(ctx)
  return ok(undefined)
}

async function openTargetSession(
  ctx: EditorRuntimeContext,
  opts: { readonly windowId: string; readonly projDir: string; readonly input: AnimOpenInput }
): Promise<Result<{ readonly windowId: string; readonly session: EditorSession }>> {
  const { windowId, projDir, input } = opts
  if (!input.filePath) {
    if (!input.builtinVariant) {
      return fail('invalid', '请提供 filePath 或 builtinVariant', { code: 'invalid_request' })
    }
    const vRes = await openVirtualBuiltinSessionOp(ctx, {
      windowId,
      projectId: input.projectId,
      variant: input.builtinVariant,
      focus: input.focus
    })
    return isOk(vRes) ? ok({ windowId, session: vRes.value }) : vRes
  }
  const absRes = await resolveProjectAssetPath(projDir, input.filePath)
  if (!isOk(absRes)) return absRes
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  if (classifyPackAsset(projRes.value, absRes.value).editorKind !== 'model_anim') {
    return fail('invalid', '目标文件不是模型或动作资产', { code: 'editor_session_kind_mismatch' })
  }
  const opened = await openSessionForFile(ctx, {
    windowId,
    projectId: input.projectId,
    filePath: absRes.value
  })
  if (!isOk(opened)) return opened
  const session = ctx.sessions.get(opened.value.tabId)
  return session
    ? ok({ windowId: opened.value.windowId, session })
    : fail('invalid', '编辑会话不存在', { code: 'editor_tab_not_found' })
}

/** 打开或聚焦模型/动作会话（支持内置 steve/alex 与同步挂载 .animation.json）。 */
export async function animOpenOp(
  ctx: EditorRuntimeContext,
  input: AnimOpenInput
): Promise<Result<AnimOpenResult>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const win =
    ctx.windows.findByProject(proj.id) ?? ctx.windows.create({ id: proj.id, name: proj.name })
  const opened = await openTargetSession(ctx, { windowId: win.windowId, projDir: proj.dir, input })
  if (!isOk(opened)) return opened
  const { windowId, session } = opened.value
  if (input.animationPath) {
    const mounted = await mountAnimationOnSession(ctx, session, {
      projDir: proj.dir,
      animPath: input.animationPath
    })
    if (!isOk(mounted)) return mounted
  }
  const clipNames = readClipNamesOfSession(session)
  if (input.clipName) {
    if (clipNames.length > 0 && !clipNames.includes(input.clipName)) {
      return fail('invalid', `找不到动画剪辑：${input.clipName}`, {
        code: 'studio_anim_clip_not_found'
      })
    }
    setSessionActiveClip(session, input.clipName)
  }
  return ok({
    windowId,
    tabId: session.tabId,
    filePath: session.filePath,
    relativePath: session.relativePath,
    virtualBuiltin: isVirtualBuiltinPath(session.filePath),
    mountedAnimPath: session.mountedAnim?.filePath ?? null,
    clipNames
  })
}
