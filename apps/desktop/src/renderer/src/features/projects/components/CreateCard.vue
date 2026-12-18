<script setup lang="ts">
/** “+” 卡片：项目网格的第一格，打开新建或导入（组件规范「新建卡片」）。 */
import { useI18n } from 'vue-i18n'
import { Plus } from 'lucide-vue-next'

const emit = defineEmits<{ open: [] }>()
const { t } = useI18n()
</script>

<template>
  <button type="button" class="create nw-pressable" @click="emit('open')">
    <span class="create__plus"><Plus :size="22" /></span>
    <b>{{ t('projects.list.createTitle') }}</b>
    <small>{{ t('projects.list.createDesc') }}</small>
  </button>
</template>

<style scoped>
.create {
  display: grid;
  place-items: center;
  align-content: center;
  gap: var(--nw-sp-2);
  min-height: 200px;
  padding: var(--nw-sp-4);
  border: 1.5px dashed var(--nw-border-control);
  border-radius: var(--nw-radius-lg);
  background: transparent;
  color: var(--nw-text-2);
  font: inherit;
  cursor: pointer;
  transition:
    border-color var(--nw-dur) var(--nw-ease),
    color var(--nw-dur) var(--nw-ease),
    background-color var(--nw-dur) var(--nw-ease);
}

.create:hover {
  border-color: var(--nw-primary);
  color: var(--nw-primary-hover);
  background: var(--nw-primary-soft);
}

.create:focus-visible {
  outline: 2px solid var(--nw-primary);
  outline-offset: 2px;
}

.create__plus {
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  border: 1px solid var(--nw-border-strong);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-raised);
}

.create b {
  font-size: var(--nw-fs-md);
  color: var(--nw-text);
}

.create small {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-3);
}
</style>
