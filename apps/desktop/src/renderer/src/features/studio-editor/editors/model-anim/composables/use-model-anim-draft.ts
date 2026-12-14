/** 模型与动作草稿协同与渲染器元数据双向同步控制器。 */
import {
  decodeBedrockAnimation,
  getFormatProfile,
  type AnimationClip,
  type RigSidecarDocument,
  type SceneDocument,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref
} from 'vue'
import type {
  ModelAnimDraftComparison,
  ProjectAssetEntry
} from '../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../studio-editor-api'
import type { ExtendedWebGLRendererHost } from '../rendering'
import { renderPoseSnapshotDataUrl } from '../rendering/contact-sheet'
import {
  buildLocalMetaSig,
  mapAttachmentsToSession,
  mapPreviewModelToSession,
  reconcileMainMetaAndSidecar,
  reloadSessionAndMounted
} from './model-anim-meta-sync'
import type { ModelAnimSessionApi, UseModelAnimContextReturn } from './use-model-anim-context'
import type { UseRigPhysicsReturn } from './use-rig-physics'
import { registerDraftOverlayForDoc } from './viewport-overlay-runtime'

export interface UseModelAnimDraftOptions {
  readonly tabId: Ref<string>
  readonly session: ModelAnimSessionApi
  readonly ctx: UseModelAnimContextReturn
  readonly rigPhysics: UseRigPhysicsReturn
  readonly webglHost: ExtendedWebGLRendererHost
  readonly renderDoc: ComputedRef<SceneDocument | null>
  readonly currentTime: ComputedRef<number>
  readonly activeClipId: ComputedRef<string | null>
  readonly overlayRevision?: Ref<number>
  readonly projectFiles?: Ref<readonly ProjectAssetEntry[]>
}

function parseSidecarJson(raw: string | null): RigSidecarDocument | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as RigSidecarDocument) : null
  } catch {
    return null
  }
}

function findClipByName(clips: readonly AnimationClip[], name: string): AnimationClip | null {
  if (!name) return clips[0] ?? null
  const lower = name.toLowerCase()
  return clips.find((c) => c.name.toLowerCase() === lower || c.id === name) ?? clips[0] ?? null
}

function resolveClipFromText(text: string | null, name: string): AnimationClip | null {
  if (!text) return null
  return findClipByName(decodeBedrockAnimation(text).animations, name)
}

function resolveStance(
  sidecarJson: string | null,
  fallback?: StanceBasePoseConfig
): StanceBasePoseConfig | undefined {
  return parseSidecarJson(sidecarJson)?.stanceBasePose ?? fallback
}

function resolveClipPairForDiff(opts: UseModelAnimDraftOptions, cmp: ModelAnimDraftComparison) {
  const targetName = cmp.summary?.affectedClips[0] ?? opts.activeClipId.value ?? ''
  const isSidecarOnly = cmp.targetSource === 'sidecar_only'
  return {
    isSidecarOnly,
    liveClip: resolveClipFromText(cmp.baseAnimText, targetName),
    draftClip: isSidecarOnly ? null : resolveClipFromText(cmp.draftAnimText, targetName)
  }
}

async function renderSnapshotPair(
  opts: UseModelAnimDraftOptions,
  cmp: ModelAnimDraftComparison
): Promise<{
  readonly before: { readonly dataUrl: string; readonly width: number; readonly height: number }
  readonly after: { readonly dataUrl: string; readonly width: number; readonly height: number }
} | null> {
  const renderer = opts.webglHost.getRenderer()
  const doc = opts.renderDoc.value ?? opts.ctx.effectiveDoc.value
  const { isSidecarOnly, liveClip, draftClip } = resolveClipPairForDiff(opts, cmp)
  if (!renderer || !doc) return null
  if (!isSidecarOnly && (!cmp.baseAnimText || !cmp.draftAnimText)) return null
  const common = {
    renderer,
    doc,
    profile: opts.ctx.effectiveProfile.value ?? getFormatProfile(doc.formatId),
    threeTextures: opts.ctx.effectiveThreeTextures,
    pixelDataMap: opts.ctx.effectivePixelDataMap,
    rigMeta: opts.rigPhysics.effectiveRenderMeta.value,
    bendConfig: opts.rigPhysics.bendConfig.value,
    sourceDoc: opts.ctx.effectiveDoc.value,
    attachments: opts.ctx.rigAttachments.attachments.value,
    targetSource: cmp.targetSource ?? undefined,
    timeSec: opts.currentTime.value
  }
  const fallbackStance = opts.rigPhysics.stanceBasePose.value
  const [before, after] = await Promise.all([
    renderPoseSnapshotDataUrl({
      ...common,
      liveClip,
      draftClip: null,
      targetMode: 'live',
      stanceBasePose: resolveStance(cmp.baseSidecarJson, fallbackStance)
    }),
    renderPoseSnapshotDataUrl({
      ...common,
      liveClip: isSidecarOnly ? null : liveClip,
      draftClip,
      targetMode: 'draft',
      stanceBasePose: resolveStance(cmp.draftSidecarJson, fallbackStance)
    })
  ])
  return { before, after }
}

