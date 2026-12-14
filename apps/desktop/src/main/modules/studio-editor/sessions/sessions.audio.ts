/** 项目音频扫描、安全读取与本地导入登记用例：白名单格式、16 MB 体积上限与符号链接逃逸防护。 */
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, relative, resolve } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  ProjectAudioEntry,
  ProjectAudioImportResult,
  ProjectAudioListResult,
  ProjectAudioReadResult
} from '../../../../shared/dto/studio-editor'
import {
  defaultResourcePackRoot,
  hasSymlinkEscape,
  isRealPathInsideDir,
  toOwnedBytes
} from '../assets'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import {
  FORBIDDEN_KEYS,
  loadExistingSoundDefs,
  readSoundDefinitionsMap,
  registerSoundDefinition
} from './sessions.audio-defs'
import { normalizePathKey } from './sessions.registry'
import { broadcastAllWindows, type EditorRuntimeContext } from './sessions.state'

const MAX_PROJECT_AUDIO_BYTES = 16 * 1024 * 1024
type AudioExt = '.ogg' | '.wav' | '.mp3'
type AudioPayload = { readonly name: string; readonly ext: AudioExt; readonly bytes: Uint8Array }
const AUDIO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg'
}
const SOUND_EVENT_RE = /^[a-z0-9_.:-]+$/i
const SUBDIR_SEG_RE = /^[a-z0-9_-]+$/i
const MAX_AUDIO_SCAN_DEPTH = 12
let audioTempSerial = 0

const bad = <T>(msg: string, code: string): Result<T> => fail('invalid', msg, { code })
const relPosix = (from: string, to: string): string => relative(from, to).replaceAll('\\', '/')

function asAudioExt(rawName: string): AudioExt | null {
  const ext = extname(rawName).toLowerCase()
  return ext in AUDIO_MIME_BY_EXT ? (ext as AudioExt) : null
}

const AUDIO_EXT_SUFFIX_RE = /\.(ogg|wav|mp3)$/i

const normalizeSoundRef = (raw: string): string =>
  raw.trim().replaceAll('\\', '/').replace(AUDIO_EXT_SUFFIX_RE, '').toLowerCase()

async function walkSoundsDir(dir: string, out: string[], depth = 0): Promise<void> {
  if (depth > MAX_AUDIO_SCAN_DEPTH) return
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) await walkSoundsDir(full, out, depth + 1)
    else if (entry.isFile() && asAudioExt(entry.name)) out.push(full)
  }
}

async function toAudioEntry(
  scan: { projDir: string; packRoot: string; soundsDir: string; defsMap: Map<string, string> },
  absFile: string
): Promise<ProjectAudioEntry | null> {
  const inside =
    (await isRealPathInsideDir(scan.soundsDir, absFile)) &&
    (await isRealPathInsideDir(scan.projDir, absFile))
  if (!inside) return null
  const st = await stat(absFile).catch(() => null)
  const ext = asAudioExt(absFile)
  if (!st?.isFile() || st.size > MAX_PROJECT_AUDIO_BYTES || !ext) return null
  const relInPack = relPosix(scan.packRoot, absFile)
  const relInSounds = relPosix(scan.soundsDir, absFile).replace(AUDIO_EXT_SUFFIX_RE, '')
  return {
    filePath: relPosix(scan.projDir, absFile),
    resourceKey: scan.defsMap.get(normalizeSoundRef(relInPack)) ?? relInSounds.replaceAll('/', '.'),
    ext,
    sizeBytes: st.size
  }
}

async function scanPackSounds(
  opts: { readonly projDir: string; readonly packRoot: string },
  seen: Set<string>,
  entries: ProjectAudioEntry[]
): Promise<void> {
  if (!(await isRealPathInsideDir(opts.projDir, opts.packRoot, true))) return
  const soundsDir = join(opts.packRoot, 'sounds')
  if (!(await isRealPathInsideDir(opts.projDir, soundsDir, true))) return
  const defsMap = await readSoundDefinitionsMap(soundsDir)
  const files: string[] = []
  await walkSoundsDir(soundsDir, files)
  const scan = { projDir: opts.projDir, packRoot: opts.packRoot, soundsDir, defsMap }
  for (const absFile of files) {
    const key = normalizePathKey(absFile)
    if (seen.has(key)) continue
    const entry = await toAudioEntry(scan, absFile)
    if (!entry) continue
    seen.add(key)
    entries.push(entry)
  }
}

