<script setup lang="ts">
/** 纹理快速绑定弹窗：列出当前可绑定的 UI 或模型标签页，一键应用贴图。 */
import { useI18n } from 'vue-i18n'
import { NTag } from 'naive-ui'
import type { EditorTabSummary } from '../../../../../../../shared/dto/studio-editor'
import AppDialog from '../../../../../components/base/AppDialog.vue'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'

defineProps<{
  readonly show: boolean
  readonly bindableTabs: readonly EditorTabSummary[]
}>()

const emit = defineEmits<{
  close: []
  selectTab: [tab: EditorTabSummary]
}>()

const { t } = useI18n()
</script>

<template>
  <AppDialog
    :show="show"
    size="sm"
    :title="t('studioEditor.modelAnim.texInspector.quickBindTitle')"
    @close="emit('close')"
  >
    <div v-if="bindableTabs.length > 0" class="bind-list">
      <button
        v-for="tab in bindableTabs"
        :key="tab.tabId"
        type="button"
        class="tex-ref-btn"
        @click="emit('selectTab', tab)"
      >
        <MarqueeText class="tex-ref-btn__title" :text="tab.title" />
        <NTag size="small" :bordered="false">{{ tab.kind }}</NTag>
      </button>
    </div>
    <p v-else class="tex-card__empty">
      {{ t('studioEditor.modelAnim.texInspector.quickBindEmpty') }}
    </p>
  </AppDialog>
</template>

<style scoped>
.bind-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tex-ref-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  color: var(--nw-text);
  font-size: var(--nw-fs-sm);
  cursor: pointer;
  text-align: left;
}
.tex-ref-btn__title {
  flex: 1;
  min-width: 0;
}
.tex-ref-btn:hover {
  border-color: var(--nw-primary);
}
.tex-card__empty {
  margin: 4px 0;
  color: var(--nw-text-3);
}
</style>