interface DraftActionState {
  readonly comparison: Ref<ModelAnimDraftComparison | null>
  readonly overlayVisible: Ref<boolean>
  readonly loading: Ref<boolean>
  readonly applying: Ref<boolean>
  readonly bumpOverlay: () => void
  lastDraftId: string | null
}

async function runApplyDraftAction(
  opts: UseModelAnimDraftOptions,
  st: DraftActionState,
  overwrite: boolean
): Promise<boolean> {
  st.applying.value = true
  try {
    await opts.ctx.mountedAnim.flushSyncToMain()
    const res = await studioEditorApi.animDraftApply({
      tabId: opts.tabId.value,
      overwrite,
      notifyRenderer: true
    })
    if (res.kind !== 'ok' || !res.value.applied) return false
    if (
      res.value.targetSource === 'mounted_anim' &&
      opts.ctx.mountedAnim.hasTarget.value &&
      res.value.text !== null
    ) {
      opts.ctx.mountedAnim.applyExternalClips(decodeBedrockAnimation(res.value.text).animations)
    }
    st.comparison.value = null
    st.lastDraftId = null
    st.bumpOverlay()
    return true
  } finally {
    st.applying.value = false
  }
}

function createDraftActions(opts: UseModelAnimDraftOptions, st: DraftActionState) {
  const refreshDraft = async (): Promise<ModelAnimDraftComparison | null> => {
    st.loading.value = true
    try {
      await opts.ctx.mountedAnim.flushSyncToMain()
      const res = await studioEditorApi.animDraftPreview(opts.tabId.value)
      if (res.kind !== 'ok') return null
      st.comparison.value = res.value
      if (res.value.hasDraft && res.value.draftId !== st.lastDraftId) {
        st.lastDraftId = res.value.draftId
        st.overlayVisible.value = true
      } else if (!res.value.hasDraft) {
        st.lastDraftId = null
      }
      st.bumpOverlay()
      return res.value
    } finally {
      st.loading.value = false
    }
  }
  const discardDraft = async (): Promise<boolean> => {
    await opts.ctx.mountedAnim.flushSyncToMain()
    const res = await studioEditorApi.animDraftDiscard(opts.tabId.value, true)
    if (res.kind !== 'ok' || !res.value.discarded) return false
    st.comparison.value = null
    st.lastDraftId = null
    st.bumpOverlay()
    return true
  }
  return {
    refreshDraft,
    applyDraft: (overwrite = false) => runApplyDraftAction(opts, st, overwrite),
    discardDraft
  }
}

function createMetaSyncScheduler(opts: UseModelAnimDraftOptions) {
  let metaTimer: ReturnType<typeof setTimeout> | null = null
  let paused = false
  let lastSig = ''
  const markSynced = () => {
    lastSig = buildLocalMetaSig(opts.ctx)
  }
  const schedule = () => {
    if (paused) return
    const nextSig = buildLocalMetaSig(opts.ctx)
    if (nextSig === lastSig) return
    if (metaTimer) clearTimeout(metaTimer)
    const scheduledTabId = opts.tabId.value
    metaTimer = setTimeout(() => {
      metaTimer = null
      if (paused || scheduledTabId !== opts.tabId.value) return
      lastSig = buildLocalMetaSig(opts.ctx)
      void studioEditorApi.syncAnimMeta({
        tabId: scheduledTabId,
        previewModel: mapPreviewModelToSession(opts.ctx),
        attachments: mapAttachmentsToSession(opts.ctx),
        notifyRenderer: false
      })
    }, 120)
  }
  const clear = () => {
    if (metaTimer) {
      clearTimeout(metaTimer)
      metaTimer = null
    }
  }
  return {
    schedule,
    clear,
    pause: (next: boolean) => (paused = next),
    markSynced
  }
}

