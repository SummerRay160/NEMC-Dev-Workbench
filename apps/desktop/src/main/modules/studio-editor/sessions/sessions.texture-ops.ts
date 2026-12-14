/** 纹理检视、基础像素/元数据提交、撤销重做与原子存盘操作。 */
import { dirname, extname, relative, resolve, basename } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { writeAtomically } from '../../../infra/json-store'
import type {
  TextureHistoryResult,
  TextureInspectResult,
  TextureSaveResult
} from '../../../../shared/dto/studio-editor'
import {
  classifyPackAsset,
  createAssetPackResolver,
  isRealPathInsideDir,
  parseTextureDimensions,
  textureMimeType
} from '../assets'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import { emitSceneChanged } from './sessions.draft'
import { writeBytesAtomically } from './sessions.extras'
import { isSessionDirty, type EditorSession } from './sessions.registry'
import {
  broadcastAllWindows,
  getCachedDevPackPath,
  invalidatePackRuntime,
  type EditorRuntimeContext
} from './sessions.state'

function hasPngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
}

function inferSidecarKind(
  filePath: string | null | undefined
): TextureInspectResult['sidecarKind'] {
  if (!filePath) return null
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.mcmeta')) return 'mcmeta'
  if (lower.endsWith('.texture_set.json')) return 'texture_set'
  if (basename(lower) === 'flipbook_textures.json') return 'flipbook'
  return lower.endsWith('.json') ? 'nineslice' : null
}

function computeTextureRefFromSession(session: EditorSession): string | null {
  const rel = relative(session.packRoot, session.filePath).replaceAll('\\', '/')
  if (!rel.toLowerCase().startsWith('textures/')) return null
  return rel.replace(/(\.png\.mcmeta|\.texture_set\.json|\.[^/.]+)$/i, '')
}

function toTextureHistoryResult(session: EditorSession): TextureHistoryResult {
  return {
    tabId: session.tabId,
    bytes: session.payloadKind === 'binary' ? (session.currentBytes ?? null) : null,
    sidecarText:
      session.payloadKind === 'binary' ? (session.sidecarCurrentText ?? null) : session.currentText,
    dirty: isSessionDirty(session),
    canUndo: session.undoStack.length > 0,
    canRedo: session.redoStack.length > 0,
    undoCount: session.undoStack.length,
    selectedPath: session.selectedPath
  }
}

async function resolveCompanionImageForMeta(
  resolver: ReturnType<typeof createAssetPackResolver>,
  metaFilePath: string
): Promise<Uint8Array | null> {
  const lower = metaFilePath.toLowerCase()
  const candidates: string[] = []
  if (lower.endsWith('.png.mcmeta')) {
    candidates.push(metaFilePath.slice(0, -'.mcmeta'.length))
  } else if (lower.endsWith('.texture_set.json')) {
    const stem = metaFilePath.slice(0, -'.texture_set.json'.length)
    candidates.push(`${stem}.png`, `${stem}.tga`)
  } else if (lower.endsWith('.json')) {
    const stem = metaFilePath.slice(0, -'.json'.length)
    candidates.push(`${stem}.png`, `${stem}.tga`)
  }
  for (const c of candidates) {
    const bytes = await resolver.readFileBytes(c)
    if (bytes) return bytes
  }
  return null
}

function buildInspectSidecarFields(session: EditorSession) {
  const isBinary = session.payloadKind === 'binary'
  const sidecarFilePath = isBinary ? (session.sidecarFilePath ?? null) : session.filePath
  const sidecarText = isBinary ? (session.sidecarCurrentText ?? null) : session.currentText
  return {
    sidecarFilePath,
    sidecarKind: inferSidecarKind(sidecarFilePath),
    sidecarText
  }
}

