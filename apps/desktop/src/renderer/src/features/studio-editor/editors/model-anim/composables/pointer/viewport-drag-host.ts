/** 视口拖拽宿主回调构造：连接指针控制器与 60fps 瞬态预览、叠加层步进及关键帧提交。 */
import type {
  AnimationBlendLayer,
  AnimationClip,
  CubeFaceDir
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import { syncMemoizedClipPose, type PoseEvalCache } from '../viewport-eval/animation-pose-eval'
import {
  buildViewportOverlayExtras,
  bumpGraphPoseEpoch,
  readGraphPoseEpoch
} from '../viewport-eval/viewport-dqs-sync'
import { createMotionTrailOverlayHook, type OverlayDragHook } from './pointer-overlay-hook'
import type { OverlayDragDispatcher } from './overlay-drag-dispatcher'
import { createIkDragOverlayHook } from '../ik/use-ik-drag'
import {
  createPhysicsGhostOverlayHook,
  resolvePhysicsViewportBridge
} from '../../physics/use-physics-sim'
import {
  resolveExportBlendLayers,
  resolveMemoClipDataEpoch,
  resolveMemoLayers,
  resolveMemoVars,
  type EvalMemoState,
  type ViewportLocalState,
  type ViewportOpts
} from '../viewport-eval/viewport-eval-memo'
import {
  cancelDragSession,
  commitDragSession,
  handleAnimationPreview,
  handleModelPreview,
  previewAnimBoneOnGraph,
  resolveDragVars,
  type ActiveAnimPreview,
  type DragHostBundle
} from './viewport-gizmo-drag'
import type { PointerControllerHost } from './viewport-pointer-controller'
import {
  syncGizmoState,
  updateGizmoTargetSilent,
  type ViewportRuntimeContext
} from '../viewport-runtime/viewport-scene-runtime'

export type { ActiveAnimPreview }

export function buildIkRigHook(
  rt: ViewportRuntimeContext,
  opts: ViewportOpts,
  ls: ViewportLocalState
): OverlayDragHook {
  const ext = () => opts.extensions
  const activeClips = () => ls.previewClips.value ?? opts.clips.value
  const currentTime = () => ls.playbackTime?.value ?? ls.tabState.value.timeline.currentTime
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
    getCurrentTime: currentTime,
    getVars: () => ({ ...(ext()?.numericMolangVars?.value ?? {}), ...ls.molangVars.value }),
    getLayers: () =>
      resolveExportBlendLayers(opts, {
        clips: activeClips(),
        clipId: ls.tabState.value.timeline.clipId,
        timeSec: currentTime()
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

interface HostBundle extends DragHostBundle {
  readonly overlayHook?: OverlayDragHook | null
}

interface OverlaySyncStepCtx {
  readonly rt: ViewportRuntimeContext
  readonly vpOpts: ViewportOpts
  readonly ls: ViewportLocalState
  readonly timeSec: number
  readonly prevTime: number
  readonly activeClips: readonly AnimationClip[]
  readonly dt: number
}

function syncOverlayStep(
  ctx: OverlaySyncStepCtx,
  env: {
    readonly vars: Readonly<Record<string, number>>
    readonly layers?: readonly AnimationBlendLayer[]
    readonly clipDataEpoch: number
  }
): void {
  const { rt, vpOpts, ls } = ctx
  const st = ls.tabState.value
  rt.overlayRuntime.onionSkin.setAttachmentsRevision?.(rt.attachmentsRevision)
  rt.overlayRuntime.draftGhost.setAttachmentsRevision?.(rt.attachmentsRevision)
  rt.overlayRuntime.sync({
    active: vpOpts.submode.value === 'animation',
    doc: vpOpts.doc.value,
    profile: vpOpts.profile.value,
    graph: rt.graph,
    clips: ctx.activeClips,
    clipId: st.timeline.clipId,
    currentTime: ctx.timeSec,
    prevTime: ctx.prevTime,
    poseEpoch: Math.max(rt.poseEpoch, readGraphPoseEpoch(rt.graph, rt.poseEpoch)),
    clipDataEpoch: env.clipDataEpoch,
    attachmentsRevision: rt.attachmentsRevision,
    vars: env.vars,
    layers: env.layers,
    selectedNodeIds: st.selectedNodeIds,
    playing: st.timeline.playing,
    dt: ctx.dt,
    ...buildViewportOverlayExtras(vpOpts.extensions, st.displayModeActive),
    physicsGhost: resolvePhysicsViewportBridge(vpOpts.extensions)?.getOverlayInput()
  })
  const trailCount = rt.overlayRuntime.motionTrail.getTrails().length
  if (ls.trackedTrailCount.value !== trailCount) ls.trackedTrailCount.value = trailCount
}

function applyActiveDragPreview(
  ctx: OverlaySyncStepCtx & { readonly animRef: { value: ActiveAnimPreview | null } },
  env: {
    readonly vars: Readonly<Record<string, number>>
    readonly layers?: readonly AnimationBlendLayer[]
  }
): boolean {
  const active = ctx.animRef.value
  const animBone = active ? ctx.vpOpts.doc.value?.nodes[active.boneId] : undefined
  if (!active || animBone?.kind !== 'group') return false
  previewAnimBoneOnGraph({
    rt: ctx.rt,
    vpOpts: ctx.vpOpts,
    bone: animBone,
    activeClips: ctx.activeClips,
    clipId: ctx.ls.tabState.value.timeline.clipId,
    timeSec: ctx.timeSec,
    vars: env.vars,
    drag: active.drag,
    layers: env.layers
  })
  ctx.rt.graph?.dqsController?.syncPoses()
  bumpGraphPoseEpoch(ctx.rt.graph)
  return true
}

export function syncViewportAnimAndOverlays(
  ctx: OverlaySyncStepCtx & {
    readonly animRef: { value: ActiveAnimPreview | null }
    readonly poseCache: PoseEvalCache
    readonly evalMemo: EvalMemoState
  }
): void {
  const { rt, vpOpts, ls, timeSec, activeClips } = ctx
  const st = ls.tabState.value
  const vars = resolveMemoVars(ctx.evalMemo, vpOpts, ls)
  const layers = resolveMemoLayers(ctx.evalMemo, vpOpts, {
    clips: activeClips,
    clipId: st.timeline.clipId,
    timeSec
  })
  const poseApplied = syncMemoizedClipPose({
    cache: ctx.poseCache,
    active: vpOpts.submode.value === 'animation' || ctx.animRef.value !== null,
    graph: rt.graph,
    fpGraph: rt.fpGraph,
    poseEpoch: rt.poseEpoch,
    clips: activeClips,
    clipId: st.timeline.clipId,
    timeSec,
    vars,
    doc: vpOpts.doc.value ?? undefined,
    profile: vpOpts.profile.value ?? undefined,
    layers,
    stanceBasePose: vpOpts.extensions?.stanceBasePose?.value
  })
  if (poseApplied || applyActiveDragPreview(ctx, { vars, layers })) {
    rt.poseEpoch += 1
    ctx.poseCache.poseEpoch = rt.poseEpoch
    updateGizmoTargetSilent(rt, st, vpOpts.doc.value)
  }
  const clipDataEpoch = resolveMemoClipDataEpoch(ctx.evalMemo, {
    doc: vpOpts.doc.value,
    clips: activeClips,
    clipId: st.timeline.clipId,
    vars,
    layers,
    stanceBasePose: vpOpts.extensions?.stanceBasePose?.value,
    rigMeta: vpOpts.extensions?.rigMeta?.value
  })
  syncOverlayStep(ctx, { vars, layers, clipDataEpoch })
}

export function buildMotionTrailHook(
  rt: ViewportRuntimeContext,
  opts: ViewportOpts,
  ls: ViewportLocalState
): OverlayDragHook {
  return createMotionTrailOverlayHook({
    getOverlay: () => rt.overlayRuntime.motionTrail,
    getDoc: () => opts.doc.value,
    getClips: () => ls.previewClips.value ?? opts.clips.value,
    getClipId: () => ls.tabState.value.timeline.clipId,
    getVars: () => resolveDragVars(opts, ls),
    getProfile: () => opts.profile.value ?? undefined,
    getUnlockPosition: () => opts.extensions?.unlockTrailPosition?.value ?? false,
    onPreviewClips: (next) => {
      ls.previewClips.value = next
      rt.poseEpoch += 1
      rt.requestRender()
    },
    onCommitClips: (next) => {
      void Promise.resolve(opts.onCommitClips(next)).finally(() => {
        if (ls.previewClips.value === next) ls.previewClips.value = null
        rt.poseEpoch += 1
        rt.requestRender()
      })
    },
    onSuggestUnlockPosition: opts.extensions?.onSuggestUnlockPosition,
    onRequestRender: () => rt.requestRender()
  })
}

export function buildPointerHost(b: HostBundle): PointerControllerHost {
  const { rt, opts, ls, animRef } = b
  const disp = b.overlayHook as OverlayDragDispatcher | null | undefined
  if (disp && 'registerHook' in disp && !disp.getRegisteredIds().includes('physics-ghost')) {
    disp.registerHook({
      id: 'physics-ghost',
      priority: 5,
      hook: createPhysicsGhostOverlayHook(rt, opts, ls)
    })
  }
  return {
    getContainer: () => opts.host.getCanvas()?.parentElement ?? null,
    getSlots: () => ls.slots.value,
    getControls: (idx: number) => rt.controlsList[idx] ?? rt.controlsList[0],
    getSceneRoot: () => rt.graph?.root ?? null,
    getNodeObjects: () => rt.graph?.nodeObjects ?? new Map<string, THREE.Object3D>(),
    getGizmo: () => rt.gizmo,
    getOverlayHook: () => b.overlayHook ?? null,
    getTabState: () => ls.tabState.value,
    getDoc: () => opts.doc.value,
    getPoseEpoch: () => readGraphPoseEpoch(rt.graph, rt.poseEpoch),
    isBoxSelectActive: () => ls.boxSelectActive.value,
    onActiveSlotChange: (idx: number) => {
      if (ls.activeViewportIndex.value !== idx) {
        ls.activeViewportIndex.value = idx
        rt.requestRender()
      }
    },
    onSelectNodes: (ids: readonly string[], faceDir: string | null) => {
      ls.updateTabState({ selectedNodeIds: ids, selectedFaceDir: faceDir })
      rt.graph?.applySelectionHighlight(ids, faceDir as CubeFaceDir | null)
      syncGizmoState(rt, ls.tabState.value, opts.doc.value)
    },
    onPreviewDrag: (drag, symmetric) => {
      if (opts.submode.value === 'animation') {
        animRef.value = handleAnimationPreview(b, drag)
      } else if (opts.canEditModel?.() ?? true) {
        animRef.value = null
        handleModelPreview(b, { drag, symmetric })
      }
    },
    onCancelDrag: () => cancelDragSession(b),
    onCommitDrag: (drag, symmetric) => commitDragSession(b, { drag, symmetric }),
    onRequestRender: () => rt.requestRender(),
    onControlsActiveChange: (active: boolean) => {
      rt.controlsActive = active
      if (active) rt.requestRender()
    }
  }
}
