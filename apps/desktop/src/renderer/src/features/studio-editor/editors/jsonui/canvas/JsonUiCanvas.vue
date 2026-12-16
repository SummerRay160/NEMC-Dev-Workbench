<script setup lang="ts">
/** JSON UI 离线交互画布：高 DPR 像素纹理与抗锯齿文字绘制、Ctrl+滚轮缩放、拖拽定位、框选截屏与控件投放。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  JsonUiMutationInput,
  JsonUiSceneNode,
  JsonUiSceneView
} from '../../../../../../../shared/dto/studio-editor'
import type { EditorAgentAttachment } from '../../../agent/adapter'
import { clearLabelBitmapCache, type FontProvider, type TextureProvider } from '../rendering'
import { captureCanvasFull, useCanvasMarqueeCapture } from './canvas-capture'
import { computeAnchorLine } from './math/canvas-geometry'
import { paintSceneToCanvas, releaseCanvasPaintCache } from './math/canvas-paint'
import JsonUiCanvasCaptureOverlay from './JsonUiCanvasCaptureOverlay.vue'
import JsonUiCanvasLayerMenu from './JsonUiCanvasLayerMenu.vue'
import JsonUiCanvasSelection from './JsonUiCanvasSelection.vue'
import JsonUiPhoneBezel from './JsonUiPhoneBezel.vue'
import { useCanvasInteractions } from './use-canvas-interactions'
import { useStageFitZoom } from './use-stage-fit-zoom'
import type { ComputedUiViewport } from './math/viewport-presets'

const props = defineProps<{
  readonly scene: JsonUiSceneView | null
  readonly selectedPath: string | null
  readonly hoveredPath: string | null
  readonly highlightedPaths?: readonly string[]
  readonly editablePaths: ReadonlySet<string>
  readonly resolveTargetPath: (scenePath: string) => string
  readonly dropTargetPath: string
  readonly uiViewport: ComputedUiViewport
  readonly phoneBezel: boolean
  readonly zoom: number
  readonly showAnchors: boolean
  readonly fontVersion: number
  readonly fonts?: FontProvider
  readonly textureVersion?: number
  readonly textures?: TextureProvider
  readonly captureMode?: boolean
}>()

const emit = defineEmits<{
  select: [path: string | null]
  hover: [path: string | null]
  mutate: [mutation: JsonUiMutationInput]
  stepZoom: [delta: number]
  fitZoom: [zoom: number]
  captureRegion: [attachment: EditorAgentAttachment]
  exitCaptureMode: []
}>()

const { t } = useI18n()
const stageRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const overlayRef = ref<HTMLDivElement | null>(null)

const { marqueeRect, marqueeTag, startMarquee } = useCanvasMarqueeCapture({
  canvasRef,
  overlayRef,
  getScene: () => props.scene,
  getZoom: () => props.zoom,
  isCaptureMode: () => Boolean(props.captureMode),
  formatRegionLabel: (params) => t('studioEditor.canvas.marqueeRegionLabel', params),
  onCapture: (att) => emit('captureRegion', att),
  onExit: () => emit('exitCaptureMode')
})

const {
  dragPreview,
  isControlDragOver,
  layerMenu,
  closeLayerMenu,
  selectLayer,
  startDrag,
  onMouseDown,
  onDoubleClick,
  onContextMenu,
  onMouseMove,
  onMouseLeave,
  onControlDragOver,
  onControlDragLeave,
  onControlDrop
} = useCanvasInteractions({
  overlayRef,
  getScene: () => props.scene,
  getZoom: () => props.zoom,
  getSelectedPath: () => props.selectedPath,
  getHoveredPath: () => props.hoveredPath,
  getEditablePaths: () => props.editablePaths,
  getTextures: () => props.textures,
  resolveTargetPath: (p) => props.resolveTargetPath(p),
  getDropTargetPath: () => props.dropTargetPath,
  onSelect: (p) => emit('select', p),
  onHover: (p) => emit('hover', p),
  onMutate: (m) => emit('mutate', m)
})

function handleOverlayMouseDown(e: MouseEvent): void {
  if (props.captureMode) {
    e.preventDefault()
    startMarquee(e)
    return
  }
  onMouseDown(e)
}

function handleOverlayContextMenu(e: MouseEvent): void {
  if (props.captureMode) return
  onContextMenu(e)
}

defineExpose({
  captureFullImage: () => captureCanvasFull(canvasRef.value, props.scene)
})

const cssWidth = computed(() => Math.round((props.scene?.width ?? 640) * props.zoom))
const cssHeight = computed(() => Math.round((props.scene?.height ?? 360) * props.zoom))
const selectedNode = computed<JsonUiSceneNode | null>(
  () => props.scene?.nodes.find((n) => n.path === props.selectedPath) ?? null
)
const hoveredNode = computed<JsonUiSceneNode | null>(() =>
  props.hoveredPath && props.hoveredPath !== props.selectedPath
    ? (props.scene?.nodes.find((n) => n.path === props.hoveredPath) ?? null)
    : null
)
const highlightedNodes = computed<readonly JsonUiSceneNode[]>(() => {
  if (!props.highlightedPaths?.length || !props.scene) return []
  const set = new Set(props.highlightedPaths)
  return props.scene.nodes.filter((n) => set.has(n.path))
})
const canDragSelected = computed(() =>
  Boolean(
    selectedNode.value &&
    selectedNode.value.type !== 'screen' &&
    props.editablePaths.has(selectedNode.value.path)
  )
)
const anchorLine = computed(() => {
  const sel = selectedNode.value
  if (!props.showAnchors || !sel || !props.scene || !sel.parentPath) return null
  const parent = props.scene.nodes.find((n) => n.path === sel.parentPath)
  return parent ? computeAnchorLine({ sel, parent, dp: dragPreview.value, zoom: props.zoom }) : null
})

function paintCanvas(): void {
  if (!canvasRef.value || !props.scene) return
  paintSceneToCanvas(canvasRef.value, props.scene, {
    zoom: props.zoom,
    fonts: props.fonts,
    fontVersion: props.fontVersion,
    textures: props.textures
  })
}

const isPhoneBezel = computed(() => props.uiViewport.preset.isMobile && props.phoneBezel)
const frameStyle = computed(() => ({
  width: `${cssWidth.value}px`,
  height: `${cssHeight.value}px`,
  borderRadius: isPhoneBezel.value ? `${Math.max(12, Math.round(24 * props.zoom))}px` : undefined
}))

useStageFitZoom(
  stageRef,
  () => props.scene,
  (fit) => emit('fitZoom', fit)
)
watch(
  [() => props.scene, () => props.zoom, () => props.fontVersion, () => props.textureVersion],
  paintCanvas,
  {
    immediate: true,
    flush: 'post'
  }
)
onBeforeUnmount(() => {
  if (canvasRef.value) {
    canvasRef.value.width = 0
    canvasRef.value.height = 0
  }
  releaseCanvasPaintCache()
  clearLabelBitmapCache()
})

function onWheel(e: WheelEvent): void {
  closeLayerMenu()
  if (!e.ctrlKey && !e.metaKey) return
  e.preventDefault()
  emit('stepZoom', e.deltaY < 0 ? 0.15 : -0.15)
}

const metaRightText = computed(
  () =>
    `${t('studioEditor.canvas.uiUnitsMeta', {
      w: props.uiViewport.uiWidth,
      h: props.uiViewport.uiHeight,
      scale: props.uiViewport.guiScale
    })} · ${t('studioEditor.canvas.dragHint')}`
)
</script>

<template>
  <section
    ref="stageRef"
    class="stage"
    @mousedown.self="emit('select', null)"
    @wheel="onWheel"
    @dragover="onControlDragOver"
    @dragleave="onControlDragLeave"
    @drop="onControlDrop"
  >
    <div v-if="scene" class="artboard" @mousedown.self="emit('select', null)">
      <div class="artboard__meta">
        <span>{{ scene.ref || t('studioEditor.canvas.emptyDocHint') }}</span>
        <span>{{ metaRightText }}</span>
      </div>

      <div
        class="artboard__frame"
        :class="{
          'artboard__frame--dropping': isControlDragOver,
          'artboard__frame--phone': isPhoneBezel
        }"
        :style="frameStyle"
      >
        <canvas ref="canvasRef" class="artboard__canvas" :style="frameStyle" />
        <JsonUiPhoneBezel
          v-if="isPhoneBezel"
          :zoom="zoom"
          :safe-inset-x="uiViewport.safeInsetX"
          :safe-inset-bottom="uiViewport.safeInsetBottom"
        />

        <div
          ref="overlayRef"
          class="overlay"
          :class="{ 'overlay--capturing': captureMode }"
          @mousedown="handleOverlayMouseDown"
          @dblclick="onDoubleClick"
          @contextmenu.prevent="handleOverlayContextMenu"
          @mousemove="onMouseMove"
          @mouseleave="onMouseLeave"
        >
          <JsonUiCanvasCaptureOverlay
            :capture-mode="Boolean(captureMode)"
            :marquee-rect="marqueeRect"
            :marquee-tag="marqueeTag"
            :zoom="zoom"
          />
          <JsonUiCanvasSelection
            :anchor-line="anchorLine"
            :highlighted-nodes="highlightedNodes"
            :hovered-node="hoveredNode"
            :selected-node="selectedNode"
            :editable-paths="editablePaths"
            :can-drag-selected="canDragSelected"
            :drag-preview="dragPreview"
            :is-control-drag-over="isControlDragOver"
            :drop-target-path="dropTargetPath"
            :zoom="zoom"
            @start-resize="(n, ev) => startDrag('resize', n, ev)"
          />
        </div>
      </div>
    </div>
    <p v-else class="stage__empty">{{ t('studioEditor.canvas.emptyTitle') }}</p>

    <JsonUiCanvasLayerMenu
      :menu="layerMenu"
      :selected-path="selectedPath"
      :editable-paths="editablePaths"
      @select="selectLayer"
      @hover="(p) => emit('hover', p)"
      @close="closeLayerMenu"
    />
  </section>
</template>

<style scoped>
.stage {
  flex: 1;
  min-width: 240px;
  min-height: 0;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--nw-sp-5);
  background: var(--nw-bg-base);
}

.artboard {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.artboard__meta {
  display: flex;
  justify-content: space-between;
  gap: var(--nw-sp-4);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.artboard__frame {
  position: relative;
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-sm);
  box-shadow: 0 14px 40px var(--nw-shadow);
}

.artboard__frame--dropping {
  border-color: var(--nw-primary);
}

.artboard__frame--phone {
  border: 3px solid var(--nw-border-strong);
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--nw-text) 8%, transparent),
    0 18px 46px var(--nw-shadow);
}

.artboard__canvas {
  display: block;
  border-radius: var(--nw-radius-sm);
  image-rendering: pixelated;
}

.overlay {
  position: absolute;
  inset: 0;
}

.overlay--capturing {
  cursor: crosshair;
}

.stage__empty {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}
</style>
