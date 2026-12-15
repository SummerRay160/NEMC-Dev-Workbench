/** 纯 TypeScript 递归下降 Molang 语法解析器，强制 AST 深度与语句数量上限。 */
import {
  MAX_AST_DEPTH,
  MAX_STATEMENTS,
  MolangError,
  type MolangExpr,
  type MolangProgram,
  type MolangStatement
} from './ast'
import { tokenizeMolang, type MolangToken } from './lexer'

class ParserState {
  private pos = 0
  private statements = 0
  private readonly tokens: readonly MolangToken[]

  public constructor(tokens: readonly MolangToken[]) {
    this.tokens = tokens
  }

  public peek(): MolangToken {
    return this.tokens[this.pos] ?? { kind: 'eof', value: '', start: 0, end: 0 }
  }

  public consume(): MolangToken {
    const tok = this.peek()
    if (tok.kind !== 'eof') this.pos += 1
    return tok
  }

  public match(kind: MolangToken['kind'], value?: string): boolean {
    const tok = this.peek()
    if (tok.kind !== kind) return false
    if (value !== undefined && tok.value !== value) return false
    this.pos += 1
    return true
  }

  public expect(kind: MolangToken['kind'], value: string): MolangToken {
    const tok = this.peek()
    if (tok.kind !== kind || tok.value !== value) {
      throw new MolangError(`Expected "${value}" at offset ${tok.start}, got "${tok.value}"`)
    }
    this.pos += 1
    return tok
  }

  public countStatement(): void {
    this.statements += 1
    if (this.statements > MAX_STATEMENTS) {
      throw new MolangError(`Statement count exceeded limit (${MAX_STATEMENTS})`)
    }
  }
}

function checkDepth(depth: number): void {
  if (depth > MAX_AST_DEPTH) {
    throw new MolangError(`Expression depth exceeded limit (${MAX_AST_DEPTH})`)
  }
}

function parseStatementList(
  p: ParserState,
  stopAtBrace: boolean,
  depth: number
): MolangStatement[] {
  checkDepth(depth)
  const out: MolangStatement[] = []
  while (p.peek().kind !== 'eof') {
    if (stopAtBrace && p.peek().value === '}') break
    if (p.match('punct', ';')) continue
    p.countStatement()
    out.push(parseStatement(p, depth + 1))
    if (p.peek().value === ';') p.consume()
    else if (p.peek().kind !== 'eof' && !(stopAtBrace && p.peek().value === '}')) {
      throw new MolangError(`Expected ";" at offset ${p.peek().start}`)
    }
  }
  return out
}

function parseStatement(p: ParserState, depth: number): MolangStatement {
  const tok = p.peek()
  if (tok.kind === 'ident' && tok.value.toLowerCase() === 'return') {
    const kw = p.consume()
    const argument = parseExpr(p, depth + 1)
    return { kind: 'return', argument, start: kw.start, end: argument.end }
  }
  if (tok.kind === 'ident' && tok.value.toLowerCase() === 'break') {
    const kw = p.consume()
    return { kind: 'break', start: kw.start, end: kw.end }
  }
  if (tok.kind === 'ident' && tok.value.toLowerCase() === 'continue') {
    const kw = p.consume()
    return { kind: 'continue', start: kw.start, end: kw.end }
  }
  const expression = parseExpr(p, depth + 1)
  return { kind: 'expr', expression, start: expression.start, end: expression.end }
}

function parseExpr(p: ParserState, depth: number): MolangExpr {
  checkDepth(depth)
  return parseAssign(p, depth + 1)
}

function parseAssign(p: ParserState, depth: number): MolangExpr {
  const left = parseTernary(p, depth + 1)
  if (!p.match('op', '=')) return left
  const valid = left.kind === 'identifier' || left.kind === 'member' || left.kind === 'index'
  if (!valid) throw new MolangError(`Invalid assignment target at offset ${left.start}`)
  const value = parseAssign(p, depth + 1)
  return { kind: 'assign', target: left, value, start: left.start, end: value.end }
}

function parseTernary(p: ParserState, depth: number): MolangExpr {
  const test = parseNullish(p, depth + 1)
  if (!p.match('punct', '?')) return test
  const consequent = parseExpr(p, depth + 1)
  let alternate: MolangExpr | null = null
  let end = consequent.end
  if (p.match('punct', ':')) {
    alternate = parseExpr(p, depth + 1)
    end = alternate.end
  }
  return { kind: 'ternary', test, consequent, alternate, start: test.start, end }
}

function parseBinaryChain(
  p: ParserState,
  spec: {
    readonly ops: readonly string[]
    readonly next: (p: ParserState, depth: number) => MolangExpr
  },
  depth: number
): MolangExpr {
  let left = spec.next(p, depth + 1)
  while (p.peek().kind === 'op' && spec.ops.includes(p.peek().value)) {
    const op = p.consume().value
    const right = spec.next(p, depth + 1)
    left = { kind: 'binary', op, left, right, start: left.start, end: right.end }
  }
  return left
}

