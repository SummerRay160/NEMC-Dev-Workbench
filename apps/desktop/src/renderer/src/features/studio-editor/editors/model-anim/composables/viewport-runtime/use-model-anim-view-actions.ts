/** 模型与动作主视图交互编排：浮层绑定、工具栏事件、快捷键、Agent 适配器与窗口级 RPC 同步。 */
import { computed, type Ref } from 'vue'
import type {
  EditorTabSummary,
  ProjectAssetEntry
} from '../../../../../../../../shared/dto/studio-editor'
import type { EditorAgentAdapter, EditorAgentAttachment } from '../../../../agent'
import { createModelAnimAgentAdapter, openModelAnimAgent } from '../../model-anim-agent-adapter'
import type { UseRigPhysicsReturn } from '../rig/use-rig-physics'
import { bindModelAnimTabRpcContext } from '../session/model-anim-rpc-context'
import type { UseModelAnimContextReturn } from '../session/use-model-anim-context'
import type { UseModelAnimDraftReturn } from '../session/use-model-anim-draft'
import type { useModelAnimSession } from '../session/use-model-anim-session'
import type { AnimLayersApi } from '../timeline/anim-efficiency-handlers'
import { createModelAnimKeyListener } from './use-model-anim-dock-sync'
import type { useModelAnimViewport } from './use-model-anim-viewport'
import type { useModelAnimWorkbenchExtensions } from './use-model-anim-workbench-extensions'

type ModelAnimSessionApi = ReturnType<typeof useModelAnimSession>

interface ModelAnimViewActionsOpts {
  readonly props: {
    readonly tabId: string
    readonly projectId: string | null
    readonly activeFilePath: string | null
    readonly projectFiles: readonly ProjectAssetEntry[]
    readonly openTabs?: readonly EditorTabSummary[]
  }
  readonly tabIdRef: Ref<string>
  readonly session: ModelAnimSessionApi
  readonly ctx: UseModelAnimContextReturn
  readonly rigPhysics: UseRigPhysicsReturn
  readonly vp: ReturnType<typeof useModelAnimViewport>
  readonly animLayers: AnimLayersApi
  readonly draft: UseModelAnimDraftReturn
  readonly ext: ReturnType<typeof useModelAnimWorkbenchExtensions>
  readonly rigDrawerFloating: Ref<boolean>
  readonly openDraftDiff: () => void
  readonly openValidatedSave: () => Promise<void> | void
  readonly openInBlockbench: () => Promise<void>
  readonly onOpenFile: (fp: string) => void
  readonly onRevealFile: (fp: string) => void
  readonly onSendToAgent: (att: EditorAgentAttachment) => void
}

function createModelAnimBarEvents<TSubmode extends string, TOverlayEvents extends object>(deps: {
  readonly ext: {
    readonly actionBarOverlayEvents: TOverlayEvents
    readonly handleScreenshot: (scale: 1 | 2) => unknown
    readonly handleSendShotToAgent: () => unknown
    readonly handleRecord: (format: 'apng' | 'gif') => unknown
  }
  readonly session: {
    readonly submode: Ref<TSubmode>
    readonly load: () => void
    readonly undo: () => void
    readonly redo: () => void
  }
  readonly vp: {
    readonly boxSelectActive: Ref<boolean>
    readonly updateTabState: (patch: never) => void
    readonly setCameraProjection: (p: never) => void
    readonly setCameraPreset: (p: never) => void
    readonly focusSelection: () => void
  }
  readonly draft: { readonly setOverlayVisible: (v: boolean) => void }
  readonly openDraftDiff: () => void
  readonly openValidatedSave: () => void
  readonly openAgent: () => void
  readonly openInBlockbench: () => void
}) {
  return {
    ...deps.ext.actionBarOverlayEvents,
    'update:submode': (m: TSubmode) => (deps.session.submode.value = m),
    'update:boxSelectActive': (v: boolean) => (deps.vp.boxSelectActive.value = v),
    'update:draftOverlayVisible': deps.draft.setOverlayVisible,
    compareDraft: deps.openDraftDiff,
    patchState: deps.vp.updateTabState,
    setProjection: deps.vp.setCameraProjection,
    setPreset: deps.vp.setCameraPreset,
    focusSelection: deps.vp.focusSelection,
    screenshot: deps.ext.handleScreenshot,
    sendToAgent: deps.ext.handleSendShotToAgent,
    openAgent: deps.openAgent,
    record: deps.ext.handleRecord,
    undo: deps.session.undo,
    redo: deps.session.redo,
    save: deps.openValidatedSave,
    reload: deps.session.load,
    openInBlockbench: deps.openInBlockbench
  }
}

