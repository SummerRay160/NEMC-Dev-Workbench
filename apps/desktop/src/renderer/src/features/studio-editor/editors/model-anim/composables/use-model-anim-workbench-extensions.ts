/** 模型与动作工作台扩展装配：托管效率工具、控制器状态机、叠加层、Agent 适配与槽位属性。 */
import { computed, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMessage } from 'naive-ui'
import type { ClipAudioBinding, CubeFaceDir, SceneDocument } from '@workbench/mc-model-anim-engine'
import type {
  EditorSubmode,
  ProjectAssetEntry
} from '../../../../../../../shared/dto/studio-editor'
import type { EditorAgentAttachment } from '../../../agent'
import type { DockSlot, ModelAnimDockPanelId, useModelAnimDockLayout } from '../../../dock'
import { createModelAnimAgentAdapter, pngBytesToAttachment } from '../model-anim-agent-adapter'
import type { ExtendedWebGLRendererHost } from '../rendering'
import type { RecordFormat } from '../rendering/types'
import type { TimelineWorkspaceMode } from '../timeline/timeline-ops'
import {
  createEfficiencyActionHandlers,
  type AnimLayersApi,
  type EfficiencyActionHandlers
} from './anim-efficiency-handlers'
import type { useControllerPreview } from './use-controller-preview'
import type { UseModelAnimContextReturn } from './use-model-anim-context'
import type { useModelAnimDockSync } from './use-model-anim-dock-sync'
import type { useModelAnimSession } from './use-model-anim-session'
import type { useModelAnimViewport } from './use-model-anim-viewport'
import {
  buildRigUiBindings,
  createRigPhysicsForEditor,
  createViewportExtensionsInput as buildBaseViewportExtensions
} from './rig-ui-bindings'
import {
  createPhysicsViewportBridge,
  registerPhysicsViewportBridge,
  usePhysicsSim,
  type PhysicsViewportBridge
} from './use-physics-sim'
import type { UseRigPhysicsReturn } from './use-rig-physics'
import type { ActionBarOverlayState, InspectorRigSummaryProps, RigOverlayUiState } from '../rig'

export { createPhysicsViewportBridge, createRigPhysicsForEditor }
export function createViewportExtensionsInput(
  ctx: Parameters<typeof buildBaseViewportExtensions>[0] & {
    readonly physicsBridge?: PhysicsViewportBridge
  }
) {
  const base = buildBaseViewportExtensions(ctx)
  if (!ctx.physicsBridge) return base
  const ext = { ...base, physicsGhostRevision: ctx.physicsBridge.revision }
  registerPhysicsViewportBridge(ext, ctx.physicsBridge)
  return ext
}
export type {
  ActionBarOverlayState,
  AnimLayersApi,
  EfficiencyActionHandlers,
  InspectorRigSummaryProps,
  RigOverlayUiState
}
export type ControllerPreviewApi = ReturnType<typeof useControllerPreview>

export function resolveDockBoneName(
  doc: SceneDocument | null,
  selectedNodeIds: readonly string[],
  fallbackTrackBone: string
): string {
  if (!doc) return fallbackTrackBone
  for (const id of selectedNodeIds) {
    for (let cur = doc.nodes[id]; cur; cur = cur.parentId ? doc.nodes[cur.parentId] : undefined)
      if (cur.kind === 'group') return cur.name
  }
  return Object.values(doc.nodes).find((n) => n.kind === 'group')?.name ?? fallbackTrackBone
}

export const ACTION_BAR_VIEWPORT_MODES = [
  ['textured', 'modeTextured'],
  ['solid', 'modeSolid'],
  ['colored_solid', 'modeColoredSolid'],
  ['wireframe', 'modeWireframe'],
  ['normal', 'modeNormal'],
  ['uv', 'modeUv']
] as const

export const resolveActionBarGizmoKeys = (submode: EditorSubmode, stretchCubes: boolean) =>
  submode === 'animation'
    ? (['move', 'rotate', 'pivot', 'scale'] as const)
    : stretchCubes
      ? (['move', 'resize', 'rotate', 'pivot', 'stretch'] as const)
      : (['move', 'resize', 'rotate', 'pivot'] as const)

export const ACTION_BAR_EXPORT_ITEMS = [
  ['screenshotPng', 'screenshot1x'],
  ['screenshotPng2x', 'screenshot2x'],
  ['sendShotToAgent', 'sendToAgent'],
  ['-', 'div-rec'],
  ['recordApng', 'recordApng'],
  ['recordGif', 'recordGif']
] as const

