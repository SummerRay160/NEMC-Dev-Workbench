/** 骨骼绑定元数据 Sidecar 持久化、来源键解析与单段弯折模型安全导出用例。 */
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { validateRigSidecarDocument } from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  RigMetaLoadInput,
  RigMetaLoadResult,
  RigMetaSaveInput,
  RigMetaSaveResult,
  RigSidecarSourceKey
} from '../../../../shared/dto/studio-editor'
import { writeAtomically } from '../../../infra/json-store'
import {
  hasSymlinkEscape,
  hasUnsafePathSyntax,
  isRealPathInsideDir,
  isRelativeContained
} from '../assets'
import {
  isVirtualBuiltinPath,
  parseVirtualBuiltinVariant,
  type EditorRuntimeContext,
  type EditorSession
} from '../sessions'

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

const normRel = (p?: string | null): string =>
  (p ?? '')
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')

const sidecarWriteQueues = new Map<string, Promise<unknown>>()

function enqueuePathWrite<T>(targetPath: string, task: () => Promise<T>): Promise<T> {
  const key = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath
  const prev = sidecarWriteQueues.get(key) ?? Promise.resolve()
  const next = prev.then(task, task)
  const settled = next.then(
    () => undefined,
    () => undefined
  )
  sidecarWriteQueues.set(key, settled)
  void settled.finally(() => {
    if (sidecarWriteQueues.get(key) === settled) sidecarWriteQueues.delete(key)
  })
  return next
}

export function formatRigModelKey(sourceKey: RigSidecarSourceKey): string {
  if (sourceKey.kind === 'builtin') return `builtin:${sourceKey.variant}`
  if (sourceKey.kind === 'project') return `project:${normRel(sourceKey.relativePath)}`
  return `external:${sourceKey.contentHash.trim().toLowerCase()}`
}

function isEditableGeometrySession(session: EditorSession): boolean {
  if (isVirtualBuiltinPath(session.filePath)) return false
  if (session.editorSubmode && session.editorSubmode !== 'model') return false
  const lower = session.filePath.trim().toLowerCase().replaceAll('\\', '/')
  if (
    lower.endsWith('.entity.json') ||
    lower.includes('/entity/') ||
    lower.includes('/entities/') ||
    lower.includes('/attachables/') ||
    lower.endsWith('.animation.json') ||
    lower.endsWith('.animation_controllers.json')
  ) {
    return false
  }
  return true
}

function resolvePreviewSourceKey(
  pm: NonNullable<EditorSession['modelAnimRuntime']>['previewModel']
): RigSidecarSourceKey | null {
  if (!pm) return null
  if (pm.kind === 'builtin') return { kind: 'builtin', variant: pm.variant ?? 'steve' }
  if (pm.kind === 'project' && pm.relativePath) {
    const rel = normRel(pm.relativePath)
    if (rel) return { kind: 'project', relativePath: rel }
  }
  if (pm.kind === 'external' && pm.contentHash) {
    return { kind: 'external', contentHash: pm.contentHash.trim().toLowerCase() }
  }
  return null
}

/** 统一解析模型/动作会话对应的骨骼 Sidecar 来源键，与渲染端保持完全一致。 */
export function resolveSessionSourceKey(session: EditorSession): RigSidecarSourceKey {
  if (isEditableGeometrySession(session)) {
    return { kind: 'project', relativePath: normRel(session.relativePath) }
  }
  const pmKey = resolvePreviewSourceKey(session.modelAnimRuntime?.previewModel ?? null)
  if (pmKey) return pmKey
  const builtinVar = parseVirtualBuiltinVariant(session.filePath)
  if (builtinVar) return { kind: 'builtin', variant: builtinVar }
  return { kind: 'project', relativePath: normRel(session.relativePath) }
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

export function matchesSidecarSession(
  s: EditorSession,
  opts: { readonly projectId: string | null; readonly sourceKey: RigSidecarSourceKey }
): boolean {
  if (s.kind !== 'model_anim') return false
  if (opts.projectId !== null && s.projectId !== opts.projectId) return false
  const sessionKey = resolveSessionSourceKey(s)
  if (sessionKey.kind !== opts.sourceKey.kind) return false
  if (opts.sourceKey.kind === 'builtin' && sessionKey.kind === 'builtin') {
    return sessionKey.variant === opts.sourceKey.variant
  }
  if (opts.sourceKey.kind === 'project' && sessionKey.kind === 'project') {
    return (
      normRel(sessionKey.relativePath).toLowerCase() ===
      normRel(opts.sourceKey.relativePath).toLowerCase()
    )
  }
  if (opts.sourceKey.kind === 'external' && sessionKey.kind === 'external') {
    return sessionKey.contentHash.toLowerCase() === opts.sourceKey.contentHash.toLowerCase()
  }
  return false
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
  await enqueuePathWrite(targetPath, async () => {
    ctx.deps.watcher.markSelfWrite(targetPath)
    await writeAtomically(targetPath, textRes.value)
  })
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
