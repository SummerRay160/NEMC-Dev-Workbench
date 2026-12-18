<script setup lang="ts">
/** 完整性校验：进行中显示进度与取消；结束后显示结果与不一致、缺失的文件。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NProgress } from 'naive-ui'
import type { DevPackVerifyProgress, DevPackVerifyResult } from '../../../../../shared/dto/devpacks'

// 与主进程每类最多列出的文件数一致
const LIST_LIMIT = 50

const props = defineProps<{
  version: string
  progress: DevPackVerifyProgress | null
  result: DevPackVerifyResult | null
}>()
const emit = defineEmits<{ cancel: []; dismiss: [] }>()
const { t } = useI18n()

const percent = computed(() => {
  const p = props.progress
  return p && p.total > 0 ? Math.floor((p.done / p.total) * 100) : 0
})

const outcome = computed(() => {
  const r = props.result
  if (!r) return null
  const version = props.version
  if (r.cancelled) {
    return { type: 'warning', title: t('devpacks.verify.cancelled', { version }) } as const
  }
  return r.mismatched.length > 0 || r.missing.length > 0
    ? ({ type: 'error', title: t('devpacks.verify.failed', { version }) } as const)
    : ({
        type: 'success',
        title: t('devpacks.verify.passed', { version, total: r.total })
      } as const)
})

const groups = computed(() => {
  const r = props.result
  if (!r || r.cancelled) return []
  return [
    {
      key: 'mismatched',
      label: t('devpacks.verify.mismatched', { count: r.mismatched.length }),
      files: r.mismatched
    },
    {
      key: 'missing',
      label: t('devpacks.verify.missing', { count: r.missing.length }),
      files: r.missing
    }
  ].filter((g) => g.files.length > 0)
})

const truncated = computed(() => groups.value.some((g) => g.files.length >= LIST_LIMIT))
</script>

<template>
  <div v-if="progress" class="verify-card">
    <div class="verify">
      <div class="verify__line">
        <span>{{ t('devpacks.verify.running', { version }) }}</span>
        <span class="verify__count">
          {{ t('devpacks.verify.progress', { done: progress.done, total: progress.total }) }}
        </span>
      </div>
      <NProgress type="line" :percentage="percent" :show-indicator="false" processing />
      <div class="verify__actions">
        <NButton size="small" @click="emit('cancel')">{{ t('devpacks.actions.cancel') }}</NButton>
      </div>
    </div>
  </div>
  <NAlert
    v-else-if="outcome && !groups.length"
    :type="outcome.type"
    :title="outcome.title"
    closable
    @close="emit('dismiss')"
  />
  <NAlert
    v-else-if="outcome"
    :type="outcome.type"
    :title="outcome.title"
    closable
    @close="emit('dismiss')"
  >
    <div class="verify">
      <section v-for="group in groups" :key="group.key">
        <div class="verify__label">{{ group.label }}</div>
        <ul class="verify__files">
          <li v-for="file in group.files" :key="file">{{ file }}</li>
        </ul>
      </section>
      <span v-if="truncated" class="verify__note">{{ t('devpacks.verify.truncated') }}</span>
    </div>
  </NAlert>
</template>

<style scoped>
.verify-card {
  padding: var(--nw-sp-3) var(--nw-sp-4);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: color-mix(in srgb, var(--nw-bg-panel) 55%, var(--nw-bg-raised));
}

.verify {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--nw-sp-3);
  min-width: 0;
}

.verify__actions {
  display: flex;
  align-items: center;
}

.verify__line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  min-width: 0;
  font-size: var(--nw-fs-sm);
}

.verify__count {
  flex: none;
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--nw-text-2);
}

.verify__label {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
}

.verify__files {
  max-height: 160px;
  margin: var(--nw-sp-1) 0 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  word-break: break-all;
}

.verify__note {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
</style>
