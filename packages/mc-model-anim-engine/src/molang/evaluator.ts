/** 纯 TypeScript CSP 安全 Molang 求值器（支持 q/v/t/c/math、短路、三元、多语句与循环限制）。 */
import {
  MAX_LOOP_ITERATIONS,
  MolangError,
  type MolangExpr,
  type MolangProgram,
  type MolangStatement
} from './ast'
import { evaluateMathBuiltin } from './math-builtins'
import { parseMolang } from './parser'

export type MolangRuntimeValue = number | string | boolean

export type MolangQueryProvider =
  | Readonly<
      Record<
        string,
        MolangRuntimeValue | ((...args: readonly MolangRuntimeValue[]) => MolangRuntimeValue)
      >
    >
  | ((name: string, args: readonly MolangRuntimeValue[]) => MolangRuntimeValue)

export interface MolangContext {
  readonly query?: MolangQueryProvider
  readonly variables?: Record<string, MolangRuntimeValue>
  readonly context?: Readonly<Record<string, MolangRuntimeValue>>
  readonly temps?: Record<string, MolangRuntimeValue>
  readonly rng?: () => number
}

interface ExecSignal {
  returned: boolean
  broken: boolean
  continued: boolean
  value: MolangRuntimeValue
}

interface EvalRuntime {
  readonly ctx: MolangContext
  readonly temps: Record<string, MolangRuntimeValue>
  readonly signal: ExecSignal
}

const SLOT_TO_BONE: Readonly<Record<string, string>> = {
  'slot.weapon.mainhand': 'rightitem',
  'slot.weapon.offhand': 'leftitem',
  'slot.armor.head': 'head',
  'slot.armor.chest': 'body',
  'slot.armor.legs': 'leg0',
  'slot.armor.feet': 'boot0'
}

function toNum(v: MolangRuntimeValue): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function toBool(v: MolangRuntimeValue): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0 && Number.isFinite(v)
  return v.length > 0
}

const NS_ALIAS: Readonly<Record<string, string>> = {
  query: 'q',
  q: 'q',
  variable: 'v',
  v: 'v',
  temp: 't',
  t: 't',
  context: 'c',
  c: 'c',
  math: 'math'
}

export function normalizeMolangPath(raw: string): string {
  const parts = raw.split('.')
  const head = (parts[0] ?? '').toLowerCase()
  const ns = NS_ALIAS[head]
  if (!ns || parts.length < 2) return raw.toLowerCase()
  return `${ns}.${parts.slice(1).join('.').toLowerCase()}`
}

function resolveMemberPath(expr: MolangExpr): string | null {
  if (expr.kind === 'identifier') return expr.name
  if (expr.kind === 'member') {
    const prefix = resolveMemberPath(expr.object)
    return prefix ? `${prefix}.${expr.property}` : null
  }
  return null
}

function lookupQueryRaw(
  path: string,
  args: readonly MolangRuntimeValue[],
  ctx: MolangContext
): MolangRuntimeValue | undefined {
  const bare = path.startsWith('q.') ? path.slice(2) : path
  if (typeof ctx.query === 'function') {
    const res = ctx.query(path, args)
    if (res !== undefined) return res
  } else if (ctx.query) {
    const entry = ctx.query[path] ?? ctx.query[bare] ?? ctx.query[`query.${bare}`]
    if (typeof entry === 'function') return entry(...args)
    if (entry !== undefined) return entry
  }
  if (bare === 'item_slot_to_bone_name') {
    return SLOT_TO_BONE[String(args[0] ?? '').toLowerCase()] ?? 'rightitem'
  }
  return undefined
}

function lookupQuery(
  path: string,
  args: readonly MolangRuntimeValue[],
  ctx: MolangContext
): MolangRuntimeValue {
  return lookupQueryRaw(path, args, ctx) ?? 0
}

function readFromStoreRaw(
  store: Readonly<Record<string, MolangRuntimeValue>> | undefined,
  norm: string
): MolangRuntimeValue | undefined {
  if (!store) return undefined
  return store[norm] ?? store[norm.slice(2)]
}

function readPathRaw(path: string, rt: EvalRuntime): MolangRuntimeValue | undefined {
  const norm = normalizeMolangPath(path)
  if (norm === 'math.pi') return Math.PI
  if (norm.startsWith('q.')) return lookupQueryRaw(norm, [], rt.ctx)
  if (norm.startsWith('t.')) return readFromStoreRaw(rt.temps, norm)
  if (norm.startsWith('v.')) return readFromStoreRaw(rt.ctx.variables, norm)
  if (norm.startsWith('c.')) return readFromStoreRaw(rt.ctx.context, norm)
  return undefined
}

function readPath(path: string, rt: EvalRuntime): MolangRuntimeValue {
  return readPathRaw(path, rt) ?? 0
}

