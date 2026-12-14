<script setup lang="ts">
/** 外部 Blockbench 打开按钮：28×28 紧凑图标按钮配合底部提示浮层。 */
import { useI18n } from 'vue-i18n'
import { NButton, NTooltip } from 'naive-ui'
import { ExternalLink } from 'lucide-vue-next'

const props = defineProps<{
  readonly canOpen: boolean
  readonly loading: boolean
}>()

const emit = defineEmits<{
  click: []
}>()

const { t } = useI18n()

function onClick(): void {
  if (!props.canOpen || props.loading) return
  emit('click')
}
</script>

<template>
  <NTooltip placement="bottom">
    <template #trigger>
      <NButton
        size="small"
        secondary
        class="ma-bb-btn"
        :disabled="!canOpen"
        :loading="loading"
        :aria-label="t('studioEditor.modelAnim.toolbar.openInBlockbench')"
        @click="onClick"
      >
        <template #icon><ExternalLink :size="13" /></template>
      </NButton>
    </template>
    {{ t('studioEditor.modelAnim.toolbar.openInBlockbenchTip') }}
  </NTooltip>
</template>

<style scoped>
.ma-bb-btn {
  width: var(--nw-h-sm);
  height: var(--nw-h-sm);
  padding: 0;
  flex-shrink: 0;
}
</style>
