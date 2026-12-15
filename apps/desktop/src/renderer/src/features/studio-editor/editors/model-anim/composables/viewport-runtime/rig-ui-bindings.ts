/** 骨骼装配与 IK 界面绑定辅助：聚合抽屉属性事件、检查器摘要与叠层开关状态。 */
import type { StanceBasePoseConfig } from '@workbench/mc-model-anim-engine'
import { computed, ref, type Ref } from 'vue'
import type {
  EditorSubmode,
  ProjectAssetEntry
} from '../../../../../../../../shared/dto/studio-editor'
import type { ExtendedWebGLRendererHost } from '../../rendering'
import type { InspectorRigSummaryProps, RigOverlayUiState } from '../../rig'
import type { TimelineWorkspaceMode } from '../../timeline/timeline-ops'
import type { useControllerPreview } from '../../state-machine/use-controller-preview'
import type { AnimLayersApi } from '../timeline/anim-efficiency-handlers'
import { DEFAULT_STANCE_BASE_POSE, resolveEffectiveDeformationMode } from '../rig/rig-sidecar-codec'
import { createCentralPoseResetAction, type CentralPoseResetScope } from '../ik/ik-pose-reset'
import { createRigStanceActions } from '../rig/rig-stance-actions'
import type { UseModelAnimContextReturn } from '../session/use-model-anim-context'
import type { useModelAnimSession } from '../session/use-model-anim-session'
import type { useModelAnimViewport } from './use-model-anim-viewport'
import { useRigPhysics, type UseRigPhysicsReturn } from '../rig/use-rig-physics'

function buildIkViewportExtensions(rp: UseRigPhysicsReturn | undefined) {
  if (!rp) return {}
  return {
    rigMeta: rp.effectiveRenderMeta,
    stanceBasePose: rp.stanceBasePose,
    ikConfig: rp.ikConfig,
    ikFbikMode: rp.fbikMode,
    ikTorsoFollow: rp.torsoFollow,
    ikTorsoFollowStiffness: rp.torsoFollowStiffness,
    ikHeadLookAt: rp.headLookAt,
    ikPinnedChainIds: rp.pinnedChainIds,
    ikClampedBones: rp.clampedBones,
    ikActiveHandleKey: rp.activeIkHandleKey,
    bendConfig: rp.bendConfig,
    onSetIkActiveHandle: (key: string | null) => {
      rp.activeIkHandleKey.value = key
    },
    onSetIkClampedBones: (bones: ReadonlySet<string>) => {
      rp.clampedBones.value = new Set(bones)
    },
    onPreviewPoleVector: rp.previewPoleVector,
    onCommitPoleVector: rp.commitPoleVector
  }
}

export function createViewportExtensionsInput(ctx: {
  readonly animLayers: AnimLayersApi
  readonly controllerPreview: ReturnType<typeof useControllerPreview>
  readonly rigPhysics?: UseRigPhysicsReturn
  readonly timelineMode?: Ref<TimelineWorkspaceMode>
  readonly onSuggestUnlockPosition: (boneName: string) => void
}) {
  return {
    trailConfig: ctx.animLayers.trailConfig,
    onionConfig: ctx.animLayers.onionConfig,
    unlockTrailPosition: ctx.animLayers.unlockTrailPosition,
    movingGround: ctx.controllerPreview.movingGround,
    timelineMode: ctx.timelineMode,
    numericMolangVars: ctx.controllerPreview.numericMolangVars,
    controllerActiveLayers: ctx.controllerPreview.activeLayers,
    additiveLayersKey: ctx.animLayers.additiveLayers,
    resolveAdditiveLayers: ctx.animLayers.resolveBlendLayers,
    stepControllerTick: ctx.controllerPreview.stepTick,
    onSuggestUnlockPosition: ctx.onSuggestUnlockPosition,
    ...buildIkViewportExtensions(ctx.rigPhysics)
  }
}

