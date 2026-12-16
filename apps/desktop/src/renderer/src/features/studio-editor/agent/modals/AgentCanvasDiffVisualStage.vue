<script setup lang="ts">
/** 画布前后视觉对比舞台：提供卷帘、并排同步与像素差异模式及缩放平移控制。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NSlider, NTab, NTabs } from 'naive-ui'
import type { EditorAgentCanvasSnapshot } from '../adapter'
import AgentZoomToolbar from './AgentZoomToolbar.vue'
import { useZoomPan } from './use-zoom-pan'

const props = defineProps<{
  readonly show: boolean
  readonly before: EditorAgentCanvasSnapshot
  readonly after: EditorAgentCanvasSnapshot
  readonly beforeLabel: string
  readonly afterLabel: string
  readonly maximized: boolean
}>()

const { t } = useI18n()
const mode = ref<'slider' | 'side' | 'diff'>('slider')
const splitPct = ref(50)
const zp = useZoomPan({ minZoom: 25, maxZoom: 500, initialZoom: 100 })

watch(
  () => [props.show, mode.value] as const,
  ([visible]) => {
    if (visible) zp.resetView(100)
  }
)

const beforeCaption = computed(
  () => `${props.beforeLabel} (${props.before.width}×${props.before.height})`
)
const afterCaption = computed(
  () => `${props.afterLabel} (${props.after.width}×${props.after.height})`
)
</script>

<template>
  <div class="diff-stage-wrap" :class="{ 'diff-stage-wrap--max': maximized }">
    <div class="diff-bar">
      <NTabs
        type="segment"
        size="small"
        class="diff-bar__tabs"
        :value="mode"
        @update:value="(v: 'slider' | 'side' | 'diff') => (mode = v)"
      >
        <NTab name="slider">{{ t('studioEditor.agentChat.diffModeSlider') }}</NTab>
        <NTab name="side">{{ t('studioEditor.agentChat.diffModeSide') }}</NTab>
        <NTab name="diff">{{ t('studioEditor.agentChat.diffModeBlend') }}</NTab>
      </NTabs>
      <AgentZoomToolbar
        :zoom-pct="zp.zoomPct.value"
        class="diff-bar__zoom"
        @update:zoom-pct="zp.setZoom"
        @fit="zp.resetView(100)"
        @reset="zp.resetView(100)"
      />
    </div>

    <div v-if="mode === 'slider'" class="slider-box">
      <div
        class="slider-stage"
        :class="{ 'is-dragging': zp.dragging.value }"
        @wheel="zp.onWheel"
        @pointerdown="zp.onPointerDown"
        @pointermove="zp.onPointerMove"
        @pointerup="zp.onPointerUp"
        @pointercancel="zp.onPointerCancel"
      >
        <div class="pan-layer" :style="zp.transformStyle.value">
          <img
            :src="after.dataUrl"
            class="slider-img"
            draggable="false"
            :alt="t('studioEditor.agentChat.diffAfter')"
          />
          <div class="slider-before" :style="{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }">
            <img
              :src="before.dataUrl"
              class="slider-img"
              draggable="false"
              :alt="t('studioEditor.agentChat.diffBefore')"
            />
          </div>
          <div class="slider-line" :style="{ left: `${splitPct}%` }" />
        </div>
        <span class="badge badge--left">{{ beforeLabel }}</span>
        <span class="badge badge--right">{{ afterLabel }}</span>
        <span class="stage-hint">{{ t('studioEditor.agentChat.zoomPanHint') }}</span>
      </div>
      <NSlider v-model:value="splitPct" :min="0" :max="100" :tooltip="false" />
    </div>

    <div v-else-if="mode === 'side'" class="side-grid">
      <figure
        v-for="pane in [
          { key: 'before', cap: beforeCaption, src: before.dataUrl, alt: beforeLabel },
          { key: 'after', cap: afterCaption, src: after.dataUrl, alt: afterLabel }
        ]"
        :key="pane.key"
        class="side-card"
      >
        <figcaption class="side-card__cap">{{ pane.cap }}</figcaption>
        <div
          class="side-card__viewport"
          :class="{ 'is-dragging': zp.dragging.value }"
          @wheel="zp.onWheel"
          @pointerdown="zp.onPointerDown"
          @pointermove="zp.onPointerMove"
          @pointerup="zp.onPointerUp"
          @pointercancel="zp.onPointerCancel"
        >
          <img
            :src="pane.src"
            class="side-card__img"
            :style="zp.transformStyle.value"
            draggable="false"
            :alt="pane.alt"
          />
        </div>
      </figure>
    </div>

    <div
      v-else
      class="blend-stage"
      :class="{ 'is-dragging': zp.dragging.value }"
      @wheel="zp.onWheel"
      @pointerdown="zp.onPointerDown"
      @pointermove="zp.onPointerMove"
      @pointerup="zp.onPointerUp"
      @pointercancel="zp.onPointerCancel"
    >
      <div class="pan-layer" :style="zp.transformStyle.value">
        <img
          :src="before.dataUrl"
          class="slider-img"
          draggable="false"
          :alt="t('studioEditor.agentChat.diffBefore')"
        />
        <img
          :src="after.dataUrl"
          class="slider-img blend-top"
          draggable="false"
          :alt="t('studioEditor.agentChat.diffAfter')"
        />
      </div>
      <span class="stage-hint">{{ t('studioEditor.agentChat.zoomPanHint') }}</span>
    </div>
  </div>
</template>

<style scoped>
.diff-stage-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  min-width: 0;
}
.diff-stage-wrap--max {
  flex: 1;
  min-height: 0;
}
.diff-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--nw-sp-2);
  flex: none;
}
.diff-bar__tabs {
  width: auto;
  flex: none;
}
.diff-bar__zoom {
  margin-left: auto;
}
.slider-box {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-2);
  min-width: 0;
}
.diff-stage-wrap--max .slider-box,
.diff-stage-wrap--max .side-grid,
.diff-stage-wrap--max .blend-stage {
  flex: 1;
  min-height: 0;
}
.slider-stage,
.blend-stage {
  position: relative;
  width: 100%;
  height: 330px;
  overflow: hidden;
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-base);
  display: grid;
  place-items: center;
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.diff-stage-wrap--max .slider-stage,
.diff-stage-wrap--max .blend-stage {
  flex: 1;
  height: auto;
  min-height: 320px;
}
.slider-stage.is-dragging,
.blend-stage.is-dragging,
.side-card__viewport.is-dragging {
  cursor: grabbing;
}
.pan-layer {
  position: relative;
  display: grid;
  place-items: center;
  transform-origin: center center;
}
.slider-img {
  display: block;
  max-width: 100%;
  max-height: 310px;
  object-fit: contain;
  image-rendering: pixelated;
  user-select: none;
}
.diff-stage-wrap--max .slider-img {
  max-height: 60vh;
}
.slider-before {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
}
.slider-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--nw-primary);
  box-shadow: 0 0 8px var(--nw-shadow);
  pointer-events: none;
}
.blend-top {
  position: absolute;
  inset: 0;
  margin: auto;
  mix-blend-mode: difference;
}
.badge {
  position: absolute;
  top: 10px;
  padding: 2px 8px;
  border-radius: var(--nw-radius-sm);
  background: color-mix(in srgb, var(--nw-bg-base) 84%, transparent);
  border: 1px solid var(--nw-border-strong);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
  pointer-events: none;
}
.badge--left {
  left: 10px;
}
.badge--right {
  right: 10px;
}
.stage-hint {
  position: absolute;
  left: 10px;
  bottom: 8px;
  padding: 2px 7px;
  border-radius: var(--nw-radius-sm);
  background: color-mix(in srgb, var(--nw-bg-panel) 84%, transparent);
  border: 1px solid var(--nw-border);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  pointer-events: none;
}
.side-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--nw-sp-3);
  min-width: 0;
}
.side-card {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--nw-sp-2);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-base);
}
.side-card__cap {
  flex: none;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.side-card__viewport {
  position: relative;
  flex: 1;
  min-height: 260px;
  overflow: hidden;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.side-card__img {
  position: absolute;
  inset: 8px;
  width: calc(100% - 16px);
  height: calc(100% - 16px);
  object-fit: contain;
  image-rendering: pixelated;
  transform-origin: center center;
}
</style>
