/** 骨骼绑定元数据 Sidecar 持久化与单段弯折模型安全导出用例。 */
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { validateRigSidecarDocument } from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  BendGeoExportInput,
  BendGeoExportResult,
  RigMetaLoadInput,
  RigMetaLoadResult,
  RigMetaSaveInput,
  RigMetaSaveResult,
  RigSidecarSourceKey
} from '../../../../shared/dto/studio-editor'
import { writeAtomically } from '../../../infra/json-store'
import { hasSymlinkEscape, isRealPathInsideDir } from '../assets'
import { emitSceneChanged } from './sessions.draft'
import { isSessionDirty, type EditorSession } from './sessions.registry'
import { broadcastAllWindows, type EditorRuntimeContext } from './sessions.state'

const MAX_RIG_FILE_BYTES = 16 * 1024 * 1024
const EXTERNAL_HASH_RE = /^[a-f0-9]{16,64}$/i
const FORBIDDEN_KEY_PROPS = [
  'externalPath',
  'filePath',
  'absolutePath',
  'fullPath',
  'fsPath',
  'path'
] as const

interface SourceIdentity {
  readonly sourceKind: 'project' | 'builtin' | 'external'
  readonly modelKey: string
}

interface ResolvedRigSidecarTarget extends SourceIdentity {
  readonly hash16: string
  readonly filePath: string
  readonly relativePath: string
}

const bad = <T>(msg: string, code: string, params?: Record<string, string | number>): Result<T> =>
  fail('invalid', msg, params ? { code, params } : { code })

function isRelativeContained(dir: string, target: string): boolean {
  const rel = relative(
    process.platform === 'win32' ? dir.toLowerCase() : dir,
    process.platform === 'win32' ? target.toLowerCase() : target
  )
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function hasUnsafePathSyntax(rawPath: string): boolean {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.includes('\0')) return true
  if (trimmed.startsWith('/') || trimmed.startsWith('\\')) return true
  if (isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) return true
  const segments = trimmed.split(/[/\\]+/)
  return segments.some((seg) => seg === '..' || seg === '.')
}

function resolveProjectSourceKey(rawPath: string): Result<SourceIdentity> {
  if (hasUnsafePathSyntax(rawPath)) {
    return bad('目标文件路径不在当前项目目录内', 'editor_file_outside_project')
  }
  const normalized = rawPath
    .trim()
    .split(/[/\\]+/)
    .filter(Boolean)
    .join('/')
  if (!normalized) return bad('模型相对路径不能为空', 'invalid_request')
  return ok({ sourceKind: 'project', modelKey: `project:${normalized}` })
}

function resolveSourceIdentity(sourceKey: RigSidecarSourceKey): Result<SourceIdentity> {
  const rec = sourceKey as unknown as Record<string, unknown>
  for (const key of FORBIDDEN_KEY_PROPS) {
    if (key in rec) return bad('请求包含不允许的路径字段', 'invalid_request')
  }
  if (sourceKey.kind === 'project') return resolveProjectSourceKey(sourceKey.relativePath)
  if (sourceKey.kind === 'builtin') {
    if (sourceKey.variant !== 'steve' && sourceKey.variant !== 'alex') {
      return bad('无效的内置人偶变体', 'invalid_request')
    }
    return ok({ sourceKind: 'builtin', modelKey: `builtin:${sourceKey.variant}` })
  }
  if (sourceKey.kind === 'external') {
    if ('relativePath' in rec) return bad('外部模型键不允许包含路径字段', 'invalid_request')
    const hash = typeof sourceKey.contentHash === 'string' ? sourceKey.contentHash.trim() : ''
    if (!EXTERNAL_HASH_RE.test(hash)) {
      return bad('外部模型内容哈希格式无效', 'invalid_request')
    }
    return ok({ sourceKind: 'external', modelKey: `external:${hash.toLowerCase()}` })
  }
  return bad('未知的绑定来源类型', 'invalid_request')
}

/** 解析模型对应的 .mcwb/anim/<hash16>.rig.json 安全落盘路径。 */
export function resolveRigSidecarPath(
  projDir: string,
  sourceKey: RigSidecarSourceKey
): Result<ResolvedRigSidecarTarget> {
  if (!projDir.trim()) return bad('项目目录不能为空', 'invalid_request')
  const idRes = resolveSourceIdentity(sourceKey)
  if (!isOk(idRes)) return idRes
  const hash16 = createHash('sha256')
    .update(idRes.value.modelKey, 'utf8')
    .digest('hex')
    .slice(0, 16)
  const relativePath = `.mcwb/anim/${hash16}.rig.json`
  const filePath = resolve(projDir, relativePath)
  if (!isRelativeContained(projDir, filePath)) {
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  }
  return ok({ ...idRes.value, hash16, filePath, relativePath })
}

async function readValidatedSidecar(
  projDir: string,
  target: ResolvedRigSidecarTarget
): Promise<Result<RigMetaLoadResult>> {
  if (await hasSymlinkEscape(projDir, target.filePath)) {
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  }
  const st = await lstat(target.filePath).catch(() => null)
  if (!st) return ok({ found: false, sidecar: null })
  if (!(await isRealPathInsideDir(projDir, target.filePath))) {
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  }
  if (!st.isFile() || st.size > MAX_RIG_FILE_BYTES) {
    return bad('无法读取骨骼绑定元数据文件', 'editor_file_unreadable')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(target.filePath, 'utf8'))
  } catch {
    return bad('骨骼绑定元数据文件格式损坏', 'editor_file_unreadable')
  }
  const validated = validateRigSidecarDocument(parsed)
  const matchesSource =
    validated.valid &&
    validated.value.sourceKind === target.sourceKind &&
    validated.value.modelKey.toLowerCase() === target.modelKey.toLowerCase()
  if (!matchesSource) {
    return bad('骨骼绑定元数据文件校验失败', 'editor_file_unreadable')
  }
  return ok({ found: true, sidecar: validated.value })
}

