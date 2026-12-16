/** 3D 视口渲染通道构建与辅助参考线/Gizmo 临时隐藏逻辑。 */
import { buildDisplaySplitPreviewPasses } from '../../display'
import type { PerTab3DState, ViewportRenderPass } from '../../rendering/types'
import type { ViewportSlotRect } from '../../viewport'
import type { ViewportRuntimeContext } from './viewport-scene-runtime'

export function hideRuntimeHelpers(rt: ViewportRuntimeContext): () => void {
  const prevGrid = rt.gridBuild?.group.visible ?? true
  const prevGizmo = rt.gizmo.root.visible
  const prevIkRig = rt.overlayRuntime.ikRig.root.visible
  const prevTrail = rt.overlayRuntime.motionTrail.root.visible
  if (rt.gridBuild) rt.gridBuild.group.visible = false
  rt.gizmo.root.visible = false
  rt.overlayRuntime.ikRig.root.visible = false
  rt.overlayRuntime.motionTrail.root.visible = false
  return () => {
    if (rt.gridBuild) rt.gridBuild.group.visible = prevGrid
    rt.gizmo.root.visible = prevGizmo
    rt.overlayRuntime.ikRig.root.visible = prevIkRig
    rt.overlayRuntime.motionTrail.root.visible = prevTrail
  }
}

function buildDisplaySplitPasses(
  rt: ViewportRuntimeContext,
  width: number,
  height: number
): readonly ViewportRenderPass[] {
  const mainCtrl = rt.controlsList[0]
  if (!mainCtrl) return []
  const aspect = (width * 0.5) / Math.max(1, height)
  mainCtrl.setAspect(aspect)
  rt.fpCamera.aspect = aspect
  rt.fpCamera.updateProjectionMatrix()
  return buildDisplaySplitPreviewPasses({
    totalWidth: width,
    totalHeight: height,
    thirdPersonScene: rt.scene,
    thirdPersonCamera: mainCtrl.activeCamera,
    firstPersonScene: rt.fpScene,
    firstPersonCamera: rt.fpCamera
  })
}

function buildMultiSlotPasses(
  rt: ViewportRuntimeContext,
  slots: readonly ViewportSlotRect[],
  activeViewportIndex: number
): readonly ViewportRenderPass[] {
  const scaleIdx = slots.some((s) => s.index === activeViewportIndex)
    ? activeViewportIndex
    : (slots[0]?.index ?? 0)
  return slots.map(({ index, aspect, x, y, width, height }) => {
    const ctrl = rt.controlsList[index] ?? rt.controlsList[0]
    ctrl.setAspect(aspect)
    if (index === scaleIdx) rt.gizmo.updateScaleForCamera(ctrl.activeCamera)
    return { scene: rt.scene, camera: ctrl.activeCamera, x, y, width, height, clear: true }
  })
}

export function buildRuntimePasses(
  rt: ViewportRuntimeContext,
  opts: {
    readonly st: PerTab3DState
    readonly slots: readonly ViewportSlotRect[]
    readonly width: number
    readonly height: number
    readonly hideHelpers: boolean
    readonly activeViewportIndex?: number
  }
): readonly ViewportRenderPass[] {
  const restore = opts.hideHelpers ? hideRuntimeHelpers(rt) : null
  const passes = opts.st.displayModeActive
    ? buildDisplaySplitPasses(rt, opts.width, opts.height)
    : buildMultiSlotPasses(rt, opts.slots, opts.activeViewportIndex ?? 0)
  restore?.()
  return passes
}