export async function textureInspectOp(
  ctx: EditorRuntimeContext,
  session: EditorSession
): Promise<Result<TextureInspectResult>> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前会话不是纹理或模型会话', {
      code: 'editor_session_kind_mismatch'
    })
  }
  const projRes = await ctx.deps.projectOf(session.projectId)
  if (!isOk(projRes)) return projRes
  const cls = classifyPackAsset(projRes.value, session.filePath)
  if (cls.assetKind !== 'texture' && cls.assetKind !== 'texture_meta') {
    return fail('invalid', '当前文件不是有效的贴图或纹理元数据', { code: 'editor_texture_invalid' })
  }
  const resolver = createAssetPackResolver(
    projRes.value,
    await getCachedDevPackPath(ctx),
    'bedrock'
  )
  const bytes =
    session.payloadKind === 'binary'
      ? (session.currentBytes ?? null)
      : await resolveCompanionImageForMeta(resolver, session.filePath)
  const dims = bytes ? parseTextureDimensions(bytes, extname(session.filePath)) : null
  const texRef = computeTextureRefFromSession(session)
  const references = await resolver.findTextureReferences(texRef, session.filePath)
  return ok({
    tabId: session.tabId,
    filePath: session.filePath,
    relativePath: session.relativePath,
    assetKind: cls.assetKind,
    textureRef: texRef,
    bytes,
    mimeType: textureMimeType(session.filePath),
    ...(dims ? { width: dims.width, height: dims.height } : {}),
    ...buildInspectSidecarFields(session),
    dirty: isSessionDirty(session),
    externalChanged: session.externalChanged,
    canUndo: session.undoStack.length > 0,
    canRedo: session.redoStack.length > 0,
    undoCount: session.undoStack.length,
    references
  })
}

export async function textureCommitOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: {
    readonly bytes?: Uint8Array
    readonly sidecarText?: string
    readonly selectedPath?: string | null
    readonly notifyRenderer?: boolean
  }
): Promise<Result<TextureHistoryResult>> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前会话不是模型/纹理会话', { code: 'editor_session_kind_mismatch' })
  }
  if (input.bytes === undefined && input.sidecarText === undefined) {
    return fail('invalid', '缺少贴图字节或纹理元数据内容', { code: 'editor_texture_invalid' })
  }
  const wasDirty = isSessionDirty(session)
  if (session.payloadKind === 'binary') {
    if (input.bytes !== undefined && input.bytes.byteLength === 0) {
      return fail('invalid', '贴图字节流不能为空', { code: 'editor_texture_invalid' })
    }
    ctx.sessions.pushBinarySnapshot(session.tabId, {
      bytes: input.bytes,
      sidecarText: input.sidecarText,
      selectedPath: input.selectedPath
    })
  } else {
    if (input.sidecarText === undefined) {
      return fail('invalid', '纹理元数据会话仅支持更新元数据文本', {
        code: 'editor_texture_invalid'
      })
    }
    ctx.sessions.pushSnapshot(
      session.tabId,
      input.sidecarText,
      input.selectedPath ?? session.selectedPath
    )
  }
  if (input.notifyRenderer !== false) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: session.selectedPath,
      highlightPaths: [],
      reason: 'mutate'
    })
  }
  if (wasDirty !== isSessionDirty(session)) await broadcastAllWindows(ctx)
  return ok(toTextureHistoryResult(session))
}

export async function textureHistoryOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: { readonly dir: 'undo' | 'redo'; readonly notifyRenderer?: boolean }
): Promise<Result<TextureHistoryResult>> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前会话不是模型/纹理会话', { code: 'editor_session_kind_mismatch' })
  }
  const wasDirty = isSessionDirty(session)
  if (input.dir === 'undo') ctx.sessions.undo(session.tabId)
  else ctx.sessions.redo(session.tabId)
  if (input.notifyRenderer !== false) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: session.selectedPath,
      highlightPaths: [],
      reason: input.dir
    })
  }
  if (wasDirty !== isSessionDirty(session)) await broadcastAllWindows(ctx)
  return ok(toTextureHistoryResult(session))
}

function defaultSidecarPathForTexture(texturePath: string): string {
  const ext = extname(texturePath)
  const stem = ext ? texturePath.slice(0, -ext.length) : texturePath
  return texturePath.toLowerCase().replaceAll('\\', '/').includes('/ui/')
    ? `${stem}.json`
    : `${texturePath}.mcmeta`
}

