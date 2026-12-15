/** 模型与动作上下文总装配：聚合只读预览载体、骨骼挂件、反向挂载动作、诊断与撤销保存路由。 */
import {
  getFormatProfile,
  hasRenderableSceneNodes,
  type AnimationClip,
  type AnimationController,
  type ModelFormatProfile,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import type {
  AssetTextureSearchItem,
  ProjectAssetEntry,
  ProjectAssetSemanticKind
} from '../../../../../../../../shared/dto/studio-editor'
import type { ExtendedWebGLRendererHost } from '../../rendering'
import type { PerTab3DState, TimelinePlaybackState } from '../../rendering/types'
import type { TimelineWorkspaceMode } from '../../timeline/timeline-ops'
import type { TextureBindTarget } from './session-texture-ingest'
import type { DecodedTextureInfo } from './session-texture-registry'
import type { useModelAnimSession } from './use-model-anim-session'
import { useMountedAnimation, type UseMountedAnimationReturn } from './use-mounted-animation'
import { usePreviewRig, type UsePreviewRigReturn } from '../rig/use-preview-rig'
import { useRigAttachments } from '../rig/use-rig-attachments'

export type ModelAnimSessionApi = ReturnType<typeof useModelAnimSession>

export interface UseModelAnimContextOptions {
  readonly tabId: Ref<string>
  readonly projectId: Ref<string | null>
  readonly windowId?: Ref<string | null>
  readonly projectFiles: Ref<readonly ProjectAssetEntry[]>
  readonly activeFilePath: Ref<string | null>
  readonly session: ModelAnimSessionApi
  readonly webglHost: ExtendedWebGLRendererHost
}

export interface ViewportTimelineAdapter {
  readonly tabState: Ref<PerTab3DState>
  readonly updateTabState: (patch: Partial<PerTab3DState>) => void
}

function resolveWindowIdFromLocation(): string | null {
  if (typeof globalThis.location === 'undefined') return null
  const searchId = new URLSearchParams(globalThis.location.search).get('window')
  if (searchId) return searchId
  const hash = globalThis.location.hash
  const qIdx = hash.indexOf('?')
  return qIdx < 0 ? null : new URLSearchParams(hash.slice(qIdx + 1)).get('window')
}

function createMergedTextureStore(opts: {
  readonly session: ModelAnimSessionApi
  readonly previewRig: UsePreviewRigReturn
  readonly canEditModel: ComputedRef<boolean>
}) {
  const threeTextures = new Map<string, THREE.Texture>()
  const pixelDataMap = new Map<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >()
  const textureMetaMap = new Map<string, DecodedTextureInfo>()
  const effectiveTextureVersion = ref(0)
  const sync = (): void => {
    threeTextures.clear()
    pixelDataMap.clear()
    textureMetaMap.clear()
    for (const [k, v] of opts.session.threeTextures) threeTextures.set(k, v)
    for (const [k, v] of opts.session.pixelDataMap) pixelDataMap.set(k, v)
    for (const [k, v] of opts.session.textureMetaMap) textureMetaMap.set(k, v)
    if (!opts.canEditModel.value && opts.previewRig.rigDoc.value) {
      for (const [k, v] of opts.previewRig.threeTextures) threeTextures.set(k, v)
      for (const [k, v] of opts.previewRig.pixelDataMap) pixelDataMap.set(k, v)
      for (const [k, v] of opts.previewRig.textureMetaMap) textureMetaMap.set(k, v)
    }
    effectiveTextureVersion.value += 1
  }
  watch(
    () =>
      [
        opts.session.textureVersion.value,
        opts.previewRig.textureVersion.value,
        opts.canEditModel.value,
        opts.previewRig.rigDoc.value
      ] as const,
    sync,
    { immediate: true, flush: 'sync' }
  )
  return {
    effectiveThreeTextures: threeTextures as ReadonlyMap<string, THREE.Texture>,
    effectivePixelDataMap: pixelDataMap as ReadonlyMap<
      string,
      { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
    >,
    effectiveTextureMetaMap: textureMetaMap as ReadonlyMap<string, DecodedTextureInfo>,
    effectiveTextureVersion
  }
}

function createEffectiveComputeds(opts: {
  readonly session: ModelAnimSessionApi
  readonly previewRig: UsePreviewRigReturn
  readonly mountedAnim: UseMountedAnimationReturn
  readonly assetKind: ComputedRef<ProjectAssetSemanticKind | null>
  readonly canEditModel: ComputedRef<boolean>
}) {
  const { session, previewRig, mountedAnim, assetKind, canEditModel } = opts
  const effectiveDoc = computed<SceneDocument | null>(() =>
    canEditModel.value ? session.doc.value : (previewRig.rigDoc.value ?? session.doc.value)
  )
  const effectiveProfile = computed<ModelFormatProfile | null>(() =>
    effectiveDoc.value ? getFormatProfile(effectiveDoc.value.formatId) : session.profile.value
  )
  const effectiveClips = computed<readonly AnimationClip[]>(() => {
    if (assetKind.value === 'model' && session.submode.value === 'animation') {
      return mountedAnim.clips.value
    }
    return assetKind.value === 'animation_controller'
      ? previewRig.controllerClips.value
      : session.clips.value
  })
  const effectiveControllers = computed<readonly AnimationController[]>(() =>
    assetKind.value === 'model' &&
    session.submode.value === 'animation' &&
    mountedAnim.mountedKind.value === 'controller'
      ? mountedAnim.controllers.value
      : session.controllers.value
  )
  const effectiveShortNameBindings = computed<Readonly<Record<string, string>>>(() =>
    assetKind.value === 'model' && mountedAnim.mountedKind.value === 'controller'
      ? mountedAnim.shortNameBindings.value
      : previewRig.shortNameBindings.value
  )
  return {
    effectiveDoc,
    hasModel: computed(() => hasRenderableSceneNodes(effectiveDoc.value)),
    effectiveProfile,
    effectiveClips,
    effectiveControllers,
    effectiveShortNameBindings
  }
}

function createEditAndHistoryRoutes(opts: {
  readonly session: ModelAnimSessionApi
  readonly mountedAnim: UseMountedAnimationReturn
  readonly assetKind: ComputedRef<ProjectAssetSemanticKind | null>
  readonly canEditModel: ComputedRef<boolean>
}) {
  const { session, mountedAnim, assetKind, canEditModel } = opts
  const isUsingMountedAnimStack = computed(
    () => assetKind.value === 'model' && session.submode.value === 'animation'
  )
  return {
    isUsingMountedAnimStack,
    canUndo: computed(() =>
      isUsingMountedAnimStack.value ? mountedAnim.canUndo.value : session.canUndo.value
    ),
    canRedo: computed(() =>
      isUsingMountedAnimStack.value ? mountedAnim.canRedo.value : session.canRedo.value
    ),
    undoCount: computed(() =>
      isUsingMountedAnimStack.value ? mountedAnim.undoCount.value : session.undoCount.value
    ),
    dirty: computed(
      () =>
        session.dirty.value || mountedAnim.dirty.value || mountedAnim.hasPendingUnsavedEdits.value
    ),
    undo: async (): Promise<void> => {
      if (isUsingMountedAnimStack.value) mountedAnim.undo()
      else await session.undo()
    },
    redo: async (): Promise<void> => {
      if (isUsingMountedAnimStack.value) mountedAnim.redo()
      else await session.redo()
    },
    save: async (): Promise<void> => {
      await mountedAnim.flushSyncToMain()
      if (session.dirty.value) await session.save()
      if (mountedAnim.dirty.value) await mountedAnim.saveMountedAnimation()
    },
    commitDoc: (nextDoc: SceneDocument, selectedPath?: string | null) =>
      canEditModel.value ? session.commitScene(nextDoc, selectedPath) : Promise.resolve(),
    commitClips: async (nextClips: readonly AnimationClip[]): Promise<void> => {
      if (assetKind.value === 'model' && session.submode.value === 'animation') {
        mountedAnim.commitClips(nextClips)
        return
      }
      await session.commitClips(nextClips)
    },
    commitControllers: async (next: readonly AnimationController[]): Promise<void> => {
      if (assetKind.value === 'model' && mountedAnim.mountedKind.value === 'controller') {
        mountedAnim.commitControllers(next)
        return
      }
      await session.commitControllers(next)
    },
    bindTexture: (item: AssetTextureSearchItem, target?: TextureBindTarget) =>
      canEditModel.value ? session.bindProjectTexture(item, target) : Promise.resolve()
  }
}

function createTimelineBridge(
  opts: UseModelAnimContextOptions,
  vpAdapter: Ref<ViewportTimelineAdapter | null>
) {
  const timelineModesByTab = ref<Map<string, TimelineWorkspaceMode>>(new Map())
  const assetKind = computed(() => opts.session.loadResult.value?.assetKind ?? null)
  const timelineMode = computed<TimelineWorkspaceMode>(() => {
    const explicit = timelineModesByTab.value.get(opts.tabId.value)
    if (explicit) return explicit
    return assetKind.value === 'animation_controller' ? 'controller' : 'dopesheet'
  })
  const setTimelineMode = (mode: TimelineWorkspaceMode): void => {
    const next = new Map(timelineModesByTab.value)
    next.set(opts.tabId.value, mode)
    timelineModesByTab.value = next
  }
  const getTimeline = (): TimelinePlaybackState =>
    vpAdapter.value
      ? vpAdapter.value.tabState.value.timeline
      : opts.webglHost.getTabState(opts.tabId.value).timeline
  const updateTimeline = (patch: Partial<TimelinePlaybackState>): void => {
    const nextTl = { ...getTimeline(), ...patch }
    if (vpAdapter.value) vpAdapter.value.updateTabState({ timeline: nextTl })
    else opts.webglHost.setTabState(opts.tabId.value, { timeline: nextTl })
  }
  return { assetKind, timelineMode, setTimelineMode, getTimeline, updateTimeline }
}

function createContextRuntimeBoxes(opts: UseModelAnimContextOptions) {
  const vpAdapter = shallowRef<ViewportTimelineAdapter | null>(null)
  const tl = createTimelineBridge(opts, vpAdapter)
  const canEditModel = computed(
    () => tl.assetKind.value === 'model' || tl.assetKind.value === 'bbmodel'
  )
  const hostRelativePath = computed(() => opts.session.loadResult.value?.relativePath ?? null)
  const resolvedModelRelativePath = computed(() => {
    const abs = opts.session.loadResult.value?.context.resolvedModelPath
    if (!abs) return null
    return opts.projectFiles.value.find((f) => f.filePath === abs)?.relativePath ?? null
  })
  const resolveWindowId = () => opts.windowId?.value ?? resolveWindowIdFromLocation()
  const effectiveDocBox: { current: () => SceneDocument | null } = { current: () => null }
  const renderDocOverride = shallowRef<ComputedRef<SceneDocument | null> | null>(null)
  const effectiveClipsBox: { current: () => readonly AnimationClip[] } = {
    current: () => opts.session.clips.value
  }
  return {
    vpAdapter,
    tl,
    canEditModel,
    hostRelativePath,
    resolvedModelRelativePath,
    resolveWindowId,
    effectiveDocBox,
    renderDocOverride,
    effectiveClipsBox
  }
}

function createSubsystems(opts: UseModelAnimContextOptions) {
  const b = createContextRuntimeBoxes(opts)
  const mountedAnim = useMountedAnimation({
    tabId: opts.tabId,
    projectId: opts.projectId,
    hostAssetKind: b.tl.assetKind,
    hostRelativePath: b.hostRelativePath,
    contextAnimations: computed(() => opts.session.loadResult.value?.context.animations ?? []),
    mountedAnimSnapshot: computed(() => opts.session.loadResult.value?.mountedAnim ?? null),
    projectFiles: opts.projectFiles,
    getTimeline: b.tl.getTimeline,
    updateTimeline: b.tl.updateTimeline,
    onSwitchToControllerMode: () => b.tl.setTimelineMode('controller')
  })
  const previewRig = usePreviewRig({
    projectId: opts.projectId,
    hostAssetKind: b.tl.assetKind,
    hostRelativePath: b.hostRelativePath,
    hostDoc: opts.session.doc,
    hostClips: opts.session.clips,
    hostControllers: opts.session.controllers,
    hostContext: computed(() => opts.session.loadResult.value?.context ?? null),
    activeClip: computed(() => {
      const clips = b.effectiveClipsBox.current()
      return clips.find((c) => c.id === b.tl.getTimeline().clipId) ?? clips[0] ?? null
    }),
    windowId: b.resolveWindowId,
    textureCache: opts.webglHost.textureCache,
    projectFiles: opts.projectFiles,
    getEffectiveDoc: () => b.renderDocOverride.value?.value ?? b.effectiveDocBox.current()
  })
  return { ...b, mountedAnim, previewRig }
}

/** 创建模型/动作编辑器上下文总装：按 R1-R6 约定初始化预览载体、挂件与反向挂载动作。 */
export function useModelAnimContext(opts: UseModelAnimContextOptions) {
  const sub = createSubsystems(opts)
  const effective = createEffectiveComputeds({
    session: opts.session,
    previewRig: sub.previewRig,
    mountedAnim: sub.mountedAnim,
    assetKind: sub.tl.assetKind,
    canEditModel: sub.canEditModel
  })
  sub.effectiveDocBox.current = () => effective.effectiveDoc.value
  sub.effectiveClipsBox.current = () => effective.effectiveClips.value
  const rigAttachments = useRigAttachments({
    projectId: opts.projectId,
    hostRelativePath: sub.hostRelativePath,
    windowId: sub.resolveWindowId,
    textureCache: opts.webglHost.textureCache,
    hostDoc: effective.effectiveDoc,
    projectFiles: opts.projectFiles
  })
  const textures = createMergedTextureStore({
    session: opts.session,
    previewRig: sub.previewRig,
    canEditModel: sub.canEditModel
  })
  const kind = sub.tl.assetKind
  return {
    assetKind: kind,
    activeRelativePath: sub.hostRelativePath,
    resolvedModelRelativePath: sub.resolvedModelRelativePath,
    canEditModel: sub.canEditModel,
    isPreviewRigReadonly: computed(() => !sub.canEditModel.value),
    canSwitch3d: sub.canEditModel,
    showPreviewRigPicker: computed(
      () =>
        kind.value === 'animation' ||
        kind.value === 'animation_controller' ||
        kind.value === 'entity' ||
        kind.value === 'attachable'
    ),
    ...effective,
    ...textures,
    timelineMode: sub.tl.timelineMode,
    setTimelineMode: sub.tl.setTimelineMode,
    ...createEditAndHistoryRoutes({
      session: opts.session,
      mountedAnim: sub.mountedAnim,
      assetKind: kind,
      canEditModel: sub.canEditModel
    }),
    bindViewport: (vp: ViewportTimelineAdapter) => void (sub.vpAdapter.value = vp),
    bindRenderDoc: (docRef: ComputedRef<SceneDocument | null>) =>
      void (sub.renderDocOverride.value = docRef),
    previewRig: sub.previewRig,
    rigAttachments,
    mountedAnim: sub.mountedAnim,
    boneMatch: sub.previewRig.boneMatch
  }
}

export type UseModelAnimContextReturn = ReturnType<typeof useModelAnimContext>
