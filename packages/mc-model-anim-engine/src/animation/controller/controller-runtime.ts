/** 动画控制器状态机运行时：条件跳转、单 tick 熔断保护与 Hermite 过渡混合。 */
import type {
  AnimationClip,
  AnimationController,
  ControllerState,
  EulerOrder,
  SceneDocument
} from '../../ir'
import type { MolangContext } from '../../molang'
import type { ModelFormatProfile } from '../../profile'
import { stackAnimations, type AnimationBlendLayer } from '../blend/blender'
import {
  applyStateVariables,
  buildControllerMolangCtx,
  evalControllerExpr,
  toBoolValue,
  toNumValue
} from './controller-molang'
import type { EvaluatedBonePose } from '../blend/evaluator'

export { collectControllerAndClipMolangVars } from './molang-var-collect'

export const MAX_TRANSITIONS_PER_TICK = 8
const MAX_TRANSITION_LOG_ENTRIES = 50

export interface ControllerTransitionLogEntry {
  readonly tick: number
  readonly timeSec: number
  readonly fromState: string
  readonly toState: string
  readonly condition: string
}

export interface ControllerRuntimeState {
  readonly controllerId: string
  readonly currentState: string
  readonly stateElapsedSec: number
  readonly prevState: string | null
  readonly prevStateElapsedSec: number
  readonly transitionElapsedSec: number
  readonly transitionDurationSec: number
  readonly blendViaShortestPath: boolean
  readonly tickCount: number
  readonly circuitBroken: boolean
  readonly transitionLog: readonly ControllerTransitionLogEntry[]
}

export interface ControllerStepResult {
  readonly state: ControllerRuntimeState
  readonly activeLayers: readonly AnimationBlendLayer[]
  readonly executedScripts: readonly string[]
  readonly transitionHit: ControllerTransitionLogEntry | null
  readonly poses?: Map<string, EvaluatedBonePose>
}

export interface ControllerStepContext {
  readonly controller: AnimationController
  readonly clipsByName: ReadonlyMap<string, AnimationClip>
  readonly molangContext: MolangContext
  readonly doc?: SceneDocument
  readonly profile?: ModelFormatProfile
  readonly eulerOrder?: EulerOrder
  readonly evaluatePoses?: boolean
}

interface MutableTransitionProgress {
  currentState: string
  stateElapsedSec: number
  prevState: string | null
  prevStateElapsedSec: number
  transitionElapsedSec: number
  transitionDurationSec: number
  blendViaShortestPath: boolean
  circuitBroken: boolean
  transitionHit: ControllerTransitionLogEntry | null
  readonly executedScripts: string[]
  readonly logEntries: ControllerTransitionLogEntry[]
}

function buildStateLayers(opts: {
  readonly controller: AnimationController
  readonly stateName: string
  readonly timeSec: number
  readonly scaleWeight: number
  readonly shortestPath: boolean
  readonly clipsByName: ReadonlyMap<string, AnimationClip>
  readonly ctx: MolangContext
}): AnimationBlendLayer[] {
  const stateDef = opts.controller.states[opts.stateName]
  if (!stateDef) return []
  const layers: AnimationBlendLayer[] = []
  for (const ref of stateDef.animations) {
    const pairs = typeof ref === 'string' ? ([[ref, null]] as const) : Object.entries(ref)
    for (const [clipName, weightExpr] of pairs) {
      const clip = opts.clipsByName.get(clipName)
      if (!clip) continue
      const baseW =
        weightExpr !== null
          ? Math.max(
              0,
              Math.min(1, toNumValue(evalControllerExpr(opts.controller, weightExpr, opts.ctx)))
            )
          : 1
      const weight = baseW * opts.scaleWeight
      if (weight > 1e-6) {
        layers.push({ clip, timeSec: opts.timeSec, weight, shortestPath: opts.shortestPath })
      }
    }
  }
  return layers
}

