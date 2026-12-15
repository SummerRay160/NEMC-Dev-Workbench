<script setup lang="ts">
/** JSON UI Design 编辑器主视图：编辑域栏 + 动作栏 + 四区可交互拖拽停靠布局 + 离线画布与状态栏。 */
import { computed, inject, onBeforeUnmount, onMounted, provide, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  EditorTabSummary,
  JsonUiMutationInput,
  ProjectAssetEntry
} from '../../../../../../shared/dto/studio-editor'
import type { EditorAgentAdapter, EditorAgentAttachment } from '../../agent'
import EditorDomainBar, { type EditorDomainId } from '../../components/EditorDomainBar.vue'
import { STUDIO_PLUGIN_SLOTS_KEY } from '../../components/plugin-slots'
import { DockSplitter, useDockLayout, type DockPanelId, type DockSlot } from '../../dock'
import { JsonUiCanvas } from './canvas'
import JsonUiActionBar from './JsonUiActionBar.vue'
import JsonUiDockSlot from './JsonUiDockSlot.vue'
import { createJsonUiAgentAdapter } from './jsonui-agent-adapter'
import {
  STUDIO_PROJECT_FONTS_KEY,
  STUDIO_PROJECT_TEXTURES_KEY,
  useProjectFonts,
  useProjectTextures
} from './rendering'
import { createNodePreviewHost, JSONUI_NODE_PREVIEW_HOST_KEY } from './tree'
import { useJsonUiEditor } from './use-jsonui-editor'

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
const ed = useJsonUiEditor(
  toRef(props, 'tabId'),
  toRef(props, 'projectId'),
  toRef(props, 'activeFilePath')
)
const canvasRef = ref<InstanceType<typeof JsonUiCanvas> | null>(null)
const captureMode = ref(false)
const agentAdapter = createJsonUiAgentAdapter({
  projectId: () => props.projectId,
  tabId: () => props.tabId,
  activeFilePath: () => props.activeFilePath,
  scene: () => ed.scene.value,
  selectedPath: () => ed.selectedPath.value,
  renderQuery: () => ed.renderQuery(),
  projectFiles: () => props.projectFiles,
  captureCanvasImage: () => canvasRef.value?.captureFullImage() ?? null,
  onStartRegionCapture: () => {
    captureMode.value = true
  },
  onSelectNode: (nodePath) => {
    const s = ed.scene.value
    if (!s) return false
    const norm = nodePath.startsWith('/') ? nodePath : `/${nodePath}`
    const hit = s.nodes.find((n) => n.path === norm) ?? s.nodes.find((n) => n.path.endsWith(norm))
    if (!hit) return false
    ed.selectFromTree(hit.path)
    return true
  },
  onOpenFile: (filePath) => emit('openFile', filePath),
  onRevealFile: (filePath) => emit('revealFile', filePath)
})

function onCaptureShortcut(e: KeyboardEvent): void {
  if (e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'r') return
  const el = e.target as HTMLElement | null
  if (
    el?.closest(
      'input, textarea, [contenteditable], .agent-panel, .n-modal, .n-popover, .n-dropdown'
    )
  ) {
    return
  }
  e.preventDefault()
  captureMode.value = !captureMode.value
}

onMounted(() => {
  emit('registerAdapter', agentAdapter)
  window.addEventListener('keydown', onCaptureShortcut)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onCaptureShortcut)
  emit('unregisterAdapter', agentAdapter)
})

const projectIdRef = toRef(props, 'projectId')
const fonts = inject(STUDIO_PROJECT_FONTS_KEY, null) ?? useProjectFonts(projectIdRef)
const textures = inject(STUDIO_PROJECT_TEXTURES_KEY, null) ?? useProjectTextures(projectIdRef)
provide(
  JSONUI_NODE_PREVIEW_HOST_KEY,
  createNodePreviewHost({ scene: ed.scene, renderQuery: ed.renderQuery, fonts, textures })
)
const dock = useDockLayout()
watch(
  () => ed.scene.value,
  (s) => {
    if (s?.labels.length) void fonts.ensureGlyphPagesForLabels(s.labels)
    if (s?.drawOps?.length) void textures.ensureTexturesForDrawOps(s.drawOps)
  },
  { immediate: true }
)
const activeDomain: EditorDomainId = 'jsonui'
const pluginSlots = inject(STUDIO_PLUGIN_SLOTS_KEY, null)
const leftColRef = ref<HTMLDivElement | null>(null)

