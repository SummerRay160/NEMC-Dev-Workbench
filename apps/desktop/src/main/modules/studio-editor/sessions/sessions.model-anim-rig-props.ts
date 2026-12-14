/** 骨架预览人偶切换与骨骼挂件绑定解析用例。 */
import { randomBytes } from 'node:crypto'
import { relative, resolve } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimRigConfigInput,
  AnimRigConfigResult,
  SessionAttachmentState,
  SessionPreviewModelState
} from '../../../../shared/dto/studio-editor'
import { hasSymlinkEscape, isRealPathInsideDir } from '../assets'
import { ensureModelAnimRuntime, syncAnimMetaOp } from './sessions.model-anim-virtual'
import type { EditorSession } from './sessions.registry'
import type { EditorRuntimeContext } from './sessions.state'

async function syncMetaAsRigResult(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: Parameters<typeof syncAnimMetaOp>[2]
): Promise<Result<AnimRigConfigResult>> {
  const res = await syncAnimMetaOp(ctx, session, input)
  return isOk(res) ? ok({ ...res.value }) : res
}

async function resolveSafeProjectAsset(
  ctx: EditorRuntimeContext,
  projectId: string,
  rawPath: string
): Promise<Result<{ readonly absPath: string; readonly relativePath: string }>> {
  const projRes = await ctx.deps.projectOf(projectId)
  if (!isOk(projRes)) return projRes
  const projDir = projRes.value.dir
  const trimmed = rawPath.trim()
  const candidate =
    trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)
      ? resolve(trimmed)
      : resolve(projDir, trimmed)
  if (
    !(await isRealPathInsideDir(projDir, candidate)) ||
    (await hasSymlinkEscape(projDir, candidate))
  ) {
    return fail('invalid', '文件不在当前项目目录内', { code: 'editor_file_outside_project' })
  }
  return ok({
    absPath: candidate,
    relativePath: relative(projDir, candidate).replaceAll('\\', '/')
  })
}

async function switchPreviewModel(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: AnimRigConfigInput
): Promise<Result<AnimRigConfigResult>> {
  let previewModel: SessionPreviewModelState | null = null
  if (input.previewVariant) {
    previewModel = { kind: 'builtin', variant: input.previewVariant, name: input.previewVariant }
  } else if (input.previewModelPath) {
    const safe = await resolveSafeProjectAsset(ctx, session.projectId, input.previewModelPath)
    if (!isOk(safe)) return safe
    previewModel = {
      kind: 'project',
      filePath: safe.value.absPath,
      relativePath: safe.value.relativePath
    }
  }
  return syncMetaAsRigResult(ctx, session, { tabId: session.tabId, previewModel })
}

export async function handleRigPreviewOrProp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: AnimRigConfigInput
): Promise<Result<AnimRigConfigResult>> {
  const rt = ensureModelAnimRuntime(session)
  if (input.action === 'switch_preview_model') return switchPreviewModel(ctx, session, input)
  if (input.action === 'attach_prop' && input.propSpec) {
    const safe = await resolveSafeProjectAsset(ctx, session.projectId, input.propSpec.filePath)
    if (!isOk(safe)) return safe
    const prop: SessionAttachmentState = {
      id: input.propSpec.id ?? `prop_${randomBytes(3).toString('hex')}`,
      filePath: safe.value.absPath,
      targetBone: input.propSpec.targetBone,
      offset: input.propSpec.offset ?? [0, 0, 0],
      rotationDeg: input.propSpec.rotationDeg ?? [0, 0, 0],
      scale: input.propSpec.scale ?? [1, 1, 1]
    }
    return syncMetaAsRigResult(ctx, session, {
      tabId: session.tabId,
      attachments: [...rt.attachments.filter((a) => a.id !== prop.id), prop]
    })
  }
  if (input.action === 'remove_prop' && input.propId) {
    return syncMetaAsRigResult(ctx, session, {
      tabId: session.tabId,
      attachments: rt.attachments.filter((a) => a.id !== input.propId)
    })
  }
  return fail('invalid', '缺少预览或挂件参数', { code: 'invalid_request' })
}
