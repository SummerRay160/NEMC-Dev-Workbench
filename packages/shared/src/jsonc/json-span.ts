/** 在宽松 JSON 文本中定位值的区间，只改写需要改的部分，注释、键序与其余缩进保持不变。 */
import { asObject } from './json-read'
import { commentEnd, stringEnd } from './jsonc'

export interface ValueSpan {
  readonly start: number
  readonly end: number
  /** 键所在行的缩进。 */
  readonly indent: string
}

const SPACE = /\s/

/** 跳过空白与注释，返回下一个有意义字符的下标。 */
export function skip(text: string, from: number): number {
  let i = from
  while (i < text.length) {
    if (SPACE.test(text[i] ?? '')) i += 1
    else if (text[i] === '/' && commentEnd(text, i) > i) i = commentEnd(text, i)
    else break
  }
  return i
}

/** 从 [ 或 { 开始，返回与之配对的括号之后的下标。 */
function blockEnd(text: string, start: number): number {
  let depth = 0
  let i = start
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') i = stringEnd(text, i)
    else if (ch === '/' && commentEnd(text, i) > i) i = commentEnd(text, i)
    else {
      if (ch === '[' || ch === '{') depth += 1
      if (ch === ']' || ch === '}') depth -= 1
      i += 1
      if (depth === 0) return i
    }
  }
  return text.length
}

/** 从值的第一个字符开始，返回值结束之后的下标。 */
function valueEnd(text: string, start: number): number {
  const ch = text[start]
  if (ch === '[' || ch === '{') return blockEnd(text, start)
  if (ch === '"') return stringEnd(text, start)
  return start + (/^[^,}\]\s/]+/.exec(text.slice(start))?.[0].length ?? 0)
}

export function lineIndent(text: string, at: number): string {
  const lineStart = text.lastIndexOf('\n', at) + 1
  return /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? ''
}

/** 根对象的 { 所在下标；不是对象时返回 -1。 */
export function rootStart(text: string): number {
  const i = skip(text, text.charCodeAt(0) === 0xfeff ? 1 : 0)
  return text[i] === '{' ? i : -1
}

function parseJsonStringKey(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    return typeof parsed === 'string' ? parsed : null
  } catch {
    // 非法转义或未闭合键名按无法匹配处理
    return null
  }
}

/** 对象（从它的 { 开始）中 key 的值所在区间；没有这个键或键名非法时返回 null。 */
export function memberValue(text: string, objectStart: number, key: string): ValueSpan | null {
  if (text[objectStart] !== '{') return null
  let i = objectStart + 1
  while (i < text.length) {
    i = skip(text, i)
    if (text[i] !== '"') return null
    const keyEnd = stringEnd(text, i)
    const name = parseJsonStringKey(text.slice(i, keyEnd))
    if (name === null) return null
    const colon = skip(text, keyEnd)
    if (text[colon] !== ':') return null
    const start = skip(text, colon + 1)
    const end = valueEnd(text, start)
    if (name === key) return { start, end, indent: lineIndent(text, i) }
    i = skip(text, end)
    if (text[i] !== ',') return null
    i += 1
  }
  return null
}

function locateObjectMember(
  text: string,
  objectStart: number,
  key: string
): {
  readonly keyStart: number
  readonly end: number
  readonly prevComma: number
  readonly nextToken: number
} | null {
  if (text[objectStart] !== '{') return null
  let i = objectStart + 1
  let prevComma = -1
  while (i < text.length) {
    const keyStart = skip(text, i)
    if (text[keyStart] !== '"') return null
    const keyEnd = stringEnd(text, keyStart)
    const name = parseJsonStringKey(text.slice(keyStart, keyEnd))
    const colon = skip(text, keyEnd)
    if (name === null || text[colon] !== ':') return null
    const start = skip(text, colon + 1)
    const end = valueEnd(text, start)
    const nextToken = skip(text, end)
    if (name === key) return { keyStart, end, prevComma, nextToken }
    if (text[nextToken] !== ',') return null
    prevComma = nextToken
    i = nextToken + 1
  }
  return null
}

function expandMemberLineBounds(
  text: string,
  start: number,
  end: number
): { readonly start: number; readonly end: number } {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1
  if (!/^[ \t]*$/.test(text.slice(lineStart, start))) return { start, end }
  const nlMatch = /^[ \t]*\r?\n/.exec(text.slice(end))
  return nlMatch ? { start: lineStart, end: end + nlMatch[0].length } : { start, end }
}