export interface WorkbenchExtensionsInput {
  readonly props: {
    readonly tabId: string
    readonly projectId: string | null
    readonly projectFiles: readonly ProjectAssetEntry[]
    readonly activeFilePath: string | null
  }
  readonly webglHost: ExtendedWebGLRendererHost
  readonly session: ReturnType<typeof useModelAnimSession>
  readonly context?: UseModelAnimContextReturn
  readonly dock: ReturnType<typeof useModelAnimDockLayout>
  readonly dockSync: ReturnType<typeof useModelAnimDockSync>
  readonly animLayers: AnimLayersApi
  readonly controllerPreview: ControllerPreviewApi
  readonly vp: ReturnType<typeof useModelAnimViewport>
  readonly rigPhysics?: UseRigPhysicsReturn
  readonly physicsBridge?: PhysicsViewportBridge
  readonly onOpenFile: (fp: string) => void
  readonly onRevealFile: (fp: string) => void
  readonly onSendToAgent: (att: EditorAgentAttachment, draft?: string) => void
}

const DOCK_TAB_KEYS = [
  'selectedNodeIds',
  'selectedFaceDir',
  'timeline',
  'displayModeActive',
  'activeDisplaySlot'
] as const

function resolveModeHelpers(
  input: WorkbenchExtensionsInput,
  fallbackMap: Ref<Map<string, TimelineWorkspaceMode>>
) {
  const { props, session, context } = input
  const timelineMode = computed<TimelineWorkspaceMode>(() => {
    if (context) return context.timelineMode.value
    const explicit = fallbackMap.value.get(props.tabId)
    if (explicit) return explicit
    return session.loadResult.value?.assetKind === 'animation_controller'
      ? 'controller'
      : 'dopesheet'
  })
  const setTimelineMode = (mode: TimelineWorkspaceMode) => {
    if (context) return context.setTimelineMode(mode)
    fallbackMap.value = new Map(fallbackMap.value).set(props.tabId, mode)
  }
  return { timelineMode, setTimelineMode }
}

function readSharedSources(input: WorkbenchExtensionsInput) {
  const { context: c, session: s, vp, rigPhysics } = input
  const doc = c ? c.effectiveDoc.value : s.doc.value
  return {
    doc,
    renderDoc: rigPhysics?.effectiveRenderDoc.value ?? doc,
    profile: c ? c.effectiveProfile.value : s.profile.value,
    clips: c ? c.effectiveClips.value : s.clips.value,
    controllers: c ? c.effectiveControllers.value : s.controllers.value,
    textureMetaMap: c ? c.effectiveTextureMetaMap : s.textureMetaMap,
    textureVersion: c ? c.effectiveTextureVersion.value : s.textureVersion.value,
    attachments: c ? c.rigAttachments.attachments.value : vp.attachments.value,
    readonly: c ? !c.canEditModel.value : false,
    hasModel: c ? c.hasModel.value : Boolean(doc)
  }
}

function buildSlotEvents(
  input: WorkbenchExtensionsInput,
  setTimelineMode: (mode: TimelineWorkspaceMode) => void,
  openRigSetup: () => void
) {
  const { session, context, dock, dockSync, vp } = input
  return {
    dragStart: (id: ModelAnimDockPanelId) => (dock.draggingPanel.value = id),
    dragEnd: () => (dock.draggingPanel.value = null),
    dropPanel: (id: ModelAnimDockPanelId, slot: DockSlot) => dock.movePanel(id, slot),
    toggleCollapse: dockSync.handleToggleCollapse,
    selectNodes: (ids: readonly string[]) =>
      vp.updateTabState({ selectedNodeIds: ids, selectedFaceDir: null }),
    selectFace: (faceDir: CubeFaceDir | null) => vp.updateTabState({ selectedFaceDir: faceDir }),
    commitDoc: context ? context.commitDoc : session.commitScene,
    commitClips: context ? context.commitClips : session.commitClips,
    commitControllers: context ? context.commitControllers : session.commitControllers,
    bindTexture: context ? context.bindTexture : session.bindProjectTexture,
    openFile: input.onOpenFile,
    openRigSetup,
    'update:timeline': (timeline: typeof vp.tabState.value.timeline) =>
      vp.updateTabState({ timeline }),
    'update:molangVars': (v: Record<string, number>) => (vp.molangVars.value = v),
    'update:activeDisplaySlot': (s: typeof vp.tabState.value.activeDisplaySlot) =>
      vp.updateTabState({ activeDisplaySlot: s }),
    'update:mannequinVariant': (v: typeof vp.mannequinVariant.value) =>
      (vp.mannequinVariant.value = v),
    'update:displaySlotTransform': vp.updateDisplaySlot,
    'update:attachments': context
      ? context.rigAttachments.setAttachments
      : (v: typeof vp.attachments.value) => (vp.attachments.value = v),
    'update:timelineMode': setTimelineMode,
    'update:audioTrack': (next: ClipAudioBinding | null) => {
      const list = readSharedSources(input).clips
      const active = list.find((c) => c.id === vp.tabState.value.timeline.clipId) ?? list[0] ?? null
      input.rigPhysics?.setClipAudioTrack(active, next)
    }
  }
}

