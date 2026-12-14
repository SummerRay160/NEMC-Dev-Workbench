<script setup lang="ts">
/** 模型、动作与纹理编辑器主视图：单 WebGL2 宿主、停靠布局、全局快捷键、3D 视口与状态栏。 */
import { computed, inject, onBeforeUnmount, onMounted, ref, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMessage } from 'naive-ui'
import type {
  EditorTabSummary,
  ProjectAssetEntry
} from '../../../../../../shared/dto/studio-editor'
import type { EditorAgentAdapter, EditorAgentAttachment } from '../../agent'
import EditorDomainBar, { type EditorDomainId } from '../../components/EditorDomainBar.vue'
import { DockSplitter, useModelAnimDockLayout } from '../../dock'
import ModelActionBar from './components/ModelActionBar.vue'
import ModelAnimDockSlot from './components/ModelAnimDockSlot.vue'
import ModelAnimDraftBanner from './components/ModelAnimDraftBanner.vue'
import ModelAnimEditorOverlays from './components/ModelAnimEditorOverlays.vue'
import ModelStatusFooter from './components/ModelStatusFooter.vue'
import ModelViewportCanvas from './components/ModelViewportCanvas.vue'
import { useAnimLayers } from './composables/use-anim-layers'
import { useBlockbenchOpen } from './composables/use-blockbench-open'
import { useControllerPreview } from './composables/use-controller-preview'
import { useModelAnimContext } from './composables/use-model-anim-context'
import {
  useModelAnimDockSync,
  useModelAnimViewBindings
} from './composables/use-model-anim-dock-sync'
import { useModelAnimDraft } from './composables/use-model-anim-draft'
import { useModelAnimSession } from './composables/use-model-anim-session'
import { useModelAnimViewActions } from './composables/use-model-anim-view-actions'
import { useModelAnimViewport } from './composables/use-model-anim-viewport'
import {
  createPhysicsViewportBridge,
  createRigPhysicsForEditor,
  createViewportExtensionsInput,
  useModelAnimWorkbenchExtensions
} from './composables/use-model-anim-workbench-extensions'
import {
  createWebGLRendererHost,
  STUDIO_WEBGL_HOST_KEY,
  type ExtendedWebGLRendererHost
} from './rendering'
import TextureInspectorView from './texture-inspector/TextureInspectorView.vue'

const props = defineProps<{
  readonly tabId: string
  readonly projectId: string | null
  readonly projectFiles: readonly ProjectAssetEntry[]
  readonly activeFilePath: string | null
  readonly openTabs?: readonly EditorTabSummary[]
}>()

const emit = defineEmits<{
  openFile: [filePath: string, initialSelectedPath?: string]
  revealFile: [filePath: string]
  openExternal: [filePath: string]
  openLauncher: []
  switchDomain: [domain: EditorDomainId]
  registerAdapter: [adapter: EditorAgentAdapter]
  unregisterAdapter: [adapter: EditorAgentAdapter]
  sendToAgent: [attachment: EditorAgentAttachment, draft?: string]
}>()

const { t } = useI18n()
const message = useMessage()

const injectedHost = inject(STUDIO_WEBGL_HOST_KEY, null)
const ownedHost = injectedHost ? null : createWebGLRendererHost()
const webglHost = (injectedHost ?? ownedHost) as ExtendedWebGLRendererHost

const tabIdRef = toRef(props, 'tabId')
const projectIdRef = toRef(props, 'projectId')
const initialSubmode = computed(
  () => props.openTabs?.find((tab) => tab.tabId === props.tabId)?.editorSubmode
)
const session = useModelAnimSession({
  tabId: tabIdRef,
  projectId: projectIdRef,
  initialSubmode,
  textureCache: webglHost.textureCache,
  onSelectedPathSync: (p) =>
    vp.updateTabState({ selectedNodeIds: p ? [p] : [], selectedFaceDir: null })
})
const ctx = useModelAnimContext({
  tabId: tabIdRef,
  projectId: projectIdRef,
  projectFiles: toRef(props, 'projectFiles'),
  activeFilePath: toRef(props, 'activeFilePath'),
  session,
  webglHost
})
const animLayers = useAnimLayers(tabIdRef)
const controllerPreview = useControllerPreview({
  controllers: ctx.effectiveControllers,
  clips: ctx.effectiveClips,
  shortNameBindings: ctx.effectiveShortNameBindings
})
const vpBox: { current: ReturnType<typeof useModelAnimViewport> | null } = { current: null }
const rigPhysics = createRigPhysicsForEditor({
  projectId: projectIdRef,
  submode: session.submode,
  session,
  context: ctx,
  animLayers,
  webglHost,
  tabId: tabIdRef,
  getViewport: () => vpBox.current
})
ctx.bindRenderDoc(rigPhysics.effectiveRenderDoc)
const physicsBridge = createPhysicsViewportBridge()
const vp = useModelAnimViewport({
  host: webglHost,
  tabId: tabIdRef,
  projectId: projectIdRef,
  submode: session.submode,
  doc: rigPhysics.effectiveRenderDoc,
  sourceDoc: ctx.effectiveDoc,
  profile: ctx.effectiveProfile,
  clips: ctx.effectiveClips,
  threeTextures: ctx.effectiveThreeTextures,
  pixelDataMap: ctx.effectivePixelDataMap,
  textureVersion: ctx.effectiveTextureVersion,
  attachments: ctx.rigAttachments.attachments,
  canEditModel: () => ctx.canEditModel.value,
  onCommitDoc: ctx.commitDoc,
  onCommitClips: ctx.commitClips,
  extensions: createViewportExtensionsInput({
    animLayers,
    controllerPreview,
    rigPhysics,
    physicsBridge,
    timelineMode: ctx.timelineMode,
    onSuggestUnlockPosition: (bone) =>
      message.info(t('studioEditor.modelAnim.tools.motionTrailUnlockHint', { bone }))
  })
})
vpBox.current = vp
ctx.bindViewport(vp)
const draft = useModelAnimDraft({
  tabId: tabIdRef,
  session,
  ctx,
  rigPhysics,
  webglHost,
  renderDoc: rigPhysics.effectiveRenderDoc,
  currentTime: computed(() => vp.tabState.value.timeline.currentTime),
  activeClipId: computed(() => vp.tabState.value.timeline.clipId),
  overlayRevision: physicsBridge.revision,
  projectFiles: toRef(props, 'projectFiles')
})