export function createRigPhysicsForEditor(opts: {
  readonly projectId: Ref<string | null>
  readonly submode: Ref<EditorSubmode>
  readonly session: ReturnType<typeof useModelAnimSession>
  readonly context: UseModelAnimContextReturn
  readonly animLayers: AnimLayersApi
  readonly webglHost: ExtendedWebGLRendererHost
  readonly tabId: Ref<string>
  readonly getViewport: () => ReturnType<typeof useModelAnimViewport> | null
}): UseRigPhysicsReturn {
  return useRigPhysics({
    projectId: opts.projectId,
    submode: opts.submode,
    sourceDoc: opts.context.effectiveDoc,
    profile: opts.context.effectiveProfile,
    clips: opts.context.effectiveClips,
    canEditModel: opts.context.canEditModel,
    activeRelativePath: opts.context.activeRelativePath,
    resolvedModelRelativePath: opts.context.resolvedModelRelativePath,
    rigSource: computed(() => opts.context.previewRig.rigSource.value),
    externalModelText: computed(
      () => opts.context.previewRig.lastExternalModel.value?.text ?? null
    ),
    getSelectedNodeIds: () =>
      opts.getViewport()?.tabState.value.selectedNodeIds ??
      opts.webglHost.getTabState(opts.tabId.value).selectedNodeIds,
    onSelectNodes: (ids) =>
      opts.getViewport()?.updateTabState({ selectedNodeIds: ids, selectedFaceDir: null }),
    combatFramesByClip: opts.animLayers.combatFramesByClip,
    hydrateCombatFrames: opts.animLayers.hydrateCombatFrames,
    exportCombatFramesMap: opts.animLayers.exportCombatFramesMap
  })
}

interface RigBindingInputs {
  readonly props: {
    readonly projectId: string | null
    readonly projectFiles: readonly ProjectAssetEntry[]
  }
  readonly session: ReturnType<typeof useModelAnimSession>
  readonly context?: UseModelAnimContextReturn
  readonly vp: ReturnType<typeof useModelAnimViewport>
  readonly rigPhysics?: UseRigPhysicsReturn
  readonly animLayers?: AnimLayersApi
  readonly controllerPreview?: ReturnType<typeof useControllerPreview>
  readonly timelineMode?: Ref<TimelineWorkspaceMode>
}

function buildRigDrawerProps(opts: RigBindingInputs) {
  const rp = opts.rigPhysics
  const fallbackDoc = opts.context ? opts.context.effectiveDoc.value : opts.session.doc.value
  const clips = opts.context ? opts.context.effectiveClips.value : opts.session.clips.value
  const base = {
    projectId: opts.props.projectId,
    doc: rp?.effectiveRenderDoc.value ?? fallbackDoc,
    selectedNodeIds: opts.vp.tabState.value.selectedNodeIds,
    hasActiveClip: clips.length > 0
  }
  if (!rp) {
    return {
      ...base,
      rigMeta: null,
      bendConfig: { enabled: false },
      canBend: false,
      canSwitchToAnimMode: false,
      bendAvailableReason: '',
      canSplitTorso: false,
      bendApplied: false,
      stanceBasePose: { ...DEFAULT_STANCE_BASE_POSE, boneOffsets: {} },
      fbikMode: false,
      torsoFollow: false,
      torsoFollowStiffness: 0.5,
      headLookAt: false,
      pinnedChainIds: new Set<string>(),
      storageMode: 'memory_only' as const,
      exportingBendGeo: false
    }
  }
  return {
    ...base,
    rigMeta: rp.effectiveRenderMeta.value ?? rp.baseRigMeta.value,
    bendConfig: rp.bendConfig.value,
    canBend: rp.canBend.value,
    canSwitchToAnimMode: rp.bendRequiresAnimMode.value,
    bendAvailableReason: rp.bendAvailableReason.value,
    canSplitTorso: rp.canSplitTorso.value,
    bendApplied: rp.bendApplied.value,
    stanceBasePose: rp.stanceBasePose.value,
    fbikMode: rp.fbikMode.value,
    torsoFollow: rp.torsoFollow.value,
    torsoFollowStiffness: rp.torsoFollowStiffness.value,
    headLookAt: rp.headLookAt.value,
    pinnedChainIds: rp.pinnedChainIds.value,
    storageMode: rp.storageMode.value,
    exportingBendGeo: rp.exportingBendGeo.value
  }
}

