/** 3D 视口监听与动画循环挂载器：绑定状态监听、叠加层、指针控制器与按需帧循环。 */
import { watch } from 'vue'
import type { CubeFaceDir } from '@workbench/mc-model-anim-engine'
import {
  createPoseEvalCache,
  resetPoseEvalCache,
  type PoseEvalCache
} from '../viewport-eval/animation-pose-eval'
import { loadVanillaSkinTexture } from '../rig/display-scene-builder'
import { createOverlayDragDispatcher } from '../pointer/overlay-drag-dispatcher'
import { stepRegisteredAudioPlayback } from '../timeline/timeline-audio-sync'
import {
  buildIkRigHook,
  buildMotionTrailHook,
  buildPointerHost,
  syncViewportAnimAndOverlays,
  type ActiveAnimPreview
} from '../pointer/viewport-drag-host'
import {
  createEvalMemo,
  type EvalMemoState,
  type ViewportLocalState,
  type ViewportOpts
} from '../viewport-eval/viewport-eval-memo'
import {
  advanceTimelineTick,
  createInitialClock,
  flushPlaybackClock,
  resetPlaybackClock,
  resolveLoopNextTime,
  stepAudioForFrame,
  type PlaybackClock
} from './viewport-playback-clock'
import { createViewportPointerController } from '../pointer/viewport-pointer-controller'
import { buildRuntimePasses } from './viewport-render-passes'
import {
  rebuildRuntimeGrid,
  syncGizmoState,
  syncRuntimeSceneGraph,
  type ViewportRuntimeContext
} from './viewport-scene-runtime'

export { resolveLoopNextTime }

const runtimeClockMap = new WeakMap<ViewportRuntimeContext, PlaybackClock>()

function watchSceneAndGrid(
  rt: ViewportRuntimeContext,
  opts: ViewportOpts,
  ls: ViewportLocalState
): void {
  watch(
    () => {
      const st = ls.tabState.value
      return [
        opts.doc.value,
        opts.textureVersion.value,
        st.viewportMode,
        st.displayModeActive,
        st.activeDisplaySlot,
        ls.mannequinVariant.value,
        ls.attachments.value,
        ls.vanillaSkin.value,
        opts.sourceDoc?.value,
        opts.extensions?.bendConfig?.value
      ] as const
    },
    () =>
      syncRuntimeSceneGraph(rt, {
        doc: opts.doc.value,
        profile: opts.profile.value,
        st: ls.tabState.value,
        textureVersion: opts.textureVersion.value,
        threeTextures: opts.threeTextures,
        pixelDataMap: opts.pixelDataMap,
        mannequinVariant: ls.mannequinVariant.value,
        vanillaSkin: ls.vanillaSkin.value,
        attachments: ls.attachments.value,
        sourceDoc: opts.sourceDoc?.value,
        bendConfig: opts.extensions?.bendConfig?.value
      }),
    { immediate: true }
  )
  watch(
    () => [
      opts.profile.value?.centeredGrid,
      opts.profile.value?.cubeBounds !== null,
      ls.tabState.value.showGrid,
      ls.tabState.value.showSubGrid,
      ls.tabState.value.showBoundsWarning,
      ls.tabState.value.displayModeActive
    ],
    () =>
      rebuildRuntimeGrid(rt, ls.tabState.value, {
        centeredGrid: opts.profile.value?.centeredGrid ?? true,
        hasCubeBounds: opts.profile.value?.cubeBounds !== null
      }),
    { immediate: true }
  )
}

function watchExtensions(rt: ViewportRuntimeContext, opts: ViewportOpts): void {
  watch(
    () => {
      const e = opts.extensions
      if (!e) return null
      return Object.values(e).map((v) =>
        v && typeof v === 'object' && 'value' in v ? (v as { value: unknown }).value : v
      )
    },
    () => rt.requestRender()
  )
}

