/** Molang AST 变量引用提取与多语句安全取反变换（invertMolang）。 */
import { type MolangExpr, type MolangStatement } from './ast'
import { normalizeMolangPath } from './evaluator'
import { parseMolang } from './parser'

function collectMemberVar(expr: Extract<MolangExpr, { kind: 'member' }>, out: Set<string>): void {
  const parts: string[] = [expr.property]
  let curr: MolangExpr = expr.object
  while (curr.kind === 'member') {
    parts.unshift(curr.property)
    curr = curr.object
  }
  if (curr.kind !== 'identifier') return
  const norm = normalizeMolangPath(`${curr.name}.${parts.join('.')}`)
  if (norm.startsWith('q.') || norm.startsWith('v.') || norm.startsWith('c.')) out.add(norm)
}

function childExprsOf(expr: MolangExpr): readonly MolangExpr[] {
  switch (expr.kind) {
    case 'index':
      return [expr.object, expr.index]
    case 'call':
      return [expr.callee, ...expr.args]
    case 'unary':
      return [expr.argument]
    case 'binary':
      return [expr.left, expr.right]
    case 'ternary':
      return expr.alternate
        ? [expr.test, expr.consequent, expr.alternate]
        : [expr.test, expr.consequent]
    case 'assign':
      return [expr.target, expr.value]
    case 'paren':
      return [expr.inner]
    default:
      return []
  }
}

function walkExprVars(expr: MolangExpr, out: Set<string>): void {
  if (expr.kind === 'member') {
    collectMemberVar(expr, out)
    return
  }
  if (expr.kind === 'block') {
    for (const s of expr.statements) walkStmtVars(s, out)
    return
  }
  for (const child of childExprsOf(expr)) walkExprVars(child, out)
}

function walkStmtVars(stmt: MolangStatement, out: Set<string>): void {
  if (stmt.kind === 'return') walkExprVars(stmt.argument, out)
  else if (stmt.kind === 'expr') walkExprVars(stmt.expression, out)
}

/** 提取 Molang 表达式中引用的全部规范化 q.* / v.* / c.* 变量与查询。 */
export function extractMolangVariables(expr: string): readonly string[] {
  const trimmed = expr.trim()
  if (!trimmed) return []
  try {
    const program = parseMolang(trimmed)
    const vars = new Set<string>()
    for (const stmt of program.statements) walkStmtVars(stmt, vars)
    return [...vars]
  } catch {
    // 编辑过程中的不完整表达式安全返回空变量集合
    return []
  }
}

function negateSingleExpr(src: string, expr: MolangExpr): string {
  const raw = src.slice(expr.start, expr.end)
  if (expr.kind === 'unary' && expr.op === '-') {
    const inner = expr.argument
    if (inner.kind === 'paren') return src.slice(inner.inner.start, inner.inner.end)
    return src.slice(inner.start, inner.end)
  }
  if (expr.kind === 'number') {
    const n = -expr.value
    return Object.is(n, -0) || n === 0 ? '0' : String(n)
  }
  const simple =
    expr.kind === 'identifier' ||
    expr.kind === 'member' ||
    expr.kind === 'call' ||
    expr.kind === 'index' ||
    expr.kind === 'paren'
  return simple ? `-${raw}` : `-(${raw})`
}

function findInvertTarget(stmts: readonly MolangStatement[]): MolangExpr | null {
  for (const s of stmts) {
    if (s.kind === 'return') return s.argument
  }
  for (let i = stmts.length - 1; i >= 0; i--) {
    const s = stmts[i]
    if (s && s.kind === 'expr') return s.expression
  }
  return null
}

/**
 * 安全取反数字或 Molang 表达式：
 * 多语句表达式仅取反 return 或末尾表达式，绝不将分号语句整体包入 -(...)。
 */
export function invertMolang(value: number | string): number | string {
  if (typeof value === 'number') {
    return value === 0 ? 0 : -value
  }
  const trimmed = value.trim()
  if (!trimmed) return '0'
  const num = Number(trimmed)
  if (Number.isFinite(num) && !trimmed.includes(';')) {
    return num === 0 ? '0' : String(-num)
  }
  try {
    const program = parseMolang(value)
    const target = findInvertTarget(program.statements)
    if (!target) return value
    const replacement = negateSingleExpr(value, target)
    return value.slice(0, target.start) + replacement + value.slice(target.end)
  } catch {
    // 不可解析的非分号文本保守包裹，含分号时不破坏语句结构
    return trimmed.includes(';') ? value : `-(${trimmed})`
  }
}