function resolveStanceLayers(opts: RigBindingInputs) {
  if (opts.timelineMode?.value === 'controller') {
    const ctrlLayers = opts.controllerPreview?.activeLayers.value
    if (ctrlLayers && ctrlLayers.length > 0) return ctrlLayers
  }
  if (!opts.animLayers) return undefined
  const clips = opts.context ? opts.context.effectiveClips.value : opts.session.clips.value
  const clipId = opts.vp.tabState.value.timeline.clipId
  const baseClip = clips.find((c) => c.id === clipId) ?? clips[0]
  if (!baseClip) return undefined
  const layers = opts.animLayers.resolveBlendLayers(
    baseClip,
    clips,
    opts.vp.tabState.value.timeline.currentTime
  )
  return layers.length > 0 ? layers : undefined
}

function buildRigDrawerEvents(opts: RigBindingInputs, closeRigSetup: () => void) {
  const rp = opts.rigPhysics
  const stanceActions = createRigStanceActions({
    getDoc: () =>
      rp?.effectiveRenderDoc.value ??
      (opts.context ? opts.context.effectiveDoc.value : opts.session.doc.value),
    getProfile: () =>
      opts.context ? opts.context.effectiveProfile.value : opts.session.profile.value,
    getClips: () => (opts.context ? opts.context.effectiveClips.value : opts.session.clips.value),
    getClipId: () => opts.vp.tabState.value.timeline.clipId,
    getCurrentTime: () => opts.vp.tabState.value.timeline.currentTime,
    getVars: () => ({
      ...(opts.controllerPreview?.numericMolangVars.value ?? {}),
      ...opts.vp.molangVars.value
    }),
    getLayers: () => resolveStanceLayers(opts),
    rigPhysics: rp,
    commitClips: (next) =>
      opts.context ? opts.context.commitClips(next) : opts.session.commitClips(next)
  })
  return {
    close: closeRigSetup,
    autoDetect: () => rp?.autoDetectRig(),
    reset: () => rp?.resetRigMeta(),
    'update:bendConfig': (p: Parameters<UseRigPhysicsReturn['setBendConfig']>[0]) =>
      rp?.setBendConfig(p),
    'update:stanceBasePose': (next: StanceBasePoseConfig) => rp?.setStanceBasePose(next),
    captureStancePose: stanceActions.captureStancePose,
    clearStancePose: stanceActions.clearStancePose,
    bakeStanceToClip: () => void stanceActions.bakeStanceToClip(),
    exportBendGeo: () => void rp?.exportBendGeo(),
    switchToAnimMode: () => rp?.switchToAnimationMode(),
    'update:boneRole': (
      boneName: string,
      role: Parameters<UseRigPhysicsReturn['setBoneRole']>[1]
    ) => rp?.setBoneRole(boneName, role),
    'update:jointLimit': (
      boneName: string,
      limit: Parameters<UseRigPhysicsReturn['setJointLimit']>[1]
    ) => rp?.setJointLimit(boneName, limit),
    resetJointLimit: (boneName: string) => rp?.resetJointLimit(boneName),
    'update:fbikMode': (enabled: boolean) => rp?.setFbikMode(enabled),
    'update:torsoFollow': (enabled: boolean) => rp?.setTorsoFollow(enabled),
    'update:torsoFollowStiffness': (stiffness: number) => rp?.setTorsoFollowStiffness(stiffness),
    'update:headLookAt': (enabled: boolean) => rp?.setHeadLookAt(enabled),
    toggleChainPin: (chainId: string) => rp?.toggleChainPin(chainId)
  }
}

function buildRigSummaryPayload(opts: RigBindingInputs): InspectorRigSummaryProps | undefined {
  const rp = opts.rigPhysics
  const meta = rp?.effectiveRenderMeta.value ?? rp?.baseRigMeta.value
  const fallbackDoc = opts.context ? opts.context.effectiveDoc.value : opts.session.doc.value
  const doc = rp?.effectiveRenderDoc.value ?? fallbackDoc
  const hasModel = opts.context ? opts.context.hasModel.value : Boolean(doc)
  if (!rp || !meta || !doc || !hasModel) return undefined
  const boneCount = Object.values(doc.nodes).filter((n) => n.kind === 'group').length
  return {
    skeletonKind: meta.skeletonKind,
    boneCount,
    ikChainCount: meta.ikChains.length,
    jointLimitCount: Object.keys(meta.jointLimits).length,
    bendEnabled: rp.bendConfig.value.enabled,
    bendApplied: rp.bendApplied.value,
    canBend: rp.canBend.value
  }
}

