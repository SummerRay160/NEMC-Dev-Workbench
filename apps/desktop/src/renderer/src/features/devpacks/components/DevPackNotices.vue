<script setup lang="ts">
/** 开发包页顶部的更新提示：官方新版本可直接下载，更新未完成打开 MC Studio，已下载新版可一键切换默认。 */
import { useI18n } from 'vue-i18n'
import { NAlert, NButton } from 'naive-ui'
import type { DevPackVersion } from '../../../../../shared/dto/devpacks'
import type { DevPackNotice } from '../devpack-notices'

defineProps<{
  notices: readonly DevPackNotice[]
  studioAvailable: boolean
  busy: boolean
  downloading: boolean
}>()
const emit = defineEmits<{
  download: [version: string]
  openStudio: []
  setDefault: [version: DevPackVersion]
}>()
const { t } = useI18n()

const TYPES = {
  official: 'warning',
  updating: 'warning',
  downloading: 'info',
  newer: 'info'
} as const
</script>

<template>
  <div class="notices">
    <NAlert
      v-for="notice in notices"
      :key="`${notice.kind}:${notice.version}`"
      :type="TYPES[notice.kind]"
      :title="t(`devpacks.notices.${notice.kind}.title`, { version: notice.version })"
    >
      <div class="notice__body">
        <span class="notice__desc">
          {{ t(`devpacks.notices.${notice.kind}.desc`, { version: notice.version }) }}
        </span>
        <NButton
          v-if="notice.kind === 'official'"
          size="small"
          type="primary"
          :disabled="busy || downloading"
          @click="emit('download', notice.version)"
        >
          {{ t('devpacks.actions.downloadVersion', { version: notice.version }) }}
        </NButton>
        <NButton
          v-else-if="notice.kind === 'newer'"
          size="small"
          :disabled="busy"
          @click="emit('setDefault', notice.target)"
        >
          {{ t('devpacks.actions.useVersion', { version: notice.version }) }}
        </NButton>
        <NButton
          v-else-if="notice.kind === 'updating'"
          size="small"
          :disabled="!studioAvailable"
          @click="emit('openStudio')"
        >
          {{ t('devpacks.actions.openStudio') }}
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