function writePath(path: string, val: MolangRuntimeValue, rt: EvalRuntime): MolangRuntimeValue {
  const norm = normalizeMolangPath(path)
  if (norm.startsWith('t.')) rt.temps[norm] = val
  else if (norm.startsWith('v.') && rt.ctx.variables) rt.ctx.variables[norm] = val
  return val
}

const eqValues = (a: MolangRuntimeValue, b: MolangRuntimeValue): boolean =>
  typeof a === 'string' || typeof b === 'string' ? String(a) === String(b) : toNum(a) === toNum(b)

const BINARY_OPS: Readonly<
  Record<string, (l: MolangRuntimeValue, r: MolangRuntimeValue) => MolangRuntimeValue>
> = {
  '+': (l, r) => toNum(l) + toNum(r),
  '-': (l, r) => toNum(l) - toNum(r),
  '*': (l, r) => toNum(l) * toNum(r),
  '/': (l, r) => {
    const den = toNum(r)
    return den === 0 ? 0 : toNum(l) / den
  },
  '%': (l, r) => {
    const den = toNum(r)
    return den === 0 ? 0 : toNum(l) % den
  },
  '==': (l, r) => (eqValues(l, r) ? 1 : 0),
  '!=': (l, r) => (eqValues(l, r) ? 0 : 1),
  '<': (l, r) => (toNum(l) < toNum(r) ? 1 : 0),
  '<=': (l, r) => (toNum(l) <= toNum(r) ? 1 : 0),
  '>': (l, r) => (toNum(l) > toNum(r) ? 1 : 0),
  '>=': (l, r) => (toNum(l) >= toNum(r) ? 1 : 0)
}

function evalLoopCall(args: readonly MolangExpr[], rt: EvalRuntime): MolangRuntimeValue {
  const countExpr = args[0]
  const bodyExpr = args[1]
  if (!countExpr || !bodyExpr) return 0
  const count = Math.max(0, Math.floor(toNum(evalExpr(countExpr, rt))))
  if (count > MAX_LOOP_ITERATIONS) {
    throw new MolangError(`Loop count ${count} exceeds limit (${MAX_LOOP_ITERATIONS})`)
  }
  for (let i = 0; i < count; i++) {
    evalExpr(bodyExpr, rt)
    if (rt.signal.returned) return rt.signal.value
    if (rt.signal.broken) {
      rt.signal.broken = false
      break
    }
    rt.signal.continued = false
  }
  return 0
}

function evalPathOrCallRaw(expr: MolangExpr, rt: EvalRuntime): MolangRuntimeValue | undefined {
  if (expr.kind === 'identifier' || expr.kind === 'member') {
    const path = resolveMemberPath(expr)
    return path ? readPathRaw(path, rt) : undefined
  }
  if (expr.kind === 'index') {
    const idx = Math.floor(toNum(evalExpr(expr.index, rt)))
    const path = resolveMemberPath(expr.object)
    return path ? readPathRaw(`${normalizeMolangPath(path)}[${idx}]`, rt) : undefined
  }
  if (expr.kind === 'call') {
    const path = resolveMemberPath(expr.callee)
    const norm = path ? normalizeMolangPath(path) : ''
    if (norm.startsWith('q.')) {
      return lookupQueryRaw(
        norm,
        expr.args.map((a) => evalExpr(a, rt)),
        rt.ctx
      )
    }
  }
  return evalExpr(expr, rt)
}

function evalExprRaw(expr: MolangExpr, rt: EvalRuntime): MolangRuntimeValue | undefined {
  if (expr.kind === 'paren') return evalExprRaw(expr.inner, rt)
  if (expr.kind === 'binary' && expr.op === '??') {
    const left = evalExprRaw(expr.left, rt)
    return left !== undefined ? left : evalExprRaw(expr.right, rt)
  }
  return evalPathOrCallRaw(expr, rt)
}

function evalCall(
  expr: Extract<MolangExpr, { kind: 'call' }>,
  rt: EvalRuntime
): MolangRuntimeValue {
  const path = resolveMemberPath(expr.callee)
  if (!path) return 0
  const norm = normalizeMolangPath(path)
  if (norm === 'loop') return evalLoopCall(expr.args, rt)
  const argVals = expr.args.map((a) => evalExpr(a, rt))
  if (norm.startsWith('math.')) {
    return evaluateMathBuiltin(norm.slice(5), argVals.map(toNum), rt.ctx.rng ?? Math.random)
  }
  return norm.startsWith('q.') ? lookupQuery(norm, argVals, rt.ctx) : 0
}

function evalBinaryExpr(
  expr: Extract<MolangExpr, { kind: 'binary' }>,
  rt: EvalRuntime
): MolangRuntimeValue {
  if (expr.op === '??') {
    const leftRaw = evalExprRaw(expr.left, rt)
    return leftRaw !== undefined ? leftRaw : evalExpr(expr.right, rt)
  }
  const left = evalExpr(expr.left, rt)
  if (expr.op === '&&') return toBool(left) && toBool(evalExpr(expr.right, rt)) ? 1 : 0
  if (expr.op === '||') return toBool(left) || toBool(evalExpr(expr.right, rt)) ? 1 : 0
  const fn = BINARY_OPS[expr.op]
  return fn ? fn(left, evalExpr(expr.right, rt)) : 0
}

