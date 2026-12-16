<script setup lang="ts">
/** 视口选项浮层：分屏布局、相机投影与方向预设、辅助网格/越界/展示预览开关与参考叠加。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NPopover, NSwitch, NTab, NTabs } from 'naive-ui'
import { SlidersHorizontal } from 'lucide-vue-next'
import type {
  CameraPresetDirection,
  CameraProjection,
  PerTab3DState,
  ReferenceImageConfig,
  ReferenceVideoConfig,
  ViewportLayoutMode
} from '../../rendering/types'
import ModelReferencePopover from './ModelReferencePopover.vue'

const props = defineProps<{
  readonly tabState: PerTab3DState
}>()

const emit = defineEmits<{
  patchState: [patch: Partial<PerTab3DState>]
  setProjection: [value: CameraProjection]
  setPreset: [value: CameraPresetDirection]
}>()

const { t } = useI18n()

const hasActiveOverlay = computed(
  () =>
    props.tabState.displayModeActive ||
    props.tabState.referenceImages.length > 0 ||
    Boolean(props.tabState.referenceVideo)
)

const layoutOpts = computed(() => [
  { label: t('studioEditor.modelAnim.toolbar.layoutSingle'), value: 'single' },
  { label: t('studioEditor.modelAnim.toolbar.layoutSplitH'), value: 'split_horizontal' },
  { label: t('studioEditor.modelAnim.toolbar.layoutSplitV'), value: 'split_vertical' },
  { label: t('studioEditor.modelAnim.toolbar.layoutQuad'), value: 'quad' }
])

const presetOpts = computed(() => [
  { label: t('studioEditor.modelAnim.toolbar.presetFree'), value: 'free' },
  { label: t('studioEditor.modelAnim.toolbar.presetNorth'), value: 'north' },
  { label: t('studioEditor.modelAnim.toolbar.presetSouth'), value: 'south' },
  { label: t('studioEditor.modelAnim.toolbar.presetEast'), value: 'east' },
  { label: t('studioEditor.modelAnim.toolbar.presetWest'), value: 'west' },
  { label: t('studioEditor.modelAnim.toolbar.presetTop'), value: 'top' },
  { label: t('studioEditor.modelAnim.toolbar.presetBottom'), value: 'bottom' }
])
</script>

<template>
  <NPopover trigger="click" placement="bottom" :width="344">
    <template #trigger>
      <NButton
        size="small"
        :type="hasActiveOverlay ? 'primary' : 'default'"
        :secondary="hasActiveOverlay"
        :quaternary="!hasActiveOverlay"
        class="vp-opt-btn"
      >
        <template #icon><SlidersHorizontal :size="13" /></template>
        <span>{{ t('studioEditor.modelAnim.toolbar.viewportOpts') }}</span>
        <span v-if="hasActiveOverlay" class="vp-opt-btn__dot" />
      </NButton>
    </template>

    <div class="vp-pop">
      <div class="vp-pop__sec vp-pop__seg">
        <span class="vp-pop__title">{{ t('studioEditor.modelAnim.toolbar.layoutSection') }}</span>
        <NTabs
          type="segment"
          size="small"
          :value="tabState.layoutMode"
          @update:value="(v) => emit('patchState', { layoutMode: v as ViewportLayoutMode })"
        >
          <NTab v-for="opt in layoutOpts" :key="opt.value" :name="opt.value">
            {{ opt.label }}
          </NTab>
        </NTabs>
      </div>

      <div class="vp-pop__sec vp-pop__seg">
        <span class="vp-pop__title">{{
          t('studioEditor.modelAnim.toolbar.projectionSection')
        }}</span>
        <NTabs
          type="segment"
          size="small"
          :value="tabState.camera.projection"
          @update:value="(v) => emit('setProjection', v as CameraProjection)"
        >
          <NTab name="perspective">{{ t('studioEditor.modelAnim.toolbar.perspective') }}</NTab>
          <NTab name="orthographic">{{ t('studioEditor.modelAnim.toolbar.orthographic') }}</NTab>
        </NTabs>
        <div class="vp-pop__chips">
          <button
            v-for="p in presetOpts"
            :key="p.value"
            type="button"
            class="vp-pop__chip"
            :class="{ 'is-active': tabState.camera.preset === p.value }"
            @click="emit('setPreset', p.value as CameraPresetDirection)"
          >
            {{ p.label }}
          </button>
        </div>
      </div>

      <div class="vp-pop__sec">
        <span class="vp-pop__title">{{ t('studioEditor.modelAnim.toolbar.helpersSection') }}</span>
        <label class="vp-pop__sw">
          <span>{{ t('studioEditor.modelAnim.toolbar.grid') }}</span>
          <NSwitch
            size="small"
            :value="tabState.showGrid"
            @update:value="(v) => emit('patchState', { showGrid: v })"
          />
        </label>
        <label class="vp-pop__sw">
          <span>{{ t('studioEditor.modelAnim.toolbar.subGrid') }}</span>
          <NSwitch
            size="small"
            :value="tabState.showSubGrid"
            @update:value="(v) => emit('patchState', { showSubGrid: v })"
          />
        </label>
        <label class="vp-pop__sw">
          <span>{{ t('studioEditor.modelAnim.toolbar.boundsWarning') }}</span>
          <NSwitch
            size="small"
            :value="tabState.showBoundsWarning"
            @update:value="(v) => emit('patchState', { showBoundsWarning: v })"
          />
        </label>
        <label class="vp-pop__sw">
          <span>{{ t('studioEditor.modelAnim.toolbar.displayPreview') }}</span>
          <NSwitch
            size="small"
            :value="tabState.displayModeActive"
            @update:value="(v) => emit('patchState', { displayModeActive: v })"
          />
        </label>
      </div>

      <div class="vp-pop__sec">
        <span class="vp-pop__title">{{ t('studioEditor.modelAnim.toolbar.refOverlay') }}</span>
        <ModelReferencePopover
          embedded
          :images="tabState.referenceImages"
          :video="tabState.referenceVideo"
          @update:images="
            (v: readonly ReferenceImageConfig[]) => emit('patchState', { referenceImages: v })
          "
          @update:video="
            (v: ReferenceVideoConfig | null) => emit('patchState', { referenceVideo: v })
          "
        />
      </div>
    </div>
  </NPopover>
</template>

<style scoped>
.vp-opt-btn {
  position: relative;
  flex-shrink: 0;
}
.vp-opt-btn__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--nw-primary);
  margin-left: 4px;
}
.vp-pop {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: min(560px, calc(100vh - 140px));
  overflow-y: auto;
  overscroll-behavior: contain;
  font-size: var(--nw-fs-xs);
}
.vp-pop__sec {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 6px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--nw-border);
}
.vp-pop__seg :deep(.n-tabs--segment-type .n-tabs-rail) {
  width: 100%;
  background-color: var(--nw-segment-inset);
}
.vp-pop__seg :deep(.n-tabs-tab-wrapper) {
  flex: 1 1 auto;
  min-width: 0;
}
.vp-pop__seg :deep(.n-tabs-tab) {
  padding-inline: 6px;
  font-size: var(--nw-fs-xs);
}
.vp-pop__seg :deep(.n-tabs-tab__label) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.vp-pop__sec:last-child {
  padding-bottom: 0;
  border-bottom: none;
}
.vp-pop__title {
  font-weight: 600;
  color: var(--nw-text-3);
}
.vp-pop__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.vp-pop__chip {
  height: var(--nw-h-sm);
  padding: 0 8px;
  border: 1px solid var(--nw-border-control);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  cursor: pointer;
}
.vp-pop__chip:hover {
  border-color: var(--nw-border-control-hover);
  color: var(--nw-text);
}
.vp-pop__chip.is-active {
  border-color: var(--nw-primary);
  background: var(--nw-primary-soft);
  color: var(--nw-primary);
  font-weight: 600;
}
.vp-pop__sw {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--nw-text-2);
}
</style>
