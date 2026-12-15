/** 动画控制器不可变状态与条件跳转编辑操作及草稿表单构造。 */
import type {
  AnimationController,
  ControllerState,
  ControllerTransition
} from '@workbench/mc-model-anim-engine'
import type { DagEdgeModel } from './controller-dag-layout'

export type ControllerInspectorDraft =
  | {
      readonly kind: 'state'
      readonly prevName: string | null
      name: string
      anims: string
      blendTransition: number
      shortestPath: boolean
      makeInitial: boolean
    }
  | {
      readonly kind: 'transition'
      readonly index: number | null
      fromState: string
      toState: string
      condition: string
    }

/** 创建起步动画控制器。 */
export function createStarterController(index: number): AnimationController {
  const name = `controller.animation.custom_${index}`
  return {
    id: name,
    name,
    initialState: 'default',
    states: { default: { animations: [], transitions: [] } }
  }
}

/** 新增或更新控制器状态（支持重命名及同步修正跳转引用）。 */
export function upsertControllerState(
  ctrl: AnimationController,
  opts: {
    readonly prevName: string | null
    readonly nextName: string
    readonly state: ControllerState
    readonly makeInitial?: boolean
  }
): AnimationController {
  const trimmed = opts.nextName.trim()
  if (!trimmed) return ctrl
  const states: Record<string, ControllerState> = {}
  const renamed = opts.prevName !== null && opts.prevName !== trimmed
  for (const [k, v] of Object.entries(ctrl.states)) {
    if (k === opts.prevName && renamed) continue
    states[k] = {
      ...v,
      transitions: renamed
        ? v.transitions.map((t) =>
            t.targetState === opts.prevName ? { ...t, targetState: trimmed } : t
          )
        : v.transitions
    }
  }
  states[trimmed] = opts.state
  const nextInitial = opts.makeInitial
    ? trimmed
    : ctrl.initialState === opts.prevName && renamed
      ? trimmed
      : ctrl.initialState
  return { ...ctrl, initialState: nextInitial, states }
}

/** 删除控制器状态并清理指向它的跳转。 */
export function removeControllerState(
  ctrl: AnimationController,
  stateName: string
): AnimationController {
  const keys = Object.keys(ctrl.states).filter((k) => k !== stateName)
  if (keys.length === 0) return ctrl
  const states: Record<string, ControllerState> = {}
  for (const k of keys) {
    const st = ctrl.states[k]
    if (st)
      states[k] = { ...st, transitions: st.transitions.filter((t) => t.targetState !== stateName) }
  }
  const initialState = ctrl.initialState === stateName ? (keys[0] ?? 'default') : ctrl.initialState
  return { ...ctrl, initialState, states }
}

/** 新增或修改某状态上的一条条件跳转。 */
export function upsertControllerTransition(
  ctrl: AnimationController,
  opts: {
    readonly fromState: string
    readonly index: number | null
    readonly transition: ControllerTransition
  }
): AnimationController {
  const st = ctrl.states[opts.fromState]
  if (!st || !ctrl.states[opts.transition.targetState]) return ctrl
  const list = [...st.transitions]
  if (opts.index !== null && opts.index >= 0 && opts.index < list.length)
    list[opts.index] = opts.transition
  else list.push(opts.transition)
  return { ...ctrl, states: { ...ctrl.states, [opts.fromState]: { ...st, transitions: list } } }
}

/** 删除某状态上指定索引的条件跳转。 */
export function removeControllerTransition(
  ctrl: AnimationController,
  fromState: string,
  index: number
): AnimationController {
  const st = ctrl.states[fromState]
  if (!st || index < 0 || index >= st.transitions.length) return ctrl
  return {
    ...ctrl,
    states: {
      ...ctrl.states,
      [fromState]: { ...st, transitions: st.transitions.filter((_, idx) => idx !== index) }
    }
  }
}

/** 格式化状态节点关联动画列表为简短摘要。 */
export function formatStateAnimSummary(state: ControllerState): string {
  return state.animations
    .flatMap((ref) => (typeof ref === 'string' ? [ref] : Object.keys(ref)))
    .join(', ')
}

/** 解析逗号分隔的动画名称输入。 */
export function parseStateAnimsInput(raw: string): ControllerState['animations'] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** 构造状态或跳转草稿并应用修改。 */
export function applyControllerDraft(
  ctrl: AnimationController,
  d: ControllerInspectorDraft
): AnimationController {
  if (d.kind === 'state') {
    const prev = d.prevName ? ctrl.states[d.prevName] : undefined
    return upsertControllerState(ctrl, {
      prevName: d.prevName,
      nextName: d.name,
      makeInitial: d.makeInitial,
      state: {
        ...(prev ?? { transitions: [] }),
        animations: parseStateAnimsInput(d.anims),
        blendTransition: d.blendTransition,
        blendViaShortestPath: d.shortestPath
      }
    })
  }
  return upsertControllerTransition(ctrl, {
    fromState: d.fromState,
    index: d.index,
    transition: { targetState: d.toState, condition: d.condition.trim() || '1.0' }
  })
}

function buildStateDraft(ctrl: AnimationController, name: string | null): ControllerInspectorDraft {
  const st = name ? ctrl.states[name] : undefined
  return {
    kind: 'state',
    prevName: st ? name : null,
    name: name ?? `state_${Object.keys(ctrl.states).length + 1}`,
    anims: st ? formatStateAnimSummary(st) : '',
    blendTransition: st?.blendTransition ?? 0.2,
    shortestPath: st?.blendViaShortestPath ?? false,
    makeInitial: name ? ctrl.initialState === name : false
  }
}

function buildTransitionDraft(
  ctrl: AnimationController,
  e: DagEdgeModel | null
): ControllerInspectorDraft {
  const names = Object.keys(ctrl.states)
  const first = names[0] ?? 'default'
  return {
    kind: 'transition',
    index: e ? e.indexInState : null,
    fromState: e ? e.fromState : first,
    toState: e ? e.toState : (names[1] ?? first),
    condition: e ? e.condition : '1.0'
  }
}

/** 构造状态或跳转编辑草稿。 */
export function buildInspectorDraft(
  ctrl: AnimationController,
  target:
    | { readonly kind: 'state'; readonly name: string | null }
    | { readonly kind: 'transition'; readonly edge: DagEdgeModel | null }
): ControllerInspectorDraft {
  return target.kind === 'state'
    ? buildStateDraft(ctrl, target.name)
    : buildTransitionDraft(ctrl, target.edge)
}

/** 判断草稿目标是否允许删除（至少保留一个状态）。 */
export function canDeleteControllerDraft(
  ctrl: AnimationController | null,
  d: ControllerInspectorDraft | null
): boolean {
  if (!ctrl || !d) return false
  if (d.kind === 'transition') return d.index !== null
  return Boolean(d.prevName && Object.keys(ctrl.states).length > 1)
}

/** 根据草稿删除对应状态或跳转。 */
export function deleteControllerDraft(
  ctrl: AnimationController,
  d: ControllerInspectorDraft
): AnimationController {
  if (d.kind === 'state' && d.prevName) return removeControllerState(ctrl, d.prevName)
  if (d.kind === 'transition' && d.index !== null) {
    return removeControllerTransition(ctrl, d.fromState, d.index)
  }
  return ctrl
}
