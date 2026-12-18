<script setup lang="ts">
/** 开发包在线下载与复用面板：展示百分比读数、实时阶段指标，以及完成/取消/失败终态摘要。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NCard, NProgress, NTag } from 'naive-ui'
import { Play } from 'lucide-vue-next'
import type { DevPackDownloadProgress, DevPackVersion } from '../../../../../shared/dto/devpacks'
import { formatBytes } from '../../../components/base/format-bytes'
import MarqueeText from '../../../components/base/MarqueeText.vue'
import StatusDot from '../../../components/base/StatusDot.vue'
import { useRequest } from '../../../composables/use-request'
import { isDownloadStageActive } from '../../../stores/devpacks.store'

const props = defineProps<{
  progress: DevPackDownloadProgress
  versions: readonly DevPackVersion[]
  cancelling?: boolean
  launching?: string | null
}>()
const emit = defineEmits<{
  cancel: []
  dismiss: []
  retry: [progress: DevPackDownloadProgress]
  launch: [version: DevPackVersion]
  openFolder: [version: DevPackVersion]
}>()

const { t } = useI18n()
const { failureText } = useRequest()

const active = computed(() => isDownloadStageActive(props.progress.stage))
const percent = computed(() => {
  const { bytesDone, bytesTotal, filesDone, filesTotal } = props.progress
  const raw =
    bytesTotal > 0
      ? (bytesDone / bytesTotal) * 100
      : filesTotal > 0
        ? (filesDone / filesTotal) * 100
        : 0
  return Math.max(0, Math.min(100, Math.floor(raw)))
})
const percentText = computed(() => `${percent.value}%`)
const bytesText = computed(() => {
  const { bytesDone, bytesTotal } = props.progress
  return bytesTotal > 0 ? `${formatBytes(bytesDone)} / ${formatBytes(bytesTotal)}` : ''
})
const speedText = computed(() => {
  const { stage, speedBytesPerSec } = props.progress
  return stage === 'downloading' && speedBytesPerSec > 0 ? `${formatBytes(speedBytesPerSec)}/s` : ''
})

const installedTarget = computed(() => {
  const normTarget = props.progress.targetDir.toLowerCase()
  return (
    props.versions.find((v) => v.path.toLowerCase() === normTarget) ??
    props.versions.find((v) => v.source === 'workbench' && v.version === props.progress.version) ??
    null
  )
})
const canLaunch = computed(
  () => installedTarget.value !== null && installedTarget.value.status === 'ok'
)

const terminalMeta = computed(() => {
  const { stage, version } = props.progress
  if (stage === 'done') {
    return { type: 'success' as const, title: t('devpacks.downloadPanel.doneTitle', { version }) }
  }
  if (stage === 'cancelled') {
    return {
      type: 'warning' as const,
      title: t('devpacks.downloadPanel.cancelledTitle', { version })
    }
  }
  return { type: 'error' as const, title: t('devpacks.downloadPanel.errorTitle', { version }) }
})

const errorDetail = computed(() => {
  const p = props.progress
  if (p.stage !== 'error') return ''
  return (
    failureText({
      message: p.errorMessage ?? '',
      code: p.errorCode,
      params: { version: p.version, ...p.errorParams }
    }) ?? ''
  )
})
</script>

<template>
  <NCard v-if="active" size="small" class="dl-card">
    <div class="dl">
      <div class="dl__head">
        <div class="dl__title">
          <StatusDot tone="info" pulse />
          <span class="dl__version">{{ progress.version }}</span>
          <NTag size="small" :bordered="false" type="info">
            {{ t(`devpacks.channels.tracks.${progress.track}`) }}
          </NTag>
          <span class="dl__stage">{{ t(`devpacks.downloadPanel.stages.${progress.stage}`) }}</span>
        </div>
        <div class="dl__right">
          <span class="dl__percent">{{ percentText }}</span>
          <NButton size="small" :disabled="cancelling" @click="emit('cancel')">
            {{ t('devpacks.actions.cancel') }}
          </NButton>
        </div>
      </div>
      <NProgress type="line" :percentage="percent" :show-indicator="false" processing />
      <div class="dl__footer">
        <div class="dl__metrics">
          <span>
            {{
              t('devpacks.downloadPanel.filesProgress', {
                done: progress.filesDone,
                total: progress.filesTotal
              })
            }}
          </span>
          <span v-if="progress.reusedFiles > 0" class="dl__reused">
            {{ t('devpacks.downloadPanel.reusedFiles', { count: progress.reusedFiles }) }}
          </span>
          <span v-if="bytesText">{{ bytesText }}</span>
          <span v-if="speedText">{{ speedText }}</span>
        </div>
        <MarqueeText class="dl__path" :text="progress.targetDir" :title="progress.targetDir" />
      </div>
    </div>
  </NCard>
  <NAlert
    v-else
    :type="terminalMeta.type"
    :title="terminalMeta.title"
    closable
    @close="emit('dismiss')"
  >
    <div class="dl__terminal">
      <span v-if="progress.stage === 'done'" class="dl__summary">
        {{
          t('devpacks.downloadPanel.doneSummary', {
            filesTotal: progress.filesTotal,
            reusedFiles: progress.reusedFiles,
            downloadedFiles: progress.downloadedFiles
          })
        }}
      </span>
      <span v-else-if="progress.stage === 'cancelled'" class="dl__summary">
        {{ t('devpacks.downloadPanel.cancelledDesc') }}
      </span>
      <span v-else-if="errorDetail" class="dl__summary">{{ errorDetail }}</span>

      <div class="dl__actions">
        <template v-if="progress.stage === 'done' && installedTarget">
          <NButton
            v-if="canLaunch"
            size="small"
            type="primary"
            secondary
            :loading="launching === installedTarget.path"
            @click="emit('launch', installedTarget)"
          >
            <template #icon><Play :size="13" /></template>
            {{ t('devpacks.actions.launch') }}
          </NButton>
          <NButton size="small" @click="emit('openFolder', installedTarget)">
            {{ t('devpacks.actions.openFolder') }}
          </NButton>
        </template>
        <NButton
          v-else-if="progress.stage === 'error'"
          size="small"
          @click="emit('retry', progress)"
        >
          {{ t('devpacks.actions.retry') }}
        </NButton>
      </div>
    </div>
  </NAlert>
</template>

<style scoped>
.dl-card {
  overflow: hidden;
}

.dl {
  display: grid;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.dl__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.dl__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.dl__version {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-md);
  font-weight: 600;
  color: var(--nw-text);
}

.dl__stage {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
}

.dl__right {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-3);
}

.dl__percent {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-lg);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--nw-primary-hover);
}

.dl__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  font-variant-numeric: tabular-nums;
}

.dl__metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-3);
  color: var(--nw-text-2);
}

.dl__reused {
  color: var(--nw-success);
}

.dl__path {
  flex: 1 1 180px;
  min-width: 0;
  color: var(--nw-text-3);
  text-align: right;
}

.dl__terminal {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  min-width: 0;
}

.dl__summary {
  flex: 1 1 220px;
  min-width: 0;
}

.dl__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--nw-sp-2);
}
</style>
