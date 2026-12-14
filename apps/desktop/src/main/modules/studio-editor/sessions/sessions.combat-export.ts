/** 战斗动作帧导出用例：路径越界/符号链接逃逸防护、扩展名与帧窗口校验、原子写盘。 */
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { buildCombatFrameExport, validateCombatFrames } from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  CombatFramesExportInput,
  CombatFramesExportResult
} from '../../../../shared/dto/studio-editor'
import { writeAtomically } from '../../../infra/json-store'
import { hasSymlinkEscape } from '../assets'
import type { EditorSession } from './sessions.registry'
import type { EditorRuntimeContext } from './sessions.state'

const REQUIRED_EXT_BY_TARGET: Readonly<Record<CombatFramesExportInput['target'], string>> = {
  modsdk_python: '.py',
  java_arpg: '.json'
}

function isRelativeContained(dir: string, target: string): boolean {
  const rel = relative(
    process.platform === 'win32' ? dir.toLowerCase() : dir,
    process.platform === 'win32' ? target.toLowerCase() : target
  )
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function isInvalidRelativeOutput(relPath: string): boolean {
  const trimmed = relPath.trim()
  if (!trimmed || trimmed.includes('\0')) return true
  if (isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) return true
  const segments = trimmed.split(/[/\\]+/)
  return segments.some((seg) => seg === '..')
}

async function resolveSafeExportPath(
  projDir: string,
  outputRelativePath: string
): Promise<Result<string>> {
  if (isInvalidRelativeOutput(outputRelativePath)) {
    return fail('invalid', '导出目标路径不在当前项目目录内', {
      code: 'editor_file_outside_project'
    })
  }
  const targetPath = resolve(projDir, outputRelativePath)
  if (!isRelativeContained(projDir, targetPath) || (await hasSymlinkEscape(projDir, targetPath))) {
    return fail('invalid', '导出目标路径不在当前项目目录内', {
      code: 'editor_file_outside_project'
    })
  }
  return ok(targetPath)
}

/** 校验战斗帧区间并导出 ModSDK Python 或 Java ARPG JSON 文件到项目目录内。 */
export async function combatFramesExportOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: CombatFramesExportInput
): Promise<Result<CombatFramesExportResult>> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前编辑器会话类型不支持战斗帧导出', {
      code: 'editor_session_kind_mismatch'
    })
  }
  const requiredExt = REQUIRED_EXT_BY_TARGET[input.target]
  if (extname(input.outputRelativePath.trim()).toLowerCase() !== requiredExt) {
    return fail('invalid', `导出目标文件扩展名须为 ${requiredExt}`, {
      code: 'editor_combat_export_ext_mismatch',
      params: { ext: requiredExt }
    })
  }
  const issues = validateCombatFrames(input.frames)
  if (issues.length > 0) {
    return fail('invalid', issues[0]?.message ?? '战斗帧区间存在无效项', {
      code: 'editor_combat_frame_invalid'
    })
  }
  const projRes = await ctx.deps.projectOf(session.projectId)
  if (!isOk(projRes)) return projRes
  const pathRes = await resolveSafeExportPath(projRes.value.dir, input.outputRelativePath)
  if (!isOk(pathRes)) return pathRes
  const targetPath = pathRes.value
  const exported = buildCombatFrameExport({
    clipName: input.clipName,
    clipLengthSec: input.clipLengthSec,
    frames: input.frames,
    target: input.target,
    tickRate: 20
  })
  ctx.deps.watcher.markSelfWrite(targetPath)
  await writeAtomically(targetPath, exported.text)
  return ok({
    tabId: session.tabId,
    filePath: targetPath,
    relativePath: relative(projRes.value.dir, targetPath).replaceAll('\\', '/'),
    target: input.target,
    frameCount: input.frames.length
  })
}