function buildCoreAndPhysics(input: WorkbenchExtensionsInput) {
  const { props, session, context, vp, rigPhysics, animLayers, controllerPreview } = input
  const fallbackModesByTab = ref<Map<string, TimelineWorkspaceMode>>(new Map())
  const { timelineMode, setTimelineMode } = resolveModeHelpers(input, fallbackModesByTab)
  const [doc, profile, clips] = [
    context ? context.effectiveDoc : session.doc,
    context ? context.effectiveProfile : session.profile,
    context ? context.effectiveClips : session.clips
  ]
  const commitClips = context ? context.commitClips : session.commitClips
  const tl = computed(() => vp.tabState.value.timeline)
  const efficiencyActions = createEfficiencyActionHandlers({
    doc,
    profile,
    clips,
    currentTime: vp.playbackTime,
    molangVars: vp.molangVars,
    animLayers,
    commitClips,
    setPreviewClips: (n) => (vp.previewClips.value = n)
  })
  const rigUi = buildRigUiBindings({
    props,
    session,
    context,
    vp,
    rigPhysics,
    animLayers,
    controllerPreview,
    timelineMode
  })
  const physicsSim = usePhysicsSim({
    doc: computed(() => readSharedSources(input).renderDoc),
    profile,
    clips,
    clipId: computed(() => tl.value.clipId),
    currentTime: computed(() => vp.playbackTime.value),
    fps: computed(() => tl.value.fps),
    selectedNodeIds: computed(() => vp.tabState.value.selectedNodeIds),
    rigMeta: computed(
      () => rigPhysics?.effectiveRenderMeta.value ?? rigPhysics?.baseRigMeta.value ?? null
    ),
    commitClips
  })
  input.physicsBridge?.bind(physicsSim)
  return {
    timelineMode,
    setTimelineMode,
    efficiencyActions,
    rigUi,
    physicsSim,
    openRigSetup: () => ((physicsSim.drawerOpen.value = false), rigUi.openRigSetup()),
    openPhysicsSim: () => (
      rigUi.closeRigSetup(),
      (physicsSim.drawerOpen.value = !physicsSim.drawerOpen.value)
    )
  }
}
type CoreBindings = ReturnType<typeof buildCoreAndPhysics>

function buildSlotBindings(input: WorkbenchExtensionsInput, core: CoreBindings) {
  const { props, session, dock, vp, animLayers, controllerPreview, rigPhysics } = input
  const relatedAssets = computed(() => {
    const c = session.loadResult.value?.context
    return c ? [...c.entities, ...c.animations, ...c.controllers] : []
  })
  const dockTabState = computed((prev?: typeof vp.tabState.value) => {
    const cur = vp.tabState.value
    return prev && DOCK_TAB_KEYS.every((k) => prev[k] === cur[k]) ? prev : cur
  })
  return {
    slotSharedProps: computed(() => {
      const shared = readSharedSources(input)
      const active =
        shared.clips.find((c) => c.id === dockTabState.value.timeline.clipId) ??
        shared.clips[0] ??
        null
      return {
        ...shared,
        ...props,
        draggingPanel: dock.draggingPanel.value,
        tabState: dockTabState.value,
        playbackTimeRef: vp.playbackTime,
        previewNodeMap: vp.previewNodeMap.value,
        relatedAssets: relatedAssets.value,
        molangVars: vp.molangVars.value,
        mannequinVariant: vp.mannequinVariant.value,
        vanillaSkinLoaded: vp.vanillaSkinLoaded.value,
        timelineMode: core.timelineMode.value,
        animLayers,
        controllerPreview,
        efficiencyActions: core.efficiencyActions,
        rigSummary: core.rigUi.rigSummary.value,
        audioTrack: rigPhysics?.getClipAudioTrack(active)
      }
    }),
    slotEvents: buildSlotEvents(input, core.setTimelineMode, core.openRigSetup)
  }
}

