/** 预览模型载体探测与加载、外部只读模型选择、动画新建/写回与宿主挂载缓冲同步。 */
import { lstat, mkdir, readFile, stat } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { parseJsonc } from '@etrnex-studio/jsonui-engine'
import { decodeBbmodel, decodeBedrockGeo } from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimationFileCreateInput,
  AnimationFileCreateResult,
  AnimationFileSaveInput,
  AnimationFileSaveResult,
  ExternalPreviewModelResult,
  MountedAnimSyncInput,
  PreviewRigCandidateSummary,
  PreviewRigLoadResult,
  ProjectAssetEntry
} from '../../../../shared/dto/studio-editor'
import { writeAtomically } from '../../../infra/json-store'
import {
  classifyPackAsset,
  createAssetPackResolver,
  hasSymlinkEscape,
  isRealPathInsideDir,
  mapWithConcurrency,
  parseEntityLinkDescription,
  resolvePackRootForFile
} from '../assets'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import { emitSceneChanged } from './sessions.draft'
import { collectBbmodelTextures, resolveBedrockRigContext } from './sessions.model-anim'
import { isSessionDirty, normalizePathKey, type EditorSession } from './sessions.registry'
import {
  broadcastAllWindows,
  getCachedDevPackPath,
  getCachedProjectAssets,
  invalidatePackRuntime,
  type EditorRuntimeContext
} from './sessions.state'

const MAX_RIG_CANDIDATES = 200
const MAX_CANDIDATE_BYTES = 8 * 1024 * 1024
const MAX_ANIM_TEXT_BYTES = 16 * 1024 * 1024
const SCAN_CONCURRENCY = 16

type RigAssetKind = PreviewRigCandidateSummary['assetKind']
const isRigAssetKind = (kind: ProjectAssetEntry['assetKind']): kind is RigAssetKind =>
  kind === 'model' || kind === 'bbmodel' || kind === 'entity' || kind === 'attachable'

const bad = <T>(msg: string, code: string, params?: Record<string, string | number>): Result<T> =>
  fail('invalid', msg, params ? { code, params } : { code })
const relOf = (dir: string, file: string): string => relative(dir, file).replaceAll('\\', '/')

function collectEntryNames(items: unknown, acc: string[], seen: Set<string>): void {
  if (!Array.isArray(items)) return
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const name = rec['name']
    if (typeof name === 'string' && name && !seen.has(name)) {
      seen.add(name)
      acc.push(name)
    }
    collectEntryNames(rec['children'], acc, seen)
  }
}

function extractGeoMeta(doc: Record<string, unknown>, fileName: string) {
  const boneNames: string[] = []
  const geoIds: string[] = []
  const seen = new Set<string>()
  const rawBlocks: unknown[] = Array.isArray(doc['minecraft:geometry'])
    ? doc['minecraft:geometry']
    : []
  const legacy = Object.entries(doc).filter(([k]) => k.startsWith('geometry.'))
  for (const [k] of legacy) geoIds.push(k)
  for (const item of [...rawBlocks, ...legacy.map(([, v]) => v)]) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const id = (rec['description'] as Record<string, unknown> | undefined)?.['identifier']
    if (typeof id === 'string' && id) geoIds.push(id)
    collectEntryNames(rec['bones'], boneNames, seen)
  }
  return {
    identifier: geoIds[0] ?? basename(fileName, '.geo.json'),
    boneNames,
    linkedGeometryIds: geoIds,
    linkedAnimationIds: []
  }
}

function extractCandidateMeta(kind: RigAssetKind, doc: Record<string, unknown>, fileName: string) {
  if (kind === 'model') return extractGeoMeta(doc, fileName)
  if (kind === 'bbmodel') {
    const rawId = doc['model_identifier'] || doc['name']
    const identifier = typeof rawId === 'string' && rawId ? rawId : basename(fileName, '.bbmodel')
    const boneNames: string[] = []
    const seen = new Set<string>()
    collectEntryNames(doc['outliner'], boneNames, seen)
    collectEntryNames(doc['groups'], boneNames, seen)
    const linkedAnimationIds: string[] = []
    collectEntryNames(doc['animations'], linkedAnimationIds, new Set())
    return {
      identifier,
      boneNames,
      linkedGeometryIds: identifier ? [identifier] : [],
      linkedAnimationIds
    }
  }
  const root = (doc['minecraft:client_entity'] ?? doc['minecraft:attachable']) as
    Record<string, unknown> | undefined
  const desc = root?.['description'] as Record<string, unknown> | undefined
  const identifier =
    typeof desc?.['identifier'] === 'string' && desc['identifier']
      ? desc['identifier']
      : basename(fileName, '.json')
  const links = parseEntityLinkDescription(doc)
  return {
    identifier,
    boneNames: [],
    linkedGeometryIds: links.geometryIds,
    linkedAnimationIds: links.animationIds
  }
}