/** 删除对象（从 { 开始）中的指定键及其逗号与整行缩进，保留周围注释。 */
export function removeObjectMember(
  text: string,
  objectStart: number,
  key: string
): TextEdit[] | null {
  const loc = locateObjectMember(text, objectStart, key)
  if (!loc) return null
  const hasComma = text[loc.nextToken] === ','
  if (!hasComma && text[loc.nextToken] !== '}') return null
  const afterComma = hasComma ? skip(text, loc.nextToken + 1) : loc.nextToken
  if (hasComma && text[afterComma] !== '}') {
    const range = expandMemberLineBounds(text, loc.keyStart, loc.nextToken + 1)
    return [{ start: range.start, end: range.end, text: '' }]
  }
  const range = expandMemberLineBounds(text, loc.keyStart, hasComma ? loc.nextToken + 1 : loc.end)
  if (loc.prevComma < 0) return [{ start: range.start, end: range.end, text: '' }]
  const between = text.slice(loc.prevComma + 1, range.start)
  if (range.start > loc.prevComma + 1 && !/^[ \t]*$/.test(between)) {
    return [
      { start: loc.prevComma, end: loc.prevComma + 1, text: '' },
      { start: range.start, end: range.end, text: '' }
    ]
  }
  return [{ start: loc.prevComma, end: range.end, text: '' }]
}

/** 数组（从它的 [ 开始）中各元素的区间。 */
export function arrayItems(text: string, arrayStart: number): ValueSpan[] {
  if (text[arrayStart] !== '[') return []
  const items: ValueSpan[] = []
  let i = skip(text, arrayStart + 1)
  while (i < text.length && text[i] !== ']') {
    const end = valueEnd(text, i)
    items.push({ start: i, end, indent: lineIndent(text, i) })
    i = skip(text, end)
    if (text[i] !== ',') break
    i = skip(text, i + 1)
  }
  return items
}

/** 对象或数组的 } / ] 之前插入内容时，跳过空白与 //、/* *\/ 注释后最后一个有意义字符的下标。 */
export function lastBefore(text: string, close: number): number {
  let last = -1
  let i = 0
  while (i < close) {
    const ch = text[i]
    if (ch === '"') {
      const end = stringEnd(text, i)
      last = Math.min(end, close) - 1
      i = end
      continue
    }
    const cEnd = ch === '/' ? commentEnd(text, i) : i
    if (cEnd < 0) break
    if (cEnd > i) {
      i = cEnd
      continue
    }
    if (!SPACE.test(ch ?? '')) last = i
    i += 1
  }
  return last
}

/** 数字数组写成一行，其余按两格缩进展开。 */
export function format(value: unknown, indent: string): string {
  const inner = `${indent}  `
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === 'number')) return `[${value.join(', ')}]`
    if (!value.length) return '[]'
    return `[\n${value.map((v) => inner + format(v, inner)).join(',\n')}\n${indent}]`
  }
  const obj = asObject(value)
  if (!obj) return JSON.stringify(value)
  const entries = Object.entries(obj)
  if (!entries.length) return '{}'
  const lines = entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${format(v, inner)}`)
  return `{\n${lines.join(',\n')}\n${indent}}`
}

/** 一处文本替换；多处替换按起点从后往前应用，前面的下标不受影响。 */
export interface TextEdit {
  readonly start: number
  readonly end: number
  readonly text: string
}

function validateEdits(textLength: number, edits: readonly TextEdit[]): TextEdit[] {
  const asc = [...edits].sort((a, b) => a.start - b.start || a.end - b.end)
  for (let i = 0; i < asc.length; i++) {
    const curr = asc[i]
    if (!curr) continue
    if (curr.start < 0 || curr.end < curr.start || curr.end > textLength) {
      throw new RangeError(
        `TextEdit range [${curr.start}, ${curr.end}] out of bounds (0..${textLength})`
      )
    }
    const prev = asc[i - 1]
    if (prev && prev.end > curr.start) {
      throw new RangeError(
        `Overlapping TextEdit ranges [${prev.start}, ${prev.end}] and [${curr.start}, ${curr.end}]`
      )
    }
  }
  return asc
}

export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const ordered = validateEdits(text.length, edits)
  let out = text
  for (let i = ordered.length - 1; i >= 0; i--) {
    const e = ordered[i]
    if (!e) continue
    out = out.slice(0, e.start) + e.text + out.slice(e.end)
  }
  return out
}
