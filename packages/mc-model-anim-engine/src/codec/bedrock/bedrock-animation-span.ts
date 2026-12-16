/** Bedrock .animation.json 的 JSONC 保留式 Span 局部写回器。 */
import {
  applyEdits,
  asObject,
  format,
  lastBefore,
  lineIndent,
  memberValue,
  parseJsonc,
  removeObjectMember,
  rootStart,
  skip,
  type TextEdit,
  type ValueSpan
} from '@workbench/shared/jsonc'
import { deepJsonEqual } from './bedrock-geo-span'

const MOLANG_SCALAR_HEADER_KEYS = new Set([
  'anim_time_update',
  'blend_weight',
  'start_delay',
  'loop_delay'
])

interface ObjectPatchOptions {
  readonly baseIndent: string
  readonly isClipLevel?: boolean
}

function shouldKeepOmittedClipKey(key: string, oldVal: unknown): boolean {
  return (
    (key === 'loop' && oldVal === false) ||
    (key === 'override_previous_animation' && oldVal === false)
  )
}

function isEquivalentHeaderValue(key: string, oldVal: unknown, newVal: unknown): boolean {
  if (
    MOLANG_SCALAR_HEADER_KEYS.has(key) &&
    (typeof oldVal === 'number' || typeof oldVal === 'string') &&
    (typeof newVal === 'number' || typeof newVal === 'string')
  ) {
    return String(oldVal) === String(newVal)
  }
  return deepJsonEqual(oldVal, newVal)
}

function removeDeletedKeys(
  objText: string,
  newObj: Readonly<Record<string, unknown>>,
  isClipLevel: boolean
): string | null {
  let cur = objText
  const parsed = asObject(parseJsonc(cur))
  if (!parsed) return null
  for (const [key, oldVal] of Object.entries(parsed)) {
    if (Object.prototype.hasOwnProperty.call(newObj, key)) continue
    if (isClipLevel && shouldKeepOmittedClipKey(key, oldVal)) continue
    const rem = removeObjectMember(cur, 0, key)
    if (!rem) return null
    cur = applyEdits(cur, rem)
  }
  return cur
}

function patchObjectValueText(
  cur: string,
  entry: {
    readonly key: string
    readonly value: unknown
    readonly isClipLevel: boolean
    readonly fallbackIndent: string
    readonly edits: TextEdit[]
  }
): boolean {
  const existing = memberValue(cur, 0, entry.key)
  if (!existing) return false
  const valIndent = existing.indent || entry.fallbackIndent
  const oldSlice = cur.slice(existing.start, existing.end)
  const oldVal = parseJsonc(oldSlice)
  if (entry.isClipLevel && entry.key === 'bones') {
    const newBones = asObject(entry.value)
    if (newBones && cur[existing.start] === '{') {
      const patchedBones = patchObjectTextInPlace(oldSlice, newBones, {
        baseIndent: valIndent
      })
      if (patchedBones !== oldSlice) {
        entry.edits.push({ start: existing.start, end: existing.end, text: patchedBones })
      }
      return true
    }
  }
  const unchanged = entry.isClipLevel
    ? isEquivalentHeaderValue(entry.key, oldVal, entry.value)
    : deepJsonEqual(oldVal, entry.value)
  if (!unchanged) {
    entry.edits.push({
      start: existing.start,
      end: existing.end,
      text: format(entry.value, valIndent)
    })
  }
  return true
}

