/** 3D 视口 IK 手柄、骨盆平移与极向量拖拽钩子：支持双骨解析 IK、单骨 Aim-IK 与 FBIK。 */
import type {
  AnimationBlendLayer,
  AnimationClip,
  EulerOrder,
  FkBoneTransform,
  ModelFormatProfile,
  RigIkChain,
  RigPhysicsMeta,
  SceneDocument,
  StanceBasePoseConfig,
  Vec3,
  Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { IkRigHandleHit, IkRigOverlayController } from '../viewport'
import { evaluateComposedAnimPoses, type EvaluatedBonePose } from './animation-pose-eval'
import {
  buildBaseFkState,
  findFkByBoneName,
  isArmIkChain,
  solveTwoOrAimIkUpdate
} from './ik-drag-helpers'
import {
  DIRECT_POSE_KINDS,
  normalizeIkPoleDirection,
  resolveIkDragAnchors,
  resolveIkDragTarget
} from './ik-fbik-drag-commit'
import {
  prepareFbikSession,
  snapshotGroundedLegTargets,
  solveFbikUpdate,
  type FbikSessionState,
  type GroundedLegTargets
} from './ik-fbik-drag'
import { resolveChainPoleRefWorldQuat } from './ik-pole-space'
import type { OverlayDragHook } from './pointer-overlay-hook'
import {
  resolveExportBlendLayers,
  type ViewportLocalState,
  type ViewportOpts
} from './viewport-exporters'
import type { ViewportRuntimeContext } from './viewport-scene-runtime'

type OverlayDragContext = Parameters<OverlayDragHook['beginDrag']>[0]

export interface IkDragHookHost {
  readonly getOverlay: () => IkRigOverlayController | null
  readonly getDoc: () => SceneDocument | null
  readonly getRigMeta: () => RigPhysicsMeta | null
  readonly getProfile?: () => ModelFormatProfile | undefined
  readonly getClips: () => readonly AnimationClip[]
  readonly getClipId: () => string | null
  readonly getCurrentTime: () => number
  readonly getVars: () => Readonly<Record<string, number>>
  readonly getLayers?: () => readonly AnimationBlendLayer[] | undefined
  readonly getStanceBasePose?: () => StanceBasePoseConfig | undefined
  readonly getIkEnabled: () => boolean
  readonly getFbikMode?: () => boolean
  readonly getTorsoFollow?: () => boolean
  readonly getTorsoFollowStiffness?: () => number
  readonly getHeadLookAt?: () => boolean
  readonly getPinnedChainIds?: () => ReadonlySet<string>
  readonly onActiveHandleChange?: (key: string | null) => void
  readonly onClampedBonesChange?: (bones: ReadonlySet<string>) => void
  readonly onPreviewPoleVector?: (chainId: string, poleVector: Vec3) => void
  readonly onCommitPoleVector?: (chainId: string, poleVector: Vec3) => void
  readonly onPreviewClips: (clips: readonly AnimationClip[] | null) => void
  readonly onCommitClips: (clips: readonly AnimationClip[]) => void
  readonly onRequestRender?: () => void
}

interface ActiveIkDrag {
  readonly hit: IkRigHandleHit
  readonly plane: THREE.Plane
  readonly offset: THREE.Vector3
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly chain: RigIkChain | null
  readonly pelvisBoneName: string | null
  readonly initialPelvisPos: Vec3 | null
  readonly initialLegTargets: GroundedLegTargets | null
  readonly stanceBasePose: StanceBasePoseConfig | undefined
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly baseClips: readonly AnimationClip[]
  readonly baseClip: AnimationClip
  readonly timeSec: number
  readonly order: EulerOrder
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly initialEndPos: Vec3
  readonly midWorldPos: Vec3
  readonly basePoleVector: Vec3
  readonly poleRefWorldQuat?: Vec4
  readonly pinnedChainIds: ReadonlySet<string>
  readonly torsoFollow: boolean
  readonly torsoFollowStiffness: number
  readonly headLookAt: boolean
  readonly fbik: FbikSessionState | null
  readonly lastDragEulers: Map<string, Vec3>
  prevBendDir?: Vec3
  latestClips: readonly AnimationClip[]
  latestPoleVector: Vec3
  changed: boolean
  poleChanged: boolean
}

function buildDragPlane(
  ray: THREE.Ray,
  worldPos: Vec3,
  ptScratch: THREE.Vector3
): { readonly plane: THREE.Plane; readonly offset: THREE.Vector3 } {
  const hitPos = new THREE.Vector3(...worldPos)
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
    ray.direction.clone().negate().normalize(),
    hitPos
  )
  const hit = ray.intersectPlane(plane, ptScratch)
  return { plane, offset: hit ? hitPos.clone().sub(hit) : new THREE.Vector3() }
}

