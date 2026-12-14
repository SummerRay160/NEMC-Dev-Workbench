<script setup lang="ts">
/** 纹理检视与基础编辑视图：最近邻缩放预览、像素工具、撤销保存与快捷绑定。 */
import { computed, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EditorTabSummary } from '../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { useBlockbenchOpen } from '../composables/use-blockbench-open'
import { useTextureInspector } from '../composables/use-texture-inspector'
import { drawTextureInspectorCanvas } from './texture-canvas-draw'
import TextureQuickBindDialog from './TextureQuickBindDialog.vue'
import TextureSidePanel from './TextureSidePanel.vue'
import TextureToolbar from './TextureToolbar.vue'

const props = defineProps<{
  readonly tabId: string
  readonly projectId: string | null
  readonly active: boolean
  readonly openTabs: readonly EditorTabSummary[]
}>()

const emit = defineEmits<{
  openFile: [filePath: string]
}>()

const { t } = useI18n()
const tex = useTextureInspector({
  tabId: toRef(props, 'tabId'),
  active: toRef(props, 'active')
})

const canOpenBlockbench = computed(() =>
  Boolean(
    props.projectId && tex.inspect.value?.filePath && tex.inspect.value.assetKind === 'texture'
  )
)
const { opening: openingBlockbench, openInBlockbench } = useBlockbenchOpen({
  projectId: () => props.projectId,
  filePath: () => tex.inspect.value?.filePath ?? null,
  dirty: () => tex.dirty.value,
  save: tex.save,
  canOpen: () => canOpenBlockbench.value
})

const canvasRef = ref<HTMLCanvasElement | null>(null)
const showBindModal = ref(false)
const painting = ref(false)

const activeToolLabel = computed(() => {
  const map: Record<string, string> = {
    inspect: t('studioEditor.modelAnim.texInspector.toolPreview'),
    pencil: t('studioEditor.modelAnim.texInspector.toolPencil'),
    eraser: t('studioEditor.modelAnim.texInspector.toolEraser'),
    eyedropper: t('studioEditor.modelAnim.texInspector.toolEyedropper')
  }
  return map[tex.tool.value] ?? tex.tool.value
})

const pixelDims = computed(() => ({
  w: tex.buffer.value?.width ?? tex.inspect.value?.width ?? 0,
  h: tex.buffer.value?.height ?? tex.inspect.value?.height ?? 0
}))

const bindableTabs = computed(() =>
  props.openTabs.filter(
    (tab) =>
      tab.tabId !== props.tabId &&
      (tab.kind === 'jsonui' || tab.editorSubmode !== 'texture_inspector')
  )
)

function redraw(): void {
  if (!canvasRef.value) return
  drawTextureInspectorCanvas({
    canvas: canvasRef.value,
    buffer: tex.buffer.value,
    zoom: tex.zoom.value,
    frameIndex: tex.frameIndex.value,
    totalFrames: tex.totalFrames.value,
    nineSlice: tex.nineSlice.value
  })
}

function canvasPixelCoords(e: PointerEvent): { readonly x: number; readonly y: number } | null {
  const c = canvasRef.value
  const buf = tex.buffer.value
  if (!c || !buf) return null
  const rect = c.getBoundingClientRect()
  return {
    x: Math.floor((e.clientX - rect.left) / Math.max(1, tex.zoom.value)),
    y: Math.floor((e.clientY - rect.top) / Math.max(1, tex.zoom.value))
  }
}

function onPointerDown(e: PointerEvent): void {
  if (tex.tool.value === 'inspect') return
  const coords = canvasPixelCoords(e)
  if (!coords) return
  painting.value = true
  if (tex.paintPixelLocal(coords.x, coords.y)) redraw()
}

function onPointerMove(e: PointerEvent): void {
  if (!painting.value) return
  const coords = canvasPixelCoords(e)
  if (coords && tex.paintPixelLocal(coords.x, coords.y)) redraw()
}

function onPointerUp(): void {
  if (!painting.value) return
  painting.value = false
  if (tex.tool.value === 'pencil' || tex.tool.value === 'eraser') void tex.commitCurrentPixels()
}

