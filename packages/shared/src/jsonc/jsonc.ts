/** 宽松 JSON：允许注释、尾随逗号与 BOM，manifest、MC 配置与模型文件常用这些写法。 */

const SPACE = /\s/

/** 返回字符串字面量结束之后的下标。 */
export function stringEnd(text: string, start: number): number {
  let i = start + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') i += 2
    else if (ch === '"') return i + 1
    else i += 1
  }
  return text.length
}

/** 返回注释结束之后的下标；不是注释时返回 start，块注释未闭合时返回 -1。 */
export function commentEnd(text: string, start: number): number {
  if (text.startsWith('//', start)) {
    const end = text.indexOf('\n', start)
    return end === -1 ? text.length : end
  }
  if (text.startsWith('/*', start)) {
    const end = text.indexOf('*/', start + 2)
    return end === -1 ? -1 : end + 2
  }
  return start
}

function stripComments(text: string): string | null {
  const parts: string[] = []
  let from = 0
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') {
      i = stringEnd(text, i)
      continue
    }
    const end = ch === '/' ? commentEnd(text, i) : i
    if (end < 0) return null
    if (end === i) {
      i += 1
      continue
    }
    parts.push(text.slice(from, i), ' ')
    from = end
    i = end
  }
  parts.push(text.slice(from))
  return parts.join('')
}

function nextSignificant(text: string, start: number): string | undefined {
  let i = start
  while (i < text.length && SPACE.test(text[i] ?? '')) i += 1
  return text[i]
}

function stripTrailingCommas(text: string): string {
  const parts: string[] = []
  let from = 0
  let i = 0
  while (i < text.length) {
    if (text[i] === '"') {
      i = stringEnd(text, i)
      continue
    }
    if (text[i] === ',') {
      const next = nextSignificant(text, i + 1)
      if (next === '}' || next === ']') {
        parts.push(text.slice(from, i))
        from = i + 1
      }
    }
    i += 1
  }
  parts.push(text.slice(from))
  return parts.join('')
}

/** 解析宽松 JSON；语法错误时返回 null。 */
export function parseJsonc(text: string): unknown {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const clean = stripComments(body)
  if (clean === null) return null
  try {
    return JSON.parse(stripTrailingCommas(clean)) as unknown
  } catch {
    // 语法错误统一返回 null，由调用方给出无法解析提示
    return null
  }
}
