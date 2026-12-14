/** 动画控制器状态机 Molang 表达式求值、remapCurve 重映射与内置查询上下文构造。 */
import type { AnimationClip, AnimationController, ControllerState } from '../ir'
import {
  evaluateMolang,
  evaluateMolangAst,
  normalizeMolangPath,
  parseMolang,
  type MolangContext,
  type MolangProgram,
  type MolangRuntimeValue
} from '../molang'

const CONTROLLER_AST_CACHE = new WeakMap<AnimationController, Map<string, MolangProgram>>()

function getControllerAst(controller: AnimationController, expr: string): MolangProgram | null {
  const trimmed = expr.trim()
  if (!trimmed) return null
  let cache = CONTROLLER_AST_CACHE.get(controller)
  if (!cache) {
    cache = new Map()
    CONTROLLER_AST_CACHE.set(controller, cache)
  }
  const hit = cache.get(trimmed)
  if (hit) return hit
  try {
    const parsed = parseMolang(trimmed)
    cache.set(trimmed, parsed)
    return parsed
  } catch {
    return null
  }
}

export function evalControllerExpr(
  controller: AnimationController,
  expr: string,
  ctx: MolangContext
): MolangRuntimeValue {
  const ast = getControllerAst(controller, expr)
  return ast ? evaluateMolangAst(ast, ctx) : evaluateMolang(expr, ctx)
}

export function toBoolValue(v: MolangRuntimeValue): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0 && Number.isFinite(v)
  return v.length > 0 && v !== '0' && v !== 'false'
}

export function toNumValue(v: MolangRuntimeValue): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function sampleRemapCurve(curve: Readonly<Record<string, number>>, x: number): number {
  const pts = Object.entries(curve)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([k, v]) => Number.isFinite(k) && Number.isFinite(v))
    .sort((a, b) => a[0] - b[0])
  const first = pts[0]
  const last = pts[pts.length - 1]
  if (!first || !last) return x
  if (x <= first[0]) return first[1]
  if (x >= last[0]) return last[1]
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    if (!a || !b || x > b[0]) continue
    const span = b[0] - a[0]
    return a[1] + (b[1] - a[1]) * (span > 1e-8 ? (x - a[0]) / span : 0)
  }
  return last[1]
}

function resolveStateFinishedFlags(
  stateDef: ControllerState | undefined,
  stateElapsedSec: number,
  clipsByName: ReadonlyMap<string, AnimationClip>
): { readonly any: number; readonly all: number } {
  if (!stateDef || stateDef.animations.length === 0) return { any: 0, all: 1 }
  let any = false
  let all = true
  for (const ref of stateDef.animations) {
    const clipName = typeof ref === 'string' ? ref : Object.keys(ref)[0]
    const clip = clipName ? clipsByName.get(clipName) : undefined
    if (!clip || clip.loop !== 'once') {
      all = false
      continue
    }
    if (stateElapsedSec >= (clip.length > 0 ? clip.length : 0) - 1e-6) any = true
    else all = false
  }
  return { any: any ? 1 : 0, all: all ? 1 : 0 }
}

function lookupBaseQuery(
  baseQuery: MolangContext['query'],
  name: string,
  args: readonly MolangRuntimeValue[]
): MolangRuntimeValue | undefined {
  if (typeof baseQuery === 'function') {
    const res = baseQuery(name, args)
    return res !== undefined && res !== 0 ? res : undefined
  }
  if (!baseQuery) return undefined
  const bare = name.startsWith('q.') ? name.slice(2) : name
  const entry = baseQuery[name] ?? baseQuery[bare] ?? baseQuery[`query.${bare}`]
  return typeof entry === 'function' ? entry(...args) : entry
}

export function buildControllerMolangCtx(opts: {
  readonly baseCtx: MolangContext
  readonly stateDef: ControllerState | undefined
  readonly stateElapsedSec: number
  readonly clipsByName: ReadonlyMap<string, AnimationClip>
}): MolangContext {
  const { baseCtx, stateDef, stateElapsedSec, clipsByName } = opts
  const finished = resolveStateFinishedFlags(stateDef, stateElapsedSec, clipsByName)
  return {
    variables: baseCtx.variables,
    context: baseCtx.context,
    temps: baseCtx.temps,
    rng: baseCtx.rng,
    query: (name, args) => {
      const overridden = lookupBaseQuery(baseCtx.query, name, args)
      if (overridden !== undefined) return overridden
      if (name === 'q.anim_time' || name === 'query.anim_time') return stateElapsedSec
      if (name === 'q.state_time' || name === 'query.state_time') return stateElapsedSec
      if (name === 'q.any_animation_finished' || name === 'query.any_animation_finished') {
        return finished.any
      }
      if (name === 'q.all_animations_finished' || name === 'query.all_animations_finished') {
        return finished.all
      }
      return baseCtx.variables?.[name] ?? 0
    }
  }
}

export function applyStateVariables(
  controller: AnimationController,
  stateDef: ControllerState,
  ctx: MolangContext
): void {
  if (!stateDef.variables || !ctx.variables) return
  for (const [varName, spec] of Object.entries(stateDef.variables)) {
    const raw = toNumValue(evalControllerExpr(controller, spec.input, ctx))
    const val = spec.remapCurve ? sampleRemapCurve(spec.remapCurve, raw) : raw
    const norm = normalizeMolangPath(varName)
    ctx.variables[norm] = val
    if (!norm.startsWith('v.')) ctx.variables[`v.${norm}`] = val
  }
}
