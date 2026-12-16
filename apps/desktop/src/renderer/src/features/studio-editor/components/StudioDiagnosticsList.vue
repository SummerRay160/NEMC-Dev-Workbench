<script setup lang="ts">
/** 静态诊断列表：点击条目可跳转选中 UI 节点，并支持一键发给 Agent 协助修复。 */
import { useI18n } from 'vue-i18n'
import { NButton } from 'naive-ui'
import type { JsonUiDiagnostic } from '../../../../../shared/dto/studio-editor'
import type { EditorAgentAttachment } from '../agent/adapter'

defineProps<{ readonly diagnostics: readonly JsonUiDiagnostic[] }>()
const emit = defineEmits<{
  selectNode: [nodePath: string]
  sendToAgent: [attachment: EditorAgentAttachment, draft?: string]
}>()
const { t } = useI18n()

function sendDiag(diag: JsonUiDiagnostic, idx: number): void {
  emit(
    'sendToAgent',
    {
      id: `diag:${diag.nodePath}:${idx}`,
      kind: 'diagnostic',
      label: diag.nodePath,
      path: diag.nodePath,
      severity: diag.severity,
      message: diag.message
    },
    t('studioEditor.agentChat.fixDiagPrompt', { path: diag.nodePath, msg: diag.message })
  )
}
</script>

<template>
  <div class="diags">
    <div
      v-for="(diag, idx) in diagnostics"
      :key="idx"
      role="button"
      tabindex="0"
      class="diag-row"
      :class="`diag-row--${diag.severity}`"
      @click="emit('selectNode', diag.nodePath)"
      @keydown.enter="emit('selectNode', diag.nodePath)"
    >
      <div class="diag-row__head">
        <span class="diag-row__path">{{ diag.nodePath }}</span>
        <NButton size="small" secondary @click.stop="sendDiag(diag, idx)">
          {{ t('studioEditor.agentChat.sendToAgent') }}
        </NButton>
      </div>
      <span class="diag-row__msg">{{ diag.message }}</span>
    </div>
    <p v-if="diagnostics.length === 0" class="diags__empty">
      {{ t('studioEditor.drawer.noDiagnostics') }}
    </p>
  </div>
</template>

<style scoped>
.diags {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 8px 10px;
  overflow-x: hidden;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.diag-row {
  width: 100%;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--nw-border);
  border-left: 3px solid var(--nw-warning);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  text-align: left;
  cursor: pointer;
  flex-shrink: 0;
}
.diag-row--error {
  border-left-color: var(--nw-error);
}
.diag-row__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.diag-row__path {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-all;
  line-height: 1.4;
}
.diag-row__msg {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
  line-height: 1.45;
}
.diags__empty {
  margin: 0;
  padding: var(--nw-sp-3);
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
}
</style>
