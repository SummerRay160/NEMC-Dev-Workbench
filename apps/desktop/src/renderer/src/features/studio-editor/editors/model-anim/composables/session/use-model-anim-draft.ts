/** 模型与动作草稿协同与渲染器元数据双向同步控制器。 */
import {
  decodeBedrockAnimation,
  expandSingleSegmentBendRig,
  getFormatProfile,
  type AnimationClip,
  type RigPhysicsMeta,
  type RigSidecarDocument,
  type SceneDocument,
  type SingleSegmentBendConfig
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
} from '../../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { ExtendedWebGLRendererHost } from '../../rendering'
import { renderPoseSnapshotDataUrl } from '../../rendering/contact-sheet'
import type { UseRigPhysicsReturn } from '../rig/use-rig-physics'
import { registerDraftOverlayForDoc } from '../viewport-eval/viewport-overlay-runtime'
import {
  buildLocalMetaSig,
  mapAttachmentsToSession,
  mapPreviewModelToSession,
  reconcileMainMetaAndSidecar,
  reloadSessionAndMounted
} from './model-anim-meta-sync'
import { parseRpcSidecarJson, resolveRpcClipFromText } from './scene-codec-bridge'
import type { ModelAnimSessionApi, UseModelAnimContextReturn } from './use-model-anim-context'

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

function resolveDraftDocAndBend(opts: {
  readonly doc: SceneDocument
  readonly sourceDoc: SceneDocument | null
  readonly liveMeta: RigPhysicsMeta | null
  readonly baseMeta: RigPhysicsMeta | null
  readonly liveBend?: SingleSegmentBendConfig
  readonly draftSidecar: RigSidecarDocument | null
}) {
  const bend = opts.draftSidecar?.bendConfig
  const meta = opts.draftSidecar?.rigMeta ?? opts.baseMeta ?? opts.liveMeta
  if (bend && opts.sourceDoc) {
    if (bend.enabled && meta) {
      const exp = expandSingleSegmentBendRig(opts.sourceDoc, meta, bend)
      return { doc: exp.doc, rigMeta: exp.rigMeta, bendConfig: bend }
    }
    return { doc: opts.sourceDoc, rigMeta: meta, bendConfig: bend }
  }
  return { doc: opts.doc, rigMeta: opts.liveMeta, bendConfig: opts.liveBend }
}

