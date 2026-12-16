/** 物理模拟运行时状态管理：刚体与弹簧分域调度、骨骼切换联动、按标签页隔离配置与烘焙锁。 */
import type {
  AnimationClip,
  ModelFormatProfile,
  ParabolicArcSolution,
  PhysicsStepSample,
  PhysicsWorldPort,
  RigPhysicsMeta,
  RigSecondarySpringChain,
  SceneDocument,
  SecondarySpringFrameSample,
  StanceBasePoseConfig,
  Vec3
} from '@workbench/mc-model-anim-engine'
import { simulateSecondarySpringChain } from '@workbench/mc-model-anim-engine'
import { computed, onScopeDispose, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { computeBoneObbBounds } from './sim/physics-obb-spec'
import {
  buildBodyAndArc,
  buildWorldCfg,
  chainWithCfg,
  detectSecondarySpringChains,
  resolveTargetBoneName
} from './physics-sim-ops'
import {
  DEFAULT_PHYSICS_SIM_CFG,
  type PhysicsSimConfig,
  type PhysicsSpaceKind
} from './physics-space-ops'
import { createRapierWorldAdapter } from './sim/rapier-world-adapter'

export interface UsePhysicsSimOptions {
  readonly tabId?: ComputedRef<string> | Ref<string>
  readonly doc: Ref<SceneDocument | null>
  readonly profile: Ref<ModelFormatProfile | null | undefined>
  readonly clips: Ref<readonly AnimationClip[]>
  readonly clipId: ComputedRef<string | null>
  readonly currentTime: ComputedRef<number>
  readonly fps: ComputedRef<number>
  readonly selectedNodeIds: ComputedRef<readonly string[]>
  readonly rigMeta: Ref<RigPhysicsMeta | null>
  readonly stanceBasePose?: ComputedRef<StanceBasePoseConfig | undefined>
  readonly commitClips: (next: readonly AnimationClip[]) => Promise<void>
  readonly portFactory?: () => PhysicsWorldPort
}

export interface DirtyDomains {
  readonly rigid?: boolean
  readonly spring?: boolean
}

export const boneSpaceKey = (
  tabId: string | undefined,
  clipId: string | undefined,
  boneName: string
): string => `${tabId ?? ''}::${clipId ?? ''}::${boneName.toLowerCase()}`

export function createSimRuntime(opts: UsePhysicsSimOptions) {
  const config = ref<PhysicsSimConfig>({ ...DEFAULT_PHYSICS_SIM_CFG })
  let adapter: PhysicsWorldPort | null = null
  const springChains = computed(() =>
    detectSecondarySpringChains(opts.doc.value, opts.rigMeta.value, config.value.selectedBoneName)
  )
  const state = {
    config,
    ghostSamples: shallowRef<readonly PhysicsStepSample[]>([]),
    arcSolution: shallowRef<ParabolicArcSolution | null>(null),
    secondaryFrames: shallowRef<readonly SecondarySpringFrameSample[]>([]),
    simulating: ref(false),
    baking: ref(false),
    lastBakeCount: ref<number | null>(null),
    lastSpaceResult: shallowRef<{ readonly position: Vec3; readonly rotationDeg: Vec3 } | null>(
      null
    ),
    drawerOpen: ref(false),
    drawerFloating: ref(false),
    springChains,
    activeChain: computed(
      () =>
        springChains.value.find((c) => c.id === config.value.selectedChainId) ??
        springChains.value[0] ??
        null
    )
  }
  return {
    opts,
    ...state,
    state,
    activeClip: computed(
      () => opts.clips.value.find((c) => c.id === opts.clipId.value) ?? opts.clips.value[0] ?? null
    ),
    getAdapter: () => (adapter ??= (opts.portFactory ?? createRapierWorldAdapter)()),
    boneSpaces: new Map<string, { readonly space: PhysicsSpaceKind; readonly parent: string }>(),
    tabStates: new Map<
      string,
      { readonly config: PhysicsSimConfig; readonly drawerOpen: boolean }
    >(),
    simSeq: 0,
    internalCommit: false,
    debounceTimer: null as ReturnType<typeof setTimeout> | null
  }
}

export type SimRuntime = ReturnType<typeof createSimRuntime>

export async function replaceClip(r: SimRuntime, next: AnimationClip): Promise<void> {
  r.internalCommit = true
  try {
    await r.opts.commitClips(r.opts.clips.value.map((c) => (c.id === next.id ? next : c)))
  } finally {
    r.internalCommit = false
  }
}

export function syncArcAndBody(r: SimRuntime) {
  const res = buildBodyAndArc({
    doc: r.opts.doc.value,
    clip: r.activeClip.value,
    cfg: r.config.value,
    timeSec: r.config.value.launchTimeSec,
    stanceBasePose: r.opts.stanceBasePose?.value,
    rigMeta: r.opts.rigMeta.value
  })
  r.arcSolution.value = res.arc
  return res.body
}

async function runRigidSimulation(r: SimRuntime): Promise<void> {
  const cfg = r.config.value
  const body = syncArcAndBody(r)
  if (!cfg.ghostEnabled || !body) {
    r.ghostSamples.value = []
    r.simulating.value = false
    return
  }
  const seq = ++r.simSeq
  r.simulating.value = true
  try {
    const samples = await r.getAdapter().simulateObbBody({
      world: buildWorldCfg(cfg),
      body,
      maxDurationSec: cfg.maxDurationSec,
      dt: 1 / 60
    })
    if (seq === r.simSeq) r.ghostSamples.value = samples
  } catch {
    if (seq === r.simSeq) r.ghostSamples.value = []
  } finally {
    if (seq === r.simSeq) r.simulating.value = false
  }
}

function updateSecondaryFrames(r: SimRuntime): void {
  const [doc, clip, ch, cfg] = [
    r.opts.doc.value,
    r.activeClip.value,
    r.activeChain.value,
    r.config.value
  ]
  r.secondaryFrames.value =
    cfg.springGhostEnabled && doc && clip && ch
      ? simulateSecondarySpringChain({
          doc,
          clip,
          chain: chainWithCfg(ch, cfg),
          fps: 60,
          gravityPxS2: cfg.gravityY
        }).frames
      : []
}

function cancelRigidSim(r: SimRuntime): void {
  if (r.debounceTimer !== null) {
    clearTimeout(r.debounceTimer)
    r.debounceTimer = null
  }
  r.simSeq += 1
  r.simulating.value = false
  r.ghostSamples.value = []
}

export function schedulePhysicsSim(
  r: SimRuntime,
  domains: DirtyDomains = { rigid: true, spring: true }
): void {
  if (domains.spring) updateSecondaryFrames(r)
  if (!domains.rigid) return
  if (r.debounceTimer !== null) {
    clearTimeout(r.debounceTimer)
    r.debounceTimer = null
  }
  syncArcAndBody(r)
  if (!r.config.value.ghostEnabled) {
    cancelRigidSim(r)
    return
  }
  r.debounceTimer = setTimeout(() => {
    r.debounceTimer = null
    void runRigidSimulation(r).catch(() => {})
  }, 60)
}

export function applyBoneChangeConfig(
  r: SimRuntime,
  doc: SceneDocument,
  boneName: string
): Partial<PhysicsSimConfig> {
  const bounds = computeBoneObbBounds(doc, boneName)
  const tracked = r.boneSpaces.get(
    boneSpaceKey(r.opts.tabId?.value, r.activeClip.value?.id, boneName)
  ) ?? {
    space: 'local' as const,
    parent: ''
  }
  return {
    selectedBoneName: boneName,
    customCollider: false,
    halfExtents: bounds.halfExtents,
    centerOffset: bounds.centerOffset,
    activeSpace: tracked.space,
    targetSpace: tracked.space,
    activeParentOverrideBone: tracked.parent
  }
}

export function hydrateChainPatch(
  chains: readonly RigSecondarySpringChain[],
  patch: Partial<PhysicsSimConfig>
): Partial<PhysicsSimConfig> {
  if (patch.selectedChainId === undefined) return patch
  const ch = chains.find((c) => c.id === patch.selectedChainId)
  if (!ch) return patch
  return {
    stiffness: ch.stiffness,
    damping: ch.damping,
    gravityScale: ch.gravityScale,
    maxAngleDeg: ch.maxAngleDeg,
    windVec: ch.windVec,
    ...patch
  }
}

function syncExternalClipSpaces(r: SimRuntime, nextId?: string, prevId?: string): void {
  if (nextId && nextId === prevId) {
    const prefix = `${r.opts.tabId?.value ?? ''}::${nextId}::`
    for (const k of [...r.boneSpaces.keys()]) {
      if (k.startsWith(prefix)) r.boneSpaces.delete(k)
    }
    r.lastSpaceResult.value = null
  }
  const cfg = r.config.value
  const tracked = r.boneSpaces.get(
    boneSpaceKey(r.opts.tabId?.value, nextId, cfg.selectedBoneName)
  ) ?? {
    space: 'local' as const,
    parent: ''
  }
  if (
    cfg.activeSpace !== tracked.space ||
    cfg.targetSpace !== tracked.space ||
    cfg.activeParentOverrideBone !== tracked.parent
  ) {
    r.config.value = {
      ...cfg,
      activeSpace: tracked.space,
      targetSpace: tracked.space,
      activeParentOverrideBone: tracked.parent
    }
  }
}

function switchTabPhysicsState(r: SimRuntime, nextTabId: string, prevTabId: string): void {
  r.tabStates.set(prevTabId, { config: r.config.value, drawerOpen: r.drawerOpen.value })
  cancelRigidSim(r)
  r.secondaryFrames.value = []
  r.lastSpaceResult.value = null
  const saved = r.tabStates.get(nextTabId)
  if (saved) {
    r.config.value = saved.config
    r.drawerOpen.value = saved.drawerOpen
  } else {
    const doc = r.opts.doc.value
    const boneName = doc ? resolveTargetBoneName(doc, r.opts.selectedNodeIds.value, '') : ''
    r.config.value = boneName
      ? { ...DEFAULT_PHYSICS_SIM_CFG, ...applyBoneChangeConfig(r, doc as SceneDocument, boneName) }
      : { ...DEFAULT_PHYSICS_SIM_CFG }
    r.drawerOpen.value = false
  }
  if (r.config.value.ghostEnabled || r.config.value.springGhostEnabled) {
    schedulePhysicsSim(r, {
      rigid: r.config.value.ghostEnabled,
      spring: r.config.value.springGhostEnabled
    })
  }
}

export function bindSimWatches(r: SimRuntime): void {
  watch(
    () => r.opts.tabId?.value,
    (nextId, prevId) => {
      if (nextId !== undefined && prevId !== undefined && nextId !== prevId) {
        switchTabPhysicsState(r, nextId, prevId)
      }
    }
  )
  watch(
    () => [r.opts.doc.value, r.opts.selectedNodeIds.value] as const,
    ([doc, selIds]) => {
      if (!doc) return
      const boneName = resolveTargetBoneName(doc, selIds, r.config.value.selectedBoneName)
      if (boneName === r.config.value.selectedBoneName) return
      r.config.value = { ...r.config.value, ...applyBoneChangeConfig(r, doc, boneName) }
      schedulePhysicsSim(r, { rigid: true, spring: r.config.value.springGhostEnabled })
    },
    { immediate: true }
  )
  watch(
    () => r.activeClip.value,
    (nextClip, prevClip) => {
      if (!r.internalCommit) syncExternalClipSpaces(r, nextClip?.id, prevClip?.id)
      const cfg = r.config.value
      if (cfg.ghostEnabled || cfg.springGhostEnabled) {
        schedulePhysicsSim(r, { rigid: cfg.ghostEnabled, spring: cfg.springGhostEnabled })
      }
    }
  )
  onScopeDispose(() => cancelRigidSim(r))
}
