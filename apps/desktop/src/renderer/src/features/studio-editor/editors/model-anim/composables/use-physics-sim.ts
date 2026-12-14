/** 物理模拟组合式控制器：托管 Rapier3D 刚体烘焙、弧顶逆向瞄准、空间切换与次级弹簧虚影预览。 */
import { type Vec3 } from '@workbench/mc-model-anim-engine'
import { computed, getCurrentScope, onScopeDispose, ref, watch } from 'vue'
import { computeBoneObbBounds } from '../physics/physics-bake-ops'
import {
  buildPhysicsGhostInput,
  createPhysicsGhostOverlayHook,
  detectSecondarySpringChains,
  registerPhysicsViewportBridge,
  resolvePhysicsViewportBridge
} from './physics-sim-ops'
import {
  applyApexWorldY,
  applyBoneChangeConfig,
  bakeRigidAction,
  bakeSpaceAction,
  bakeSpringAction,
  bindSimWatches,
  createSimRuntime,
  hydrateChainPatch,
  schedulePhysicsSim,
  switchBoneSpace,
  type DirtyDomains,
  type SimRuntime,
  type UsePhysicsSimOptions
} from './physics-sim-runtime'
import {
  round4,
  withCapturedLaunchTime,
  type PhysicsLaunchMode,
  type PhysicsSimConfig,
  type PhysicsSpaceKind
} from './physics-space-ops'

export {
  createPhysicsGhostOverlayHook,
  detectSecondarySpringChains,
  registerPhysicsViewportBridge,
  resolvePhysicsViewportBridge,
  type PhysicsLaunchMode,
  type PhysicsSimConfig,
  type PhysicsSpaceKind,
  type UsePhysicsSimOptions
}

export function createPhysicsViewportBridge() {
  const revision = ref(0)
  let bound: PhysicsSimApi | null = null
  let stopWatch: (() => void) | null = null
  const dispose = () => {
    stopWatch?.()
    stopWatch = null
    bound = null
  }
  return {
    revision,
    dispose,
    getOverlayInput: () => bound?.overlayInput.value,
    getGroundY: () => bound?.config.value.groundY ?? 0,
    isAimPickMode: () => Boolean(bound?.config.value.aimPickMode),
    applyPickedTarget: (pos: Vec3, exitPick?: boolean) => bound?.setAimTargetPos(pos, exitPick),
    applyApexHeightFromWorldY: (y: number) => bound?.setArcHeightFromWorldY(y),
    bind: (api: PhysicsSimApi) => {
      stopWatch?.()
      bound = api
      stopWatch = watch(api.overlayInput, () => (revision.value += 1))
      if (getCurrentScope()) onScopeDispose(dispose)
      return stopWatch
    }
  }
}
export type PhysicsViewportBridge = ReturnType<typeof createPhysicsViewportBridge>

const RIGID_CFG_KEYS = new Set<keyof PhysicsSimConfig>([
  'selectedBoneName',
  'launchTimeSec',
  'ghostEnabled',
  'aimPickMode',
  'launchMode',
  'targetPos',
  'arcHeightOffset',
  'manualLinearVel',
  'initialAngularVel',
  'gravityY',
  'groundY',
  'halfExtents',
  'centerOffset',
  'customCollider',
  'restitution',
  'friction',
  'linearDamping',
  'angularDamping',
  'maxDurationSec'
])
const SPRING_CFG_KEYS = new Set<keyof PhysicsSimConfig>([
  'springGhostEnabled',
  'selectedChainId',
  'stiffness',
  'damping',
  'gravityScale',
  'windVec',
  'maxAngleDeg',
  'springToleranceDeg',
  'gravityY'
])

function classifyDirtyDomains(patch: Partial<PhysicsSimConfig>): DirtyDomains {
  let rigid = false
  let spring = false
  for (const k of Object.keys(patch) as (keyof PhysicsSimConfig)[]) {
    if (RIGID_CFG_KEYS.has(k)) rigid = true
    if (SPRING_CFG_KEYS.has(k)) spring = true
  }
  return { rigid, spring }
}

