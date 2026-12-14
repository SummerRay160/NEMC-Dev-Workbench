<script setup lang="ts">
/** 多选节点批量显隐与锁定操作条。 */
import { useI18n } from 'vue-i18n'
import { NButton } from 'naive-ui'

defineProps<{
  readonly allVisible: boolean
  readonly allLocked: boolean
}>()

const emit = defineEmits<{
  toggleVisible: []
  toggleLocked: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="ma-insp__multi-bar">
    <span class="ma-insp__multi-tip">{{ t('studioEditor.modelAnim.inspector.multiTip') }}</span>
    <div class="ma-insp__multi-ops">
      <NButton size="small" secondary @click="emit('toggleVisible')">
        {{
          allVisible
            ? t('studioEditor.modelAnim.inspector.batchHide')
            : t('studioEditor.modelAnim.inspector.batchShow')
        }}
      </NButton>
      <NButton size="small" secondary @click="emit('toggleLocked')">
        {{
          allLocked
            ? t('studioEditor.modelAnim.inspector.batchUnlock')
            : t('studioEditor.modelAnim.inspector.batchLock')
        }}
      </NButton>
    </div>
  </div>
</template>

<style scoped>
.ma-insp__multi-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
}
.ma-insp__multi-tip {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
.ma-insp__multi-ops {
  display: flex;
  gap: 6px;
}
</style>
