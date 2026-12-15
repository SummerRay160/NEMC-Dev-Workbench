<script setup lang="ts">
/** 曲线编辑器左侧控制栏：轨道选择、XYZ 轴过滤、切线联锁开关、缓动预设与数值读数。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, type SelectOption } from 'naive-ui'
import { Link2, Unlink2 } from 'lucide-vue-next'
import type { GraphEasingPreset } from './timeline-graph-ops'

const props = defineProps<{
  readonly selectedTrackKey: string | null
  readonly trackOptions: readonly SelectOption[]
  readonly visibleAxes: readonly [boolean, boolean, boolean]
  readonly tangentLocked: boolean
  readonly activePreset: GraphEasingPreset
  readonly readoutText: string
}>()

const emit = defineEmits<{
  selectTrack: [key: string]
  toggleAxis: [axis: 0 | 1 | 2]
  'update:tangentLocked': [locked: boolean]
  applyPreset: [preset: GraphEasingPreset]
}>()

const { t } = useI18n()

const presetOptions = computed(() => [
  { label: t('studioEditor.modelAnim.timeline.presetLinear'), value: 'linear' },
  { label: t('studioEditor.modelAnim.timeline.presetEaseIn'), value: 'easeIn' },
  { label: t('studioEditor.modelAnim.timeline.presetEaseOut'), value: 'easeOut' },
  { label: t('studioEditor.modelAnim.timeline.presetEaseInOut'), value: 'easeInOut' },
  { label: t('studioEditor.modelAnim.timeline.presetClampedSmooth'), value: 'clampedSmooth' }
])

const axisLabels = computed(() => [
  { axis: 0 as const, label: t('studioEditor.modelAnim.timeline.axisX'), cls: 'is-x' },
  { axis: 1 as const, label: t('studioEditor.modelAnim.timeline.axisY'), cls: 'is-y' },
  { axis: 2 as const, label: t('studioEditor.modelAnim.timeline.axisZ'), cls: 'is-z' }
])
</script>

<template>
  <div class="ge__rail">
    <NSelect
      size="small"
      class="ge__track-sel"
      :value="selectedTrackKey"
      :options="[...trackOptions]"
      :consistent-menu-width="false"
      @update:value="(v) => emit('selectTrack', String(v))"
    />
    <div class="ge__axes">
      <button
        v-for="item in axisLabels"
        :key="item.axis"
        type="button"
        class="ge__axis-pill"
        :class="[item.cls, { 'is-on': props.visibleAxes[item.axis] }]"
        @click="emit('toggleAxis', item.axis)"
      >
        <span class="ge__dot" />
        <span>{{ item.label }}</span>
      </button>
    </div>
    <NButton
      size="small"
      secondary
      class="ge__tangent-btn"
      @click="emit('update:tangentLocked', !tangentLocked)"
    >
      <template #icon>
        <Link2 v-if="tangentLocked" :size="12" />
        <Unlink2 v-else :size="12" />
      </template>
      {{
        tangentLocked
          ? t('studioEditor.modelAnim.timeline.tangentLocked')
          : t('studioEditor.modelAnim.timeline.tangentBroken')
      }}
    </NButton>
    <NSelect
      size="small"
      class="ge__preset-sel"
      :value="activePreset"
      :options="presetOptions"
      :consistent-menu-width="false"
      @update:value="(v) => emit('applyPreset', v as GraphEasingPreset)"
    />
    <div class="ge__readout">{{ readoutText }}</div>
  </div>
</template>

<style scoped>
.ge__rail {
  width: var(--nw-timeline-gutter-w, 176px);
  flex-shrink: 0;
  min-height: 0;
  max-height: 100%;
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
}
.ge__axes {
  display: flex;
  gap: 4px;
}
.ge__axis-pill {
  flex: 1;
  height: var(--nw-h-sm);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
}
.ge__axis-pill.is-on {
  border-color: var(--nw-border-strong);
  color: var(--nw-text);
  background: var(--nw-bg-base);
}
.ge__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.ge__axis-pill.is-x .ge__dot {
  background: var(--nw-error);
}
.ge__axis-pill.is-y .ge__dot {
  background: var(--nw-success);
}
.ge__axis-pill.is-z .ge__dot {
  background: var(--nw-info);
}
.ge__readout {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  line-height: 1.35;
}
@container timeline (max-width: 599px) {
  .ge__rail {
    width: 100%;
    flex: 0 0 auto;
    max-height: none;
    flex-direction: row;
    flex-wrap: wrap;
    padding: 4px 6px;
  }
  .ge__track-sel,
  .ge__preset-sel {
    width: 132px;
  }
}
</style>
