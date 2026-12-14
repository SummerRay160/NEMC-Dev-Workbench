/** 动画控制器状态机实时预览：管理沙箱变量、移动地面推进、环形跳转日志与混合层输出。 */
import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import {
  collectControllerAndClipMolangVars,
  createControllerRuntime,
  stepControllerRuntime,
  type AnimationBlendLayer,
  type AnimationClip,
  type AnimationController,
  type ControllerRuntimeState,
  type ControllerTransitionLogEntry
} from '@workbench/mc-model-anim-engine'
export { createDagNodeDrag, useDagGraphBindings } from '../state-machine/use-dag-graph'

export const MAX_CONTROLLER_LOG_ENTRIES = 50

export interface MovingGroundConfig {
  readonly enabled: boolean
  readonly speed: number
  readonly angleDeg: number
}

export interface MolangSandboxVarEntry {
  readonly name: string
  readonly kind: 'boolean' | 'number'
  readonly value: number | boolean
  readonly min: number
  readonly max: number
  readonly step: number
}

export interface TransitionFlashState {
  readonly fromState: string
  readonly toState: string
  readonly tick: number
}

export interface ControllerPreviewOptions {
  readonly controllers: Ref<readonly AnimationController[]>
  readonly clips: Ref<readonly AnimationClip[]>
  readonly shortNameBindings?: Ref<Readonly<Record<string, string>>>
}

const RUNTIME_BUILTIN_QUERIES = new Set([
  'q.anim_time',
  'query.anim_time',
  'q.state_time',
  'query.state_time',
  'q.any_animation_finished',
  'query.any_animation_finished',
  'q.all_animations_finished',
  'query.all_animations_finished'
])

const BOOLEAN_PREFIXES = ['is_', 'has_', 'can_', 'should_', 'on_', 'in_', 'trigger_', 'enable_']

function stripMolangNamespace(name: string): string {
  const dot = name.indexOf('.')
  return dot >= 0 ? name.slice(dot + 1) : name
}

function inferSandboxVarKind(name: string): 'boolean' | 'number' {
  const bare = stripMolangNamespace(name).toLowerCase()
  return BOOLEAN_PREFIXES.some((p) => bare.startsWith(p)) ? 'boolean' : 'number'
}

function resolveNumericRange(name: string): {
  readonly min: number
  readonly max: number
  readonly step: number
} {
  const bare = stripMolangNamespace(name).toLowerCase()
  if (bare.includes('speed') || bare.includes('velocity') || bare.includes('distance')) {
    return { min: 0, max: 32, step: 0.1 }
  }
  if (bare.includes('weight') || bare.includes('alpha') || bare.includes('ratio')) {
    return { min: 0, max: 1, step: 0.05 }
  }
  if (
    bare.includes('angle') ||
    bare.includes('rot') ||
    bare.includes('yaw') ||
    bare.includes('pitch')
  ) {
    return { min: -180, max: 180, step: 1 }
  }
  return { min: -10, max: 10, step: 0.1 }
}

function toNumericRecord(raw: Readonly<Record<string, number | boolean>>): {
  readonly variables: Record<string, number>
  readonly query: Record<string, number>
} {
  const variables: Record<string, number> = {}
  const query: Record<string, number> = {}
  for (const [key, val] of Object.entries(raw)) {
    const num = typeof val === 'boolean' ? (val ? 1 : 0) : Number.isFinite(val) ? val : 0
    variables[key] = num
    if (!RUNTIME_BUILTIN_QUERIES.has(key) && (key.startsWith('q.') || key.startsWith('query.'))) {
      const bare = stripMolangNamespace(key)
      query[key] = num
      query[bare] = num
      query[`q.${bare}`] = num
      query[`query.${bare}`] = num
    }
  }
  return { variables, query }
}

function buildSandboxEntries(
  discovered: readonly string[],
  sandboxVars: Readonly<Record<string, number | boolean>>
): readonly MolangSandboxVarEntry[] {
  const names = new Set<string>(Object.keys(sandboxVars))
  for (const name of discovered) {
    if (!RUNTIME_BUILTIN_QUERIES.has(name)) names.add(name)
  }
  return [...names].sort().map((name) => {
    const cur = sandboxVars[name]
    const kind = typeof cur === 'boolean' ? 'boolean' : inferSandboxVarKind(name)
    const value = cur !== undefined ? cur : kind === 'boolean' ? false : 0
    const range = resolveNumericRange(name)
    return { name, kind, value, ...range }
  })
}