function buildActionBarOverlayBindings(
  input: WorkbenchExtensionsInput,
  rigUi: ReturnType<typeof buildRigUiBindings>,
  physics: { readonly sim: ReturnType<typeof usePhysicsSim>; readonly toggleDrawer: () => void }
) {
  const { animLayers, controllerPreview, vp, rigPhysics } = input
  return {
    actionBarOverlayProps: computed(() => {
      const s = readSharedSources(input)
      return {
        overlayState: {
          trailConfig: animLayers.trailConfig.value,
          onionConfig: animLayers.onionConfig.value,
          unlockTrailPosition: animLayers.unlockTrailPosition.value,
          movingGround: controllerPreview.movingGround.value,
          trackedTrailCount: vp.trackedTrailCount.value,
          rigOverlay: rigUi.rigOverlay.value,
          hasModel: s.hasModel,
          hasActiveClip: s.clips.length > 0,
          canBend: rigPhysics?.canBend.value ?? false
        },
        physicsGhostEnabled: physics.sim.config.value.ghostEnabled,
        physicsDrawerOpen: physics.sim.drawerOpen.value
      }
    }),
    actionBarOverlayEvents: {
      'update:trailConfig': animLayers.setTrailConfig,
      'update:onionConfig': animLayers.setOnionConfig,
      'update:unlockTrailPosition': animLayers.setUnlockTrailPosition,
      'update:movingGround': controllerPreview.setMovingGround,
      'update:rigOverlay': rigUi.updateRigOverlay,
      'update:physicsGhostEnabled': (v: boolean) => physics.sim.patchConfig({ ghostEnabled: v }),
      openRigSetup: () => ((physics.sim.drawerOpen.value = false), rigUi.openRigSetup()),
      openPhysicsSim: physics.toggleDrawer,
      resetCentralPose: rigUi.resetCentralPose
    }
  }
}

function buildAgentAndMedia(input: WorkbenchExtensionsInput) {
  const { t } = useI18n()
  const message = useMessage()
  const { props, session, context, vp, webglHost } = input
  const latestShot = ref<{ width: number; height: number; dataUrl: string; base64: string } | null>(
    null
  )
  const getDoc = () => (context ? context.effectiveDoc.value : session.doc.value)
  const notifySaved = (name: string | null, k: 'shotSaved' | 'recordSaved') =>
    name && message.success(t(`studioEditor.modelAnim.toolbar.${k}`, { name }))
  return {
    agentAdapter: createModelAnimAgentAdapter({
      projectId: () => props.projectId,
      tabId: () => props.tabId,
      activeFilePath: () => props.activeFilePath,
      submode: (): EditorSubmode => session.submode.value,
      doc: getDoc,
      canEditModel: () => (context ? context.canEditModel.value : session.canEditModel.value),
      selectedNodeIds: () => vp.tabState.value.selectedNodeIds,
      projectFiles: () => props.projectFiles,
      dirty: () => (context ? context.dirty.value : session.dirty.value),
      getLatestCanvasShot: () => latestShot.value,
      onSelectNode: (id) => {
        const ok = Boolean(getDoc()?.nodes[id])
        if (ok) vp.updateTabState({ selectedNodeIds: [id], selectedFaceDir: null })
        return ok
      },
      onOpenFile: input.onOpenFile,
      onRevealFile: input.onRevealFile
    }),
    handleScreenshot: async (s: 1 | 2) => notifySaved(await vp.exportScreenshot(s), 'shotSaved'),
    handleSendShotToAgent: async () => {
      const bytes = await vp.capturePngBytes(1)
      if (!bytes) return
      const c = webglHost.getCanvas()
      const dims = { width: c?.width || 800, height: c?.height || 520 }
      const att = pngBytesToAttachment(bytes, getDoc()?.name || 'model_3d', dims)
      if (att.kind === 'image')
        latestShot.value = { ...dims, dataUrl: att.dataUrl, base64: att.base64 }
      input.onSendToAgent(att)
    },
    handleRecord: async (f: RecordFormat) => notifySaved(await vp.exportRecording(f), 'recordSaved')
  }
}

export function useModelAnimWorkbenchExtensions(input: WorkbenchExtensionsInput) {
  const core = buildCoreAndPhysics(input)
  return {
    ...buildAgentAndMedia(input),
    rigDrawerOpen: core.rigUi.rigDrawerOpen,
    rigDrawerProps: core.rigUi.rigDrawerProps,
    rigDrawerEvents: core.rigUi.rigDrawerEvents,
    openRigSetup: core.openRigSetup,
    closeRigSetup: core.rigUi.closeRigSetup,
    resetCentralPose: core.rigUi.resetCentralPose,
    physicsDrawerOpen: core.physicsSim.drawerOpen,
    physicsDrawerFloating: core.physicsSim.drawerFloating,
    physicsDrawerProps: core.physicsSim.drawerProps,
    physicsDrawerEvents: core.physicsSim.drawerEvents,
    ...buildSlotBindings(input, core),
    ...buildActionBarOverlayBindings(input, core.rigUi, {
      sim: core.physicsSim,
      toggleDrawer: core.openPhysicsSim
    })
  }
}
