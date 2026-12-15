<script setup lang="ts">
/** 视觉设计稿大图审查弹窗：支持放大全屏、A/B 方案切换、Ctrl+滚轮缩放、鼠标拖拽平移、像素网格/安全区与信息侧栏。 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Grid3x3, Info, Shield, Sparkles, Trash2 } from 'lucide-vue-next'
import { NButton, NTab, NTabs, NTooltip } from 'naive-ui'
import type {
  EditorDesignMockup,
  EditorDesignMockupSummary
} from '../../../../../../shared/dto/studio-editor'
import AppDialog from '../../../../components/base/AppDialog.vue'
import AgentMockupInfoSidebar from './AgentMockupInfoSidebar.vue'
import AgentZoomToolbar from './AgentZoomToolbar.vue'
import { useZoomPan } from './use-zoom-pan'

const props = defineProps<{
  readonly show: boolean
  readonly summaries: readonly EditorDesignMockupSummary[]
  readonly activeId: string | null
  readonly loadMockup: (id: string) => Promise<EditorDesignMockup | null>
  readonly busy?: boolean
}>()

const emit = defineEmits<{
  close: []
  selectId: [id: string]
  delete: [id: string]
  implement: [mockup: EditorDesignMockup]
  selectControl: [refOrPath: string]
}>()

const { t } = useI18n()
const active = ref<EditorDesignMockup | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const maximized = ref(false)
const showGrid = ref(false)
const showSafezone = ref(false)
const showInfo = ref(true)
const zp = useZoomPan({ minZoom: 25, maxZoom: 500, initialZoom: 100 })
let loadSeq = 0

function fitZoom(m: EditorDesignMockup): void {
  const el = stageRef.value
  const availW = el && el.clientWidth > 60 ? el.clientWidth - 36 : showInfo.value ? 516 : 800
  const availH = el && el.clientHeight > 60 ? el.clientHeight - 36 : maximized.value ? 620 : 396
  zp.fitToBox({ width: m.width, height: m.height }, { width: availW, height: availH }, 2)
}

async function loadActive(id: string | null): Promise<void> {
  if (!id || !props.show) {
    active.value = null
    return
  }
  const seq = ++loadSeq
  const loaded = await props.loadMockup(id)
  if (seq !== loadSeq) return
  active.value = loaded
  if (loaded) {
    await nextTick()
    fitZoom(loaded)
  }
}

watch(
  () => [props.show, props.activeId] as const,
  ([visible, id]) => {
    if (visible) void loadActive(id ?? props.summaries[0]?.id ?? null)
    else active.value = null
  },
  { immediate: true }
)

function onMaximizedChange(val: boolean): void {
  maximized.value = val
  if (active.value) void nextTick(() => active.value && fitZoom(active.value))
}

const overlayToggles = computed(() => [
  {
    key: 'grid',
    active: showGrid.value,
    icon: Grid3x3,
    label: t('studioEditor.agentChat.togglePixelGrid'),
    toggle: () => (showGrid.value = !showGrid.value)
  },
  {
    key: 'safezone',
    active: showSafezone.value,
    icon: Shield,
    label: t('studioEditor.agentChat.toggleSafezone'),
    toggle: () => (showSafezone.value = !showSafezone.value)
  },
  {
    key: 'info',
    active: showInfo.value,
    icon: Info,
    label: t('studioEditor.agentChat.toggleMockupInfo'),
    toggle: () => (showInfo.value = !showInfo.value)
  }
])
</script>

<template>
  <AppDialog
    :show="show"
    size="xl"
    maximizable
    :title="t('studioEditor.agentChat.mockupModalTitle')"
    @close="emit('close')"
    @maximized-change="onMaximizedChange"
  >
    <div class="viewer" :class="{ 'viewer--max': maximized }">
      <div class="viewer__bar">
        <div v-if="summaries.length > 0" class="viewer__tabs-wrap">
          <NTabs
            type="segment"
            size="small"
            class="viewer__tabs"
            :value="active?.id ?? activeId ?? summaries[0]?.id"
            @update:value="(v) => emit('selectId', String(v))"
          >
            <NTab v-for="item in summaries" :key="item.id" :name="item.id">
              <NTooltip placement="bottom">
                <template #trigger>
                  <span class="viewer__tab-label"> {{ item.variantId }} · {{ item.title }} </span>
                </template>
                {{ item.variantId }} · {{ item.title }}
              </NTooltip>
            </NTab>
          </NTabs>
        </div>

        <div class="viewer__tools-row">
          <div v-if="active" class="viewer__meta">
            <span class="viewer__meta-dim">{{ `${active.width}×${active.height}` }}</span>
            <span class="viewer__meta-title">{{ active.title }}</span>
          </div>
          <AgentZoomToolbar
            :zoom-pct="zp.zoomPct.value"
            class="viewer__tools"
            @update:zoom-pct="zp.setZoom"
            @fit="active && fitZoom(active)"
            @reset="active ? fitZoom(active) : zp.resetView()"
          >
            <NTooltip v-for="btn in overlayToggles" :key="btn.key" placement="top">
              <template #trigger>
                <NButton
                  size="small"
                  :type="btn.active ? 'primary' : 'default'"
                  :secondary="btn.active"
                  :quaternary="!btn.active"
                  :aria-label="btn.label"
                  @click="btn.toggle()"
                >
                  <template #icon><component :is="btn.icon" :size="12" /></template>
                </NButton>
              </template>
              {{ btn.label }}
            </NTooltip>
          </AgentZoomToolbar>
        </div>
      </div>

      <div v-if="active" class="viewer__body">
        <div
          ref="stageRef"
          class="viewer__stage"
          :class="{ 'is-dragging': zp.dragging.value }"
          @wheel="zp.onWheel"
          @pointerdown="zp.onPointerDown"
          @pointermove="zp.onPointerMove"
          @pointerup="zp.onPointerUp"
          @pointercancel="zp.onPointerCancel"
        >
          <div
            class="viewer__canvas-box"
            :style="{
              width: `${active.width}px`,
              height: `${active.height}px`,
              ...zp.transformStyle.value
            }"
          >
            <iframe
              class="viewer__iframe"
              sandbox=""
              referrerpolicy="no-referrer"
              :width="active.width"
              :height="active.height"
              :srcdoc="active.compiledHtml"
              :aria-label="active.title"
            />
            <div v-if="showGrid" class="overlay-grid" />
            <div v-if="showSafezone" class="overlay-safe" />
          </div>
          <span class="viewer__hint">{{ t('studioEditor.agentChat.zoomPanHint') }}</span>
        </div>

        <Transition name="nw-fade">
          <AgentMockupInfoSidebar
            v-if="showInfo"
            :mockup="active"
            @select-control="(ref) => emit('selectControl', ref)"
          />
        </Transition>
      </div>
    </div>

    <template #action>
      <div class="viewer__foot">
        <NButton
          v-if="active"
          quaternary
          type="error"
          :disabled="busy"
          @click="emit('delete', active.id)"
        >
          <template #icon><Trash2 :size="14" /></template>
          {{ t('studioEditor.agentChat.deleteMockup') }}
        </NButton>
        <div class="viewer__foot-right">
          <NButton v-if="active" type="primary" :disabled="busy" @click="emit('implement', active)">
            <template #icon><Sparkles :size="14" /></template>
            {{ t('studioEditor.agentChat.implementMockup') }}
          </NButton>
          <NButton @click="emit('close')">{{ t('common.close') }}</NButton>
        </div>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.viewer {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  min-width: 0;
  max-width: 100%;
}

.viewer--max {
  flex: 1;
  min-height: 0;
}

.viewer__bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--nw-sp-2);
  min-width: 0;
  flex: none;
}

.viewer__tabs-wrap {
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
}

.viewer__tabs {
  min-width: 0;
  max-width: 100%;
}

.viewer__tabs :deep(.n-tabs-rail) {
  max-width: 100%;
}

.viewer__tabs :deep(.n-tabs-tab-wrapper),
.viewer__tabs :deep(.n-tabs-tab) {
  min-width: 0;
  overflow: hidden;
}

.viewer__tab-label {
  display: inline-block;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
}

.viewer__tools-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.viewer__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 200px;
}

.viewer__meta-dim {
  flex: none;
  padding: 1px 6px;
  border-radius: var(--nw-radius-sm);
  border: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}

.viewer__meta-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}

.viewer__tools {
  margin-left: auto;
}

.viewer__body {
  display: flex;
  align-items: stretch;
  gap: var(--nw-sp-3);
  min-width: 0;
  max-width: 100%;
  min-height: 420px;
  max-height: 500px;
  overflow: hidden;
}

.viewer--max .viewer__body {
  flex: 1;
  min-height: 0;
  max-height: none;
}

.viewer--max :deep(.info-side) {
  max-height: none;
}

.viewer__stage {
  position: relative;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  display: grid;
  place-items: center;
  padding: 16px;
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-base);
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.viewer__stage.is-dragging {
  cursor: grabbing;
}

.viewer__canvas-box {
  position: relative;
  border: 1px solid var(--nw-border-strong);
  box-shadow: 0 8px 24px var(--nw-shadow);
  overflow: hidden;
  flex: none;
  transform-origin: center center;
}

.viewer__iframe {
  display: block;
  border: none;
  pointer-events: none;
}

.viewer__hint {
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

.overlay-grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(
      to right,
      color-mix(in srgb, var(--nw-text) 14%, transparent) 1px,
      transparent 1px
    ),
    linear-gradient(
      to bottom,
      color-mix(in srgb, var(--nw-text) 14%, transparent) 1px,
      transparent 1px
    );
  background-size: 16px 16px;
}

.overlay-safe {
  position: absolute;
  inset: 6% 5%;
  border: 1.5px dashed var(--nw-warning);
  border-radius: 6px;
  pointer-events: none;
}

.viewer__foot {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
}

.viewer__foot-right {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  margin-left: auto;
}
</style>