function resolveIkDragInput(host: IkDragHookHost, ray: THREE.Ray) {
  if (!host.getIkEnabled()) return null
  const overlay = host.getOverlay()
  const doc = host.getDoc()
  const rigMeta = host.getRigMeta()
  const clips = host.getClips()
  const activeClip = clips.find((c) => c.id === host.getClipId()) ?? clips[0] ?? null
  if (!overlay || !doc || !rigMeta || !activeClip) return null
  const hit = overlay.pickHandle(ray)
  const target = hit ? resolveIkDragTarget(doc, rigMeta, hit) : null
  return hit && target ? { doc, rigMeta, clips, activeClip, hit, ...target } : null
}

function solveStepUpdate(
  active: ActiveIkDrag,
  req: {
    readonly targetWorldPos: Vec3
    readonly poleVector: Vec3
    readonly shiftKey: boolean
    readonly altKey?: boolean
  }
) {
  const shared = {
    ...active,
    ...req,
    clip: active.baseClip,
    handleKind: active.hit.kind,
    twistMode: active.hit.twistMode,
    aimOffset: active.hit.aimOffset
  }
  if (active.fbik) return solveFbikUpdate({ ...shared, fbik: active.fbik })
  return active.chain
    ? solveTwoOrAimIkUpdate({ ...shared, chain: active.chain, prevBendDir: active.prevBendDir })
    : null
}

function shouldUseFbik(
  host: IkDragHookHost,
  ctx: {
    readonly hitKind: IkRigHandleHit['kind']
    readonly pelvisBoneName: string | null
    readonly chain: RigIkChain | null
    readonly rigMeta: RigPhysicsMeta
    readonly pinnedChainIds: ReadonlySet<string>
    readonly torsoFollow: boolean
    readonly headLookAt: boolean
  }
): boolean {
  if (
    DIRECT_POSE_KINDS.has(ctx.hitKind) ||
    ctx.pelvisBoneName ||
    host.getFbikMode?.() ||
    ctx.pinnedChainIds.size > 0
  )
    return true
  if (
    ctx.hitKind !== 'pole' &&
    (ctx.headLookAt || (ctx.torsoFollow && isArmIkChain(ctx.chain, ctx.rigMeta)))
  )
    return true
  return Boolean(ctx.chain && ctx.chain.bones.length > 2)
}

function prepareSessionFk(host: IkDragHookHost, doc: SceneDocument, activeClip: AnimationClip) {
  const timeSec = host.getCurrentTime()
  const profile = host.getProfile?.()
  const stanceBasePose = host.getStanceBasePose?.()
  const vars = host.getVars()
  const layers = host.getLayers?.()
  const basePoses = evaluateComposedAnimPoses({
    clip: activeClip,
    timeSec,
    vars,
    doc,
    profile,
    layers,
    stanceBasePose
  })
  const additive = layers?.filter((l) => l.additive)
  const layerBasePoses = additive?.length
    ? evaluateComposedAnimPoses({ clip: null, timeSec, vars, doc, profile, layers: additive })
    : undefined
  const { eulerOrder, fkMap } = buildBaseFkState({
    doc,
    clip: activeClip,
    timeSec,
    vars,
    profile,
    basePoses
  })
  return { timeSec, stanceBasePose, layerBasePoses, basePoses, order: eulerOrder, fkMap }
}

const readHostIkModes = (host: IkDragHookHost) => ({
  pinnedChainIds: new Set(host.getPinnedChainIds?.() ?? []),
  torsoFollow: Boolean(host.getTorsoFollow?.()),
  torsoFollowStiffness: host.getTorsoFollowStiffness?.() ?? 0.5,
  headLookAt: Boolean(host.getHeadLookAt?.())
})