function createOverlayAndBarBindings(opts: ModelAnimViewActionsOpts) {
  const overlayBind = computed(() => ({
    tabId: opts.props.tabId,
    projectId: opts.props.projectId,
    ext: opts.ext,
    draft: opts.draft,
    rigDrawerFloating: opts.rigDrawerFloating.value,
    canSaveValidated: opts.draft.canSaveValidated.value,
    onDirectSave: opts.ctx.save,
    onBeforeValidateSave: async () => {
      await opts.ctx.mountedAnim.flushSyncToMain()
      await opts.rigPhysics.flushPendingSave()
    },
    onReloadSession: opts.draft.reloadSessionAndMounted,
    'onUpdate:rigDrawerFloating': (v: boolean) => (opts.rigDrawerFloating.value = v)
  }))
  const barEvents = createModelAnimBarEvents({
    ext: opts.ext,
    session: {
      submode: opts.session.submode,
      load: opts.session.load,
      undo: opts.ctx.undo,
      redo: opts.ctx.redo
    },
    vp: opts.vp as never,
    draft: opts.draft,
    openDraftDiff: opts.openDraftDiff,
    openValidatedSave: () => void opts.openValidatedSave(),
    openAgent: () =>
      void openModelAnimAgent({
        ctx: opts.ctx,
        session: opts.session,
        activeFilePath: opts.props.activeFilePath,
        handleSendShotToAgent: opts.ext.handleSendShotToAgent,
        sendToAgent: opts.onSendToAgent
      }),
    openInBlockbench: opts.openInBlockbench
  })
  return { overlayBind, barEvents }
}

function createRichModelAnimAdapter(opts: {
  readonly props: {
    readonly projectId: string | null
    readonly tabId: string
    readonly activeFilePath: string | null
    readonly projectFiles: readonly ProjectAssetEntry[]
  }
  readonly session: ModelAnimSessionApi
  readonly ctx: UseModelAnimContextReturn
  readonly rigPhysics: UseRigPhysicsReturn
  readonly vp: ReturnType<typeof useModelAnimViewport>
  readonly animLayers: AnimLayersApi
  readonly draft: UseModelAnimDraftReturn
  readonly getLatestCanvasShot: () => {
    readonly dataUrl: string
    readonly base64: string
    readonly width: number
    readonly height: number
  } | null
  readonly onOpenFile: (fp: string) => void
  readonly onRevealFile: (fp: string) => void
}): EditorAgentAdapter {
  return createModelAnimAgentAdapter({
    projectId: () => opts.props.projectId,
    tabId: () => opts.props.tabId,
    activeFilePath: () => opts.props.activeFilePath,
    submode: () => opts.session.submode.value,
    doc: () => opts.ctx.effectiveDoc.value,
    canEditModel: () => opts.ctx.canEditModel.value,
    selectedNodeIds: () => opts.vp.tabState.value.selectedNodeIds,
    projectFiles: () => opts.props.projectFiles,
    dirty: () => opts.ctx.dirty.value,
    mountedAnimPath: () => opts.ctx.mountedAnim.targetRelativePath.value,
    clips: () => opts.ctx.effectiveClips.value,
    activeClipId: () => opts.vp.tabState.value.timeline.clipId,
    currentTime: () => opts.vp.tabState.value.timeline.currentTime,
    fps: () => opts.vp.tabState.value.timeline.fps,
    rigMeta: () => opts.rigPhysics.effectiveRenderMeta.value ?? opts.rigPhysics.baseRigMeta.value,
    bendConfig: () => opts.rigPhysics.bendConfig.value,
    stanceBasePose: () => opts.rigPhysics.stanceBasePose.value,
    attachmentsCount: () => opts.ctx.rigAttachments.attachments.value.length,
    combatFramesByClip: () => opts.animLayers.combatFramesByClip.value,
    hasDraft: () => opts.draft.hasDraft.value,
    onFlushMountedSync: () => opts.ctx.mountedAnim.flushSyncToMain(),
    onApplyDraft: (ow) => opts.draft.applyDraft(ow),
    onDiscardDraft: () => opts.draft.discardDraft(),
    renderDraftSnapshots: (cmp) => opts.draft.renderLiveVsDraftSnapshots(cmp),
    getLatestCanvasShot: opts.getLatestCanvasShot,
    onSelectNode: (id) => {
      const ok = Boolean(opts.ctx.effectiveDoc.value?.nodes[id])
      if (ok) opts.vp.updateTabState({ selectedNodeIds: [id], selectedFaceDir: null })
      return ok
    },
    onOpenFile: opts.onOpenFile,
    onRevealFile: opts.onRevealFile
  })
}

