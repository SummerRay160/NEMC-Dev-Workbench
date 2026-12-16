<script setup lang="ts">
/** 设计稿预览与画布对比共用的缩放/复位工具栏。 */
import { useI18n } from 'vue-i18n'
import { Maximize, RotateCcw } from 'lucide-vue-next'
import { NButton, NSlider, NTooltip } from 'naive-ui'

defineProps<{
  readonly zoomPct: number
  readonly min?: number
  readonly max?: number
}>()

const emit = defineEmits<{
  'update:zoomPct': [value: number]
  fit: []
  reset: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="ztoolbar">
    <div class="ztoolbar__slider">
      <NSlider
        :value="zoomPct"
        :min="min ?? 25"
        :max="max ?? 500"
        :step="5"
        :tooltip="false"
        @update:value="(v: number) => emit('update:zoomPct', v)"
      />
      <span class="ztoolbar__pct">{{ zoomPct }}%</span>
    </div>
    <NTooltip placement="top">
      <template #trigger>
        <NButton
          size="small"
          quaternary
          :aria-label="t('studioEditor.agentChat.zoomFit')"
          @click="emit('fit')"
        >
          <template #icon><Maximize :size="12" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.agentChat.zoomFit') }}
    </NTooltip>
    <NTooltip v-for="pct in [100, 200]" :key="pct" placement="top">
      <template #trigger>
        <NButton
          size="small"
          quaternary
          :aria-label="t(`studioEditor.agentChat.zoom${pct}`)"
          @click="emit('update:zoomPct', pct)"
        >
          {{ `${pct}%` }}
        </NButton>
      </template>
      {{ t(`studioEditor.agentChat.zoom${pct}`) }}
    </NTooltip>
    <NTooltip placement="top">
      <template #trigger>
        <NButton
          size="small"
          quaternary
          :aria-label="t('studioEditor.agentChat.zoomReset')"
          @click="emit('reset')"
        >
          <template #icon><RotateCcw :size="12" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.agentChat.zoomReset') }}
    </NTooltip>
    <slot />
  </div>
</template>

<style scoped>
.ztoolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex-shrink: 0;
}

.ztoolbar__slider {
  width: 136px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.ztoolbar__pct {
  width: 42px;
  text-align: right;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  flex: none;
}
</style>