function buildActiveIkSession(
  host: IkDragHookHost,
  resolved: NonNullable<ReturnType<typeof resolveIkDragInput>>,
  planeCtx: { readonly plane: THREE.Plane; readonly offset: THREE.Vector3 }
): ActiveIkDrag {
  const { doc, rigMeta, clips, activeClip, hit, chain, pelvisBoneName } = resolved
  const fk = prepareSessionFk(host, doc, activeClip)
  const anchors = resolveIkDragAnchors(doc, fk.fkMap, [chain, hit.worldPos])
  const modes = readHostIkModes(host)
  const useFbik = shouldUseFbik(host, {
    hitKind: hit.kind,
    pelvisBoneName,
    chain,
    rigMeta,
    ...modes
  })
  const basePoleVector: Vec3 = chain?.poleVector ?? [0, 0, 1]
  const poleRefWorldQuat = resolveChainPoleRefWorldQuat({ doc, rigMeta, fkMap: fk.fkMap, chain })
  const pelvisFk = pelvisBoneName ? findFkByBoneName(fk.fkMap, pelvisBoneName) : undefined
  const fbik = useFbik
    ? prepareFbikSession({ doc, rigMeta, eulerOrder: fk.order, basePoses: fk.basePoses })
    : null
  const initialLegTargets = pelvisBoneName
    ? snapshotGroundedLegTargets(doc, rigMeta, fk.fkMap)
    : null
  return {
    hit,
    ...planeCtx,
    doc,
    rigMeta,
    chain,
    pelvisBoneName,
    initialPelvisPos: pelvisFk?.worldPos ?? null,
    initialLegTargets,
    ...fk,
    baseClips: clips,
    baseClip: activeClip,
    ...anchors,
    basePoleVector,
    poleRefWorldQuat,
    ...modes,
    fbik,
    lastDragEulers: new Map<string, Vec3>(),
    prevBendDir: undefined,
    latestClips: clips,
    latestPoleVector: basePoleVector,
    changed: false,
    poleChanged: false
  }
}

function stepIkDrag(
  host: IkDragHookHost,
  active: ActiveIkDrag,
  req: { readonly targetWorldPos: Vec3; readonly shiftKey: boolean; readonly altKey?: boolean }
): void {
  let solveTarget = req.targetWorldPos
  let poleVec = active.latestPoleVector
  if (active.hit.kind === 'pole' && active.chain) {
    poleVec = normalizeIkPoleDirection(req.targetWorldPos, active.midWorldPos, {
      fallback: active.basePoleVector,
      refWorldQuat: active.poleRefWorldQuat
    })
    active.latestPoleVector = poleVec
    active.poleChanged = true
    host.onPreviewPoleVector?.(active.chain.id, poleVec)
    solveTarget = active.initialEndPos
  }
  const solved = solveStepUpdate(active, {
    targetWorldPos: solveTarget,
    poleVector: poleVec,
    shiftKey: req.shiftKey,
    altKey: req.altKey
  })
  if (!solved) return
  if (solved.solvedBendDir) active.prevBendDir = solved.solvedBendDir
  active.latestClips = active.baseClips.map((c) =>
    c.id === solved.nextClip.id ? solved.nextClip : c
  )
  active.changed = true
  host.onClampedBonesChange?.(solved.clampedBones)
  host.onPreviewClips(active.latestClips)
  host.onRequestRender?.()
}