function buildSnapshotCommonArgs(
  opts: UseModelAnimDraftOptions,
  doc: SceneDocument,
  cmp: ModelAnimDraftComparison
) {
  return {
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
}

function resolvePairClips(cmp: ModelAnimDraftComparison, fallbackClipId: string | null) {
  const targetName = cmp.summary?.affectedClips[0] ?? fallbackClipId ?? ''
  const isSidecarOnly = cmp.targetSource === 'sidecar_only'
  if (!isSidecarOnly && (!cmp.baseAnimText || !cmp.draftAnimText)) return null
  return {
    isSidecarOnly,
    liveClip: resolveRpcClipFromText(cmp.baseAnimText, targetName),
    draftClip: isSidecarOnly ? null : resolveRpcClipFromText(cmp.draftAnimText, targetName)
  }
}

function resolvePairInputs(opts: UseModelAnimDraftOptions, cmp: ModelAnimDraftComparison) {
  const renderer = opts.webglHost.ensureRenderer()
  const doc = opts.renderDoc.value ?? opts.ctx.effectiveDoc.value
  const clips = resolvePairClips(cmp, opts.activeClipId.value)
  if (!renderer || !doc || !clips) return null
  return { renderer, doc, ...clips }
}

async function renderDraftSnapshotPair(
  opts: UseModelAnimDraftOptions,
  cmp: ModelAnimDraftComparison
) {
  const inputs = resolvePairInputs(opts, cmp)
  if (!inputs) return null
  const [baseSidecar, draftSidecar] = [
    parseRpcSidecarJson(cmp.baseSidecarJson),
    parseRpcSidecarJson(cmp.draftSidecarJson)
  ]
  const draftModel = resolveDraftDocAndBend({
    doc: inputs.doc,
    sourceDoc: opts.ctx.effectiveDoc.value,
    liveMeta: opts.rigPhysics.effectiveRenderMeta.value,
    baseMeta: opts.rigPhysics.baseRigMeta.value,
    liveBend: opts.rigPhysics.bendConfig.value,
    draftSidecar
  })
  const common = { renderer: inputs.renderer, ...buildSnapshotCommonArgs(opts, inputs.doc, cmp) }
  const fallback = opts.rigPhysics.stanceBasePose.value
  const [before, after] = await Promise.all([
    renderPoseSnapshotDataUrl({
      ...common,
      liveClip: inputs.liveClip,
      draftClip: null,
      targetMode: 'live',
      stanceBasePose: baseSidecar?.stanceBasePose ?? fallback
    }),
    renderPoseSnapshotDataUrl({
      ...common,
      ...draftModel,
      liveClip: inputs.isSidecarOnly ? null : inputs.liveClip,
      draftClip: inputs.draftClip,
      targetMode: 'draft',
      stanceBasePose: draftSidecar?.stanceBasePose ?? fallback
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
  const refreshDraft = async (refreshOpts?: {
    readonly skipFlush?: boolean
  }): Promise<ModelAnimDraftComparison | null> => {
    st.loading.value = true
    try {
      if (refreshOpts?.skipFlush) opts.ctx.mountedAnim.cancelPendingSync()
      else await opts.ctx.mountedAnim.flushSyncToMain()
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
  const isBusyLoading = () =>
    opts.ctx.previewRig.loadingRig.value || opts.ctx.rigAttachments.loading.value
  const markSynced = () => {
    lastSig = buildLocalMetaSig(opts.ctx)
  }
  const schedule = () => {
    if (paused || isBusyLoading()) return
    const nextSig = buildLocalMetaSig(opts.ctx)
    if (nextSig === lastSig) return
    if (metaTimer) clearTimeout(metaTimer)
    const scheduledTabId = opts.tabId.value
    metaTimer = setTimeout(() => {
      metaTimer = null
      if (paused || isBusyLoading() || scheduledTabId !== opts.tabId.value) return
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
    readonly refreshDraft: (refreshOpts?: {
      readonly skipFlush?: boolean
    }) => Promise<ModelAnimDraftComparison | null>
  },
  metaSync: ReturnType<typeof createMetaSyncScheduler>
): void {
  let unsubScope: (() => void) | null = null
  onMounted(() => {
    unsubScope = opts.session.onScopeChanged((ev) => {
      if (ev.reason === 'reload') opts.ctx.mountedAnim.cancelPendingSync()
      if (ev.scope === 'draft' || ev.scope === 'sidecar' || ev.hasDraft !== undefined) {
        void st.refreshDraft({ skipFlush: ev.reason === 'reload' })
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
        opts.ctx.rigAttachments.attachments.value,
        opts.ctx.previewRig.loadingRig.value,
        opts.ctx.rigAttachments.loading.value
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

function createDraftComputedState(
  opts: UseModelAnimDraftOptions,
  comparison: Ref<ModelAnimDraftComparison | null>
) {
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
  const draftSidecar = computed(() =>
    parseRpcSidecarJson(comparison.value?.draftSidecarJson ?? null)
  )
  return { hasDraft, canSaveValidated, baseChanged, draftClips, draftSidecar }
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
  const derived = createDraftComputedState(opts, comparison)
  const actions = createDraftActions(opts, {
    comparison,
    overlayVisible,
    loading,
    applying,
    bumpOverlay,
    lastDraftId: null
  })
  bindDraftRuntimeWatches(opts, {
    hasDraft: derived.hasDraft,
    overlayVisible,
    draftClips: derived.draftClips,
    draftSidecar: derived.draftSidecar,
    comparison,
    bumpOverlay,
    refreshDraft: actions.refreshDraft
  })

  return {
    comparison,
    ...derived,
    overlayVisible,
    overlayRevision,
    loading,
    applying,
    setOverlayVisible: (v: boolean) => {
      overlayVisible.value = v
    },
    ...actions,
    reloadSessionAndMounted: () => reloadSessionAndMounted(opts),
    renderLiveVsDraftSnapshots: (cmp: ModelAnimDraftComparison) =>
      renderDraftSnapshotPair(opts, cmp)
  }
}

export type UseModelAnimDraftReturn = ReturnType<typeof useModelAnimDraft>