function syncDiscoveredSandboxVars(
  discovered: readonly string[],
  sandboxVars: Ref<Record<string, number | boolean>>
): void {
  let changed = false
  const next = { ...sandboxVars.value }
  for (const name of discovered) {
    if (RUNTIME_BUILTIN_QUERIES.has(name) || name in next) continue
    next[name] = inferSandboxVarKind(name) === 'boolean' ? false : 0
    changed = true
  }
  if (changed) sandboxVars.value = next
}

export interface UseControllerPreviewReturn {
  readonly activeControllerId: Ref<string | null>
  readonly activeController: ComputedRef<AnimationController | null>
  readonly runtime: Ref<ControllerRuntimeState | null>
  readonly transitionLog: Ref<readonly ControllerTransitionLogEntry[]>
  readonly lastTransitionFlash: Ref<TransitionFlashState | null>
  readonly sandboxVars: Ref<Record<string, number | boolean>>
  readonly sandboxVarEntries: ComputedRef<readonly MolangSandboxVarEntry[]>
  readonly movingGround: Ref<MovingGroundConfig>
  readonly distanceMoved: Ref<number>
  readonly activeLayers: Ref<readonly AnimationBlendLayer[]>
  readonly numericMolangVars: ComputedRef<Record<string, number>>
  selectController(id: string | null): void
  resetRuntime(): void
  setSandboxVar(name: string, value: number | boolean): void
  setMovingGround(patch: Partial<MovingGroundConfig>): void
  stepTick(dtSec: number, playing?: boolean): void
}

interface SelectionSyncInput {
  readonly list: readonly AnimationController[]
  readonly activeId: Ref<string | null>
  readonly runtime: Ref<ControllerRuntimeState | null>
  readonly transitionLog: Ref<readonly ControllerTransitionLogEntry[]>
  readonly activeLayers: Ref<readonly AnimationBlendLayer[]>
}

function syncActiveControllerSelection(input: SelectionSyncInput): void {
  const matched = input.list.find((c) => c.id === input.activeId.value) ?? input.list[0] ?? null
  if (!matched) {
    input.activeId.value = null
    input.runtime.value = null
    input.transitionLog.value = []
    input.activeLayers.value = []
    return
  }
  const idChanged = input.activeId.value !== matched.id
  input.activeId.value = matched.id
  if (idChanged || !input.runtime.value || !matched.states[input.runtime.value.currentState]) {
    input.runtime.value = createControllerRuntime(matched)
    input.transitionLog.value = []
    input.activeLayers.value = []
  }
}

interface PreviewRefs {
  readonly activeControllerId: Ref<string | null>
  readonly activeController: ComputedRef<AnimationController | null>
  readonly clipsByName: ComputedRef<ReadonlyMap<string, AnimationClip>>
  readonly runtime: Ref<ControllerRuntimeState | null>
  readonly transitionLog: Ref<readonly ControllerTransitionLogEntry[]>
  readonly lastTransitionFlash: Ref<TransitionFlashState | null>
  readonly sandboxVars: Ref<Record<string, number | boolean>>
  readonly movingGround: Ref<MovingGroundConfig>
  readonly distanceMoved: Ref<number>
  readonly activeLayers: Ref<readonly AnimationBlendLayer[]>
}

function advanceMovingGroundState(refs: PreviewRefs, dt: number, playing: boolean): void {
  if (!refs.movingGround.value.enabled) return
  const spd = playing ? refs.movingGround.value.speed : 0
  if (playing && dt > 0) refs.distanceMoved.value += spd * dt
  refs.sandboxVars.value = {
    ...refs.sandboxVars.value,
    'q.modified_distance_moved': refs.distanceMoved.value,
    'q.ground_speed': spd
  }
}

function executeControllerTick(refs: PreviewRefs, dtSec: number, playing: boolean): void {
  const dt = Math.max(0, Number.isFinite(dtSec) ? dtSec : 0)
  advanceMovingGroundState(refs, dt, playing)
  const ctrl = refs.activeController.value
  if (!ctrl || !refs.runtime.value) return
  const { variables, query } = toNumericRecord(refs.sandboxVars.value)
  const res = stepControllerRuntime(refs.runtime.value, dt, {
    controller: ctrl,
    clipsByName: refs.clipsByName.value,
    molangContext: { variables, query }
  })
  refs.runtime.value = res.state
  refs.activeLayers.value = res.activeLayers
  refs.transitionLog.value = res.state.transitionLog.slice(-MAX_CONTROLLER_LOG_ENTRIES)
  if (res.transitionHit) {
    refs.lastTransitionFlash.value = {
      fromState: res.transitionHit.fromState,
      toState: res.transitionHit.toState,
      tick: res.transitionHit.tick
    }
  }
}