function applyTransitionHit(
  prog: MutableTransitionProgress,
  opts: {
    readonly stateDef: ControllerState
    readonly targetState: string
    readonly condition: string
    readonly nextTick: number
    readonly tickCtx: MolangContext
    readonly ctx: ControllerStepContext
  }
): void {
  for (const s of opts.stateDef.onExit ?? []) {
    evalControllerExpr(opts.ctx.controller, s, opts.tickCtx)
    prog.executedScripts.push(s)
  }
  const entry: ControllerTransitionLogEntry = {
    tick: opts.nextTick,
    timeSec: prog.stateElapsedSec,
    fromState: prog.currentState,
    toState: opts.targetState,
    condition: opts.condition
  }
  prog.transitionHit = entry
  prog.logEntries.push(entry)
  if (prog.logEntries.length > MAX_TRANSITION_LOG_ENTRIES) prog.logEntries.shift()
  prog.prevState = prog.currentState
  prog.prevStateElapsedSec = prog.stateElapsedSec
  prog.currentState = opts.targetState
  prog.transitionElapsedSec = 0
  prog.transitionDurationSec = Math.max(0, opts.stateDef.blendTransition ?? 0)
  prog.blendViaShortestPath = opts.stateDef.blendViaShortestPath ?? false
  prog.stateElapsedSec = 0
  const nextDef = opts.ctx.controller.states[prog.currentState]
  const entryCtx = buildControllerMolangCtx({
    baseCtx: opts.ctx.molangContext,
    stateDef: nextDef,
    stateElapsedSec: 0,
    clipsByName: opts.ctx.clipsByName
  })
  for (const s of nextDef?.onEntry ?? []) {
    evalControllerExpr(opts.ctx.controller, s, entryCtx)
    prog.executedScripts.push(s)
  }
}

function runTransitionLoop(
  prog: MutableTransitionProgress,
  nextTick: number,
  ctx: ControllerStepContext
): void {
  for (let hop = 0; hop <= MAX_TRANSITIONS_PER_TICK; hop++) {
    const stateDef = ctx.controller.states[prog.currentState]
    if (!stateDef) break
    const tickCtx = buildControllerMolangCtx({
      baseCtx: ctx.molangContext,
      stateDef,
      stateElapsedSec: prog.stateElapsedSec,
      clipsByName: ctx.clipsByName
    })
    applyStateVariables(ctx.controller, stateDef, tickCtx)
    const hit = stateDef.transitions.find(
      (tr) =>
        ctx.controller.states[tr.targetState] !== undefined &&
        toBoolValue(evalControllerExpr(ctx.controller, tr.condition, tickCtx))
    )
    if (!hit) break
    if (hop >= MAX_TRANSITIONS_PER_TICK) {
      prog.circuitBroken = true
      break
    }
    applyTransitionHit(prog, {
      stateDef,
      targetState: hit.targetState,
      condition: hit.condition,
      nextTick,
      tickCtx,
      ctx
    })
  }
}

function assembleActiveLayers(
  prog: MutableTransitionProgress,
  ctx: ControllerStepContext,
  finalCtx: MolangContext
): AnimationBlendLayer[] {
  if (prog.prevState !== null && prog.transitionDurationSec > 1e-6) {
    const u = Math.max(0, Math.min(1, prog.transitionElapsedSec / prog.transitionDurationSec))
    const w = 3 * u * u - 2 * u * u * u
    const prevCtx = buildControllerMolangCtx({
      baseCtx: ctx.molangContext,
      stateDef: ctx.controller.states[prog.prevState],
      stateElapsedSec: prog.prevStateElapsedSec,
      clipsByName: ctx.clipsByName
    })
    return [
      ...buildStateLayers({
        controller: ctx.controller,
        stateName: prog.prevState,
        timeSec: prog.prevStateElapsedSec,
        scaleWeight: 1 - w,
        shortestPath: prog.blendViaShortestPath,
        clipsByName: ctx.clipsByName,
        ctx: prevCtx
      }),
      ...buildStateLayers({
        controller: ctx.controller,
        stateName: prog.currentState,
        timeSec: prog.stateElapsedSec,
        scaleWeight: w,
        shortestPath: prog.blendViaShortestPath,
        clipsByName: ctx.clipsByName,
        ctx: finalCtx
      })
    ]
  }
  return buildStateLayers({
    controller: ctx.controller,
    stateName: prog.currentState,
    timeSec: prog.stateElapsedSec,
    scaleWeight: 1,
    shortestPath: prog.blendViaShortestPath,
    clipsByName: ctx.clipsByName,
    ctx: finalCtx
  })
}