function watchTabAndSelection(
  rt: ViewportRuntimeContext,
  opts: ViewportOpts,
  ls: ViewportLocalState
): void {
  watch(
    () => opts.tabId.value,
    (id, prevId) => {
      const clock = runtimeClockMap.get(rt)
      if (prevId) {
        if (clock?.wasPlaying) {
          const exact = Number(clock.clockTime.toFixed(4))
          opts.host.setTabState(prevId, {
            timeline: { ...ls.tabState.value.timeline, currentTime: exact }
          })
        }
        stepRegisteredAudioPlayback(prevId, {
          playing: false,
          timeSec: 0,
          prevTime: 0,
          playbackRate: 1,
          clip: null
        })
      }
      rt.onTabSwitch?.()
      ls.tabState.value = opts.host.getTabState(id)
      if (clock) resetPlaybackClock(clock, ls.tabState.value.timeline.currentTime)
      if (ls.playbackTime) ls.playbackTime.value = ls.tabState.value.timeline.currentTime
      rt.controlsList[0].applyState(ls.tabState.value.camera)
      rt.requestRender()
    }
  )
  watch(
    () => ls.tabState.value.timeline.currentTime,
    (t) => {
      if (!ls.tabState.value.timeline.playing && ls.playbackTime) ls.playbackTime.value = t
    }
  )
  watch(
    () => {
      const st = ls.tabState.value
      return [st.gizmoMode, st.gizmoSpace, st.gizmoSnap, st.selectedNodeIds, st.selectedFaceDir]
    },
    () => {
      rt.graph?.applySelectionHighlight(
        ls.tabState.value.selectedNodeIds,
        ls.tabState.value.selectedFaceDir as CubeFaceDir | null
      )
      syncGizmoState(rt, ls.tabState.value, opts.doc.value)
    }
  )
}

export function bindViewportWatches(
  rt: ViewportRuntimeContext,
  opts: ViewportOpts,
  ls: ViewportLocalState
): void {
  watchTabAndSelection(rt, opts, ls)
  watchSceneAndGrid(rt, opts, ls)
  watch(
    () => [
      ls.tabState.value,
      ls.molangVars.value,
      ls.previewClips.value,
      opts.clips.value,
      opts.submode.value,
      ls.contextLost.value
    ],
    () => rt.requestRender()
  )
  watchExtensions(rt, opts)
  watch(
    () => opts.projectId.value,
    async (pid) => {
      if (pid) ls.vanillaSkin.value = await loadVanillaSkinTexture(pid, opts.host.textureCache)
    },
    { immediate: true }
  )
}

function renderFrameTick(opts: {
  readonly rt: ViewportRuntimeContext
  readonly vpOpts: ViewportOpts
  readonly ls: ViewportLocalState
  readonly clock: PlaybackClock
  readonly animRef: { value: ActiveAnimPreview | null }
  readonly poseCache: PoseEvalCache
  readonly evalMemo: EvalMemoState
  readonly dt: number
  readonly ts: number
}): void {
  const { rt, vpOpts, ls } = opts
  const st = ls.tabState.value
  const activeClips = ls.previewClips.value ?? vpOpts.clips.value
  const timeSec = advanceTimelineTick(
    opts.clock,
    { st, clips: activeClips, dt: opts.dt, ts: opts.ts },
    ls
  )
  const latestTl = ls.tabState.value.timeline
  stepAudioForFrame({
    tabId: vpOpts.tabId.value,
    tl: latestTl,
    activeClips,
    timeSec,
    clock: opts.clock
  })
  if (vpOpts.submode.value === 'animation' && latestTl.playing && opts.dt > 0) {
    vpOpts.extensions?.stepControllerTick?.(opts.dt * latestTl.playbackRate, true)
  }
  syncViewportAnimAndOverlays({
    rt,
    vpOpts,
    ls,
    timeSec,
    prevTime: opts.clock.prevTime,
    activeClips,
    animRef: opts.animRef,
    poseCache: opts.poseCache,
    evalMemo: opts.evalMemo,
    dt: opts.dt
  })
  vpOpts.host.renderPasses(
    buildRuntimePasses(rt, {
      st,
      slots: ls.slots.value,
      width: ls.w.value,
      height: ls.h.value,
      hideHelpers: false,
      activeViewportIndex: ls.activeViewportIndex.value
    })
  )
}

