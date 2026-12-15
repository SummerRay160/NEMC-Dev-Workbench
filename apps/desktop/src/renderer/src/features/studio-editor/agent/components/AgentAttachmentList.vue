<script setup lang="ts">
/** Agent 上下文附件列表：在输入框附件托盘（可移除）与用户消息气泡（只读）间复用。 */
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Box, FileCode2, Image as ImageIcon, X } from 'lucide-vue-next'
import { NButton } from 'naive-ui'
import type { EditorAgentAttachment } from '../adapter'

withDefaults(
  defineProps<{
    readonly items: readonly EditorAgentAttachment[]
    readonly removable?: boolean
  }>(),
  {
    removable: false
  }
)

const emit = defineEmits<{ remove: [id: string] }>()
const { t } = useI18n()
</script>

<template>
  <div v-if="items.length > 0" class="att-list">
    <template v-for="att in items" :key="att.id">
      <div v-if="att.kind === 'image' && att.dataUrl" class="att-shot">
        <img :src="att.dataUrl" class="att-shot__thumb" :alt="att.label" />
        <div class="att-shot__meta">
          <div class="att-shot__title">{{ att.label }}</div>
          <div v-if="att.hitNodes?.length" class="att-shot__hits">
            {{
              removable
                ? att.hitNodes.slice(0, 4).join(', ')
                : t('studioEditor.agentChat.hitNodes', { nodes: att.hitNodes.join(', ') })
            }}
          </div>
        </div>
        <NButton
          v-if="removable"
          size="small"
          quaternary
          class="att-remove"
          :aria-label="t('common.close')"
          @click="emit('remove', att.id)"
        >
          <template #icon><X :size="12" /></template>
        </NButton>
      </div>

      <span v-else class="att-chip">
        <ImageIcon v-if="att.kind === 'image'" :size="12" class="att-chip__ico" />
        <Box v-else-if="att.kind === 'node'" :size="12" class="att-chip__ico" />
        <AlertTriangle
          v-else-if="att.kind === 'diagnostic'"
          :size="12"
          class="att-chip__ico is-warn"
        />
        <FileCode2 v-else :size="12" class="att-chip__ico" />
        <span class="att-chip__label">{{ att.label }}</span>
        <NButton
          v-if="removable"
          size="small"
          quaternary
          class="att-remove"
          :aria-label="t('common.close')"
          @click="emit('remove', att.id)"
        >
          <template #icon><X :size="11" /></template>
        </NButton>
      </span>
    </template>
  </div>
</template>

<style scoped>
.att-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.att-shot {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  padding: 5px 6px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  overflow: hidden;
}

.att-shot__thumb {
  width: 52px;
  height: 38px;
  object-fit: contain;
  border-radius: 3px;
  border: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
  flex: none;
}

.att-shot__meta {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}

.att-shot__title {
  font-size: var(--nw-fs-xs);
  font-weight: 500;
  color: var(--nw-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.att-shot__hits {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.att-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-height: 24px;
  padding: 2px 6px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}

.att-chip__ico {
  flex: none;
  color: var(--nw-primary-hover);
}

.att-chip__ico.is-warn {
  color: var(--nw-warning);
}

.att-chip__label {
  min-width: 0;
  overflow: hidden;
  font-family: var(--nw-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.att-remove {
  flex: none;
  margin-right: -2px;
}
</style>
