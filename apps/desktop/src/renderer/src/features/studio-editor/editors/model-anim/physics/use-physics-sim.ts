/** 物理模拟组合式控制器：托管 Rapier3D 刚体烘焙、弧顶逆向瞄准、空间切换与次级弹簧虚影预览。 */
import type { AnimationClip, RigSecondarySpringChain, Vec3 } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { computed, getCurrentScope, onScopeDispose, ref, watch } from 'vue'
import type { PhysicsGhostOverlayInput } from '../viewport'
import { computeBoneObbBounds } from './sim/physics-obb-spec'
import {
  beginPhysicsAimDrag,
  buildPhysicsGhostInput,
  detectSecondarySpringChains,
  executeRigidBodyBake,
  executeSpringBake,
  solveApexHeightFromWorldY
} from './physics-sim-ops'
import {
  applyBoneChangeConfig,
  bindSimWatches,
  boneSpaceKey,
  createSimRuntime,
  hydrateChainPatch,
  replaceClip,
  schedulePhysicsSim,
  syncArcAndBody,
  type DirtyDomains,
  type SimRuntime,
  type UsePhysicsSimOptions
} from './physics-sim-runtime'
import {
  executeSpaceRangeBake,
  executeSpaceSwitch,
  round4,
  withCapturedLaunchTime,
  type PhysicsLaunchMode,
  type PhysicsSimConfig,
  type PhysicsSpaceKind
} from './physics-space-ops'

export {
  detectSecondarySpringChains,
  type PhysicsLaunchMode,
  type PhysicsSimConfig,
  type PhysicsSpaceKind,
  type UsePhysicsSimOptions
}

export interface PhysicsBridgeEntry {
  readonly getOverlayInput: () => PhysicsGhostOverlayInput | undefined
  readonly getGroundY: () => number
  readonly isAimPickMode: () => boolean
  readonly applyPickedTarget: (pos: Vec3, exitPick?: boolean) => void
  readonly applyApexHeightFromWorldY: (y: number) => void
}

const bridgeRegistry = new WeakMap<object, PhysicsBridgeEntry>()
export const registerPhysicsViewportBridge = (k: object, b: PhysicsBridgeEntry): void =>
  void bridgeRegistry.set(k, b)
export const resolvePhysicsViewportBridge = (k?: object): PhysicsBridgeEntry | undefined =>
  k ? bridgeRegistry.get(k) : undefined

