/** 视口叠层生命周期包装器：统一托管 3D 运动轨迹、洋葱皮及可选移动地面/粒子预览钩子。 */
import type { AnimationClip } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  createIkRigOverlay,
  createMotionTrailOverlay,
  createOnionSkinOverlay,
  createPhysicsGhostOverlay,
  type IkRigOverlayController,
  type MotionTrailOverlayController,
  type OnionSkinOverlayController,
  type PhysicsGhostOverlayController
} from '../../viewport'
import {
  createDraftGhostOverlay,
  type DraftGhostOverlayController
} from '../../viewport/draft-ghost-overlay'
import {
  registerDraftOverlayForDoc,
  stepParticleEffects,
  syncDraftGhostStep,
  syncIkRigStep,
  syncPhysicsGhostStep,
  type MovingGroundOverlayHook,
  type ParticlePreviewOverlayHook,
  type ViewportOverlaySyncInput
} from './viewport-overlay-steps'

export { registerDraftOverlayForDoc }
export type { MovingGroundOverlayHook, ParticlePreviewOverlayHook }

export interface ViewportOverlayHooks {
  readonly movingGround?: MovingGroundOverlayHook | null
  readonly particlePreview?: ParticlePreviewOverlayHook | null
}

export interface ViewportOverlayRuntime {
  readonly motionTrail: MotionTrailOverlayController
  readonly onionSkin: OnionSkinOverlayController
  readonly ikRig: IkRigOverlayController
  readonly physicsGhost: PhysicsGhostOverlayController
  readonly draftGhost: DraftGhostOverlayController
  setMovingGroundHook(hook: MovingGroundOverlayHook | null): void
  setParticlePreviewHook(hook: ParticlePreviewOverlayHook | null): void
  sync(input: ViewportOverlaySyncInput): void
  dispose(): void
}

interface OverlayHooksRef {
  movingGround: MovingGroundOverlayHook | null
  particlePreview: ParticlePreviewOverlayHook | null
}

function resolveActiveClip(
  clips: readonly AnimationClip[],
  clipId: string | null
): AnimationClip | null {
  return clips.find((c) => c.id === clipId) ?? clips[0] ?? null
}

function syncTrailAndOnion(
  ctx: {
    readonly motionTrail: MotionTrailOverlayController
    readonly onionSkin: OnionSkinOverlayController
    readonly draftGhost: DraftGhostOverlayController
  },
  input: ViewportOverlaySyncInput,
  activeClip: AnimationClip | null
): void {
  if (input.attachmentsRevision !== undefined) {
    ctx.onionSkin.setAttachmentsRevision?.(input.attachmentsRevision)
    ctx.draftGhost.setAttachmentsRevision?.(input.attachmentsRevision)
  }
  const active = input.active
  ctx.motionTrail.sync({
    doc: active ? input.doc : null,
    clip: activeClip,
    selectedNodeIds: input.selectedNodeIds,
    poseEpoch: input.poseEpoch,
    clipDataEpoch: input.clipDataEpoch,
    currentTime: input.currentTime,
    config: active ? input.trailConfig : { ...input.trailConfig, enabled: false },
    vars: input.vars,
    profile: input.profile ?? undefined,
    layers: input.layers,
    stanceBasePose: input.stanceBasePose,
    activeHandleKey: input.activeHandleKey,
    forceDirty: input.forceTrailDirty
  })
  ctx.onionSkin.sync({
    graph: active ? input.graph : null,
    doc: active ? input.doc : null,
    clip: activeClip,
    currentTime: input.currentTime,
    poseEpoch: input.poseEpoch,
    attachmentsRevision: input.attachmentsRevision,
    config: active ? input.onionConfig : { ...input.onionConfig, enabled: false },
    vars: input.vars,
    profile: input.profile ?? undefined,
    layers: input.layers,
    stanceBasePose: input.stanceBasePose
  })
}

function syncOverlayRuntime(
  ctx: {
    readonly motionTrail: MotionTrailOverlayController
    readonly onionSkin: OnionSkinOverlayController
    readonly ikRig: IkRigOverlayController
    readonly physicsGhost: PhysicsGhostOverlayController
    readonly draftGhost: DraftGhostOverlayController
    readonly hooks: OverlayHooksRef
    readonly scratchVec3: THREE.Vector3
  },
  input: ViewportOverlaySyncInput
): void {
  const activeClip = input.active ? resolveActiveClip(input.clips, input.clipId) : null
  syncTrailAndOnion(ctx, input, activeClip)
  syncIkRigStep(ctx.ikRig, input)
  syncPhysicsGhostStep(ctx.physicsGhost, input, activeClip)
  syncDraftGhostStep(ctx.draftGhost, input, activeClip)
  if (ctx.hooks.movingGround && input.movingGround) {
    ctx.hooks.movingGround.sync({
      enabled: input.active && input.movingGround.enabled,
      speed: input.movingGround.speed,
      angleDeg: input.movingGround.angleDeg,
      dt: input.dt,
      playing: input.playing
    })
  }
  stepParticleEffects(
    ctx.hooks.particlePreview,
    { input, scratchVec3: ctx.scratchVec3 },
    activeClip
  )
}

/** 创建独立视口叠层运行时，避免主场景运行时膨胀并在静态旋转时保持零重算。 */
export function createViewportOverlayRuntime(
  scene: THREE.Scene,
  initialHooks: ViewportOverlayHooks = {}
): ViewportOverlayRuntime {
  const motionTrail = createMotionTrailOverlay()
  const onionSkin = createOnionSkinOverlay()
  const ikRig = createIkRigOverlay()
  const physicsGhost = createPhysicsGhostOverlay()
  const draftGhost = createDraftGhostOverlay()
  const overlays = [motionTrail, onionSkin, ikRig, physicsGhost, draftGhost] as const
  const scratchVec3 = new THREE.Vector3()
  overlays.forEach((o) => scene.add(o.root))
  const hooks: OverlayHooksRef = {
    movingGround: initialHooks.movingGround ?? null,
    particlePreview: initialHooks.particlePreview ?? null
  }
  if (hooks.movingGround) scene.add(hooks.movingGround.root)

  return {
    motionTrail,
    onionSkin,
    ikRig,
    physicsGhost,
    draftGhost,
    setMovingGroundHook(hook: MovingGroundOverlayHook | null): void {
      if (hooks.movingGround && hooks.movingGround !== hook) {
        scene.remove(hooks.movingGround.root)
        hooks.movingGround.dispose()
      }
      hooks.movingGround = hook
      if (hooks.movingGround && hooks.movingGround.root.parent !== scene)
        scene.add(hooks.movingGround.root)
    },
    setParticlePreviewHook(hook: ParticlePreviewOverlayHook | null): void {
      if (hooks.particlePreview && hooks.particlePreview !== hook) hooks.particlePreview.dispose()
      hooks.particlePreview = hook
    },
    sync: (input: ViewportOverlaySyncInput) =>
      syncOverlayRuntime(
        { motionTrail, onionSkin, ikRig, physicsGhost, draftGhost, hooks, scratchVec3 },
        input
      ),
    dispose(): void {
      overlays.forEach((o) => {
        scene.remove(o.root)
        o.dispose()
      })
      if (hooks.movingGround) {
        scene.remove(hooks.movingGround.root)
        hooks.movingGround.dispose()
        hooks.movingGround = null
      }
      if (hooks.particlePreview) {
        hooks.particlePreview.dispose()
        hooks.particlePreview = null
      }
    }
  }
}