/** 创建 IK 末端、骨盆手柄与极向量 3D 拖拽钩子：拖拽期间仅走预览通道，松手时单步入撤销栈。 */
export function createIkDragOverlayHook(host: IkDragHookHost): OverlayDragHook {
  let active: ActiveIkDrag | null = null
  const ptScratch = new THREE.Vector3()

  const takeAndResetActive = (): ActiveIkDrag | null => {
    if (!active) return null
    const cur = active
    active = null
    host.onActiveHandleChange?.(null)
    host.onClampedBonesChange?.(new Set())
    return cur
  }

  return {
    beginDrag(ctx: OverlayDragContext): boolean {
      const resolved = resolveIkDragInput(host, ctx.ray)
      if (!resolved) return false
      host.onActiveHandleChange?.(`${resolved.hit.kind}:${resolved.hit.chainId}`)
      active = buildActiveIkSession(
        host,
        resolved,
        buildDragPlane(ctx.ray, resolved.hit.worldPos, ptScratch)
      )
      return true
    },
    updateDrag(ctx: OverlayDragContext): boolean {
      if (!active) return false
      const hitPt = ctx.ray.intersectPlane(active.plane, ptScratch)
      if (!hitPt) return true
      hitPt.add(active.offset)
      stepIkDrag(host, active, {
        targetWorldPos: [hitPt.x, hitPt.y, hitPt.z],
        shiftKey: ctx.shiftKey,
        altKey: ctx.altKey
      })
      return true
    },
    commitDrag(): void {
      const cur = takeAndResetActive()
      if (!cur) return
      if (cur.poleChanged && cur.chain)
        host.onCommitPoleVector?.(cur.chain.id, cur.latestPoleVector)
      if (cur.changed) host.onCommitClips(cur.latestClips)
      host.onRequestRender?.()
    },
    cancelDrag(): void {
      const cur = takeAndResetActive()
      if (!cur) return
      if (cur.poleChanged && cur.chain) host.onPreviewPoleVector?.(cur.chain.id, cur.basePoleVector)
      if (cur.changed) host.onPreviewClips(null)
      host.onRequestRender?.()
    }
  }
}

export function buildIkRigHook(
  rt: ViewportRuntimeContext,
  opts: ViewportOpts,
  ls: ViewportLocalState
): OverlayDragHook {
  const ext = () => opts.extensions
  const activeClips = () => ls.previewClips.value ?? opts.clips.value
  const syncClips = (next: readonly AnimationClip[] | null) => {
    ls.previewClips.value = next
    rt.poseEpoch += 1
    rt.requestRender()
  }
  return createIkDragOverlayHook({
    getOverlay: () => rt.overlayRuntime.ikRig,
    getDoc: () => opts.doc.value,
    getRigMeta: () => ext()?.rigMeta?.value ?? null,
    getProfile: () => opts.profile.value ?? undefined,
    getClips: activeClips,
    getClipId: () => ls.tabState.value.timeline.clipId,
    getCurrentTime: () => ls.tabState.value.timeline.currentTime,
    getVars: () => ({ ...(ext()?.numericMolangVars?.value ?? {}), ...ls.molangVars.value }),
    getLayers: () =>
      resolveExportBlendLayers(opts, {
        clips: activeClips(),
        clipId: ls.tabState.value.timeline.clipId,
        timeSec: ls.tabState.value.timeline.currentTime
      }),
    getStanceBasePose: () => ext()?.stanceBasePose?.value,
    getIkEnabled: () =>
      opts.submode.value === 'animation' &&
      !ls.tabState.value.displayModeActive &&
      Boolean(ext()?.ikConfig?.value.ikEnabled),
    getFbikMode: () => Boolean(ext()?.ikFbikMode?.value),
    getTorsoFollow: () => Boolean(ext()?.ikTorsoFollow?.value),
    getTorsoFollowStiffness: () => ext()?.ikTorsoFollowStiffness?.value ?? 0.5,
    getHeadLookAt: () => Boolean(ext()?.ikHeadLookAt?.value),
    getPinnedChainIds: () => ext()?.ikPinnedChainIds?.value ?? new Set<string>(),
    onActiveHandleChange: (k) => ext()?.onSetIkActiveHandle?.(k),
    onClampedBonesChange: (b) => ext()?.onSetIkClampedBones?.(b),
    onPreviewPoleVector: (id, v) => ext()?.onPreviewPoleVector?.(id, v),
    onCommitPoleVector: (id, v) => ext()?.onCommitPoleVector?.(id, v),
    onPreviewClips: syncClips,
    onCommitClips: (next) => {
      void Promise.resolve(opts.onCommitClips(next)).finally(() => {
        if (ls.previewClips.value === next) syncClips(null)
        else {
          rt.poseEpoch += 1
          rt.requestRender()
        }
      })
    },
    onRequestRender: rt.requestRender
  })
}