function handleDomainUpdate(domain: EditorDomainId): void {
  if (domain !== 'jsonui') emit('switchDomain', domain)
}

function handleJumpSource(filePath: string, nodePath: string): void {
  const norm = (p: string | null): string => (p ?? '').replaceAll('\\', '/').toLowerCase()
  if (norm(filePath) === norm(props.activeFilePath)) {
    ed.selectFromTree(nodePath)
    return
  }
  emit('openFile', filePath, nodePath)
}

function handleMutate(mutation: JsonUiMutationInput, targetFile?: string): void {
  if (targetFile) {
    void ed.mutate(mutation, targetFile)
    return
  }
  const normalized: JsonUiMutationInput =
    mutation.kind === 'add' || mutation.kind === 'paste'
      ? { ...mutation, parentPath: ed.resolveTargetPath(mutation.parentPath) }
      : mutation.kind === 'move'
        ? {
            ...mutation,
            targetPath: ed.resolveTargetPath(mutation.targetPath),
            newParentPath:
              mutation.newParentPath === '/' ? '/' : ed.resolveTargetPath(mutation.newParentPath)
          }
        : { ...mutation, targetPath: ed.resolveTargetPath(mutation.targetPath) }
  void ed.mutate(normalized)
}

const slotSharedProps = computed(() => ({
  draggingPanel: dock.draggingPanel.value,
  nodes: ed.scene.value?.tree ?? [],
  sceneNodes: ed.scene.value?.nodes ?? [],
  selectedPath: ed.selectedPath.value,
  selectedEditable: ed.selectedEditable.value,
  selectedSceneNode: ed.selectedSceneNode.value,
  editablePaths: ed.editablePaths.value,
  fallbackEditable: ed.nearestEditable.value,
  unlockedSource: ed.unlockedSource.value,
  addTargetPath: ed.addTargetPath.value,
  hasScreen: ed.hasTopLevelScreen.value,
  hasClipboard: ed.hasClipboard.value,
  diagnostics: ed.scene.value?.diagnostics ?? [],
  projectFiles: props.projectFiles,
  activeFilePath: props.activeFilePath
}))

const slotEvents = {
  dragStart: (id: DockPanelId) => {
    dock.draggingPanel.value = id
  },
  dragEnd: () => {
    dock.draggingPanel.value = null
  },
  dropPanel: (id: DockPanelId, slot: DockSlot) => dock.movePanel(id, slot),
  toggleCollapse: (id: DockPanelId) => dock.toggleCollapse(id),
  select: (p: string | null) => ed.selectFromTree(p),
  hover: (p: string | null) => {
    ed.hoveredPath.value = p
  },
  mutate: handleMutate,
  copy: (p: string) => ed.copyNode(p),
  cut: (p: string) => ed.cutNode(p),
  paste: (p: string) => ed.pasteNode(p),
  jumpSource: handleJumpSource,
  unlockSource: (fp: string, np: string) => ed.unlockSource(fp, np),
  saveSource: () => ed.saveUnlockedSource(),
  exitInlineEdit: () => ed.exitUnlockedSource(),
  openFile: (fp: string, sel?: string) => emit('openFile', fp, sel),
  revealFile: (fp: string) => emit('revealFile', fp),
  openExternal: (fp: string) => emit('openExternal', fp),
  openLauncher: () => emit('openLauncher'),
  sendToAgent: (att: EditorAgentAttachment, draft?: string) => emit('sendToAgent', att, draft)
}