const dock = useModelAnimDockLayout()
const dockSync = useModelAnimDockSync({
  dock,
  submode: session.submode,
  tabState: vp.tabState,
  updateTabState: vp.updateTabState
})
const slotBind = (slotName: 'leftTop' | 'leftBottom' | 'bottom' | 'right') => {
  const panelId = dock.layout.value.slots[slotName]
  return {
    ...ext.slotSharedProps.value,
    slotName,
    panelId,
    collapsed: dock.layout.value.collapsed[panelId],
    modelContext: ctx
  }
}
const leftColRef = ref<HTMLDivElement | null>(null)
const actionBarRef = ref<InstanceType<typeof ModelActionBar> | null>(null)
const overlaysRef = ref<InstanceType<typeof ModelAnimEditorOverlays> | null>(null)
const rigDrawerFloating = ref(false)

const { opening: openingBlockbench, openInBlockbench } = useBlockbenchOpen({
  projectId: () => props.projectId,
  filePath: () => props.activeFilePath,
  dirty: () => ctx.dirty.value,
  save: ctx.save
})

const ext = useModelAnimWorkbenchExtensions({
  props,
  webglHost,
  session,
  context: ctx,
  dock,
  dockSync,
  animLayers,
  controllerPreview,
  vp,
  rigPhysics,
  physicsBridge,
  onOpenFile: (fp) => emit('openFile', fp),
  onRevealFile: (fp) => emit('revealFile', fp),
  onSendToAgent: (att, draft) => emit('sendToAgent', att, draft)
})

const { activeRenderDoc, overlayBind, agentAdapter, barEvents, onGlobalKeyDown } =
  useModelAnimViewActions({
    props,
    tabIdRef,
    session,
    ctx,
    rigPhysics,
    vp,
    animLayers,
    draft,
    ext,
    rigDrawerFloating,
    openDraftDiff: () => void overlaysRef.value?.openDraftDiff(),
    openValidatedSave: () => overlaysRef.value?.openValidatedSave() ?? ctx.save(),
    openInBlockbench,
    onOpenFile: (fp) => emit('openFile', fp),
    onRevealFile: (fp) => emit('revealFile', fp),
    onSendToAgent: (att) => emit('sendToAgent', att)
  })

const { statusRigLabel, statusBoneMatch, actionBarProps, viewportCanvasProps } =
  useModelAnimViewBindings({
    session,
    ctx,
    vp,
    actionBarOverlayProps: ext.actionBarOverlayProps,
    canOpenBlockbench: computed(() => Boolean(props.projectId && props.activeFilePath)),
    openingBlockbench,
    t
  })
onMounted(
  () => (emit('registerAdapter', agentAdapter), window.addEventListener('keydown', onGlobalKeyDown))
)
onBeforeUnmount(() => {
  void ctx.mountedAnim.flushSyncToMain()
  void rigPhysics.flushPendingSave()
  window.removeEventListener('keydown', onGlobalKeyDown)
  emit('unregisterAdapter', agentAdapter)
  ownedHost?.dispose()
})
</script>