function evalUnaryExpr(
  expr: Extract<MolangExpr, { kind: 'unary' }>,
  rt: EvalRuntime
): MolangRuntimeValue {
  const v = evalExpr(expr.argument, rt)
  if (expr.op === '-') return -toNum(v)
  if (expr.op === '!') return toBool(v) ? 0 : 1
  return toNum(v)
}

function evalIndexExpr(
  expr: Extract<MolangExpr, { kind: 'index' }>,
  rt: EvalRuntime
): MolangRuntimeValue {
  const idx = Math.floor(toNum(evalExpr(expr.index, rt)))
  const path = resolveMemberPath(expr.object)
  return path ? readPath(`${normalizeMolangPath(path)}[${idx}]`, rt) : 0
}

function evalTernaryExpr(
  expr: Extract<MolangExpr, { kind: 'ternary' }>,
  rt: EvalRuntime
): MolangRuntimeValue {
  if (toBool(evalExpr(expr.test, rt))) return evalExpr(expr.consequent, rt)
  return expr.alternate ? evalExpr(expr.alternate, rt) : 0
}

function evalAssignExpr(
  expr: Extract<MolangExpr, { kind: 'assign' }>,
  rt: EvalRuntime
): MolangRuntimeValue {
  const val = evalExpr(expr.value, rt)
  const path = resolveMemberPath(expr.target)
  return path ? writePath(path, val, rt) : val
}

function evalBlockExpr(
  expr: Extract<MolangExpr, { kind: 'block' }>,
  rt: EvalRuntime
): MolangRuntimeValue {
  execStatements(expr.statements, rt)
  return rt.signal.value
}

function evalPathExpr(
  expr: Extract<MolangExpr, { kind: 'identifier' | 'member' }>,
  rt: EvalRuntime
): MolangRuntimeValue {
  const path = resolveMemberPath(expr)
  return path ? readPath(path, rt) : 0
}

const EXPR_HANDLERS: {
  readonly [K in MolangExpr['kind']]: (
    expr: Extract<MolangExpr, { kind: K }>,
    rt: EvalRuntime
  ) => MolangRuntimeValue
} = {
  number: (e) => e.value,
  string: (e) => e.value,
  boolean: (e) => e.value,
  paren: (e, rt) => evalExpr(e.inner, rt),
  identifier: evalPathExpr,
  member: evalPathExpr,
  index: evalIndexExpr,
  unary: evalUnaryExpr,
  binary: evalBinaryExpr,
  ternary: evalTernaryExpr,
  assign: evalAssignExpr,
  call: evalCall,
  block: evalBlockExpr
}

function evalExpr(expr: MolangExpr, rt: EvalRuntime): MolangRuntimeValue {
  const handler = EXPR_HANDLERS[expr.kind] as (e: MolangExpr, r: EvalRuntime) => MolangRuntimeValue
  return handler(expr, rt)
}

function execStatements(stmts: readonly MolangStatement[], rt: EvalRuntime): void {
  for (const stmt of stmts) {
    if (rt.signal.returned || rt.signal.broken || rt.signal.continued) break
    if (stmt.kind === 'break') rt.signal.broken = true
    else if (stmt.kind === 'continue') rt.signal.continued = true
    else if (stmt.kind === 'return') {
      rt.signal.value = evalExpr(stmt.argument, rt)
      rt.signal.returned = true
    } else {
      const val = evalExpr(stmt.expression, rt)
      if (!rt.signal.returned) rt.signal.value = val
    }
  }
}

/** 求值已解析的 Molang AST。 */
export function evaluateMolangAst(
  program: MolangProgram,
  ctx: MolangContext = {}
): MolangRuntimeValue {
  const rt: EvalRuntime = {
    ctx,
    temps: ctx.temps ?? {},
    signal: { returned: false, broken: false, continued: false, value: 0 }
  }
  execStatements(program.statements, rt)
  return rt.signal.value
}

/** 解析并求值 Molang 表达式文本，返回标量、字符串或布尔值。 */
export function evaluateMolang(expr: string, ctx: MolangContext = {}): MolangRuntimeValue {
  const trimmed = expr.trim()
  if (!trimmed) return 0
  return evaluateMolangAst(parseMolang(trimmed), ctx)
}

/** 解析并求值 Molang 表达式为有限数值。 */
export function evaluateMolangNumber(expr: string | number, ctx: MolangContext = {}): number {
  if (typeof expr === 'number') return Number.isFinite(expr) ? expr : 0
  return toNum(evaluateMolang(expr, ctx))
}
