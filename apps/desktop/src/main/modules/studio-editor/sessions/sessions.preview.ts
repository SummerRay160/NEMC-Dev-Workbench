/** 动画文件新建、安全写回与宿主挂载动作缓冲同步用例。 */
import { lstat, mkdir } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import {
  decodeBedrockAnimation,
  encodeBedrockAnimation,
  inspectBedrockRuntimeCompat
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimationFileCreateInput,
  AnimationFileCreateResult,
  AnimationFileSaveInput,
  AnimationFileSaveResult,
  MountedAnimSyncInput
} from '../../../../shared/dto/studio-editor'
import { writeAtomically } from '../../../infra/json-store'
import { hasSymlinkEscape, isRealPathInsideDir, resolvePackRootForFile } from '../assets'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import { emitSceneChanged } from './sessions.draft'
import { isSessionDirty, normalizePathKey, type EditorSession } from './sessions.registry'
import {
  broadcastAllWindows,
  invalidatePackRuntime,
  type EditorRuntimeContext
} from './sessions.state'

const MAX_ANIM_TEXT_BYTES = 16 * 1024 * 1024

const bad = <T>(msg: string, code: string, params?: Record<string, string | number>): Result<T> =>
  fail('invalid', msg, params ? { code, params } : { code })
const relOf = (dir: string, file: string): string => relative(dir, file).replaceAll('\\', '/')

function sanitizeAnimationFileName(rawName: string): string | null {
  const trimmed = rawName.trim()
  if (
    !trimmed ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    trimmed.includes('\0')
  )
    return null
  const stem = trimmed
    .replace(/\.(animation\.)?json$/i, '')
    .replace(/[^\w.-]/g, '_')
    .replace(/^\.+/, '')
  return `${stem || 'untitled'}.animation.json`
}

async function validateAnimFileInProject(
  ctx: EditorRuntimeContext,
  projectId: string,
  filePath: string
): Promise<Result<{ readonly proj: ProjectEditorTarget; readonly absFile: string }>> {
  const projRes = await ctx.deps.projectOf(projectId)
  if (!isOk(projRes)) return projRes
  const absFile = resolve(filePath)
  if (!(await isRealPathInsideDir(projRes.value.dir, absFile)))
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  const rel = relative(projRes.value.dir, absFile).replaceAll('\\', '/').toLowerCase()
  const isAnim =
    rel.endsWith('.animation.json') ||
    ((rel.startsWith('animations/') || rel.includes('/animations/')) && rel.endsWith('.json'))
  if (!isAnim) return bad('目标路径不是合法的项目动画文件', 'editor_animation_path_invalid')
  return ok({ proj: projRes.value, absFile })
}

/** 在指定资源包 animations/ 下安全新建 Bedrock .animation.json 并刷新项目文件树。 */
export async function createAnimationFileOp(
  ctx: EditorRuntimeContext,
  input: AnimationFileCreateInput
): Promise<Result<AnimationFileCreateResult>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const absPackRoot = resolve(input.packRoot)
  if (!(await isRealPathInsideDir(proj.dir, absPackRoot, true)))
    return bad('资源包目录不在当前项目内', 'editor_file_outside_project')
  const safeFileName = sanitizeAnimationFileName(input.fileName)
  if (!safeFileName) return bad('目标路径不是合法的项目动画文件', 'editor_animation_path_invalid')
  const animationsDir = join(absPackRoot, 'animations')
  const target = join(animationsDir, safeFileName)
  if (await hasSymlinkEscape(proj.dir, target))
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  if (await lstat(target).catch(() => null)) {
    return bad(`目标文件已存在：${safeFileName}`, 'editor_file_already_exists', {
      name: safeFileName
    })
  }
  const clipName =
    input.clipName?.trim() || `animation.${safeFileName.replace(/\.animation\.json$/i, '')}.idle`
  const text = `${JSON.stringify({ format_version: '1.8.0', animations: { [clipName]: { animation_length: 1 } } }, null, 2)}\n`
  await mkdir(animationsDir, { recursive: true })
  ctx.deps.watcher.markSelfWrite(target)
  await writeAtomically(target, text)
  ctx.assetsCache.delete(proj.id)
  await broadcastAllWindows(ctx)
  return ok({ filePath: target, relativePath: relOf(proj.dir, target), text })
}