function buildDrawerAndOverlay(r: SimRuntime) {
  return {
    overlayInput: computed(() =>
      buildPhysicsGhostInput({
        cfg: r.config.value,
        doc: r.opts.doc.value,
        clip: r.activeClip.value,
        profile: r.opts.profile.value,
        ghostSamples: r.ghostSamples.value,
        arcSolution: r.arcSolution.value,
        activeChain: r.activeChain.value,
        secondaryFrames: r.secondaryFrames.value
      })
    ),
    drawerProps: computed(() => ({
      doc: r.opts.doc.value,
      config: r.config.value,
      arcSolution: r.arcSolution.value,
      chains: r.springChains.value,
      activeChain: r.activeChain.value,
      hasActiveClip: r.opts.clips.value.length > 0,
      simulating: r.simulating.value,
      baking: r.baking.value,
      lastBakeCount: r.lastBakeCount.value,
      lastSpaceResult: r.lastSpaceResult.value
    }))
  }
}

function applyPatchConfig(r: SimRuntime, patch: Partial<PhysicsSimConfig>): void {
  const prev = r.config.value
  const doc = r.opts.doc.value
  let nextPatch = hydrateChainPatch(r.springChains.value, patch)
  if (doc && nextPatch.selectedBoneName && nextPatch.selectedBoneName !== prev.selectedBoneName) {
    nextPatch = {
      ...nextPatch,
      ...applyBoneChangeConfig(r, doc, nextPatch.selectedBoneName)
    }
  }
  r.config.value = withCapturedLaunchTime(prev, nextPatch, r.opts.currentTime.value)
  schedulePhysicsSim(r, classifyDirtyDomains(nextPatch))
}

function buildSimApi(r: SimRuntime) {
  const patchConfig = (patch: Partial<PhysicsSimConfig>) => applyPatchConfig(r, patch)
  const resetObbFromBone = () => {
    if (!r.opts.doc.value || !r.config.value.selectedBoneName) return
    const b = computeBoneObbBounds(r.opts.doc.value, r.config.value.selectedBoneName)
    patchConfig({ customCollider: false, halfExtents: b.halfExtents, centerOffset: b.centerOffset })
  }
  const actions = {
    patchConfig,
    setLaunchTimeToCurrent: () => patchConfig({ launchTimeSec: round4(r.opts.currentTime.value) }),
    switchSpace: (s?: PhysicsSpaceKind) => switchBoneSpace(r, s),
    bakeSpaceRange: () => bakeSpaceAction(r),
    bakeRigidBody: () => bakeRigidAction(r),
    bakeSecondarySpring: () => bakeSpringAction(r),
    resetObbFromBone
  }
  return {
    ...r.state,
    ...buildDrawerAndOverlay(r),
    drawerEvents: {
      close: () => (r.drawerOpen.value = false),
      toggleFloat: () => (r.drawerFloating.value = !r.drawerFloating.value),
      'update:config': patchConfig,
      setLaunchTimeToCurrent: actions.setLaunchTimeToCurrent,
      switchSpace: (s: PhysicsSpaceKind) => void actions.switchSpace(s),
      bakeSpaceRange: () => void actions.bakeSpaceRange(),
      resetObb: resetObbFromBone,
      bakeRigidBody: () => void actions.bakeRigidBody(),
      bakeSpring: () => void actions.bakeSecondarySpring()
    },
    ...actions,
    setAimTargetPos: (pos: Vec3, exitPick = false) =>
      patchConfig({
        launchMode: 'target_aim',
        ghostEnabled: true,
        targetPos: [round4(pos[0]), round4(pos[1]), round4(pos[2])],
        ...(exitPick ? { aimPickMode: false } : {})
      }),
    setArcHeightFromWorldY: (y: number) => applyApexWorldY(r, y, patchConfig)
  }
}

/** 创建物理模拟、抛物线逆向瞄准、空间切换与次级弹簧控制器。 */
export function usePhysicsSim(opts: UsePhysicsSimOptions) {
  const r = createSimRuntime(opts)
  bindSimWatches(r)
  return buildSimApi(r)
}
export type PhysicsSimApi = ReturnType<typeof usePhysicsSim>
