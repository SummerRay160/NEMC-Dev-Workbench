<script setup lang="ts">
/** 开发包页顶部的更新提示：官方推荐正式版可直接下载到工作台目录。 */
import { useI18n } from 'vue-i18n'
import { NAlert, NButton } from 'naive-ui'
import type { DevPackNotice } from '../devpack-notices'

defineProps<{
  notices: readonly DevPackNotice[]
  busy: boolean
  downloading: boolean
}>()
const emit = defineEmits<{
  download: [version: string]
}>()
const { t } = useI18n()
</script>

<template>
  <div class="notices">
    <NAlert
      v-for="notice in notices"
      :key="`${notice.kind}:${notice.version}`"
      type="warning"
      :title="t('devpacks.notices.official.title', { version: notice.version })"
    >
      <div class="notice__body">
        <span class="notice__desc">
          {{ t('devpacks.notices.official.desc', { version: notice.version }) }}
        </span>
        <NButton
          size="small"
          type="primary"
          :disabled="busy || downloading"
          @click="emit('download', notice.version)"
        >
          {{ t('devpacks.actions.downloadVersion', { version: notice.version }) }}
        </NButton>
      </div>
    </NAlert>
  </div>
</template>

<style scoped>
.notices {
  display: grid;
  gap: var(--nw-sp-2);
}

.notice__body {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  min-width: 0;
}

.notice__desc {
  flex: 1 1 220px;
  min-width: 0;
}
</style>
