/** 视口叠加层步进辅助：拆分 IK、物理虚影、草稿幽灵与粒子爆发的按帧同步逻辑。 */
import type {
  AnimationBlendLayer,
  AnimationClip,
  ModelFormatProfile,
  RigPhysicsMeta,
  SceneDocument,
  StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import type { AssembledSceneGraph } from '../../rendering'
import type {
  IkRigOverlayConfig,
  IkRigOverlayController,
  MotionTrailOverlayConfig,
  OnionSkinOverlayConfig,
  PhysicsGhostOverlayController,
  PhysicsGhostOverlayInput
} from '../../viewport'
import type {
  DraftGhostOverlayController,
  DraftGhostOverlayInput
} from '../../viewport/draft-ghost-overlay'

export interface MovingGroundOverlayHook {
  readonly root: THREE.Object3D
  sync(opts: {
    readonly enabled: boolean
    readonly speed: number
    readonly angleDeg: number
    readonly dt: number
    readonly playing: boolean
  }): void
  dispose(): void
}

export interface ParticlePreviewOverlayHook {
  triggerBurst?(opts: {
    readonly effectName: string
    readonly position?: readonly [number, number, number]
  }): void
  step(dt: number): void
  dispose(): void
}

export interface ViewportOverlaySyncInput {
  readonly active: boolean
  readonly doc: SceneDocument | null
  readonly profile: ModelFormatProfile | null
  readonly graph: AssembledSceneGraph | null
  readonly clips: readonly AnimationClip[]
  readonly clipId: string | null
  readonly currentTime: number
  readonly prevTime?: number
  readonly poseEpoch: number
  readonly clipDataEpoch?: number
  readonly attachmentsRevision?: number
  readonly vars: Readonly<Record<string, number>>
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly selectedNodeIds: readonly string[]
  readonly playing: boolean
  readonly dt: number
  readonly trailConfig: MotionTrailOverlayConfig
  readonly onionConfig: OnionSkinOverlayConfig
  readonly movingGround?: {
    readonly enabled: boolean
    readonly speed: number
    readonly angleDeg: number
  }
  readonly activeHandleKey?: string | null
  readonly forceTrailDirty?: boolean
  readonly displayModeActive?: boolean
  readonly hideHelpers?: boolean
  readonly rigMeta?: RigPhysicsMeta | null
  readonly ikConfig?: IkRigOverlayConfig
  readonly ikActiveHandleKey?: string | null
  readonly ikPinnedChainIds?: ReadonlySet<string>
  readonly ikClampedBones?: ReadonlySet<string>
  readonly physicsGhost?: PhysicsGhostOverlayInput
  readonly draftGhost?: DraftGhostOverlayInput
}

interface DraftGhostOverlayProviderState {
  readonly enabled: boolean
  readonly draftClips: readonly AnimationClip[]
  readonly stanceBasePose?: StanceBasePoseConfig
}

const draftOverlayDocRegistry = new WeakMap<SceneDocument, () => DraftGhostOverlayProviderState>()

export function registerDraftOverlayForDoc(
  doc: SceneDocument,
  getter: () => DraftGhostOverlayProviderState
): void {
  draftOverlayDocRegistry.set(doc, getter)
}

const DEFAULT_IK_CONFIG: IkRigOverlayConfig = {
  ikEnabled: false,
  showPoleVectors: true,
  showJointLimits: true
}

function isCrossedTime(fxTime: number, prevTime: number, curTime: number): boolean {
  return curTime >= prevTime
    ? fxTime > prevTime && fxTime <= curTime
    : fxTime > prevTime || fxTime <= curTime
}

function triggerCrossedParticleTrack(
  hook: ParticlePreviewOverlayHook,
  track: AnimationClip['effects'][number],
  ctx: {
    readonly prevTime: number
    readonly currentTime: number
    readonly graph: AssembledSceneGraph | null
    readonly scratchVec3: THREE.Vector3
  }
): void {
  if (track.channel !== 'particle') return
  for (const fx of track.keyframes) {
    if (!isCrossedTime(fx.time, ctx.prevTime, ctx.currentTime)) continue
    const locObj = fx.locator && ctx.graph ? ctx.graph.root.getObjectByName(fx.locator) : null
    let pos: readonly [number, number, number] | undefined
    if (locObj) {
      locObj.updateWorldMatrix(true, false)
      locObj.getWorldPosition(ctx.scratchVec3)
      pos = [ctx.scratchVec3.x, ctx.scratchVec3.y, ctx.scratchVec3.z]
    }
    hook.triggerBurst?.({ effectName: fx.effect, position: pos })
  }
}

export function stepParticleEffects(
  hook: ParticlePreviewOverlayHook | null,
  ctx: { readonly input: ViewportOverlaySyncInput; readonly scratchVec3: THREE.Vector3 },
  clip: AnimationClip | null
): void {
  if (!hook) return
  const { input, scratchVec3 } = ctx
  const prevTime = input.prevTime
  if (input.playing && clip && prevTime !== undefined && input.currentTime !== prevTime) {
    for (const track of clip.effects) {
      triggerCrossedParticleTrack(hook, track, {
        prevTime,
        currentTime: input.currentTime,
        graph: input.graph,
        scratchVec3
      })
    }
  }
  if (input.dt > 0) hook.step(input.dt)
}

export function syncIkRigStep(
  ikRig: IkRigOverlayController,
  input: ViewportOverlaySyncInput
): void {
  ikRig.sync({
    active: input.active,
    displayModeActive: Boolean(input.displayModeActive),
    hideHelpers: Boolean(input.hideHelpers),
    doc: input.active ? input.doc : null,
    rigMeta: input.active ? (input.rigMeta ?? null) : null,
    graph: input.active ? input.graph : null,
    poseEpoch: input.poseEpoch,
    config: input.ikConfig ?? DEFAULT_IK_CONFIG,
    activeHandleKey: input.ikActiveHandleKey,
    pinnedChainIds: input.ikPinnedChainIds,
    clampedBones: input.ikClampedBones
  })
}

export function syncPhysicsGhostStep(
  physicsGhost: PhysicsGhostOverlayController,
  input: ViewportOverlaySyncInput,
  activeClip: AnimationClip | null
): void {
  const pg = input.physicsGhost
  if (!pg) {
    const emptyPayload: PhysicsGhostOverlayInput & { readonly currentTime?: number } = {
      enabled: false,
      graph: null,
      doc: null,
      clip: null,
      poseEpoch: input.poseEpoch,
      currentTime: input.currentTime,
      boneName: '',
      ghostSamples: [],
      arcSolution: null,
      targetPos: null,
      aimPickMode: false
    }
    physicsGhost.sync(emptyPayload)
    return
  }
  const pgTime =
    'currentTime' in pg && typeof pg.currentTime === 'number' ? pg.currentTime : input.currentTime
  const payload: PhysicsGhostOverlayInput & { readonly currentTime?: number } = {
    ...pg,
    enabled: input.active && pg.enabled,
    secondaryGhostEnabled: input.active && Boolean(pg.secondaryGhostEnabled),
    graph: input.active ? input.graph : null,
    doc: input.active ? input.doc : null,
    clip: activeClip,
    profile: input.profile,
    poseEpoch: input.poseEpoch,
    currentTime: pgTime
  }
  physicsGhost.sync(payload)
}

function resolveMatchingDraftClip(
  draftClips: readonly AnimationClip[],
  activeClip: AnimationClip | null
): AnimationClip | null {
  if (draftClips.length === 0) return null
  if (!activeClip) return draftClips[0] ?? null
  return (
    draftClips.find((c) => c.id === activeClip.id || c.name === activeClip.name) ??
    draftClips[0] ??
    null
  )
}

function syncActiveDraftGhost(
  draftGhost: DraftGhostOverlayController,
  input: ViewportOverlaySyncInput,
  activeClip: AnimationClip | null
): void {
  const dg = input.draftGhost
  if (dg) {
    draftGhost.sync({
      ...dg,
      clipDataEpoch: dg.clipDataEpoch ?? input.clipDataEpoch,
      attachmentsRevision: dg.attachmentsRevision ?? input.attachmentsRevision
    })
    return
  }
  const provider = input.doc ? draftOverlayDocRegistry.get(input.doc)?.() : undefined
  const matched = provider ? resolveMatchingDraftClip(provider.draftClips, activeClip) : null
  draftGhost.sync({
    enabled: Boolean(provider?.enabled && matched),
    graph: input.graph,
    doc: input.doc,
    draftClip: matched,
    currentTime: input.currentTime,
    poseEpoch: input.poseEpoch,
    clipDataEpoch: input.clipDataEpoch,
    attachmentsRevision: input.attachmentsRevision,
    vars: input.vars,
    profile: input.profile ?? undefined,
    stanceBasePose: provider?.stanceBasePose ?? input.stanceBasePose
  })
}

export function syncDraftGhostStep(
  draftGhost: DraftGhostOverlayController,
  input: ViewportOverlaySyncInput,
  activeClip: AnimationClip | null
): void {
  if (!input.active) {
    draftGhost.sync({
      enabled: false,
      graph: null,
      doc: null,
      draftClip: null,
      currentTime: input.currentTime,
      poseEpoch: input.poseEpoch,
      clipDataEpoch: input.clipDataEpoch,
      attachmentsRevision: input.attachmentsRevision
    })
    return
  }
  syncActiveDraftGhost(draftGhost, input, activeClip)
}