const leftTopStyle = computed(() => {
  const topCollapsed = dock.layout.value.collapsed[dock.layout.value.slots.leftTop]
  const bottomCollapsed = dock.layout.value.collapsed[dock.layout.value.slots.leftBottom]
  if (topCollapsed) return { flex: '0 0 auto' }
  if (bottomCollapsed) return { flex: '1 1 0%' }
  return { flex: `${dock.layout.value.leftTopRatio} 1 0%` }
})

const leftBottomStyle = computed(() => {
  const topCollapsed = dock.layout.value.collapsed[dock.layout.value.slots.leftTop]
  const bottomCollapsed = dock.layout.value.collapsed[dock.layout.value.slots.leftBottom]
  if (bottomCollapsed) return { flex: '0 0 auto' }
  if (topCollapsed) return { flex: '1 1 0%' }
  return { flex: `${1 - dock.layout.value.leftTopRatio} 1 0%` }
})

const bottomStyle = computed(() => {
  const collapsed = dock.layout.value.collapsed[dock.layout.value.slots.bottom]
  return collapsed ? { height: 'auto' } : { height: `${dock.layout.value.bottomHeight}px` }
})

function onLeftSplitDelta(delta: number): void {
  dock.resizeLeftSplit(delta, leftColRef.value?.clientHeight ?? 0)
}
</script>

