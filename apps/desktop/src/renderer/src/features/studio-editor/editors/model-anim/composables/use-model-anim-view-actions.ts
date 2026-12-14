/** 模型与动作主视图交互编排：浮层绑定、工具栏事件、快捷键、Agent 适配器与窗口级 RPC 同步。 */
import { computed, type Ref } from 'vue'
import type {
  EditorTabSummary,
  ProjectAssetEntry
} from '../../../../../../../shared/dto/studio-editor'
import type { EditorAgentAdapter, EditorAgentAttachment } from '../../../agent'
import { bindModelAnimTabRpcContext } from '../../../views/editor-window-rpc'
import { createRichModelAnimAdapter, openModelAnimAgent } from '../model-anim-agent-adapter'
import type { AnimLayersApi } from './anim-efficiency-handlers'
import type { UseModelAnimContextReturn } from './use-model-anim-context'
import { createModelAnimKeyListener } from './use-model-anim-dock-sync'
import type { UseModelAnimDraftReturn } from './use-model-anim-draft'
import { createModelAnimBarEvents, type useModelAnimSession } from './use-model-anim-session'

type ModelAnimSessionApi = ReturnType<typeof useModelAnimSession>
import type { useModelAnimViewport } from './use-model-anim-viewport'
import type { useModelAnimWorkbenchExtensions } from './use-model-anim-workbench-extensions'
import type { UseRigPhysicsReturn } from './use-rig-physics'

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
    fallbackAdapter: opts.ext.agentAdapter,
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
