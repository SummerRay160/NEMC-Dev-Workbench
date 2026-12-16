/** 编辑器文件路由打开与磁盘外部变更监听：按包对象语义分流文本与二进制会话。 */
import { readFile, stat } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { isPackageSkipped } from '@workbench/workspace-core'
import type {
  ProjectTextReadResult,
  VanillaPlayerAssetsResult
} from '../../../../shared/dto/studio-editor'
import {
  classifyPackAsset,
  createAssetPackResolver,
  isRealPathInsideDir,
  resolvePackRootForFile,
  toOwnedBytes
} from '../assets'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import { bytesEqual } from './sessions.extras'
import { isVirtualBuiltinPath } from './sessions.records'
import { normalizePathKey, type EditorSession } from './sessions.registry'
import {
  broadcastAllWindows,
  getCachedDevPackPath,
  invalidatePackRuntime,
  type EditorRuntimeContext
} from './sessions.state'

const MAX_EDITABLE_FILE_BYTES = 16 * 1024 * 1024

async function hasMountedAnimChanged(session: EditorSession): Promise<boolean> {
  if (!session.mountedAnim) return false
  const animText = await readFile(session.mountedAnim.filePath, 'utf8').catch(() => null)
  return (
    animText !== null &&
    animText !== session.mountedAnim.savedText &&
    animText !== session.mountedAnim.currentText
  )
}

async function hasBinaryOrSidecarChanged(session: EditorSession): Promise<boolean> {
  const diskBuf = await readFile(session.filePath).catch(() => null)
  if (diskBuf) {
    const diskBytes = toOwnedBytes(diskBuf)
    if (
      !bytesEqual(diskBytes, session.savedBytes) &&
      !bytesEqual(diskBytes, session.currentBytes)
    ) {
      return true
    }
  }
  if (!session.sidecarFilePath) return false
  const sideText = await readFile(session.sidecarFilePath, 'utf8').catch(() => null)
  return (
    sideText !== null &&
    sideText !== session.sidecarSavedText &&
    sideText !== session.sidecarCurrentText
  )
}

async function hasDiskSessionChanged(session: EditorSession): Promise<boolean> {
  if (await hasMountedAnimChanged(session)) return true
  if (isVirtualBuiltinPath(session.filePath)) return false
  if (session.payloadKind === 'binary') return hasBinaryOrSidecarChanged(session)
  const diskText = await readFile(session.filePath, 'utf8').catch(() => null)
  return diskText !== null && diskText !== session.savedText && diskText !== session.currentText
}

function findMatchingSession(
  ctx: EditorRuntimeContext,
  changedFile: string
): { readonly session: EditorSession; readonly eventPath: string } | null {
  const key = normalizePathKey(changedFile)
  const byHost = ctx.sessions.findByFile(changedFile)
  if (byHost) return { session: byHost, eventPath: byHost.filePath }
  const bySidecar = ctx.sessions
    .all()
    .find((s) => s.sidecarFilePath && normalizePathKey(s.sidecarFilePath) === key)
  if (bySidecar) return { session: bySidecar, eventPath: bySidecar.filePath }
  const byMounted = ctx.sessions
    .all()
    .find((s) => s.mountedAnim && normalizePathKey(s.mountedAnim.filePath) === key)
  if (byMounted?.mountedAnim) {
    return { session: byMounted, eventPath: byMounted.mountedAnim.filePath }
  }
  return null
}

async function notifyIfContentChanged(
  ctx: EditorRuntimeContext,
  changedFile: string
): Promise<void> {
  const matched = findMatchingSession(ctx, changedFile)
  if (!matched || !(await hasDiskSessionChanged(matched.session))) return
  const session = ctx.sessions.markExternalChange(matched.session.filePath)
  if (!session) return
  void invalidatePackRuntime(ctx, session.packRoot)
  const win = ctx.windows.windowOfTab(session.tabId)
  if (!win) return
  ctx.deps.windows.send(win.windowId, 'studio-editor:external-change', {
    tabId: session.tabId,
    filePath: matched.eventPath
  })
  void broadcastAllWindows(ctx)
}

