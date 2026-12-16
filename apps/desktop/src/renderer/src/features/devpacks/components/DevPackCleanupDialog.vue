<script setup lang="ts">
/** 旧版本清理确认弹窗：展示待删除候选版本、预计释放空间及不可影响版本的保护范围。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton } from 'naive-ui'
import type { DevPackCleanupPreview } from '../../../../../shared/dto/devpacks'
import AppDialog from '../../../components/base/AppDialog.vue'
import { formatBytes } from '../../../components/base/format-bytes'
import MarqueeText from '../../../components/base/MarqueeText.vue'

const props = defineProps<{
  show: boolean
  preview: DevPackCleanupPreview | null
  cleaning: boolean
}>()
const emit = defineEmits<{ close: []; confirm: [] }>()
const { t } = useI18n()

const candidates = computed(() => props.preview?.candidates ?? [])
const keepCount = computed(() => props.preview?.keepCount ?? 3)
const totalBytes = computed(() =>
  candidates.value.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0)
)
</script>

<template>
  <AppDialog
    :show="show"
    size="sm"
    :title="t('devpacks.cleanupDialog.title')"
    :mask-closable="!cleaning"
    :closable="!cleaning"
    @close="emit('close')"
  >
    <div v-if="candidates.length > 0" class="cleanup">
      <p class="cleanup__summary">
        {{
          t('devpacks.cleanupDialog.summary', {
            count: candidates.length,
            size: formatBytes(totalBytes),
            keepCount
          })
        }}
      </p>
      <ul class="cleanup__list">
        <li v-for="item in candidates" :key="item.path" class="cleanup__item">
          <div class="cleanup__top">
            <span class="cleanup__version">{{ item.version }}</span>
            <span class="cleanup__size">
              {{
                item.sizeBytes === null
                  ? t('devpacks.cleanupDialog.unknownSize')
                  : formatBytes(item.sizeBytes)
              }}
            </span>
          </div>
          <MarqueeText class="cleanup__path" :text="item.path" :title="item.path" />
        </li>
      </ul>
    </div>
    <p v-else class="cleanup__empty">{{ t('devpacks.cleanupDialog.empty') }}</p>

    <template #action>
      <div class="cleanup__actions">
        <NButton :disabled="cleaning" @click="emit('close')">
          {{ t('devpacks.actions.cancel') }}
        </NButton>
        <NButton
          type="error"
          :loading="cleaning"
          :disabled="candidates.length === 0"
          @click="emit('confirm')"
        >
          {{ t('devpacks.actions.confirmCleanup') }}
        </NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.cleanup {
  display: grid;
  gap: var(--nw-sp-3);
  min-width: 0;
}

.cleanup__summary,
.cleanup__empty {
  margin: 0;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-sm);
  line-height: 1.6;
}

.cleanup__list {
  display: grid;
  gap: var(--nw-sp-2);
  max-height: 240px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.cleanup__item {
  display: grid;
  gap: var(--nw-sp-1);
  min-width: 0;
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
}

.cleanup__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
}

.cleanup__version {
  font-family: var(--nw-mono);
  font-weight: 600;
  color: var(--nw-text);
}

.cleanup__size {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}

.cleanup__path {
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.cleanup__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--nw-sp-2);
}
</style>
