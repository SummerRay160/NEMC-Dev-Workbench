/** 项目音频 sound_definitions.json 扫描索引与 JSONC 合并写入辅助。 */
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fail, isOk, ok, parseJsonc, type Result } from '@workbench/shared'
import { writeAtomically } from '../../../infra/json-store'
import { hasSymlinkEscape, isRealPathInsideDir } from '../assets'
import type { EditorRuntimeContext } from './sessions.state'

const AUDIO_EXT_SUFFIX_RE = /\.(ogg|wav|mp3)$/i
export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const bad = <T>(msg: string, code: string): Result<T> => fail('invalid', msg, { code })
const isPlainRecord = (val: unknown): val is Record<string, unknown> =>
  typeof val === 'object' && val !== null && !Array.isArray(val)

const normalizeSoundRef = (raw: string): string =>
  raw.trim().replaceAll('\\', '/').replace(AUDIO_EXT_SUFFIX_RE, '').toLowerCase()

const extractRefString = (item: unknown): string | null =>
  typeof item === 'string'
    ? item
    : isPlainRecord(item) && typeof item['name'] === 'string'
      ? item['name']
      : null

function addSoundEntriesFromDef(eventName: string, def: unknown, out: Map<string, string>): void {
  if (!isPlainRecord(def) || !Array.isArray(def['sounds'])) return
  for (const item of def['sounds']) {
    const ref = extractRefString(item)
    if (ref) out.set(normalizeSoundRef(ref), eventName)
  }
}

export async function readSoundDefinitionsMap(soundsDir: string): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const defsPath = join(soundsDir, 'sound_definitions.json')
  if (!(await isRealPathInsideDir(soundsDir, defsPath))) return map
  try {
    const parsed = parseJsonc(await readFile(defsPath, 'utf8'))
    if (!isPlainRecord(parsed)) return map
    const inner = isPlainRecord(parsed['sound_definitions']) ? parsed['sound_definitions'] : parsed
    for (const [key, val] of Object.entries(inner)) {
      if (key !== 'format_version' && !FORBIDDEN_KEYS.has(key))
        addSoundEntriesFromDef(key, val, map)
    }
  } catch {
    return map
  }
  return map
}

export async function loadExistingSoundDefs(
  projDir: string,
  soundsDir: string
): Promise<Result<Record<string, unknown> | null>> {
  const defsPath = join(soundsDir, 'sound_definitions.json')
  const escaped =
    (await hasSymlinkEscape(projDir, defsPath)) || (await hasSymlinkEscape(soundsDir, defsPath))
  if (escaped) return bad('sound_definitions.json 路径越界', 'editor_file_outside_project')
  if (!(await lstat(defsPath).catch(() => null))) return ok(null)
  if (!(await isRealPathInsideDir(soundsDir, defsPath))) {
    return bad('sound_definitions.json 路径越界', 'editor_file_outside_project')
  }
  const text = await readFile(defsPath, 'utf8').catch(() => null)
  if (text === null) return bad('sound_definitions.json 无法读取', 'editor_file_unreadable')
  const parsed = parseJsonc(text)
  return isPlainRecord(parsed)
    ? ok(parsed)
    : bad('sound_definitions.json 格式损坏', 'editor_audio_sound_defs_invalid')
}

function appendSoundRef(entry: unknown, soundRef: string): Record<string, unknown> {
  const base: Record<string, unknown> = isPlainRecord(entry) ? { ...entry } : {}
  const prevSounds = Array.isArray(base['sounds']) ? [...base['sounds']] : []
  const norm = normalizeSoundRef(soundRef)
  const hasRef = prevSounds.some((item) => {
    const val = extractRefString(item)
    return val ? normalizeSoundRef(val) === norm : false
  })
  if (!hasRef) prevSounds.push(soundRef)
  return { ...base, sounds: prevSounds }
}

const setSafeProp = (obj: Record<string, unknown>, key: string, value: unknown): void => {
  Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true })
}

function mergeSoundDefsDoc(
  existing: Record<string, unknown> | null,
  def: { readonly soundEventName: string; readonly soundRef: string }
): Record<string, unknown> {
  const hasNested = existing !== null && isPlainRecord(existing['sound_definitions'])
  const ver =
    typeof existing?.['format_version'] === 'string' ? existing['format_version'] : '1.14.0'
  const doc: Record<string, unknown> = hasNested ? { ...existing } : { format_version: ver }
  // 兼容旧版扁平根结构，保留并迁移全部既有顶层音效定义
  const src = hasNested
    ? (existing['sound_definitions'] as Record<string, unknown>)
    : (existing ?? {})
  const prevDefs: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(src)) {
    if (k !== 'format_version' && !FORBIDDEN_KEYS.has(k)) setSafeProp(prevDefs, k, v)
  }
  setSafeProp(
    prevDefs,
    def.soundEventName,
    appendSoundRef(prevDefs[def.soundEventName], def.soundRef)
  )
  doc['sound_definitions'] = prevDefs
  return doc
}

export async function registerSoundDefinition(
  ctx: EditorRuntimeContext,
  target: { readonly projDir: string; readonly soundsDir: string },
  def: { readonly soundEventName: string; readonly soundRef: string }
): Promise<Result<string>> {
  const loadedRes = await loadExistingSoundDefs(target.projDir, target.soundsDir)
  if (!isOk(loadedRes)) return loadedRes
  const doc = mergeSoundDefsDoc(loadedRes.value, def)
  const defsPath = join(target.soundsDir, 'sound_definitions.json')
  ctx.deps.watcher.markSelfWrite(defsPath)
  await writeAtomically(defsPath, `${JSON.stringify(doc, null, 2)}\n`)
  return ok(def.soundEventName)
}