export function useModelAnimViewActions(opts: ModelAnimViewActionsOpts) {
  const activeRenderDoc = computed(
    () => opts.rigPhysics.effectiveRenderDoc.value ?? opts.ctx.effectiveDoc.value
  )
  const { overlayBind, barEvents } = createOverlayAndBarBindings(opts)
  const agentAdapter: EditorAgentAdapter = createRichModelAnimAdapter({
    props: opts.props,
    session: opts.session,
    ctx: opts.ctx,
    rigPhysics: opts.rigPhysics,
    vp: opts.vp,
    animLayers: opts.animLayers,
    draft: opts.draft,
    getLatestCanvasShot: opts.ext.getLatestCanvasShot,
    onOpenFile: opts.onOpenFile,
    onRevealFile: opts.onRevealFile
  })
  const onGlobalKeyDown = createModelAnimKeyListener({
    submode: opts.session.submode,
    doc: opts.ctx.effectiveDoc,
    canEditModel: opts.ctx.canEditModel,
    tabState: opts.vp.tabState,
    updateTabState: opts.vp.updateTabState,
    commitScene: opts.ctx.commitDoc,
    save: async () => {
      await opts.openValidatedSave()
    },
    undo: opts.ctx.undo,
    redo: opts.ctx.redo,
    focusSelection: opts.vp.focusSelection,
    cancelDrag: opts.vp.cancelDrag,
    resetCentralPose: () => opts.ext.resetCentralPose('auto')
  })
  bindModelAnimTabRpcContext(opts.tabIdRef, () =>
    opts.session.submode.value === 'texture_inspector'
      ? null
      : {
          tabId: opts.props.tabId,
          doc: activeRenderDoc.value,
          sourceDoc: opts.ctx.effectiveDoc.value,
          profile: opts.ctx.effectiveProfile.value,
          threeTextures: opts.ctx.effectiveThreeTextures,
          pixelDataMap: opts.ctx.effectivePixelDataMap,
          rigMeta: opts.rigPhysics.effectiveRenderMeta.value ?? opts.rigPhysics.baseRigMeta.value,
          bendConfig: opts.rigPhysics.bendConfig.value,
          stanceBasePose: opts.rigPhysics.stanceBasePose.value,
          attachments: opts.ctx.rigAttachments.attachments.value
        }
  )
  return { activeRenderDoc, overlayBind, agentAdapter, barEvents, onGlobalKeyDown }
}
