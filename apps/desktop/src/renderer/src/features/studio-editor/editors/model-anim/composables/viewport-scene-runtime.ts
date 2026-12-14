/** 3D 视口场景运行时：管理场景树装配、网格重建、叠加层运行时、多视口 RenderPass 与姿态步进。 */
import {
  getFormatProfile,
  type CubeFaceDir,
  type ModelFormatProfile,
  type SceneDocument,
  type SingleSegmentBendConfig
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import {
  buildDisplaySplitPreviewPasses,
  createDefaultDisplayTransform,
  type MannequinVariant
} from '../display'
import { CustomTransformGizmo } from '../gizmo'
import { buildSceneGraphController, type AssembledSceneGraph } from '../rendering'
import type { PerTab3DState, ViewportRenderPass } from '../rendering/types'
import {
  buildMcReferenceGrids,
  createMovingGround,
  createParticlePreviewController,
  StudioOrbitControls,
  type ViewportSlotRect
} from '../viewport'
import {
  buildDisplayRigGroup,
  syncHostViewportAttachments,
  type AttachmentEntry,
  type BuiltDisplayRig,
  type MountedAttachmentsHandle
} from './display-scene-builder'
import {
  createViewportOverlayHooks,
  makeViewportBaseScene,
  resolveActiveDqsSourceDoc,
  resolveDqsBuildKey,
  syncRuntimeDqsPoses
} from './viewport-dqs-sync'
import {
  createViewportOverlayRuntime,
  type ViewportOverlayRuntime
} from './viewport-overlay-runtime'
import { tryIncrementalScenePatch } from './viewport-scene-diff'

export interface ViewportRuntimeContext {
  readonly scene: THREE.Scene
  readonly fpScene: THREE.Scene
  readonly gizmo: CustomTransformGizmo
  readonly overlayRuntime: ViewportOverlayRuntime
  readonly controlsList: readonly [
    StudioOrbitControls,
    StudioOrbitControls,
    StudioOrbitControls,
    StudioOrbitControls
  ]
  readonly fpCamera: THREE.PerspectiveCamera
  graph: AssembledSceneGraph | null
  fpGraph: AssembledSceneGraph | null
  gridBuild: ReturnType<typeof buildMcReferenceGrids> | null
  displayRig: BuiltDisplayRig | null
  fpDisplayRig: BuiltDisplayRig | null
  attachmentsHandle: MountedAttachmentsHandle | null
  attachmentsStructKey: string
  attachmentsFullSig: string
  attachmentsRevision: number
  lastSceneDoc: SceneDocument | null
  lastBuildKey: readonly unknown[] | null
  poseEpoch: number
  needsRender: boolean
  controlsActive: boolean
  requestRender: () => void
  onTabSwitch?: () => void
}

export function createViewportRuntimeContext(
  onPrimaryCamChange: (cam: PerTab3DState['camera'], semantic?: boolean) => void
): ViewportRuntimeContext {
  const scene = makeViewportBaseScene()
  const fpScene = makeViewportBaseScene()
  const gizmo = new CustomTransformGizmo()
  gizmo.root.visible = false
  scene.add(gizmo.root)
  const fpCamera = new THREE.PerspectiveCamera(70, 1, 0.1, 1000)
  fpCamera.position.set(0, 22, 16)
  fpCamera.lookAt(0, 14, -4)
  const ortho = (preset: PerTab3DState['camera']['preset']) =>
    new StudioOrbitControls({
      initialState: { preset, projection: 'orthographic' },
      onChange: () => rt.requestRender()
    })
  const hooks = createViewportOverlayHooks(
    createMovingGround(),
    createParticlePreviewController(scene)
  )
  const rt: ViewportRuntimeContext = {
    scene,
    fpScene,
    gizmo,
    overlayRuntime: createViewportOverlayRuntime(scene, hooks),
    fpCamera,
    controlsList: [
      new StudioOrbitControls({
        onChange: (cam, semantic) => {
          onPrimaryCamChange(cam, semantic)
          rt.requestRender()
        }
      }),
      ortho('north'),
      ortho('east'),
      ortho('top')
    ],
    graph: null,
    fpGraph: null,
    gridBuild: null,
    displayRig: null,
    fpDisplayRig: null,
    attachmentsHandle: null,
    attachmentsStructKey: '',
    attachmentsFullSig: '',
    attachmentsRevision: 0,
    lastSceneDoc: null,
    lastBuildKey: null,
    poseEpoch: 0,
    needsRender: true,
    controlsActive: false,
    requestRender: () => (rt.needsRender = true)
  }
  return rt
}

export function updateGizmoTargetSilent(
  rt: ViewportRuntimeContext,
  st: PerTab3DState,
  doc: SceneDocument | null
): boolean {
  rt.gizmo.setMode(st.gizmoMode)
  rt.gizmo.setSpace(st.gizmoSpace)
  rt.gizmo.setSnap(st.gizmoSnap)
  const firstId = st.selectedNodeIds[0]
  const obj = firstId ? rt.graph?.nodeObjects.get(firstId) : undefined
  const node = firstId && doc ? doc.nodes[firstId] : undefined
  if (st.displayModeActive || !doc || !obj || !node) {
    rt.gizmo.root.visible = false
    return false
  }
  rt.gizmo.root.visible = true
  obj.updateMatrixWorld(true)
  const worldPos = new THREE.Vector3()
  obj.getWorldPosition(worldPos)
  const parentBone = node.parentId ? rt.graph?.nodeObjects.get(node.parentId) : undefined
  rt.gizmo.setTarget([worldPos.x, worldPos.y, worldPos.z], obj, parentBone ?? null)
  return true
}

export function syncGizmoState(
  rt: ViewportRuntimeContext,
  st: PerTab3DState,
  doc: SceneDocument | null
): void {
  if (updateGizmoTargetSilent(rt, st, doc)) rt.requestRender()
}

export function rebuildRuntimeGrid(
  rt: ViewportRuntimeContext,
  st: PerTab3DState,
  gridOpt: boolean | { readonly centeredGrid: boolean; readonly hasCubeBounds?: boolean }
): void {
  const centeredGrid = typeof gridOpt === 'boolean' ? gridOpt : gridOpt.centeredGrid
  const hasCubeBounds = typeof gridOpt === 'boolean' ? true : (gridOpt.hasCubeBounds ?? true)
  if (rt.gridBuild) {
    rt.scene.remove(rt.gridBuild.group)
    rt.gridBuild.dispose()
  }
  rt.gridBuild = buildMcReferenceGrids({
    centeredGrid,
    showGrid: st.showGrid && !st.displayModeActive,
    showSubGrid: st.showSubGrid && !st.displayModeActive,
    showBoundsWarning: hasCubeBounds && st.showBoundsWarning && !st.displayModeActive
  })
  rt.scene.add(rt.gridBuild.group)
  rt.requestRender()
}

function clearDisplayAndGraphs(rt: ViewportRuntimeContext): void {
  rt.gizmo.root.visible = false
  rt.attachmentsHandle?.dispose()
  rt.attachmentsHandle = null
  rt.attachmentsStructKey = rt.attachmentsFullSig = ''
  for (const e of [rt.graph, rt.fpGraph]) {
    e?.root.removeFromParent()
    e?.dispose()
  }
  for (const [e, p] of [
    [rt.displayRig, rt.scene],
    [rt.fpDisplayRig, rt.fpScene]
  ] as const) {
    if (e) {
      p.remove(e.root)
      e.dispose()
    }
  }
  rt.graph = rt.fpGraph = rt.displayRig = rt.fpDisplayRig = null
}

interface SceneRebuildInput {
  readonly doc: SceneDocument | null
  readonly profile: ModelFormatProfile | null
  readonly st: PerTab3DState
  readonly textureVersion?: number
  readonly threeTextures: ReadonlyMap<string, THREE.Texture>
  readonly pixelDataMap: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >
  readonly mannequinVariant: MannequinVariant
  readonly vanillaSkin: THREE.Texture | null
  readonly attachments: readonly AttachmentEntry[]
  readonly sourceDoc?: SceneDocument | null
  readonly bendConfig?: SingleSegmentBendConfig
}

const buildKeyOf = (i: SceneRebuildInput): readonly unknown[] => [
  i.textureVersion ?? 0,
  i.st.viewportMode,
  i.st.displayModeActive,
  i.st.activeDisplaySlot,
  i.mannequinVariant,
  i.vanillaSkin,
  i.st.displayModeActive ? i.attachments : null,
  resolveDqsBuildKey(i.bendConfig, i.sourceDoc),
  resolveActiveDqsSourceDoc(i.bendConfig, i.sourceDoc)
]

const keyMatches = (a: readonly unknown[] | null, b: readonly unknown[]): boolean =>
  Boolean(a && a.length === b.length && a.every((v, idx) => v === b[idx]))

function mountDisplaySplitRigs(
  rt: ViewportRuntimeContext,
  input: SceneRebuildInput & { readonly doc: SceneDocument },
  buildOpts: Parameters<typeof buildSceneGraphController>[1]
): void {
  const mainRoot = rt.graph?.root
  if (!mainRoot) return
  const slot = input.st.activeDisplaySlot
  const mount = (scene: THREE.Scene, s: typeof slot, rootObj: THREE.Group) => {
    const rig = buildDisplayRigGroup({
      slot: s,
      transform: input.doc.displaySlots[s] ?? createDefaultDisplayTransform(s),
      mannequinVariant: input.mannequinVariant,
      vanillaSkin: input.vanillaSkin,
      mainModelRoot: rootObj,
      attachments: input.attachments,
      texturesById: input.threeTextures
    })
    scene.add(rig.root)
    return rig
  }
  rt.displayRig = mount(rt.scene, slot, mainRoot)
  const fpSlot = slot.includes('lefthand') ? 'firstperson_lefthand' : 'firstperson_righthand'
  rt.fpGraph = buildSceneGraphController(input.doc, buildOpts)
  rt.fpDisplayRig = mount(rt.fpScene, fpSlot, rt.fpGraph.root)
}

function finalizeSceneSync(
  rt: ViewportRuntimeContext,
  st: PerTab3DState,
  doc: SceneDocument
): void {
  rt.graph?.applySelectionHighlight(st.selectedNodeIds, st.selectedFaceDir as CubeFaceDir | null)
  syncGizmoState(rt, st, doc)
  rt.requestRender()
}

export function rebuildRuntimeSceneGraph(
  rt: ViewportRuntimeContext,
  input: SceneRebuildInput
): void {
  clearDisplayAndGraphs(rt)
  rt.lastSceneDoc = input.doc
  rt.lastBuildKey = buildKeyOf(input)
  rt.poseEpoch += 1
  if (!input.doc) return
  const p = input.profile ?? getFormatProfile(input.doc.formatId)
  const buildOpts = {
    profile: p,
    viewportMode: input.st.viewportMode,
    texturesById: input.threeTextures,
    pixelDataByTextureId: input.pixelDataMap,
    flipbookTime: input.st.timeline.currentTime,
    sourceDoc: input.sourceDoc,
    bendConfig: input.bendConfig
  }
  rt.graph = buildSceneGraphController(input.doc, buildOpts)
  if (input.st.displayModeActive) mountDisplaySplitRigs(rt, { ...input, doc: input.doc }, buildOpts)
  else {
    rt.scene.add(rt.graph.root)
    syncHostViewportAttachments(rt, { ...input, graph: rt.graph, doc: input.doc })
  }
  syncRuntimeDqsPoses(rt)
  finalizeSceneSync(rt, input.st, input.doc)
}

/** 增量同步场景图：仅更新动画或局部节点变换/Cube 几何，避免触发全量重建。 */
export function syncRuntimeSceneGraph(rt: ViewportRuntimeContext, input: SceneRebuildInput): void {
  const nextKey = buildKeyOf(input)
  if (!rt.graph || !rt.lastSceneDoc || !input.doc || !keyMatches(rt.lastBuildKey, nextKey)) {
    rebuildRuntimeSceneGraph(rt, input)
    return
  }
  const patch = tryIncrementalScenePatch({
    prevDoc: rt.lastSceneDoc,
    nextDoc: input.doc,
    profile: input.profile ?? getFormatProfile(input.doc.formatId),
    graph: rt.graph,
    fpGraph: rt.fpGraph,
    displayModeActive: input.st.displayModeActive
  })
  if (!patch.handled) {
    rebuildRuntimeSceneGraph(rt, input)
    return
  }
  rt.lastSceneDoc = input.doc
  syncHostViewportAttachments(rt, { ...input, graph: rt.graph, doc: input.doc })
  if (patch.poseDirty || patch.animationsChanged) {
    rt.poseEpoch += 1
    syncRuntimeDqsPoses(rt)
  }
  if (patch.selectionNeedsSync) finalizeSceneSync(rt, input.st, input.doc)
  else rt.requestRender()
}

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

export function disposeViewportRuntime(rt: ViewportRuntimeContext): void {
  rt.needsRender = false
  rt.controlsActive = false
  rt.lastSceneDoc = rt.lastBuildKey = null
  for (const c of rt.controlsList) c.dispose()
  rt.gizmo.dispose()
  rt.overlayRuntime.dispose()
  clearDisplayAndGraphs(rt)
  rt.gridBuild?.dispose()
}