async function writeTargetAnimationFile(
  ctx: EditorRuntimeContext,
  opts: { readonly absFile: string; readonly text: string; readonly hostTabId?: string }
): Promise<Result<null>> {
  const openTab = ctx.sessions.findByFile(opts.absFile)
  const targetTab = openTab && openTab.tabId !== opts.hostTabId ? openTab : null
  if (targetTab && isSessionDirty(targetTab)) {
    const name = basename(opts.absFile)
    return bad(
      `目标文件 ${name} 在其他标签页存在未保存修改`,
      'editor_target_tab_has_unsaved_changes',
      { name }
    )
  }
  const writeDisk = async () => {
    ctx.deps.watcher.markSelfWrite(opts.absFile)
    await writeAtomically(opts.absFile, opts.text)
  }
  if (targetTab) {
    await ctx.sessions.serial(targetTab.tabId, async () => {
      await writeDisk()
      ctx.sessions.reloadText(targetTab.tabId, opts.text)
      ctx.sessions.markSaved(targetTab.tabId, opts.text)
      emitSceneChanged(ctx, {
        tabId: targetTab.tabId,
        selectedPath: targetTab.selectedPath,
        highlightPaths: [],
        reason: 'reload'
      })
    })
    return ok(null)
  }
  await writeDisk()
  return ok(null)
}

/** 将含 bezier 或孤立 catmullrom 的 Bedrock .animation.json 归一化为 1.8.0 严格兼容文本。 */
export function normalizeBedrockAnimTextForDisk(text: string): string {
  if (!text.trim()) return text
  const dec = decodeBedrockAnimation(text)
  if (dec.animations.length === 0) return text
  const flags = inspectBedrockRuntimeCompat(dec.animations)
  if (!flags.hasBezier && !flags.hasIsolatedCatmullrom) return text
  return encodeBedrockAnimation(dec.animations, {
    preserveJsonc: true,
    rawText: text,
    bedrockRuntimeCompat: true
  }).text
}

/** 安全写回项目内动画文件，防止覆盖其他已打开脏标签并同步宿主挂载状态。 */
export async function saveAnimationFileOp(
  ctx: EditorRuntimeContext,
  input: AnimationFileSaveInput
): Promise<Result<AnimationFileSaveResult>> {
  if (input.text.length > MAX_ANIM_TEXT_BYTES)
    return bad('文件超过 16 MB', 'file_too_large', { limit: '16 MB' })
  const checked = await validateAnimFileInProject(ctx, input.projectId, input.filePath)
  if (!isOk(checked)) return checked
  const { proj, absFile } = checked.value
  const diskText = normalizeBedrockAnimTextForDisk(input.text)
  const writeRes = await writeTargetAnimationFile(ctx, {
    absFile,
    text: diskText,
    hostTabId: input.hostTabId
  })
  if (!isOk(writeRes)) return writeRes
  const host = input.hostTabId ? ctx.sessions.get(input.hostTabId) : undefined
  if (
    host?.mountedAnim &&
    normalizePathKey(host.mountedAnim.filePath) === normalizePathKey(absFile)
  ) {
    ctx.sessions.markMountedAnimSaved(host.tabId, diskText)
  }
  await invalidatePackRuntime(ctx, resolvePackRootForFile(proj, absFile))
  ctx.assetsCache.delete(proj.id)
  await broadcastAllWindows(ctx)
  return ok({ filePath: absFile, relativePath: relOf(proj.dir, absFile), dirty: false })
}

/** 将模型页签反向挂载的动画缓冲同步到主进程会话，用于标签/窗口关闭防丢拦截。 */
export async function syncMountedAnimOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: MountedAnimSyncInput
): Promise<Result<{ readonly dirty: boolean }>> {
  if (input.mountedAnim) {
    const checked = await validateAnimFileInProject(
      ctx,
      session.projectId,
      input.mountedAnim.filePath
    )
    if (!isOk(checked)) return checked
  }
  const wasDirty = isSessionDirty(session)
  ctx.sessions.syncMountedAnim(session.tabId, input.mountedAnim)
  const dirty = isSessionDirty(session)
  if (wasDirty !== dirty) await broadcastAllWindows(ctx)
  return ok({ dirty })
}