/** 创建动画控制器运行时初始状态。 */
export function createControllerRuntime(
  controller: AnimationController,
  initialState?: string
): ControllerRuntimeState {
  const firstKey = Object.keys(controller.states)[0] ?? 'default'
  const resolved =
    initialState ??
    (controller.states[controller.initialState] ? controller.initialState : firstKey)
  return {
    controllerId: controller.id,
    currentState: resolved,
    stateElapsedSec: 0,
    prevState: null,
    prevStateElapsedSec: 0,
    transitionElapsedSec: 0,
    transitionDurationSec: 0,
    blendViaShortestPath: false,
    tickCount: 0,
    circuitBroken: false,
    transitionLog: []
  }
}

function toControllerRuntimeState(
  controllerId: string,
  tickCount: number,
  prog: MutableTransitionProgress
): ControllerRuntimeState {
  return {
    controllerId,
    currentState: prog.currentState,
    stateElapsedSec: prog.stateElapsedSec,
    prevState: prog.prevState,
    prevStateElapsedSec: prog.prevStateElapsedSec,
    transitionElapsedSec: prog.transitionElapsedSec,
    transitionDurationSec: prog.transitionDurationSec,
    blendViaShortestPath: prog.blendViaShortestPath,
    tickCount,
    circuitBroken: prog.circuitBroken,
    transitionLog: prog.logEntries
  }
}

/** 单步推进动画控制器状态机：变量重映射、条件跳转、熔断与 Hermite 混合。 */
export function stepControllerRuntime(
  runtime: ControllerRuntimeState,
  dtSec: number,
  ctx: ControllerStepContext
): ControllerStepResult {
  const dt = Math.max(0, Number.isFinite(dtSec) ? dtSec : 0)
  const nextTick = runtime.tickCount + 1
  const finishedBlend =
    runtime.prevState !== null &&
    runtime.transitionElapsedSec + dt >= runtime.transitionDurationSec - 1e-7
  const prog: MutableTransitionProgress = {
    currentState: runtime.currentState,
    stateElapsedSec: runtime.stateElapsedSec + dt,
    prevState: finishedBlend ? null : runtime.prevState,
    prevStateElapsedSec:
      runtime.prevState !== null && !finishedBlend ? runtime.prevStateElapsedSec + dt : 0,
    transitionElapsedSec:
      runtime.prevState !== null && !finishedBlend ? runtime.transitionElapsedSec + dt : 0,
    transitionDurationSec:
      runtime.prevState !== null && !finishedBlend ? runtime.transitionDurationSec : 0,
    blendViaShortestPath: runtime.blendViaShortestPath,
    circuitBroken: false,
    transitionHit: null,
    executedScripts: [],
    logEntries: [...runtime.transitionLog]
  }
  runTransitionLoop(prog, nextTick, ctx)
  const finalCtx = buildControllerMolangCtx({
    baseCtx: ctx.molangContext,
    stateDef: ctx.controller.states[prog.currentState],
    stateElapsedSec: prog.stateElapsedSec,
    clipsByName: ctx.clipsByName
  })
  const activeLayers = assembleActiveLayers(prog, ctx, finalCtx)
  const nextState = toControllerRuntimeState(runtime.controllerId, nextTick, prog)
  const poses = ctx.evaluatePoses
    ? stackAnimations(activeLayers, {
        molangContext: finalCtx,
        doc: ctx.doc,
        profile: ctx.profile,
        eulerOrder: ctx.eulerOrder
      })
    : undefined
  return {
    state: nextState,
    activeLayers,
    executedScripts: prog.executedScripts,
    transitionHit: prog.transitionHit,
    ...(poses ? { poses } : {})
  }
}
