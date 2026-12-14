<script setup lang="ts">
/** 模型与动作视口导出下拉菜单：透明截图、发送给 Agent 与 APNG/GIF 录制。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, type DropdownOption } from 'naive-ui'
import { ChevronDown, Download } from 'lucide-vue-next'
import { ACTION_BAR_EXPORT_ITEMS } from '../composables/use-model-anim-workbench-extensions'
import type { RecordFormat } from '../rendering/types'

defineProps<{
  readonly recording: boolean
}>()

const emit = defineEmits<{
  screenshot: [scale: 1 | 2]
  sendToAgent: []
  record: [format: RecordFormat]
}>()

const { t } = useI18n()

const exportOptions = computed<DropdownOption[]>(() =>
  ACTION_BAR_EXPORT_ITEMS.map(([lbl, key]) =>
    lbl === '-'
      ? { type: 'divider', key }
      : { label: t(`studioEditor.modelAnim.toolbar.${lbl}`), key }
  )
)

function handleSelect(key: string | number): void {
  if (key === 'screenshot1x' || key === 'screenshot2x') {
    emit('screenshot', key === 'screenshot1x' ? 1 : 2)
  } else if (key === 'sendToAgent') {
    emit('sendToAgent')
  } else if (key === 'recordApng' || key === 'recordGif') {
    emit('record', key === 'recordApng' ? 'apng' : 'gif')
  }
}
</script>

<template>
  <NDropdown trigger="click" placement="bottom-end" :options="exportOptions" @select="handleSelect">
    <NButton size="small" secondary :loading="recording" class="ma-exp-btn">
      <template #icon><Download :size="13" /></template>
      <span>{{ t('studioEditor.modelAnim.toolbar.exportMenu') }}</span>
      <ChevronDown :size="12" class="ma-exp-btn__chev" />
    </NButton>
  </NDropdown>
</template>

<style scoped>
.ma-exp-btn {
  height: var(--nw-h-sm);
  flex-shrink: 0;
}
.ma-exp-btn__chev {
  margin-left: 4px;
  opacity: 0.75;
}
</style>