async function handleBindTab(tab: EditorTabSummary): Promise<void> {
  if (await tex.quickBindToTab(tab.tabId, tab.title)) showBindModal.value = false
}

watch(
  [
    () => tex.buffer.value,
    () => tex.zoom.value,
    () => tex.frameIndex.value,
    () => tex.nineSlice.value
  ],
  redraw
)
let themeObserver: MutationObserver | null = null
onMounted(() => {
  redraw()
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    themeObserver = new MutationObserver(() => redraw())
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme']
    })
  }
})
onBeforeUnmount(() => {
  themeObserver?.disconnect()
  themeObserver = null
})
</script>

<template>
  <div class="tex-view">
    <TextureToolbar
      :can-undo="tex.canUndo.value"
      :can-redo="tex.canRedo.value"
      :tool="tex.tool.value"
      :brush-color="tex.brushColor.value"
      :zoom="tex.zoom.value"
      :has-texture-ref="Boolean(tex.inspect.value?.textureRef)"
      :dirty="tex.dirty.value"
      :can-open-blockbench="canOpenBlockbench"
      :opening-blockbench="openingBlockbench"
      @undo="tex.undo"
      @redo="tex.redo"
      @update:tool="(v) => (tex.tool.value = v)"
      @update:brush-color="(v) => (tex.brushColor.value = v)"
      @update:zoom="(v) => (tex.zoom.value = v)"
      @flip-h="tex.flipHorizontal"
      @flip-v="tex.flipVertical"
      @crop-square="tex.cropSquare"
      @open-bind="showBindModal = true"
      @save="tex.save"
      @open-in-blockbench="openInBlockbench"
    />

    <div class="tex-view__body">
      <div class="tex-view__stage">
        <canvas
          ref="canvasRef"
          class="tex-view__canvas"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointerleave="onPointerUp"
        />
      </div>

      <TextureSidePanel
        :inspect="tex.inspect.value"
        :buffer="tex.buffer.value"
        :sidecar-text="tex.sidecarText.value"
        :total-frames="tex.totalFrames.value"
        :frame-index="tex.frameIndex.value"
        :playing-frames="tex.playingFrames.value"
        :nine-slice="tex.nineSlice.value"
        :pbr-channels="tex.pbrChannels.value"
        @toggle-frame-play="tex.toggleFramePlay"
        @apply-nine-slice="tex.applyNineSlice"
        @commit-sidecar="tex.commitSidecar"
        @open-file="(fp) => emit('openFile', fp)"
      />
    </div>

    <footer class="tex-view__status">
      <MarqueeText
        class="tex-view__status-ref"
        :text="tex.inspect.value?.textureRef || tex.inspect.value?.filePath || ''"
      />
      <span>
        {{
          t('studioEditor.modelAnim.texInspector.pixelsCount', { w: pixelDims.w, h: pixelDims.h })
        }}
      </span>
      <span>{{ `${tex.zoom.value}x` }}</span>
      <span>
        {{ t('studioEditor.modelAnim.texInspector.toolActive', { tool: activeToolLabel }) }}
      </span>
      <span class="tex-view__status-undo">
        {{ t('studioEditor.modelAnim.status.undoCount', { n: tex.undoCount.value }) }}
      </span>
    </footer>

    <TextureQuickBindDialog
      :show="showBindModal"
      :bindable-tabs="bindableTabs"
      @close="showBindModal = false"
      @select-tab="handleBindTab"
    />
  </div>
</template>

<style scoped>
.tex-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.tex-view__body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
.tex-view__stage {
  flex: 1;
  min-width: 0;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--nw-bg-base);
}
.tex-view__canvas {
  border: 1px solid var(--nw-border-strong);
  image-rendering: pixelated;
  cursor: crosshair;
}
.tex-view__status {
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
.tex-view__status-ref {
  min-width: 0;
  max-width: 340px;
  flex-shrink: 1;
}
.tex-view__status-undo {
  margin-left: auto;
  flex-shrink: 0;
}
</style>