async function writeCompanionSidecarIfNeeded(
  opts: {
    readonly ctx: EditorRuntimeContext
    readonly proj: ProjectEditorTarget
    readonly session: EditorSession
  },
  sidecarText?: string
): Promise<Result<string | null>> {
  const { ctx, proj, session } = opts
  const nextSidecar = sidecarText ?? session.sidecarCurrentText ?? null
  const dirty =
    sidecarText !== undefined || (nextSidecar !== null && nextSidecar !== session.sidecarSavedText)
  if (!dirty || nextSidecar === null) return ok(session.sidecarFilePath ?? null)
  const target = resolve(session.sidecarFilePath ?? defaultSidecarPathForTexture(session.filePath))
  const inTexDir = await isRealPathInsideDir(dirname(session.filePath), dirname(target), true)
  const inProjDir = await isRealPathInsideDir(proj.dir, dirname(target), true)
  if (!inTexDir && !inProjDir) {
    return fail('invalid', '伴随元数据路径超出项目目录', { code: 'editor_file_outside_project' })
  }
  ctx.deps.watcher.markSelfWrite(target)
  await writeAtomically(target, nextSidecar)
  session.sidecarFilePath = target
  return ok(target)
}

async function persistBinaryTextureAndSidecar(
  opts: {
    readonly ctx: EditorRuntimeContext
    readonly proj: ProjectEditorTarget
    readonly session: EditorSession
  },
  input: { readonly pngBytes?: Uint8Array; readonly sidecarText?: string }
): Promise<Result<{ readonly sidecarPath: string | null }>> {
  const { ctx, session } = opts
  const bytes = input.pngBytes ?? session.currentBytes
  if (!bytes || bytes.byteLength === 0) {
    return fail('invalid', '没有可保存的贴图字节数据', { code: 'editor_texture_invalid' })
  }
  if (extname(session.filePath).toLowerCase() === '.png' && !hasPngSignature(bytes)) {
    return fail('invalid', 'PNG 文件头校验失败，已拒绝写入损坏文件', {
      code: 'editor_texture_invalid'
    })
  }
  ctx.deps.watcher.markSelfWrite(session.filePath)
  await writeBytesAtomically(session.filePath, bytes)
  const sidecarRes = await writeCompanionSidecarIfNeeded(opts, input.sidecarText)
  if (!isOk(sidecarRes)) return sidecarRes
  const nextSidecar = input.sidecarText ?? session.sidecarCurrentText ?? null
  ctx.sessions.markBinarySaved(session.tabId, bytes, nextSidecar)
  return ok({ sidecarPath: sidecarRes.value })
}

export async function textureSavePngOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: { readonly pngBytes?: Uint8Array; readonly sidecarText?: string }
): Promise<Result<TextureSaveResult>> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前会话不支持纹理保存', { code: 'editor_session_kind_mismatch' })
  }
  const projRes = await ctx.deps.projectOf(session.projectId)
  if (!isOk(projRes)) return projRes
  if (!(await isRealPathInsideDir(projRes.value.dir, session.filePath))) {
    return fail('invalid', '目标纹理文件不在当前项目目录内', {
      code: 'editor_file_outside_project'
    })
  }
  if (session.payloadKind === 'binary') {
    const saved = await persistBinaryTextureAndSidecar({ ctx, proj: projRes.value, session }, input)
    if (!isOk(saved)) return saved
    await invalidatePackRuntime(ctx, session.packRoot)
    await broadcastAllWindows(ctx)
    return ok({
      tabId: session.tabId,
      filePath: session.filePath,
      sidecarFilePath: saved.value.sidecarPath,
      dirty: false
    })
  }
  if (input.pngBytes !== undefined) {
    return fail('invalid', '当前元数据会话不支持直接写入 PNG 像素', {
      code: 'editor_texture_invalid'
    })
  }
  const nextText = input.sidecarText ?? session.currentText
  ctx.deps.watcher.markSelfWrite(session.filePath)
  await writeAtomically(session.filePath, nextText)
  ctx.sessions.markSaved(session.tabId, nextText)
  await invalidatePackRuntime(ctx, session.packRoot)
  await broadcastAllWindows(ctx)
  return ok({
    tabId: session.tabId,
    filePath: session.filePath,
    sidecarFilePath: session.filePath,
    dirty: false
  })
}
