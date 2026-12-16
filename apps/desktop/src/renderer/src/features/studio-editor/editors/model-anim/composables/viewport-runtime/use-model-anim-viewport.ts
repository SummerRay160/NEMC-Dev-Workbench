/** 3D 视口编排组合式函数：协调状态缓存、多视口渲染循环、Gizmo 拾取与截图录制。 */
import { computed, getCurrentScope, onScopeDispose, ref, shallowRef } from 'vue'
import type { AnimationClip, CubeNode, SceneNode } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { MannequinVariant } from '../../display'
import type {
  CameraPresetDirection,
  CameraProjection,
  DisplaySlotId,
  DisplaySlotTransform,
  PerTab3DState
} from '../../rendering/types'
import { computeMultiViewportLayout, findOutOfBoundsCubeIds } from '../../viewport'
import type { AttachmentEntry } from '../rig/display-scene-builder'
import type { MarqueeOverlayBox } from '../pointer/viewport-pointer-controller'
import {
  createViewportExporters,
  type ViewportLocalState,
  type ViewportOpts
} from '../viewport-eval/viewport-exporters'
import { bindViewportWatches, createViewportMounts } from './viewport-lifecycle'
import {
  createViewportRuntimeContext,
  disposeViewportRuntime,
  type ViewportRuntimeContext
} from './viewport-scene-runtime'

function createInitialLocalState(opts: ViewportOpts): ViewportLocalState {
  const tabState = ref<PerTab3DState>(opts.host.getTabState(opts.tabId.value))
  const playbackTime = ref(tabState.value.timeline.currentTime)
  const w = ref(800)
  const h = ref(520)
  return {
    tabState,
    playbackTime,
    w,
    h,
    activeViewportIndex: ref(0),
    boxSelectActive: ref(false),
    previewNodeMap: shallowRef<Readonly<Record<string, SceneNode>> | null>(null),
    previewClips: shallowRef<readonly AnimationClip[] | null>(null),
    trackedTrailCount: ref(0),
    contextLost: ref(false),
    recording: ref(false),
    marqueeBox: shallowRef<MarqueeOverlayBox | null>(null),
    molangVars: ref<Record<string, number>>({}),
    mannequinVariant: ref<MannequinVariant>('steve'),
    attachments: opts.attachments ?? ref<readonly AttachmentEntry[]>([]),
    vanillaSkin: shallowRef<THREE.Texture | null>(null),
    slots: computed(() =>
      computeMultiViewportLayout(
        tabState.value.displayModeActive ? 'split_horizontal' : tabState.value.layoutMode,
        w.value,
        h.value
      )
    ),
    updateTabState: (patch: Partial<PerTab3DState>) => {
      tabState.value = opts.host.setTabState(opts.tabId.value, patch)
    }
  }
}

function focusRuntimeSelection(
  rt: ViewportRuntimeContext,
  sel: readonly string[],
  activeIdx: number
): void {
  const box = new THREE.Box3()
  const objs =
    sel.length > 0
      ? sel.map((id) => rt.graph?.nodeObjects.get(id)).filter(Boolean)
      : [rt.graph?.root]
  for (const o of objs) if (o) box.expandByObject(o)
  const ctrl = rt.controlsList[activeIdx] ?? rt.controlsList[0]
  if (!box.isEmpty()) ctrl?.focusOnBox(box)
}

function createOutOfBoundsComputed(opts: ViewportOpts) {
  const docNodes = computed(() => opts.doc.value?.nodes ?? null)
  const centeredGrid = computed(() => opts.profile.value?.centeredGrid ?? true)
  const hasCubeBounds = computed(() => opts.profile.value?.cubeBounds !== null)
  return computed(() => {
    const nodes = docNodes.value
    if (!nodes || !hasCubeBounds.value) return []
    return findOutOfBoundsCubeIds(
      Object.values(nodes).filter((n): n is CubeNode => n.kind === 'cube'),
      centeredGrid.value
    )
  })
}

export function useModelAnimViewport(opts: ViewportOpts) {
  const ls = createInitialLocalState(opts)
  const rt = createViewportRuntimeContext((cam, semantic) => {
    if (semantic) ls.updateTabState({ camera: cam })
    else opts.host.setTabState(opts.tabId.value, { camera: cam })
  })
  const mounts = createViewportMounts(rt, opts, ls)
  const unsubContext = opts.host.onContextEvent((kind) => {
    ls.contextLost.value = kind === 'lost'
  })
  bindViewportWatches(rt, opts, ls)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      mounts.dispose()
      unsubContext()
      disposeViewportRuntime(rt)
    })
  }
  const getActiveCtrl = () => rt.controlsList[ls.activeViewportIndex.value] ?? rt.controlsList[0]
  return {
    tabState: ls.tabState,
    playbackTime: ls.playbackTime ?? ref(ls.tabState.value.timeline.currentTime),
    slots: ls.slots,
    activeViewportIndex: ls.activeViewportIndex,
    boxSelectActive: ls.boxSelectActive,
    previewNodeMap: ls.previewNodeMap,
    previewClips: ls.previewClips,
    marqueeBox: ls.marqueeBox,
    trackedTrailCount: ls.trackedTrailCount,
    contextLost: ls.contextLost,
    recording: ls.recording,
    molangVars: ls.molangVars,
    mannequinVariant: ls.mannequinVariant,
    attachments: ls.attachments,
    outOfBoundsIds: createOutOfBoundsComputed(opts),
    vanillaSkinLoaded: computed(() => Boolean(ls.vanillaSkin.value)),
    updateTabState: ls.updateTabState,
    mountViewport: mounts.mountViewport,
    resizeViewport: mounts.resizeViewport,
    unmountViewport: mounts.unmountViewport,
    cancelDrag: mounts.cancelDrag,
    setActiveViewportIndex: (idx: number) => {
      ls.activeViewportIndex.value = idx
      rt.requestRender()
    },
    focusSelection: () =>
      focusRuntimeSelection(rt, ls.tabState.value.selectedNodeIds, ls.activeViewportIndex.value),
    setCameraProjection: (p: CameraProjection) => getActiveCtrl()?.setProjection(p),
    setCameraPreset: (p: CameraPresetDirection) => getActiveCtrl()?.applyPresetDirection(p),
    updateDisplaySlot: (slot: DisplaySlotId, tf: DisplaySlotTransform) => {
      const targetDoc = opts.sourceDoc?.value ?? opts.doc.value
      if (targetDoc)
        void opts.onCommitDoc({
          ...targetDoc,
          displaySlots: { ...targetDoc.displaySlots, [slot]: tf }
        })
    },
    ...createViewportExporters(rt, opts, ls)
  }
}