const parseNullish = (p: ParserState, d: number): MolangExpr =>
  parseBinaryChain(p, { ops: ['??'], next: parseOr }, d)
const parseOr = (p: ParserState, d: number): MolangExpr =>
  parseBinaryChain(p, { ops: ['||'], next: parseAnd }, d)
const parseAnd = (p: ParserState, d: number): MolangExpr =>
  parseBinaryChain(p, { ops: ['&&'], next: parseEquality }, d)
const parseEquality = (p: ParserState, d: number): MolangExpr =>
  parseBinaryChain(p, { ops: ['==', '!='], next: parseCompare }, d)
const parseCompare = (p: ParserState, d: number): MolangExpr =>
  parseBinaryChain(p, { ops: ['<', '<=', '>', '>='], next: parseAdd }, d)
const parseAdd = (p: ParserState, d: number): MolangExpr =>
  parseBinaryChain(p, { ops: ['+', '-'], next: parseMul }, d)
const parseMul = (p: ParserState, d: number): MolangExpr =>
  parseBinaryChain(p, { ops: ['*', '/', '%'], next: parseUnary }, d)

function parseUnary(p: ParserState, depth: number): MolangExpr {
  checkDepth(depth)
  const tok = p.peek()
  if (tok.kind === 'op' && (tok.value === '+' || tok.value === '-' || tok.value === '!')) {
    p.consume()
    const argument = parseUnary(p, depth + 1)
    return { kind: 'unary', op: tok.value, argument, start: tok.start, end: argument.end }
  }
  return parsePostfix(p, depth + 1)
}

function parseArgList(
  p: ParserState,
  depth: number
): { readonly args: MolangExpr[]; readonly end: number } {
  const args: MolangExpr[] = []
  if (p.peek().value !== ')') {
    args.push(parseExpr(p, depth + 1))
    while (p.match('punct', ',')) args.push(parseExpr(p, depth + 1))
  }
  const close = p.expect('punct', ')')
  return { args, end: close.end }
}

function parsePostfix(p: ParserState, depth: number): MolangExpr {
  let expr = parsePrimary(p, depth + 1)
  while (true) {
    if (p.match('punct', '.')) {
      const prop = p.consume()
      if (prop.kind !== 'ident') throw new MolangError(`Expected property name at ${prop.start}`)
      expr = {
        kind: 'member',
        object: expr,
        property: prop.value,
        start: expr.start,
        end: prop.end
      }
      continue
    }
    if (p.match('punct', '[')) {
      const index = parseExpr(p, depth + 1)
      const close = p.expect('punct', ']')
      expr = { kind: 'index', object: expr, index, start: expr.start, end: close.end }
      continue
    }
    if (p.match('punct', '(')) {
      const { args, end } = parseArgList(p, depth)
      expr = { kind: 'call', callee: expr, args, start: expr.start, end }
      continue
    }
    break
  }
  return expr
}

function parsePrimary(p: ParserState, depth: number): MolangExpr {
  checkDepth(depth)
  const tok = p.peek()
  if (tok.kind === 'number') {
    p.consume()
    return { kind: 'number', value: Number(tok.value), start: tok.start, end: tok.end }
  }
  if (tok.kind === 'string') {
    p.consume()
    return { kind: 'string', value: tok.value, start: tok.start, end: tok.end }
  }
  if (tok.kind === 'ident') {
    p.consume()
    const lower = tok.value.toLowerCase()
    if (lower === 'true' || lower === 'false') {
      return { kind: 'boolean', value: lower === 'true', start: tok.start, end: tok.end }
    }
    return { kind: 'identifier', name: tok.value, start: tok.start, end: tok.end }
  }
  if (tok.kind === 'punct' && tok.value === '(') {
    const open = p.consume()
    const inner = parseExpr(p, depth + 1)
    const close = p.expect('punct', ')')
    return { kind: 'paren', inner, start: open.start, end: close.end }
  }
  if (tok.kind === 'punct' && tok.value === '{') {
    const open = p.consume()
    const statements = parseStatementList(p, true, depth + 1)
    const close = p.expect('punct', '}')
    return { kind: 'block', statements, start: open.start, end: close.end }
  }
  throw new MolangError(`Unexpected token "${tok.value}" at offset ${tok.start}`)
}

/** 将 Molang 表达式文本解析为受深度和语句数约束的 AST。 */
export function parseMolang(src: string): MolangProgram {
  const tokens = tokenizeMolang(src)
  const state = new ParserState(tokens)
  const statements = parseStatementList(state, false, 0)
  return { statements }
}