type ExtendedRigOverlayState = RigOverlayUiState & {
  readonly torsoFollow?: boolean
  readonly torsoFollowStiffness?: number
  readonly headLookAt?: boolean
}

function buildRigOverlayState(rp: UseRigPhysicsReturn | undefined): ExtendedRigOverlayState {
  if (!rp) {
    return {
      ikEnabled: false,
      showPoleVectors: true,
      showJointLimits: true,
      bendEnabled: false,
      deformationMode: 'flexible_dqs',
      torsoFollow: false,
      torsoFollowStiffness: 0.5,
      headLookAt: false
    }
  }
  return {
    ikEnabled: rp.ikConfig.value.ikEnabled,
    showPoleVectors: rp.ikConfig.value.showPoleVectors,
    showJointLimits: rp.ikConfig.value.showJointLimits,
    bendEnabled: rp.bendConfig.value.enabled,
    deformationMode: resolveEffectiveDeformationMode(rp.bendConfig.value),
    torsoFollow: rp.torsoFollow.value,
    torsoFollowStiffness: rp.torsoFollowStiffness.value,
    headLookAt: rp.headLookAt.value
  }
}

function buildCentralPoseResetForBindings(opts: RigBindingInputs) {
  const rp = opts.rigPhysics
  return createCentralPoseResetAction({
    submode: () => opts.session.submode.value,
    getDoc: () =>
      rp?.effectiveRenderDoc.value ??
      (opts.context ? opts.context.effectiveDoc.value : opts.session.doc.value),
    getRigMeta: () => rp?.effectiveRenderMeta.value ?? rp?.baseRigMeta.value ?? null,
    getProfile: () =>
      opts.context ? opts.context.effectiveProfile.value : opts.session.profile.value,
    getClips: () => (opts.context ? opts.context.effectiveClips.value : opts.session.clips.value),
    getClipId: () => opts.vp.tabState.value.timeline.clipId,
    getCurrentTime: () => opts.vp.tabState.value.timeline.currentTime,
    getSelectedNodeIds: () => opts.vp.tabState.value.selectedNodeIds,
    cancelDrag: () => opts.vp.cancelDrag(),
    commitClips: (next) =>
      opts.context ? opts.context.commitClips(next) : opts.session.commitClips(next)
  })
}

export function buildRigUiBindings(opts: RigBindingInputs) {
  const rigDrawerOpen = ref(false)
  const closeRigSetup = (): void => {
    rigDrawerOpen.value = false
  }
  const openRigSetup = (): void => {
    rigDrawerOpen.value = true
  }
  const resetCentralPose = buildCentralPoseResetForBindings(opts)
  const rigOverlay = computed<ExtendedRigOverlayState>(() => buildRigOverlayState(opts.rigPhysics))
  const updateRigOverlay = (patch: Partial<ExtendedRigOverlayState>): void => {
    if (!opts.rigPhysics) return
    const {
      bendEnabled,
      deformationMode,
      torsoFollow,
      torsoFollowStiffness,
      headLookAt,
      ...ikPatch
    } = patch
    if (Object.keys(ikPatch).length > 0) opts.rigPhysics.setIkConfig(ikPatch)
    if (bendEnabled !== undefined || deformationMode !== undefined) {
      opts.rigPhysics.setBendConfig({
        ...(bendEnabled !== undefined ? { enabled: bendEnabled } : {}),
        ...(deformationMode !== undefined ? { deformationMode } : {})
      })
    }
    if (torsoFollow !== undefined) opts.rigPhysics.setTorsoFollow(torsoFollow)
    if (torsoFollowStiffness !== undefined) {
      opts.rigPhysics.setTorsoFollowStiffness(torsoFollowStiffness)
    }
    if (headLookAt !== undefined) opts.rigPhysics.setHeadLookAt(headLookAt)
  }
  return {
    rigDrawerOpen,
    openRigSetup,
    closeRigSetup,
    rigOverlay,
    updateRigOverlay,
    resetCentralPose,
    rigSummary: computed(() => buildRigSummaryPayload(opts)),
    rigDrawerProps: computed(() => buildRigDrawerProps(opts)),
    rigDrawerEvents: {
      ...buildRigDrawerEvents(opts, closeRigSetup),
      resetCentralPose: (scope?: CentralPoseResetScope) => void resetCentralPose(scope)
    }
  }
}