function createDemandLoop(ctx: {
  readonly rt: ViewportRuntimeContext
  readonly opts: ViewportOpts
  readonly ls: ViewportLocalState
  readonly clock: PlaybackClock
  readonly animRef: { value: ActiveAnimPreview | null }
  readonly poseCache: PoseEvalCache
}) {
  const { rt, opts, ls, clock, animRef, poseCache } = ctx
  const evalMemo = createEvalMemo()
  let [rafId, lastTs, mounted, disposed] = [0, 0, false, false]
  const hasPendingWork = (): boolean =>
    rt.needsRender || ls.tabState.value.timeline.playing || rt.controlsActive
  const scheduleFrame = (): void => {
    if (mounted && !disposed && !rafId) rafId = requestAnimationFrame(tick)
  }
  const requestRender = (): void => {
    if (disposed) return
    rt.needsRender = true
    scheduleFrame()
  }
  const tick = (ts: number): void => {
    rafId = 0
    if (disposed || !mounted) return
    if (hasPendingWork()) {
      const dt = lastTs > 0 ? Math.min(0.1, (ts - lastTs) / 1000) : 0
      lastTs = ts
      rt.needsRender = false
      renderFrameTick({ rt, vpOpts: opts, ls, clock, animRef, poseCache, evalMemo, dt, ts })
    }
    if (hasPendingWork()) scheduleFrame()
    else lastTs = 0
  }
  const stopLoop = (markDisposed: boolean): void => {
    if (markDisposed) {
      disposed = true
      rt.needsRender = false
    }
    ;[mounted, rt.controlsActive, lastTs] = [false, false, 0]
    if (rafId) cancelAnimationFrame(rafId)
    rafId = 0
  }
  return { requestRender, setMounted: (next: boolean) => (mounted = next), stopLoop }
}

export function createViewportMounts(
  rt: ViewportRuntimeContext,
  opts: ViewportOpts,
  ls: ViewportLocalState
) {
  let unbindPointer: (() => void) | null = null
  const clock = createInitialClock(ls.tabState.value.timeline.currentTime)
  runtimeClockMap.set(rt, clock)
  const animRef: { value: ActiveAnimPreview | null } = { value: null }
  const poseCache = createPoseEvalCache()
  const overlayHook = createOverlayDragDispatcher([
    { id: 'ik-rig', priority: 20, hook: buildIkRigHook(rt, opts, ls) },
    { id: 'motion-trail', priority: 10, hook: buildMotionTrailHook(rt, opts, ls) }
  ])
  const pointer = createViewportPointerController({
    ...buildPointerHost({ rt, opts, ls, animRef, overlayHook }),
    onCameraCommit: (slotIdx) => {
      if (slotIdx === 0) ls.updateTabState({ camera: rt.controlsList[0].getState() })
    }
  })
  const loop = createDemandLoop({ rt, opts, ls, clock, animRef, poseCache })
  rt.requestRender = loop.requestRender
  rt.onTabSwitch = () => {
    pointer.clearPendingCamera()
    resetPoseEvalCache(poseCache)
  }
  const resizeViewport = (w: number, h: number): void => {
    ls.w.value = Math.max(200, Math.round(w))
    ls.h.value = Math.max(200, Math.round(h))
    opts.host.resize(ls.w.value, ls.h.value)
    loop.requestRender()
  }
  const teardown = (markDisposed: boolean, container?: HTMLElement): void => {
    loop.stopLoop(markDisposed)
    flushPlaybackClock(clock, ls)
    pointer.clearPendingCamera()
    if (markDisposed) resetPoseEvalCache(poseCache)
    unbindPointer?.()
    unbindPointer = null
    if (container) opts.host.detachCanvas(container)
  }
  const mountViewport = (container: HTMLElement): void => {
    loop.setMounted(true)
    opts.host.attachCanvas(container)
    const rect = container.getBoundingClientRect()
    resizeViewport(rect.width || 800, rect.height || 520)
    unbindPointer?.()
    unbindPointer = pointer.bind(container, (box) => (ls.marqueeBox.value = box))
    loop.requestRender()
  }
  return {
    requestRender: loop.requestRender,
    cancelDrag: () => pointer.cancelDrag(),
    mountViewport,
    resizeViewport,
    unmountViewport: (container: HTMLElement) => teardown(false, container),
    dispose: () => teardown(true)
  }
}
