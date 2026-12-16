/** 单段弯折 Bedrock .geo.json 安全校验与原子导出用例。 */
import { lstat, mkdir } from 'node:fs/promises'
import { basename, dirname, relative, resolve } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { BendGeoExportInput, BendGeoExportResult } from '../../../../shared/dto/studio-editor'
import { writeAtomically } from '../../../infra/json-store'
import {
  hasSymlinkEscape,
  hasUnsafePathSyntax,
  isRealPathInsideDir,
  isRelativeContained
} from '../assets'
import {
  broadcastAllWindows,
  emitSceneChanged,
  isSessionDirty,
  type EditorRuntimeContext
} from '../sessions'

const MAX_RIG_FILE_BYTES = 16 * 1024 * 1024

const bad = <T>(msg: string, code: string, params?: Record<string, string | number>): Result<T> =>
  fail('invalid', msg, params ? { code, params } : { code })

async function resolveSafeBendGeoTarget(
  projDir: string,
  input: BendGeoExportInput
): Promise<Result<string>> {
  if (hasUnsafePathSyntax(input.targetRelativePath)) {
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  }
  const trimmed = input.targetRelativePath.trim()
  const lower = trimmed.toLowerCase()
  if (!lower.endsWith('.geo.json') || basename(trimmed).length <= '.geo.json'.length) {
    return bad('导出目标文件扩展名须为 .geo.json', 'invalid_request')
  }
  const targetPath = resolve(projDir, trimmed)
  if (!isRelativeContained(projDir, targetPath) || (await hasSymlinkEscape(projDir, targetPath))) {
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  }
  const existing = await lstat(targetPath).catch(() => null)
  if (existing && !input.overwrite) {
    return bad(`目标文件已存在：${basename(targetPath)}`, 'editor_file_already_exists', {
      name: basename(targetPath)
    })
  }
  return ok(targetPath)
}

async function writeExportedBendGeo(
  ctx: EditorRuntimeContext,
  targetPath: string,
  content: string
): Promise<Result<null>> {
  const openTab = ctx.sessions.findByFile(targetPath)
  if (openTab && isSessionDirty(openTab)) {
    const name = basename(targetPath)
    return bad(
      `目标文件 ${name} 在其他标签页存在未保存修改`,
      'editor_target_tab_has_unsaved_changes',
      {
        name
      }
    )
  }
  const writeDisk = async () => {
    ctx.deps.watcher.markSelfWrite(targetPath)
    await writeAtomically(targetPath, content)
  }
  if (openTab) {
    await ctx.sessions.serial(openTab.tabId, async () => {
      await writeDisk()
      ctx.sessions.reloadText(openTab.tabId, content)
      ctx.sessions.markSaved(openTab.tabId, content)
      emitSceneChanged(ctx, {
        tabId: openTab.tabId,
        selectedPath: openTab.selectedPath,
        highlightPaths: [],
        reason: 'reload'
      })
    })
    return ok(null)
  }
  await writeDisk()
  return ok(null)
}

/** 安全导出单段弯折 Bedrock .geo.json 文件到项目目录内。 */
export async function exportBendGeoOp(
  ctx: EditorRuntimeContext,
  input: BendGeoExportInput
): Promise<Result<BendGeoExportResult>> {
  const bytesWritten = Buffer.byteLength(input.content, 'utf8')
  if (bytesWritten > MAX_RIG_FILE_BYTES) {
    return bad('文件超过 16 MB', 'file_too_large', { limit: '16 MB' })
  }
  if (!input.content.trim()) {
    return bad('导出的几何模型内容不能为空', 'invalid_request')
  }
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const targetRes = await resolveSafeBendGeoTarget(projRes.value.dir, input)
  if (!isOk(targetRes)) return targetRes
  const targetPath = targetRes.value
  await mkdir(dirname(targetPath), { recursive: true })
  if (!(await isRealPathInsideDir(projRes.value.dir, dirname(targetPath), true))) {
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  }
  const writeRes = await writeExportedBendGeo(ctx, targetPath, input.content)
  if (!isOk(writeRes)) return writeRes
  ctx.assetsCache.delete(projRes.value.id)
  await broadcastAllWindows(ctx)
  return ok({
    relativePath: relative(projRes.value.dir, targetPath).replaceAll('\\', '/'),
    bytesWritten
  })
}