/** 安全读取项目目录内的 .ogg/.wav/.mp3 音频文件字节。 */
export async function readProjectAudioOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePath: string }
): Promise<Result<ProjectAudioReadResult>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const absFile = resolve(proj.dir, input.filePath)
  if (!(await isRealPathInsideDir(proj.dir, absFile))) {
    return bad('文件不在当前项目目录内', 'editor_file_outside_project')
  }
  const mimeType = AUDIO_MIME_BY_EXT[extname(absFile).toLowerCase()]
  if (!mimeType) return bad('不支持的音频文件格式', 'editor_audio_unsupported_format')
  const st = await stat(absFile).catch(() => null)
  if (!st?.isFile()) return bad('无法读取目标音频文件', 'editor_file_unreadable')
  if (st.size > MAX_PROJECT_AUDIO_BYTES) return bad('音频超过 16 MB 上限', 'editor_audio_too_large')
  const buf = await readFile(absFile).catch(() => null)
  if (!buf) return bad('无法读取目标音频文件', 'editor_file_unreadable')
  return ok({
    filePath: absFile,
    relativePath: relPosix(proj.dir, absFile),
    mimeType,
    bytes: toOwnedBytes(buf)
  })
}

/** 扫描项目资源包 sounds/ 目录下的合法 .ogg/.wav/.mp3 音频清单。 */
export async function listProjectAudioOp(
  ctx: EditorRuntimeContext,
  projectId: string
): Promise<Result<ProjectAudioListResult>> {
  const projRes = await ctx.deps.projectOf(projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const defaultPack = defaultResourcePackRoot(proj)
  const validDefault = await isRealPathInsideDir(proj.dir, defaultPack, true)
  const resourceRoots = proj.packs.filter((p) => p.kind === 'resource').map((p) => p.path)
  const roots = resourceRoots.length > 0 ? resourceRoots : [proj.dir]
  const seen = new Set<string>()
  const entries: ProjectAudioEntry[] = []
  for (const packRoot of roots) await scanPackSounds({ projDir: proj.dir, packRoot }, seen, entries)
  entries.sort((a, b) => a.filePath.localeCompare(b.filePath))
  return ok({ resourcePackRoot: validDefault ? defaultPack : null, entries })
}

function sanitizeTargetSubDir(raw?: string): Result<string[]> {
  if (raw === undefined || raw.trim() === '') return ok(['custom'])
  const t = raw.trim()
  if (t.includes('\0') || t.startsWith('/') || t.startsWith('\\') || /^[a-zA-Z]:/.test(t)) {
    return bad('目标目录不能超出当前项目目录', 'editor_file_outside_project')
  }
  const parts = t.split(/[/\\]+/)
  if (parts.some((seg) => seg === '..' || seg === '.')) {
    return bad('目标目录不能包含路径跳转段', 'editor_file_outside_project')
  }
  const clean = parts.filter(Boolean)
  if (clean.length === 0) return ok(['custom'])
  return clean.some((seg) => !SUBDIR_SEG_RE.test(seg))
    ? bad('音频目标子目录格式无效', 'invalid_request')
    : ok(clean)
}

function validateSoundEventName(raw?: string): Result<string | null> {
  if (raw === undefined) return ok(null)
  const trimmed = raw.trim()
  return !trimmed || FORBIDDEN_KEYS.has(trimmed) || !SOUND_EVENT_RE.test(trimmed)
    ? bad('音效事件名称格式无效', 'invalid_request')
    : ok(trimmed)
}

function validatePickedPayload(name: string, bytes: Uint8Array): Result<AudioPayload> {
  const ext = asAudioExt(name)
  if (!ext) return bad('不支持的音频格式', 'editor_audio_unsupported_format')
  if (bytes.byteLength === 0) return bad('所选音频文件内容为空', 'editor_file_unreadable')
  if (bytes.byteLength > MAX_PROJECT_AUDIO_BYTES)
    return bad('音频超过 16 MB', 'editor_audio_too_large')
  return ok({ name, ext, bytes })
}

async function readSourceAudio(
  ctx: EditorRuntimeContext,
  input: { readonly windowId?: string }
): Promise<Result<AudioPayload>> {
  if (!ctx.deps.pickAudioFile) return bad('当前环境不支持音频选择', 'editor_file_unreadable')
  const picked = await ctx.deps.pickAudioFile(input.windowId)
  return isOk(picked) ? validatePickedPayload(picked.value.name, picked.value.bytes) : picked
}

async function writeBytesAtomically(filePath: string, bytes: Uint8Array): Promise<void> {
  const temp = `${filePath}.${process.pid}-${++audioTempSerial}.tmp`
  await writeFile(temp, bytes)
  try {
    await rename(temp, filePath)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

async function resolveUniqueAudioDest(
  paths: { readonly projDir: string; readonly soundsDir: string; readonly targetDir: string },
  rawName: string,
  ext: AudioExt
): Promise<Result<string>> {
  const stem =
    basename(rawName, extname(rawName))
      .replace(/[^\w.-]/g, '_')
      .replace(/^\.+/, '') || 'sound'
  for (let i = 0; i < 1000; i += 1) {
    const candidate = join(paths.targetDir, i === 0 ? `${stem}${ext}` : `${stem}_${i}${ext}`)
    const escaped =
      (await hasSymlinkEscape(paths.projDir, candidate)) ||
      (await hasSymlinkEscape(paths.soundsDir, candidate))
    if (escaped) return bad('目标路径超出项目安全目录', 'editor_file_outside_project')
    if (!(await lstat(candidate).catch(() => null))) return ok(candidate)
  }
  return bad('无法为导入音频分配唯一文件名', 'editor_file_unreadable')
}

async function ensureSafeAudioTargetDir(
  proj: ProjectEditorTarget,
  packRoot: string,
  subDirSegs: readonly string[]
): Promise<Result<{ readonly soundsDir: string; readonly targetDir: string }>> {
  if (!(await isRealPathInsideDir(proj.dir, packRoot, true))) {
    return bad('资源包目录不在当前项目内', 'editor_file_outside_project')
  }
  const soundsDir = join(packRoot, 'sounds')
  const soundsExist = Boolean(await lstat(soundsDir).catch(() => null))
  if (soundsExist && !(await isRealPathInsideDir(proj.dir, soundsDir, true))) {
    return bad('目标目录不在当前项目目录内', 'editor_file_outside_project')
  }
  const targetDir = join(soundsDir, ...subDirSegs)
  if (await hasSymlinkEscape(proj.dir, join(targetDir, 'probe.ogg'))) {
    return bad('目标目录存在越界符号链接', 'editor_file_outside_project')
  }
  return ok({ soundsDir, targetDir })
}

async function commitImportedAudio(
  ctx: EditorRuntimeContext,
  target: { proj: ProjectEditorTarget; packRoot: string; soundsDir: string; destPath: string },
  data: { ext: AudioExt; bytes: Uint8Array; soundEventName: string | null }
): Promise<Result<ProjectAudioImportResult>> {
  ctx.deps.watcher.markSelfWrite(target.destPath)
  await writeBytesAtomically(target.destPath, data.bytes)
  const soundRef = relPosix(target.packRoot, target.destPath).replace(AUDIO_EXT_SUFFIX_RE, '')
  let soundEventRegistered: string | null = null
  if (data.soundEventName) {
    try {
      const regRes = await registerSoundDefinition(
        ctx,
        { projDir: target.proj.dir, soundsDir: target.soundsDir },
        { soundEventName: data.soundEventName, soundRef }
      )
      if (!isOk(regRes)) {
        await rm(target.destPath, { force: true }).catch(() => undefined)
        return regRes
      }
      soundEventRegistered = regRes.value
    } catch (err) {
      await rm(target.destPath, { force: true }).catch(() => undefined)
      throw err
    }
  }
  ctx.assetsCache.delete(target.proj.id)
  await broadcastAllWindows(ctx)
  const relInSounds = relPosix(target.soundsDir, target.destPath).replace(AUDIO_EXT_SUFFIX_RE, '')
  return ok({
    entry: {
      filePath: relPosix(target.proj.dir, target.destPath),
      resourceKey: soundEventRegistered ?? relInSounds.replaceAll('/', '.'),
      ext: data.ext,
      sizeBytes: data.bytes.byteLength
    },
    soundEventRegistered
  })
}

/** 安全导入外部 .ogg/.wav/.mp3 音频到资源包 sounds/ 并可选登记 sound_definitions.json。 */
export async function importProjectAudioOp(
  ctx: EditorRuntimeContext,
  input: {
    readonly projectId: string
    readonly windowId?: string
    readonly targetSubDir?: string
    readonly soundEventName?: string
  }
): Promise<Result<ProjectAudioImportResult>> {
  const eventRes = validateSoundEventName(input.soundEventName)
  if (!isOk(eventRes)) return eventRes
  const subDirRes = sanitizeTargetSubDir(input.targetSubDir)
  if (!isOk(subDirRes)) return subDirRes
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const packRoot = defaultResourcePackRoot(proj)
  const dirCheck = await ensureSafeAudioTargetDir(proj, packRoot, subDirRes.value)
  if (!isOk(dirCheck)) return dirCheck
  const { soundsDir, targetDir } = dirCheck.value
  if (eventRes.value) {
    const preDefs = await loadExistingSoundDefs(proj.dir, soundsDir)
    if (!isOk(preDefs)) return preDefs
  }
  const payloadRes = await readSourceAudio(ctx, input)
  if (!isOk(payloadRes)) return payloadRes
  await mkdir(targetDir, { recursive: true })
  const dirValid =
    (await isRealPathInsideDir(proj.dir, targetDir, true)) &&
    (await isRealPathInsideDir(soundsDir, targetDir, true))
  if (!dirValid) return bad('目标目录不在安全边界内', 'editor_file_outside_project')
  const destRes = await resolveUniqueAudioDest(
    { projDir: proj.dir, soundsDir, targetDir },
    payloadRes.value.name,
    payloadRes.value.ext
  )
  if (!isOk(destRes)) return destRes
  return commitImportedAudio(
    ctx,
    { proj, packRoot, soundsDir, destPath: destRes.value },
    { ext: payloadRes.value.ext, bytes: payloadRes.value.bytes, soundEventName: eventRes.value }
  )
}