function resetPreviewState(refs: PreviewRefs): void {
  const ctrl = refs.activeController.value
  refs.distanceMoved.value = 0
  if ('q.modified_distance_moved' in refs.sandboxVars.value) {
    refs.sandboxVars.value = { ...refs.sandboxVars.value, 'q.modified_distance_moved': 0 }
  }
  refs.runtime.value = ctrl ? createControllerRuntime(ctrl) : null
  refs.transitionLog.value = []
  refs.lastTransitionFlash.value = null
  refs.activeLayers.value = []
}

function createPreviewRefs(opts: ControllerPreviewOptions): PreviewRefs & {
  readonly discoveredVars: ComputedRef<readonly string[]>
} {
  const activeControllerId = ref<string | null>(null)
  const runtime = shallowRef<ControllerRuntimeState | null>(null)
  const transitionLog = ref<readonly ControllerTransitionLogEntry[]>([])
  const lastTransitionFlash = ref<TransitionFlashState | null>(null)
  const sandboxVars = ref<Record<string, number | boolean>>({})
  const movingGround = ref<MovingGroundConfig>({ enabled: false, speed: 4, angleDeg: 0 })
  const distanceMoved = ref(0)
  const activeLayers = shallowRef<readonly AnimationBlendLayer[]>([])
  const activeController = computed(
    () =>
      opts.controllers.value.find((c) => c.id === activeControllerId.value) ??
      opts.controllers.value[0] ??
      null
  )
  const clipsByName = computed(() => {
    const map = new Map<string, AnimationClip>()
    for (const clip of opts.clips.value) {
      map.set(clip.name, clip)
      map.set(clip.id, clip)
    }
    const bindings = opts.shortNameBindings?.value
    if (bindings) {
      for (const [shortName, clipRef] of Object.entries(bindings)) {
        const target = map.get(clipRef)
        if (target) map.set(shortName, target)
      }
    }
    return map
  })
  const discoveredVars = computed(() =>
    collectControllerAndClipMolangVars(opts.clips.value, opts.controllers.value)
  )
  return {
    activeControllerId,
    activeController,
    clipsByName,
    runtime,
    transitionLog,
    lastTransitionFlash,
    sandboxVars,
    movingGround,
    distanceMoved,
    activeLayers,
    discoveredVars
  }
}

/** 创建动画控制器状态机预览、Molang 沙箱与移动地面推进状态。 */
export function useControllerPreview(opts: ControllerPreviewOptions): UseControllerPreviewReturn {
  const refs = createPreviewRefs(opts)
  const syncSelection = (list: readonly AnimationController[]) =>
    syncActiveControllerSelection({
      list,
      activeId: refs.activeControllerId,
      runtime: refs.runtime,
      transitionLog: refs.transitionLog,
      activeLayers: refs.activeLayers
    })
  watch(opts.controllers, syncSelection, { immediate: true, flush: 'sync' })
  watch(refs.discoveredVars, (vars) => syncDiscoveredSandboxVars(vars, refs.sandboxVars), {
    immediate: true,
    flush: 'sync'
  })
  return {
    activeControllerId: refs.activeControllerId,
    activeController: refs.activeController,
    runtime: refs.runtime,
    transitionLog: refs.transitionLog,
    lastTransitionFlash: refs.lastTransitionFlash,
    sandboxVars: refs.sandboxVars,
    sandboxVarEntries: computed(() =>
      buildSandboxEntries(refs.discoveredVars.value, refs.sandboxVars.value)
    ),
    movingGround: refs.movingGround,
    distanceMoved: refs.distanceMoved,
    activeLayers: refs.activeLayers,
    numericMolangVars: computed(() => toNumericRecord(refs.sandboxVars.value).variables),
    selectController: (id) => {
      refs.activeControllerId.value = id
      syncSelection(opts.controllers.value)
    },
    resetRuntime: () => resetPreviewState(refs),
    setSandboxVar: (name, value) => {
      refs.sandboxVars.value = { ...refs.sandboxVars.value, [name]: value }
    },
    setMovingGround: (patch) => {
      refs.movingGround.value = { ...refs.movingGround.value, ...patch }
    },
    stepTick: (dtSec, playing = true) => executeControllerTick(refs, dtSec, playing)
  }
}