function bindDraftScopeLifecycle(
  opts: UseModelAnimDraftOptions,
  st: {
    readonly comparison: Ref<ModelAnimDraftComparison | null>
    readonly refreshDraft: () => Promise<ModelAnimDraftComparison | null>
  },
  metaSync: ReturnType<typeof createMetaSyncScheduler>
): void {
  let unsubScope: (() => void) | null = null
  onMounted(() => {
    unsubScope = opts.session.onScopeChanged((ev) => {
      if (ev.scope === 'draft' || ev.scope === 'sidecar' || ev.hasDraft !== undefined) {
        void st.refreshDraft()
      }
      if (ev.scope === 'sidecar' || ev.scope === 'scene') {
        void reconcileMainMetaAndSidecar(opts, ev, metaSync)
      }
    })
  })
  onBeforeUnmount(() => {
    unsubScope?.()
    metaSync.clear()
    st.comparison.value = null
  })
}

function bindDraftRuntimeWatches(
  opts: UseModelAnimDraftOptions,
  st: {
    readonly hasDraft: ComputedRef<boolean>
    readonly overlayVisible: Ref<boolean>
    readonly draftClips: ComputedRef<readonly AnimationClip[]>
    readonly draftSidecar: ComputedRef<RigSidecarDocument | null>
    readonly comparison: Ref<ModelAnimDraftComparison | null>
    readonly bumpOverlay: () => void
    readonly refreshDraft: () => Promise<ModelAnimDraftComparison | null>
  }
): void {
  const metaSync = createMetaSyncScheduler(opts)
  watch(
    opts.renderDoc,
    (doc) => {
      if (!doc) return
      registerDraftOverlayForDoc(doc, () => ({
        enabled: st.hasDraft.value && st.overlayVisible.value,
        draftClips: st.draftClips.value,
        stanceBasePose: st.draftSidecar.value?.stanceBasePose
      }))
      st.bumpOverlay()
    },
    { immediate: true }
  )
  watch([st.overlayVisible, st.comparison], st.bumpOverlay)
  watch(
    () =>
      [
        opts.tabId.value,
        opts.ctx.previewRig.rigSource.value,
        opts.ctx.rigAttachments.attachments.value
      ] as const,
    metaSync.schedule
  )
  watch(
    opts.tabId,
    () => {
      metaSync.clear()
      void st.refreshDraft()
    },
    { immediate: true }
  )
  bindDraftScopeLifecycle(opts, st, metaSync)
}

/** 创建模型与动作草稿协同及渲染器 RPC 控制器。 */
export function useModelAnimDraft(opts: UseModelAnimDraftOptions) {
  const comparison = shallowRef<ModelAnimDraftComparison | null>(null)
  const overlayVisible = ref(true)
  const loading = ref(false)
  const applying = ref(false)
  const overlayRevision = opts.overlayRevision ?? ref(0)
  const bumpOverlay = () => {
    overlayRevision.value += 1
  }
  const hasDraft = computed(() => Boolean(comparison.value?.hasDraft))
  const canSaveValidated = computed(
    () =>
      opts.ctx.assetKind.value === 'animation' ||
      opts.ctx.mountedAnim.hasTarget.value ||
      hasDraft.value
  )
  const baseChanged = computed(() => Boolean(comparison.value?.baseChanged))
  const draftClips = computed<readonly AnimationClip[]>(() => {
    const txt = comparison.value?.draftAnimText
    return txt ? decodeBedrockAnimation(txt).animations : []
  })
  const draftSidecar = computed(() => parseSidecarJson(comparison.value?.draftSidecarJson ?? null))
  const actions = createDraftActions(opts, {
    comparison,
    overlayVisible,
    loading,
    applying,
    bumpOverlay,
    lastDraftId: null
  })
  bindDraftRuntimeWatches(opts, {
    hasDraft,
    overlayVisible,
    draftClips,
    draftSidecar,
    comparison,
    bumpOverlay,
    refreshDraft: actions.refreshDraft
  })

  return {
    comparison,
    hasDraft,
    baseChanged,
    canSaveValidated,
    draftClips,
    draftSidecar,
    overlayVisible,
    overlayRevision,
    loading,
    applying,
    setOverlayVisible: (v: boolean) => {
      overlayVisible.value = v
    },
    ...actions,
    reloadSessionAndMounted: () => reloadSessionAndMounted(opts),
    renderLiveVsDraftSnapshots: (cmp: ModelAnimDraftComparison) => renderSnapshotPair(opts, cmp)
  }
}

export type UseModelAnimDraftReturn = ReturnType<typeof useModelAnimDraft>
