/** 从动画剪辑与控制器状态机中自动提取全部 Molang 变量与查询路径。 */
import type { AnimationClip, AnimationController, ControllerState } from '../../ir'
import { extractMolangVariables, normalizeMolangPath } from '../../molang'

function collectExprVarsSafe(expr: string | undefined, out: Set<string>): void {
  if (!expr || !expr.trim()) return
  try {
    for (const v of extractMolangVariables(expr)) out.add(v)
  } catch {
    // 忽略未完成的编辑态表达式
  }
}

function collectDataPointVars(
  dp: AnimationClip['tracks'][number]['keyframes'][number]['dataPoints'][number],
  vars: Set<string>
): void {
  for (const s of dp.pre) if (typeof s === 'string') collectExprVarsSafe(s, vars)
  for (const s of dp.post ?? []) if (typeof s === 'string') collectExprVarsSafe(s, vars)
}

function collectSingleClipVars(clip: AnimationClip, vars: Set<string>): void {
  collectExprVarsSafe(clip.animTimeUpdate, vars)
  collectExprVarsSafe(clip.blendWeight, vars)
  collectExprVarsSafe(clip.startDelay, vars)
  collectExprVarsSafe(clip.loopDelay, vars)
  for (const tr of clip.tracks) {
    for (const kf of tr.keyframes) {
      for (const dp of kf.dataPoints) collectDataPointVars(dp, vars)
    }
  }
  for (const fx of clip.effects) {
    for (const kf of fx.keyframes) {
      collectExprVarsSafe(kf.preEffectScript, vars)
      if (fx.channel === 'timeline') collectExprVarsSafe(kf.effect, vars)
    }
  }
}

function collectControllerStateVars(state: ControllerState, out: Set<string>): void {
  for (const ref of state.animations) {
    if (typeof ref !== 'string') {
      for (const expr of Object.values(ref)) collectExprVarsSafe(expr, out)
    }
  }
  for (const tr of state.transitions) collectExprVarsSafe(tr.condition, out)
  for (const s of state.onEntry ?? []) collectExprVarsSafe(s, out)
  for (const s of state.onExit ?? []) collectExprVarsSafe(s, out)
  if (!state.variables) return
  for (const [varName, spec] of Object.entries(state.variables)) {
    const norm = normalizeMolangPath(varName)
    out.add(norm.startsWith('v.') ? norm : `v.${norm}`)
    collectExprVarsSafe(spec.input, out)
  }
}

/** 从剪辑与控制器状态机中自动提取去重排序后的全部 Molang 变量与查询名。 */
export function collectControllerAndClipMolangVars(
  clips: readonly AnimationClip[],
  controllers: readonly AnimationController[]
): readonly string[] {
  const vars = new Set<string>()
  for (const clip of clips) collectSingleClipVars(clip, vars)
  for (const ctrl of controllers) {
    for (const state of Object.values(ctrl.states)) collectControllerStateVars(state, vars)
  }
  return [...vars].sort()
}