export function ensureProjectWatch(
  ctx: EditorRuntimeContext,
  projectId: string,
  dir: string
): void {
  if (ctx.unwatchByProject.has(projectId)) return
  const stop = ctx.deps.watcher.watchDir(dir, (changedFile) => {
    const rel = relative(dir, changedFile)
    if (!rel || rel.startsWith('..') || isPackageSkipped(rel)) return
    ctx.assetsCache.delete(projectId)
    void notifyIfContentChanged(ctx, changedFile)
  })
  ctx.unwatchByProject.set(projectId, stop)
}

async function openTextureSession(opts: {
  readonly ctx: EditorRuntimeContext
  readonly proj: ProjectEditorTarget
  readonly absFile: string
  readonly relPath: string
  readonly packRoot: string
}): Promise<Result<EditorSession>> {
  const { ctx, proj, absFile, relPath, packRoot } = opts
  let buf: Buffer
  try {
    buf = await readFile(absFile)
  } catch {
    return fail('invalid', '无法读取目标贴图文件', { code: 'editor_file_unreadable' })
  }
  const resolver = createAssetPackResolver(proj, await getCachedDevPackPath(ctx), 'bedrock')
  const sidecar = await resolver.resolveTextureSidecar(absFile)
  return ok(
    ctx.sessions.openOrGet({
      kind: 'model_anim',
      editorSubmode: 'texture_inspector',
      payloadKind: 'binary',
      projectId: proj.id,
      projectName: proj.name,
      packRoot,
      filePath: absFile,
      relativePath: relPath,
      text: '',
      bytes: toOwnedBytes(buf),
      sidecarFilePath: sidecar?.filePath ?? null,
      sidecarText: sidecar?.text ?? null
    })
  )
}

async function openNewRoutedSession(
  ctx: EditorRuntimeContext,
  proj: ProjectEditorTarget,
  absFile: string
): Promise<Result<EditorSession>> {
  const st = await stat(absFile).catch(() => null)
  if (!st?.isFile()) {
    return fail('invalid', '无法读取目标文件', { code: 'editor_file_unreadable' })
  }
  if (st.size > MAX_EDITABLE_FILE_BYTES) {
    return fail('invalid', '文件超过 16 MB', { code: 'file_too_large', params: { limit: '16 MB' } })
  }
  const cls = classifyPackAsset(proj, absFile)
  const relPath = relative(proj.dir, absFile).replaceAll('\\', '/')
  if (cls.assetKind === 'texture') {
    return openTextureSession({ ctx, proj, absFile, relPath, packRoot: cls.packRoot })
  }
  let text: string
  try {
    text = await readFile(absFile, 'utf8')
  } catch {
    return fail('invalid', '无法读取目标文件', { code: 'editor_file_unreadable' })
  }
  return ok(
    ctx.sessions.openOrGet({
      kind: cls.editorKind ?? 'jsonui',
      ...(cls.editorSubmode ? { editorSubmode: cls.editorSubmode } : {}),
      payloadKind: 'text',
      projectId: proj.id,
      projectName: proj.name,
      packRoot: cls.packRoot || resolvePackRootForFile(proj, absFile),
      filePath: absFile,
      relativePath: relPath,
      text
    })
  )
}

export async function openSessionForFile(
  ctx: EditorRuntimeContext,
  input: {
    readonly windowId: string
    readonly projectId: string
    readonly filePath: string
    readonly initialSelectedPath?: string
  }
): Promise<Result<{ readonly windowId: string; readonly tabId: string }>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const absFile = resolve(input.filePath)
  if (!(await isRealPathInsideDir(proj.dir, absFile))) {
    return fail('invalid', '文件不在当前项目目录内', { code: 'editor_file_outside_project' })
  }
  const existing = ctx.sessions.findByFile(absFile)
  if (existing) {
    if (input.initialSelectedPath) existing.selectedPath = input.initialSelectedPath
    const owner = ctx.windows.windowOfTab(existing.tabId)
    const targetWinId = owner ? owner.windowId : input.windowId
    if (owner) ctx.windows.activate(owner.windowId, existing.tabId)
    else ctx.windows.attachTab(input.windowId, existing.tabId, true)
    ctx.deps.windows.open(targetWinId)
    await broadcastAllWindows(ctx)
    return ok({ windowId: targetWinId, tabId: existing.tabId })
  }
  const openedRes = await openNewRoutedSession(ctx, proj, absFile)
  if (!isOk(openedRes)) return openedRes
  const session = openedRes.value
  if (input.initialSelectedPath) session.selectedPath = input.initialSelectedPath
  ensureProjectWatch(ctx, proj.id, proj.dir)
  ctx.windows.attachTab(input.windowId, session.tabId, true)
  ctx.deps.windows.open(input.windowId)
  await broadcastAllWindows(ctx)
  return ok({ windowId: input.windowId, tabId: session.tabId })
}