<template>
  <div class="ma-editor ma-col ma-flex1">
    <EditorDomainBar
      active-domain="model_anim"
      :show-left="dock.layout.value.showLeft"
      :show-bottom="dock.layout.value.showBottom"
      :show-right="dock.layout.value.showRight"
      @update:active-domain="(d) => d !== 'model_anim' && emit('switchDomain', d)"
      @toggle-region="dockSync.handleToggleRegion"
      @reset-layout="dockSync.handleResetLayout"
    />
    <TextureInspectorView
      v-if="session.submode.value === 'texture_inspector'"
      :tab-id="tabId"
      :project-id="projectId"
      :active="session.submode.value === 'texture_inspector'"
      :open-tabs="openTabs ?? []"
      @open-file="(fp) => emit('openFile', fp)"
    />
    <template v-else>
      <ModelActionBar
        ref="actionBarRef"
        v-bind="actionBarProps"
        :has-draft="draft.hasDraft.value"
        :draft-overlay-visible="draft.overlayVisible.value"
        v-on="barEvents"
      />
      <div class="ma-work ma-row ma-flex1">
        <Transition name="nw-side-left">
          <div v-if="dock.layout.value.showLeft" class="ma-work__edge ma-row ma-shrink0">
            <div
              ref="leftColRef"
              class="ma-work__left ma-col ma-shrink0"
              :style="{ width: `${dock.layout.value.leftWidth}px` }"
            >
              <div class="ma-work__slot ma-col" :style="dockSync.leftTopStyle.value">
                <ModelAnimDockSlot v-bind="slotBind('leftTop')" v-on="ext.slotEvents" />
              </div>
              <DockSplitter
                direction="horizontal"
                @delta="(d) => dock.resizeLeftSplit(d, leftColRef?.clientHeight ?? 0)"
              />
              <div class="ma-work__slot ma-col" :style="dockSync.leftBottomStyle.value">
                <ModelAnimDockSlot v-bind="slotBind('leftBottom')" v-on="ext.slotEvents" />
              </div>
            </div>
            <DockSplitter direction="vertical" @delta="dock.resizeLeft" />
          </div>
        </Transition>
        <div class="ma-work__center ma-col ma-flex1">
          <ModelAnimDraftBanner
            :comparison="draft.comparison.value"
            :overlay-visible="draft.overlayVisible.value"
            :applying="draft.applying.value"
            @update:overlay-visible="draft.setOverlayVisible"
            @compare="() => void overlaysRef?.openDraftDiff()"
            @apply="() => void overlaysRef?.applyDraftWithConfirm()"
            @discard="() => void overlaysRef?.discardDraftWithNotify()"
          />
          <div class="ma-work__vp-row ma-row ma-flex1">
            <ModelViewportCanvas
              v-bind="viewportCanvasProps"
              @mount-viewport="vp.mountViewport"
              @unmount-viewport="vp.unmountViewport"
              @resize-viewport="vp.resizeViewport"
              @pick-project-rig="() => actionBarRef?.openPreviewRigPicker()"
              @use-builtin-rig="(v) => void ctx.previewRig.selectBuiltinPlayer(v)"
              @import-external-rig="() => void ctx.previewRig.pickExternalPreviewModel()"
            />
            <ModelAnimEditorOverlays placement="docked" v-bind="overlayBind" />
          </div>
          <Transition name="nw-reveal">
            <div v-if="dock.layout.value.showBottom" class="ma-work__bot-wrap ma-col ma-shrink0">
              <DockSplitter direction="horizontal" @delta="dock.resizeBottom" />
              <div class="ma-work__bot ma-col ma-shrink0" :style="dockSync.bottomStyle.value">
                <ModelAnimDockSlot v-bind="slotBind('bottom')" v-on="ext.slotEvents" />
              </div>
            </div>
          </Transition>
        </div>
        <Transition name="nw-side">
          <div v-if="dock.layout.value.showRight" class="ma-work__edge ma-row ma-shrink0">
            <DockSplitter direction="vertical" @delta="dock.resizeRight" />
            <div
              class="ma-work__right ma-col ma-shrink0"
              :style="{ width: `${dock.layout.value.rightWidth}px` }"
            >
              <ModelAnimDockSlot v-bind="slotBind('right')" v-on="ext.slotEvents" />
            </div>
          </div>
        </Transition>
        <ModelAnimEditorOverlays ref="overlaysRef" placement="floating" v-bind="overlayBind" />
      </div>
      <ModelStatusFooter
        v-if="ctx.hasModel.value && activeRenderDoc"
        :doc="activeRenderDoc"
        :profile="ctx.effectiveProfile.value"
        :tab-state="vp.tabState.value"
        :undo-count="ctx.undoCount.value"
        :slot-count="vp.slots.value.length"
        :active-viewport-index="vp.activeViewportIndex.value"
        :rig-source-label="statusRigLabel"
        :bone-match-text="statusBoneMatch"
      />
    </template>
  </div>
</template>

<style scoped>
.ma-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}
.ma-row {
  display: flex;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.ma-flex1 {
  flex: 1;
}
.ma-shrink0 {
  flex-shrink: 0;
}
.ma-work {
  position: relative;
}
.ma-work__center {
  min-width: 240px;
}
</style>