/** 创建视口抛物线弧顶/落点拖拽与地面点击瞄准钩子（低优先级，位于 Gizmo/IK/轨迹之后）。 */
export function createPhysicsGhostOverlayHook(
  rt: {
    readonly graph?: { readonly root?: THREE.Object3D | null } | null
    readonly overlayRuntime: {
      readonly physicsGhost: {
        readonly pickHandle: (
          ray: THREE.Ray
        ) => { readonly kind: 'target' | 'apex'; readonly worldPos: Vec3 } | null
      }
    }
    readonly requestRender: () => void
  },
  opts: { readonly submode: { readonly value: string }; readonly extensions?: object },
  _ls?: unknown
) {
  const bridge = () => resolvePhysicsViewportBridge(opts.extensions)
  const [raycaster, scratch] = [new THREE.Raycaster(), new THREE.Vector3()]
  let activeKind: 'target' | 'apex' | 'pick' | null = null
  let dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  return {
    beginDrag(ctx: { readonly ray: THREE.Ray; readonly shiftKey: boolean }): boolean {
      const res = beginPhysicsAimDrag({
        submode: opts.submode.value,
        ray: ctx.ray,
        shiftKey: ctx.shiftKey,
        pickHandle: (r) => rt.overlayRuntime.physicsGhost.pickHandle(r),
        graphRoot: rt.graph?.root,
        raycaster,
        scratch,
        bridge: bridge(),
        requestRender: () => rt.requestRender()
      })
      if (!res) return false
      ;[activeKind, dragPlane] = [res.kind, res.plane]
      return true
    },
    updateDrag(ctx: { readonly ray: THREE.Ray }): boolean {
      const b = bridge()
      if (!activeKind || !b || !ctx.ray.intersectPlane(dragPlane, scratch))
        return Boolean(activeKind)
      if (activeKind === 'apex') b.applyApexHeightFromWorldY(scratch.y)
      else b.applyPickedTarget([scratch.x, scratch.y, scratch.z], false)
      rt.requestRender()
      return true
    },
    commitDrag(_ctx?: unknown): void {
      const cur = activeKind === 'pick' ? bridge()?.getOverlayInput()?.targetPos : null
      if (cur) bridge()?.applyPickedTarget(cur, true)
      ;[activeKind] = [null]
      rt.requestRender()
    },
    cancelDrag: (): void => ((activeKind = null), rt.requestRender())
  }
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
        stanceBasePose: r.opts.stanceBasePose?.value,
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

function countChainRotKeyframes(clip: AnimationClip, chain: RigSecondarySpringChain): number {
  const names = new Set(chain.boneNames.map((n) => n.toLowerCase()))
  let count = 0
  for (const tr of clip.tracks) {
    if (tr.channel === 'rotation' && names.has(tr.boneName.toLowerCase())) {
      count += tr.keyframes.length
    }
  }
  return count
}

async function switchBoneSpace(r: SimRuntime, next?: PhysicsSpaceKind): Promise<void> {
  const [doc, clip, cfg] = [r.opts.doc.value, r.activeClip.value, r.config.value]
  const target = next ?? cfg.targetSpace
  if (!doc || !clip || !cfg.selectedBoneName) return
  if (target === 'parent_override' && !cfg.parentOverrideBone) return
  const { updatedClip, result } = executeSpaceSwitch({
    doc,
    clip,
    cfg,
    target,
    time: r.opts.currentTime.value
  })
  const nextParent = target === 'parent_override' ? cfg.parentOverrideBone : ''
  r.boneSpaces.set(boneSpaceKey(r.opts.tabId?.value, clip.id, cfg.selectedBoneName), {
    space: target,
    parent: nextParent
  })
  r.lastSpaceResult.value = { position: result.position, rotationDeg: result.rotationDeg }
  r.config.value = {
    ...cfg,
    activeSpace: target,
    targetSpace: target,
    activeParentOverrideBone: nextParent
  }
  await replaceClip(r, updatedClip)
}

async function bakeRigidAction(r: SimRuntime): Promise<void> {
  if (r.baking.value) return
  const [doc, clip, cfg] = [r.opts.doc.value, r.activeClip.value, r.config.value]
  const body = syncArcAndBody(r)
  if (!doc || !clip || !body) return
  r.baking.value = true
  try {
    const res = await executeRigidBodyBake({
      port: r.getAdapter(),
      doc,
      clip,
      cfg,
      body,
      fps: r.opts.fps.value,
      stanceBasePose: r.opts.stanceBasePose?.value,
      profile: r.opts.profile.value
    })
    r.ghostSamples.value = res.samples
    r.lastBakeCount.value = res.unbaked.keyframeCount
    await replaceClip(r, res.updatedClip)
  } finally {
    r.baking.value = false
    r.config.value = { ...r.config.value, ghostEnabled: false, aimPickMode: false }
  }
}

async function bakeSpaceAction(r: SimRuntime): Promise<void> {
  const [doc, clip, cfg] = [r.opts.doc.value, r.activeClip.value, r.config.value]
  if (!doc || !clip || !cfg.selectedBoneName) return
  const updatedClip = executeSpaceRangeBake({
    doc,
    clip,
    cfg,
    refTime: r.opts.currentTime.value,
    fps: r.opts.fps.value
  })
  r.boneSpaces.set(boneSpaceKey(r.opts.tabId?.value, clip.id, cfg.selectedBoneName), {
    space: 'local',
    parent: ''
  })
  r.config.value = { ...cfg, activeSpace: 'local', activeParentOverrideBone: '' }
  await replaceClip(r, updatedClip)
}

async function bakeSpringAction(r: SimRuntime): Promise<void> {
  if (r.baking.value) return
  const [doc, clip, ch, cfg] = [
    r.opts.doc.value,
    r.activeClip.value,
    r.activeChain.value,
    r.config.value
  ]
  if (!doc || !clip || !ch) return
  r.baking.value = true
  try {
    const updated = executeSpringBake({ doc, clip, chain: ch, cfg })
    r.lastBakeCount.value = countChainRotKeyframes(updated, ch)
    await replaceClip(r, updated)
  } finally {
    r.baking.value = false
    r.config.value = { ...r.config.value, springGhostEnabled: false }
  }
}

function applyApexWorldY(
  r: SimRuntime,
  apexWorldY: number,
  patch: (p: Partial<PhysicsSimConfig>) => void
): void {
  if (!r.opts.doc.value || !r.config.value.selectedBoneName) return
  const g = r.config.value.gravityY
  if (!Number.isFinite(g) || g >= 0) return
  const solved = solveApexHeightFromWorldY({
    doc: r.opts.doc.value,
    clip: r.activeClip.value,
    cfg: r.config.value,
    timeSec: r.config.value.launchTimeSec,
    apexWorldY,
    stanceBasePose: r.opts.stanceBasePose?.value
  })
  r.arcSolution.value = solved.arc
  patch({ arcHeightOffset: solved.offset })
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