<template>
  <div class="jsonui-editor">
    <EditorDomainBar
      :active-domain="activeDomain"
      :show-left="dock.layout.value.showLeft"
      :show-bottom="dock.layout.value.showBottom"
      :show-right="dock.layout.value.showRight"
      :plugin-domains="pluginSlots?.pluginDomains.value"
      @update:active-domain="handleDomainUpdate"
      @toggle-region="dock.toggleRegion"
      @reset-layout="dock.resetLayout"
    />

    <JsonUiActionBar
      :scene="ed.scene.value"
      :viewport="ed.viewport.value"
      :gui-scale-modifier="ed.guiScaleModifier.value"
      :ui-viewport="ed.uiViewport.value"
      :phone-bezel="ed.phoneBezel.value"
      :selected-ref="ed.selectedRef.value"
      :scenario="ed.scenario.value"
      :user-zoom="ed.userZoom.value"
      :show-anchors="ed.showAnchors.value"
      :capture-mode="captureMode"
      @update:viewport="(v) => (ed.viewport.value = v)"
      @update:gui-scale-modifier="(v) => (ed.guiScaleModifier.value = v)"
      @update:phone-bezel="(v) => (ed.phoneBezel.value = v)"
      @update:selected-ref="(v) => (ed.selectedRef.value = v)"
      @update:scenario="(v) => (ed.scenario.value = v)"
      @update:show-anchors="(v) => (ed.showAnchors.value = v)"
      @update:capture-mode="(v) => (captureMode = v)"
      @undo="ed.undo"
      @redo="ed.redo"
      @save="ed.save"
      @reload="ed.reload"
      @step-zoom="ed.stepZoom"
      @reset-zoom="ed.resetZoom"
    />

    <div class="workbench">
      <Transition name="nw-side-left">
        <div v-if="dock.layout.value.showLeft" class="workbench__edge">
          <div
            ref="leftColRef"
            class="workbench__left"
            :style="{ width: `${dock.layout.value.leftWidth}px` }"
          >
            <div class="workbench__slot" :style="leftTopStyle">
              <JsonUiDockSlot
                v-bind="slotSharedProps"
                slot-name="leftTop"
                :panel-id="dock.layout.value.slots.leftTop"
                :collapsed="dock.layout.value.collapsed[dock.layout.value.slots.leftTop]"
                v-on="slotEvents"
              />
            </div>
            <DockSplitter direction="horizontal" @delta="onLeftSplitDelta" />
            <div class="workbench__slot" :style="leftBottomStyle">
              <JsonUiDockSlot
                v-bind="slotSharedProps"
                slot-name="leftBottom"
                :panel-id="dock.layout.value.slots.leftBottom"
                :collapsed="dock.layout.value.collapsed[dock.layout.value.slots.leftBottom]"
                v-on="slotEvents"
              />
            </div>
          </div>
          <DockSplitter direction="vertical" @delta="dock.resizeLeft" />
        </div>
      </Transition>

      <div class="workbench__center">
        <JsonUiCanvas
          ref="canvasRef"
          :scene="ed.scene.value"
          :selected-path="ed.selectedPath.value"
          :hovered-path="ed.hoveredPath.value"
          :highlighted-paths="ed.highlightedPaths.value"
          :editable-paths="ed.editablePaths.value"
          :resolve-target-path="ed.resolveTargetPath"
          :drop-target-path="ed.addTargetPath.value"
          :ui-viewport="ed.uiViewport.value"
          :phone-bezel="ed.phoneBezel.value"
          :zoom="ed.effectiveZoom.value"
          :show-anchors="ed.showAnchors.value"
          :capture-mode="captureMode"
          :font-version="fonts.fontVersion.value"
          :fonts="fonts.provider"
          :texture-version="textures.textureVersion.value"
          :textures="textures.provider"
          @select="(p) => (ed.selectedPath.value = p)"
          @hover="(p) => (ed.hoveredPath.value = p)"
          @mutate="ed.mutate"
          @step-zoom="ed.stepZoom"
          @fit-zoom="ed.applyAutoFit"
          @capture-region="(att) => emit('sendToAgent', att)"
          @exit-capture-mode="captureMode = false"
        />

        <Transition name="nw-reveal">
          <div v-if="dock.layout.value.showBottom" class="workbench__bottom-group">
            <DockSplitter direction="horizontal" @delta="dock.resizeBottom" />
            <div class="workbench__bottom" :style="bottomStyle">
              <JsonUiDockSlot
                v-bind="slotSharedProps"
                slot-name="bottom"
                :panel-id="dock.layout.value.slots.bottom"
                :collapsed="dock.layout.value.collapsed[dock.layout.value.slots.bottom]"
                v-on="slotEvents"
              />
            </div>
          </div>
        </Transition>
      </div>

      <Transition name="nw-side">
        <div v-if="dock.layout.value.showRight" class="workbench__edge">
          <DockSplitter direction="vertical" @delta="dock.resizeRight" />
          <div class="workbench__right" :style="{ width: `${dock.layout.value.rightWidth}px` }">
            <JsonUiDockSlot
              v-bind="slotSharedProps"
              slot-name="right"
              :panel-id="dock.layout.value.slots.right"
              :collapsed="dock.layout.value.collapsed[dock.layout.value.slots.right]"
              v-on="slotEvents"
            />
          </div>
        </div>
      </Transition>
    </div>

    <footer v-if="ed.scene.value" class="jsonui-editor__status">
      <span>{{ ed.selectedPath.value ?? ed.scene.value.ref }}</span>
      <span>{{ t('studioEditor.canvas.nodesCount', { n: ed.scene.value.nodes.length }) }}</span>
      <span>{{ t('studioEditor.canvas.undoCount', { n: ed.scene.value.undoCount }) }}</span>
      <span class="jsonui-editor__status-ms">
        {{ t('studioEditor.canvas.renderMs', { ms: ed.scene.value.renderMs }) }}
      </span>
    </footer>
  </div>
</template>

<style scoped>
.jsonui-editor {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.workbench {
  flex: 1;
  display: flex;
  min-height: 0;
  overflow: hidden;
}
.workbench__edge {
  display: flex;
  min-height: 0;
  flex-shrink: 0;
  overflow: hidden;
}
.workbench__left,
.workbench__slot,
.workbench__center,
.workbench__bottom-group,
.workbench__bottom,
.workbench__right {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}
.workbench__left,
.workbench__bottom-group,
.workbench__bottom,
.workbench__right {
  flex-shrink: 0;
}
.workbench__center {
  flex: 1;
  min-width: 240px;
}
.jsonui-editor__status {
  height: var(--nw-h-sm);
  padding: 0 var(--nw-sp-3);
  background: var(--nw-bg-base);
  border-top: 1px solid var(--nw-border);
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  flex-shrink: 0;
}
.jsonui-editor__status-ms {
  margin-left: auto;
}
</style>