function isReadableProjectTextExt(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return lower.endsWith('.json') || lower.endsWith('.bbmodel')
}

/** 安全读取项目目录内的文本模型/资产文件（限 .json / .geo.json / .bbmodel 且不越界）。 */
export async function readProjectTextOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePath: string }
): Promise<Result<ProjectTextReadResult>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const absFile = resolve(input.filePath)
  if (!(await isRealPathInsideDir(proj.dir, absFile))) {
    return fail('invalid', '文件不在当前项目目录内', { code: 'editor_file_outside_project' })
  }
  if (!isReadableProjectTextExt(absFile)) {
    return fail('invalid', '不支持以项目文本方式读取该文件类型', { code: 'editor_file_unreadable' })
  }
  try {
    const st = await stat(absFile)
    if (!st.isFile() || st.size > MAX_EDITABLE_FILE_BYTES) {
      return fail('invalid', '目标文本文件不存在或体积超出上限', {
        code: 'editor_file_unreadable'
      })
    }
    const text = await readFile(absFile, 'utf8')
    return ok({
      filePath: absFile,
      relativePath: relative(proj.dir, absFile).replaceAll('\\', '/'),
      text
    })
  } catch {
    return fail('invalid', '无法读取目标项目文本文件', { code: 'editor_file_unreadable' })
  }
}

async function readDevPackAssetFile(
  roots: readonly string[],
  relPath: string
): Promise<Uint8Array | null> {
  for (const root of roots) {
    const candidate = join(root, relPath)
    if (!(await isRealPathInsideDir(root, candidate))) continue
    try {
      const st = await stat(candidate)
      if (!st.isFile() || st.size === 0) continue
      const buf = await readFile(candidate)
      return toOwnedBytes(buf)
    } catch {
      continue
    }
  }
  return null
}

/** 只读从本机开发包 ResourcePackStack 探测原版玩家参考模型与皮肤，缺失时回退 available=false。 */
export async function vanillaPlayerAssetsOp(
  ctx: EditorRuntimeContext,
  projectId: string
): Promise<Result<VanillaPlayerAssetsResult>> {
  const projRes = await ctx.deps.projectOf(projectId)
  if (!isOk(projRes)) return projRes
  const devPackPath = await getCachedDevPackPath(ctx)
  if (!devPackPath) return ok({ available: false })
  const resolver = createAssetPackResolver(projRes.value, devPackPath, 'bedrock')
  const projectRoots = new Set(
    [...projRes.value.packs.map((p) => p.path), projRes.value.dir].map((p) => p.toLowerCase())
  )
  const devRoots = resolver.overlayRoots.filter((r) => !projectRoots.has(r.toLowerCase()))
  if (devRoots.length === 0) return ok({ available: false })

  const [geoBytes, steveBytes, alexBytes] = await Promise.all([
    readDevPackAssetFile(devRoots, join('models', 'entity', 'player.geo.json')),
    readDevPackAssetFile(devRoots, join('textures', 'entity', 'steve.png')),
    readDevPackAssetFile(devRoots, join('textures', 'entity', 'alex.png'))
  ])
  if (!geoBytes && !steveBytes && !alexBytes) return ok({ available: false })
  return ok({
    available: true,
    ...(geoBytes ? { geometryText: Buffer.from(geoBytes).toString('utf8') } : {}),
    ...(steveBytes ? { steveTextureBytes: steveBytes } : {}),
    ...(alexBytes ? { alexTextureBytes: alexBytes } : {})
  })
}
