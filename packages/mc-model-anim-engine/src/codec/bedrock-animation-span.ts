/** Bedrock .animation.json 的 JSONC 保留式 Span 局部写回器。 */
import {
  applyEdits,
  asObject,
  format,
  lastBefore,
  lineIndent,
  memberValue,
  parseJsonc,
  rootStart,
  skip,
  type TextEdit,
  type ValueSpan
} from '@workbench/shared/jsonc'
import { deepJsonEqual } from './bedrock-geo-span'

function patchObjectEntry(
  text: string,
  objSpan: ValueSpan,
  entry: { readonly key: string; readonly value: unknown; readonly edits: TextEdit[] }
): boolean {
  const existing = memberValue(text, objSpan.start, entry.key)
  if (!existing) return false
  const oldVal = parseJsonc(text.slice(existing.start, existing.end))
  if (!deepJsonEqual(oldVal, entry.value)) {
    entry.edits.push({
      start: existing.start,
      end: existing.end,
      text: format(entry.value, existing.indent)
    })
  }
  return true
}

function patchBonesObject(
  text: string,
  bonesSpan: ValueSpan,
  newBones: Readonly<Record<string, unknown>>
): TextEdit[] | null {
  if (text[bonesSpan.start] !== '{') return null
  const oldBones = asObject(parseJsonc(text.slice(bonesSpan.start, bonesSpan.end)))
  if (!oldBones) return null
  const removed = Object.keys(oldBones).filter(
    (k) => !Object.prototype.hasOwnProperty.call(newBones, k)
  )
  if (removed.length > 0) {
    return [
      { start: bonesSpan.start, end: bonesSpan.end, text: format(newBones, bonesSpan.indent) }
    ]
  }
  const edits: TextEdit[] = []
  const missing: string[] = []
  const first = skip(text, bonesSpan.start + 1)
  const entryIndent = text[first] === '"' ? lineIndent(text, first) : `${bonesSpan.indent}  `
  for (const [key, value] of Object.entries(newBones)) {
    if (!patchObjectEntry(text, bonesSpan, { key, value, edits })) {
      missing.push(`${JSON.stringify(key)}: ${format(value, entryIndent)}`)
    }
  }
  if (missing.length > 0) {
    const last = lastBefore(text, bonesSpan.end - 1)
    const comma = text[last] === ',' || text[last] === '{' ? '' : ','
    edits.push({
      start: last + 1,
      end: last + 1,
      text: `${comma}\n${entryIndent}${missing.join(`,\n${entryIndent}`)}\n${bonesSpan.indent}`
    })
  }
  return edits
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
  const oldClip = asObject(parseJsonc(text.slice(clipSpan.start, clipSpan.end)))
  if (deepJsonEqual(oldClip, entry.clipData)) return { edits: [] }
  const bonesSpan = memberValue(text, clipSpan.start, 'bones')
  const newBones = asObject(entry.clipData['bones'])
  const oldWithoutBones = oldClip ? { ...oldClip, bones: undefined } : null
  const newWithoutBones = { ...entry.clipData, bones: undefined }
  if (bonesSpan && newBones && deepJsonEqual(oldWithoutBones, newWithoutBones)) {
    const boneEdits = patchBonesObject(text, bonesSpan, newBones)
    if (boneEdits) return { edits: boneEdits }
  }
  return {
    edits: [
      { start: clipSpan.start, end: clipSpan.end, text: format(entry.clipData, clipSpan.indent) }
    ]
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

/** 按 animations.<clipName>.bones.<boneName> 原位写回变更通道，失败返回 null 触发回退。 */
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