function patchObjectTextInPlace(
  objText: string,
  newObj: Readonly<Record<string, unknown>>,
  opts: ObjectPatchOptions
): string {
  if (objText[0] !== '{') return format(newObj, opts.baseIndent)
  const isClipLevel = Boolean(opts.isClipLevel)
  const afterRemovals = removeDeletedKeys(objText, newObj, isClipLevel)
  if (afterRemovals === null) return format(newObj, opts.baseIndent)
  const edits: TextEdit[] = []
  const missing: string[] = []
  const first = skip(afterRemovals, 1)
  const hasNewlineBeforeFirst = afterRemovals.lastIndexOf('\n', first) >= 0
  const entryIndent =
    afterRemovals[first] === '"' && hasNewlineBeforeFirst
      ? lineIndent(afterRemovals, first)
      : `${opts.baseIndent}  `
  for (const [key, value] of Object.entries(newObj)) {
    if (
      !patchObjectValueText(afterRemovals, {
        key,
        value,
        isClipLevel,
        fallbackIndent: entryIndent,
        edits
      })
    ) {
      missing.push(`${JSON.stringify(key)}: ${format(value, entryIndent)}`)
    }
  }
  if (missing.length > 0) {
    const last = lastBefore(afterRemovals, afterRemovals.length - 1)
    const comma = afterRemovals[last] === ',' || afterRemovals[last] === '{' ? '' : ','
    edits.push({
      start: last + 1,
      end: last + 1,
      text: `${comma}\n${entryIndent}${missing.join(`,\n${entryIndent}`)}\n${opts.baseIndent}`
    })
  }
  return edits.length > 0 ? applyEdits(afterRemovals, edits) : afterRemovals
}

function patchSingleClip(
  text: string,
  animsSpan: ValueSpan,
  entry: {
    readonly clipName: string
    readonly clipData: Readonly<Record<string, unknown>>
    readonly clipIndent: string
  }
): { readonly edits: readonly TextEdit[]; readonly missingLine?: string } {
  const clipSpan = memberValue(text, animsSpan.start, entry.clipName)
  if (!clipSpan || text[clipSpan.start] !== '{') {
    return {
      edits: [],
      missingLine: `${JSON.stringify(entry.clipName)}: ${format(entry.clipData, entry.clipIndent)}`
    }
  }
  const origClipText = text.slice(clipSpan.start, clipSpan.end)
  const patchedClipText = patchObjectTextInPlace(origClipText, entry.clipData, {
    baseIndent: clipSpan.indent,
    isClipLevel: true
  })
  if (patchedClipText === origClipText) return { edits: [] }
  return {
    edits: [{ start: clipSpan.start, end: clipSpan.end, text: patchedClipText }]
  }
}

function appendMissingClipsEdit(
  text: string,
  animsSpan: ValueSpan,
  missingClips: readonly string[]
): TextEdit {
  const last = lastBefore(text, animsSpan.end - 1)
  const comma = text[last] === ',' || text[last] === '{' ? '' : ','
  const first = skip(text, animsSpan.start + 1)
  const clipIndent = text[first] === '"' ? lineIndent(text, first) : `${animsSpan.indent}  `
  return {
    start: last + 1,
    end: last + 1,
    text: `${comma}\n${clipIndent}${missingClips.join(`,\n${clipIndent}`)}\n${animsSpan.indent}`
  }
}

/** 按 animations.<clipName> 逐字段与 bones.<boneName> 原位写回，保留注释、未知顶层字段与未改动骨骼。 */
export function patchBedrockAnimationJsonc(
  rawText: string,
  animationsMap: Readonly<Record<string, Readonly<Record<string, unknown>>>>
): string | null {
  const root = rootStart(rawText)
  const animsSpan = root < 0 ? null : memberValue(rawText, root, 'animations')
  const oldAnims = animsSpan
    ? asObject(parseJsonc(rawText.slice(animsSpan.start, animsSpan.end)))
    : null
  if (!animsSpan || !oldAnims || rawText[animsSpan.start] !== '{') return null
  if (Object.keys(oldAnims).some((k) => !Object.prototype.hasOwnProperty.call(animationsMap, k)))
    return null
  const edits: TextEdit[] = []
  const missingClips: string[] = []
  const first = skip(rawText, animsSpan.start + 1)
  const clipIndent = rawText[first] === '"' ? lineIndent(rawText, first) : `${animsSpan.indent}  `
  for (const [clipName, clipData] of Object.entries(animationsMap)) {
    const res = patchSingleClip(rawText, animsSpan, { clipName, clipData, clipIndent })
    edits.push(...res.edits)
    if (res.missingLine) missingClips.push(res.missingLine)
  }
  if (missingClips.length > 0) edits.push(appendMissingClipsEdit(rawText, animsSpan, missingClips))
  return edits.length > 0 ? applyEdits(rawText, edits) : rawText
}
