/** 纯 TypeScript Molang 词法分析器，零正则表达式回溯与零动态执行。 */
import { MolangError } from './ast'

export type TokenKind = 'number' | 'string' | 'ident' | 'op' | 'punct' | 'eof'

export interface MolangToken {
  readonly kind: TokenKind
  readonly value: string
  readonly start: number
  readonly end: number
}

const TWO_CHAR_OPS = new Set(['&&', '||', '??', '==', '!=', '<=', '>='])
const SINGLE_OPS = new Set(['+', '-', '*', '/', '%', '<', '>', '!', '='])
const PUNCT = new Set(['(', ')', '[', ']', '{', '}', '.', ',', ';', ':', '?'])

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9'
}

function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_'
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch)
}

function scanDigits(src: string, from: number): number {
  let i = from
  while (i < src.length && isDigit(src[i] ?? '')) i += 1
  return i
}

function scanExponent(src: string, from: number): number {
  const exp = src[from]
  if (exp !== 'e' && exp !== 'E') return from
  let j = from + 1
  if (src[j] === '+' || src[j] === '-') j += 1
  return isDigit(src[j] ?? '') ? scanDigits(src, j) : from
}

function readNumberToken(src: string, start: number): MolangToken {
  let i = scanDigits(src, start)
  if (src[i] === '.' && isDigit(src[i + 1] ?? '')) {
    i = scanDigits(src, i + 1)
  }
  i = scanExponent(src, i)
  return { kind: 'number', value: src.slice(start, i), start, end: i }
}

function readStringToken(src: string, start: number): MolangToken {
  let i = start + 1
  let out = ''
  while (i < src.length) {
    const ch = src[i] ?? ''
    if (ch === '\\') {
      const next = src[i + 1] ?? ''
      out += next === 'n' ? '\n' : next === 't' ? '\t' : next
      i += 2
      continue
    }
    if (ch === "'") return { kind: 'string', value: out, start, end: i + 1 }
    out += ch
    i += 1
  }
  throw new MolangError(`Unterminated string literal at offset ${start}`)
}

function readIdentToken(src: string, start: number): MolangToken {
  let i = start + 1
  while (i < src.length && isIdentPart(src[i] ?? '')) i += 1
  return { kind: 'ident', value: src.slice(start, i), start, end: i }
}

function nextTokenAt(src: string, i: number): MolangToken {
  const ch = src[i] ?? ''
  if (isDigit(ch) || (ch === '.' && isDigit(src[i + 1] ?? ''))) return readNumberToken(src, i)
  if (ch === "'") return readStringToken(src, i)
  if (isIdentStart(ch)) return readIdentToken(src, i)
  const two = src.slice(i, i + 2)
  if (TWO_CHAR_OPS.has(two)) return { kind: 'op', value: two, start: i, end: i + 2 }
  if (SINGLE_OPS.has(ch)) return { kind: 'op', value: ch, start: i, end: i + 1 }
  if (PUNCT.has(ch)) return { kind: 'punct', value: ch, start: i, end: i + 1 }
  throw new MolangError(`Unexpected character "${ch}" at offset ${i}`)
}

/** 将 Molang 源码切分为词法单元数组（末尾含 eof）。 */
export function tokenizeMolang(src: string): readonly MolangToken[] {
  const tokens: MolangToken[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i] ?? ''
    if (ch <= ' ') {
      i += 1
      continue
    }
    const tok = nextTokenAt(src, i)
    tokens.push(tok)
    i = tok.end
  }
  tokens.push({ kind: 'eof', value: '', start: src.length, end: src.length })
  return tokens
}