async function parseCandidateEntry(
  projDir: string,
  entry: ProjectAssetEntry & { readonly assetKind: RigAssetKind }
): Promise<PreviewRigCandidateSummary | null> {
  if (!(await isRealPathInsideDir(projDir, entry.filePath))) return null
  const st = await stat(entry.filePath).catch(() => null)
  if (!st?.isFile() || st.size > MAX_CANDIDATE_BYTES) return null
  try {
    const parsed = parseJsonc(await readFile(entry.filePath, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const meta = extractCandidateMeta(
      entry.assetKind,
      parsed as Record<string, unknown>,
      entry.name
    )
    return {
      filePath: entry.filePath,
      relativePath: entry.relativePath,
      name: entry.name,
      assetKind: entry.assetKind,
      ...meta
    }
  } catch {
    return null
  }
}

/** 扫描项目内可用作预览载体的模型、bbmodel 与实体/附着定义摘要。 */
export async function listPreviewRigCandidatesOp(
  ctx: EditorRuntimeContext,
  projectId: string
): Promise<Result<readonly PreviewRigCandidateSummary[]>> {
  const projRes = await ctx.deps.projectOf(projectId)
  if (!isOk(projRes)) return projRes
  const cached = await getCachedProjectAssets(ctx, projectId)
  const entries = (cached?.projectFiles ?? [])
    .filter((e): e is ProjectAssetEntry & { readonly assetKind: RigAssetKind } =>
      isRigAssetKind(e.assetKind)
    )
    .slice(0, MAX_RIG_CANDIDATES)
  const parsed = await mapWithConcurrency(entries, SCAN_CONCURRENCY, (e) =>
    parseCandidateEntry(projRes.value.dir, e)
  )
  return ok(parsed.filter((item): item is PreviewRigCandidateSummary => item !== null))
}

async function buildRigLoadResult(
  ctx: EditorRuntimeContext,
  opts: {
    readonly proj: ProjectEditorTarget
    readonly absFile: string
    readonly assetKind: RigAssetKind
    readonly text: string
  }
): Promise<PreviewRigLoadResult> {
  const relPath = relOf(opts.proj.dir, opts.absFile)
  const flavor = relPath.toLowerCase().includes('assets/') ? 'java' : 'bedrock'
  const resolver = createAssetPackResolver(opts.proj, await getCachedDevPackPath(ctx), flavor)
  const rig =
    opts.assetKind === 'bbmodel'
      ? {
          resolvedModelPath: opts.absFile,
          resolvedModelText: opts.text,
          textures: await collectBbmodelTextures(resolver, opts.absFile, opts.text),
          entities: [],
          animations: [],
          controllers: [],
          animationShortNames: {}
        }
      : await resolveBedrockRigContext({
          project: opts.proj,
          resolver,
          entityFiles:
            opts.assetKind === 'model'
              ? await resolver.findEntitiesForModelOrAnim(opts.absFile)
              : [opts.absFile],
          initialModelPath: opts.assetKind === 'model' ? opts.absFile : null,
          initialModelText: opts.assetKind === 'model' ? opts.text : null
        })
  return {
    filePath: opts.absFile,
    relativePath: relPath,
    assetKind: opts.assetKind,
    modelPath: rig.resolvedModelPath,
    modelText: rig.resolvedModelText,
    textures: rig.textures,
    entities: rig.entities,
    animations: rig.animations,
    controllers: rig.controllers,
    animationShortNames: rig.animationShortNames ?? {}
  }
}

/** 按项目文件路径加载只读预览载体及其关联实体、动作、短名映射与贴图。 */
export async function loadPreviewRigOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePath: string }
): Promise<Result<PreviewRigLoadResult>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const absFile = resolve(input.filePath)
  if (!(await isRealPathInsideDir(projRes.value.dir, absFile)))
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  const cls = classifyPackAsset(projRes.value, absFile)
  if (!isRigAssetKind(cls.assetKind))
    return bad('目标文件不支持作为预览模型', 'editor_file_unreadable')
  const st = await stat(absFile).catch(() => null)
  const text =
    st?.isFile() && st.size <= MAX_ANIM_TEXT_BYTES
      ? await readFile(absFile, 'utf8').catch(() => null)
      : null
  if (text === null) return bad('无法读取目标预览模型文件', 'editor_file_unreadable')
  return ok(
    await buildRigLoadResult(ctx, { proj: projRes.value, absFile, assetKind: cls.assetKind, text })
  )
}

/** 经主进程原生窗口模态对话框选择项目外只读 .geo.json / .bbmodel 模型。 */
export async function pickExternalPreviewModelOp(
  ctx: EditorRuntimeContext,
  windowId: string
): Promise<Result<ExternalPreviewModelResult>> {
  if (!ctx.windows.get(windowId)) return bad('编辑器窗口已关闭或不存在', 'editor_window_not_found')
  if (!ctx.deps.pickExternalPreviewModel)
    return bad('所选外部模型文件格式无效或不包含几何体数据', 'editor_external_model_invalid')
  const picked = await ctx.deps.pickExternalPreviewModel(windowId)
  if (!isOk(picked)) return picked
  const lower = picked.value.name.toLowerCase()
  if (!lower.endsWith('.geo.json') && !lower.endsWith('.bbmodel')) {
    return bad('只支持导入 .geo.json 或 .bbmodel 模型文件', 'editor_external_model_unsupported')
  }
  const assetKind = lower.endsWith('.bbmodel') ? 'bbmodel' : 'model'
  const decoded =
    assetKind === 'bbmodel' ? decodeBbmodel(picked.value.text) : decodeBedrockGeo(picked.value.text)
  if (
    decoded.diagnostics.some((d) => d.severity === 'error') ||
    Object.keys(decoded.document.nodes).length === 0
  ) {
    return bad('所选外部模型文件格式无效或不包含几何体数据', 'editor_external_model_invalid')
  }
  return ok({ name: picked.value.name, assetKind, text: picked.value.text })
}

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
  const writeRes = await writeTargetAnimationFile(ctx, {
    absFile,
    text: input.text,
    hostTabId: input.hostTabId
  })
  if (!isOk(writeRes)) return writeRes
  const host = input.hostTabId ? ctx.sessions.get(input.hostTabId) : undefined
  if (
    host?.mountedAnim &&
    normalizePathKey(host.mountedAnim.filePath) === normalizePathKey(absFile)
  ) {
    ctx.sessions.markMountedAnimSaved(host.tabId, input.text)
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