/** 按项目与来源键加载 .mcwb/anim/<hash16>.rig.json 元数据；无项目时安全回退。 */
export async function loadRigMetaOp(
  ctx: EditorRuntimeContext,
  input: RigMetaLoadInput
): Promise<Result<RigMetaLoadResult>> {
  const idRes = resolveSourceIdentity(input.sourceKey)
  if (!isOk(idRes)) return idRes
  if (input.projectId === null) return ok({ found: false, sidecar: null })
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const pathRes = resolveRigSidecarPath(projRes.value.dir, input.sourceKey)
  if (!isOk(pathRes)) return pathRes
  return readValidatedSidecar(projRes.value.dir, pathRes.value)
}

function prepareSidecarText(input: RigMetaSaveInput): Result<string> {
  const idRes = resolveSourceIdentity(input.sourceKey)
  if (!isOk(idRes)) return idRes
  const validated = validateRigSidecarDocument(input.sidecar)
  if (!validated.valid) {
    return bad(validated.errors[0] ?? '骨骼绑定元数据无效', 'invalid_request')
  }
  const sameSource =
    validated.value.sourceKind === idRes.value.sourceKind &&
    validated.value.modelKey.toLowerCase() === idRes.value.modelKey.toLowerCase()
  if (!sameSource) {
    return bad('骨骼绑定元数据与来源键不匹配', 'invalid_request')
  }
  const normalized =
    validated.value.sourceKind === 'external'
      ? { ...validated.value, modelKey: idRes.value.modelKey }
      : validated.value
  const text = `${JSON.stringify(normalized, null, 2)}\n`
  if (Buffer.byteLength(text, 'utf8') > MAX_RIG_FILE_BYTES) {
    return bad('文件超过 16 MB', 'file_too_large', { limit: '16 MB' })
  }
  return ok(text)
}

const normRel = (p?: string | null): string =>
  (p ?? '').replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase()

function matchesBuiltinSidecar(s: EditorSession, variant: string): boolean {
  const pm = s.modelAnimRuntime?.previewModel
  if (s.filePath.toLowerCase() === `builtin://${variant}`) return true
  return pm?.kind === 'builtin' && (pm.variant ?? 'steve') === variant
}

function matchesProjectSidecar(s: EditorSession, relativePath: string): boolean {
  const pm = s.modelAnimRuntime?.previewModel
  const targetRel = normRel(relativePath)
  if (normRel(s.relativePath) === targetRel) return true
  return pm?.kind === 'project' && normRel(pm.relativePath) === targetRel
}

function matchesSidecarSession(
  s: EditorSession,
  opts: { readonly projectId: string | null; readonly sourceKey: RigSidecarSourceKey }
): boolean {
  if (s.kind !== 'model_anim') return false
  if (opts.projectId !== null && s.projectId !== opts.projectId) return false
  if (opts.sourceKey.kind === 'builtin') return matchesBuiltinSidecar(s, opts.sourceKey.variant)
  if (opts.sourceKey.kind === 'project') {
    return matchesProjectSidecar(s, opts.sourceKey.relativePath)
  }
  return s.modelAnimRuntime?.previewModel?.kind === 'external'
}

function syncOpenSessionsSidecarCache(
  ctx: EditorRuntimeContext,
  opts: {
    readonly projectId: string | null
    readonly sourceKey: RigSidecarSourceKey
    readonly text: string
    readonly savedToDisk: boolean
  }
): void {
  for (const s of ctx.sessions.all()) {
    if (!matchesSidecarSession(s, opts)) continue
    s.sidecarCurrentText = opts.text
    if (opts.savedToDisk) s.sidecarSavedText = opts.text
  }
}

/** 校验并原子保存骨骼绑定元数据到 .mcwb/anim/<hash16>.rig.json；无项目时回退为内存态。 */
export async function saveRigMetaOp(
  ctx: EditorRuntimeContext,
  input: RigMetaSaveInput
): Promise<Result<RigMetaSaveResult>> {
  const textRes = prepareSidecarText(input)
  if (!isOk(textRes)) return textRes
  if (input.projectId === null) {
    syncOpenSessionsSidecarCache(ctx, {
      projectId: null,
      sourceKey: input.sourceKey,
      text: textRes.value,
      savedToDisk: false
    })
    return ok({ saved: false, storageMode: 'memory_only', relativePath: null })
  }
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const pathRes = resolveRigSidecarPath(projRes.value.dir, input.sourceKey)
  if (!isOk(pathRes)) return pathRes
  const targetPath = pathRes.value.filePath
  if (await hasSymlinkEscape(projRes.value.dir, targetPath)) {
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  }
  await mkdir(dirname(targetPath), { recursive: true })
  if (!(await isRealPathInsideDir(projRes.value.dir, dirname(targetPath), true))) {
    return bad('目标文件不在当前项目目录内', 'editor_file_outside_project')
  }
  ctx.deps.watcher.markSelfWrite(targetPath)
  await writeAtomically(targetPath, textRes.value)
  syncOpenSessionsSidecarCache(ctx, {
    projectId: input.projectId,
    sourceKey: input.sourceKey,
    text: textRes.value,
    savedToDisk: true
  })
  return ok({
    saved: true,
    storageMode: 'project_sidecar',
    relativePath: pathRes.value.relativePath
  })
}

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
