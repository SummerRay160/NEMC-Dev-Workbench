<script setup lang="ts">
/** 开发包更新弹窗：展示官方推荐正式版变更、预估体积与复用提示，支持直接下载、后台下载、跳过与完成后立即启动。 */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NProgress, NTag } from 'naive-ui'
import { ArrowRight, Download, Package, Play } from 'lucide-vue-next'
import AppDialog from '../components/base/AppDialog.vue'
import { formatBytes } from '../components/base/format-bytes'
import MarqueeText from '../components/base/MarqueeText.vue'
import { useRequest } from '../composables/use-request'
import { isDownloadStageActive, useDevPacksStore } from '../stores/devpacks.store'

const { t } = useI18n()
const router = useRouter()
const store = useDevPacksStore()
const { run, failureText } = useRequest()
const starting = ref(false)
const launching = ref(false)

const officialLatest = computed(() => store.overview?.officialLatest ?? null)
const currentDefault = computed(() => store.overview?.defaultVersion?.version ?? null)
const hasLocalVersions = computed(() => (store.overview?.versions.length ?? 0) > 0)
const downloadDirPath = computed(() => store.overview?.downloadDir.path ?? '')

const remoteMeta = computed(() => {
  const version = officialLatest.value
  if (!version) return null
  return store.overview?.channels?.tracks.stable.versions.find((v) => v.version === version) ?? null
})

const downloadForTarget = computed(() => {
  const dl = store.activeDownload
  const version = officialLatest.value
  return dl && version && dl.version === version ? dl : null
})

const downloading = computed(
  () => downloadForTarget.value !== null && isDownloadStageActive(downloadForTarget.value.stage)
)
const downloadDone = computed(() => downloadForTarget.value?.stage === 'done')

const percent = computed(() => {
  const dl = downloadForTarget.value
  if (!dl) return 0
  const raw =
    dl.bytesTotal > 0
      ? (dl.bytesDone / dl.bytesTotal) * 100
      : dl.filesTotal > 0
        ? (dl.filesDone / dl.filesTotal) * 100
        : 0
  return Math.max(0, Math.min(100, Math.floor(raw)))
})

const bytesText = computed(() => {
  const dl = downloadForTarget.value
  return dl && dl.bytesTotal > 0
    ? `${formatBytes(dl.bytesDone)} / ${formatBytes(dl.bytesTotal)}`
    : ''
})

const speedText = computed(() => {
  const dl = downloadForTarget.value
  return dl && dl.stage === 'downloading' && dl.speedBytesPerSec > 0
    ? `${formatBytes(dl.speedBytesPerSec)}/s`
    : ''
})

const errorText = computed(() => {
  const dl = downloadForTarget.value
  if (dl?.stage !== 'error') return null
  return failureText({
    message: dl.errorMessage ?? '',
    code: dl.errorCode,
    params: { version: dl.version, ...dl.errorParams }
  })
})

const installedTarget = computed(() => {
  const version = officialLatest.value
  if (!version) return null
  const versions = store.overview?.versions ?? []
  const norm = downloadForTarget.value?.targetDir.toLowerCase()
  return (
    (norm ? versions.find((v) => v.path.toLowerCase() === norm) : null) ??
    versions.find((v) => v.version === version && v.status === 'ok') ??
    null
  )
})

const canLaunch = computed(
  () => installedTarget.value !== null && installedTarget.value.status === 'ok'
)

const dialogTitle = computed(() =>
  hasLocalVersions.value
    ? t('devpacks.updateDialog.title')
    : t('devpacks.updateDialog.installTitle')
)

const subtitleText = computed(() => {
  if (currentDefault.value && currentDefault.value !== officialLatest.value) {
    return t('devpacks.updateDialog.upgradeDesc')
  }
  return hasLocalVersions.value
    ? t('devpacks.updateDialog.readyDesc')
    : t('devpacks.updateDialog.installDesc')
})

async function startDownload(): Promise<void> {
  const version = officialLatest.value
  if (!version) return
  starting.value = true
  try {
    await run(() => store.startDownload(version, 'stable'))
  } finally {
    starting.value = false
  }
}

async function launchInstalled(): Promise<void> {
  const target = installedTarget.value
  if (!target) return
  launching.value = true
  try {
    const ok = await run(
      () => store.launchVersion(target.path),
      t('devpacks.messages.launched', { version: target.version })
    )
    if (ok !== null) store.closeUpdatePrompt()
  } finally {
    launching.value = false
  }
}

function goToDevpacks(): void {
  store.closeUpdatePrompt()
  void router.push({ name: 'devpacks' })
}

function skip(): void {
  if (officialLatest.value) store.skipUpdateVersion(officialLatest.value)
}
</script>

<template>
  <AppDialog
    :show="store.updatePromptOpen && officialLatest !== null"
    :title="dialogTitle"
    size="md"
    :auto-focus="false"
    @close="store.closeUpdatePrompt()"
  >
    <div v-if="officialLatest" class="prompt">
      <div class="hero">
        <div class="hero__top">
          <div class="hero__badges">
            <Package :size="15" class="hero__icon" />
            <NTag size="small" :bordered="false" type="success">
              {{ t('devpacks.channels.tracks.stable') }}
            </NTag>
          </div>
          <span v-if="remoteMeta" class="hero__size">
            {{ t('devpacks.updateDialog.estimatedSize', { size: formatBytes(remoteMeta.size) }) }}
          </span>
        </div>
        <div class="hero__versions">
          <template v-if="currentDefault && currentDefault !== officialLatest">
            <span class="ver ver--current">{{ currentDefault }}</span>
            <ArrowRight :size="14" class="hero__arrow" />
          </template>
          <span class="ver ver--target">{{ officialLatest }}</span>
        </div>
        <p class="hero__subtitle">{{ subtitleText }}</p>
      </div>

      <div v-if="!downloading && !downloadDone" class="meta">
        <div v-if="downloadDirPath" class="meta__row">
          <span class="meta__label">{{ t('devpacks.empty.targetDirLabel') }}</span>
          <MarqueeText class="meta__path" :text="downloadDirPath" :title="downloadDirPath" />
        </div>
        <p v-if="hasLocalVersions" class="meta__hint">
          {{ t('devpacks.updateDialog.reuseHint') }}
        </p>
      </div>

      <div v-if="downloading && downloadForTarget" class="status-bar">
        <div class="status-bar__row">
          <span>{{ t(`devpacks.downloadPanel.stages.${downloadForTarget.stage}`) }}</span>
          <span class="mono">{{ `${percent}%` }}</span>
        </div>
        <NProgress type="line" :percentage="percent" :show-indicator="false" processing />
        <div class="status-bar__metrics">
          <span>
            {{
              t('devpacks.downloadPanel.filesProgress', {
                done: downloadForTarget.filesDone,
                total: downloadForTarget.filesTotal
              })
            }}
          </span>
          <span v-if="downloadForTarget.reusedFiles > 0" class="status-bar__reused">
            {{ t('devpacks.downloadPanel.reusedFiles', { count: downloadForTarget.reusedFiles }) }}
          </span>
          <span v-if="bytesText">{{ bytesText }}</span>
          <span v-if="speedText">{{ speedText }}</span>
        </div>
      </div>

      <NAlert v-else-if="downloadDone && downloadForTarget" type="success" :show-icon="true">
        {{
          t('devpacks.downloadPanel.doneSummary', {
            filesTotal: downloadForTarget.filesTotal,
            reusedFiles: downloadForTarget.reusedFiles,
            downloadedFiles: downloadForTarget.downloadedFiles
          })
        }}
      </NAlert>

      <NAlert v-else-if="errorText" type="warning" :show-icon="true">
        {{ errorText }}
      </NAlert>
    </div>

    <template #action>
      <div class="footer">
        <NButton
          v-if="!downloading && !downloadDone && officialLatest"
          quaternary
          size="small"
          @click="skip"
        >
          {{ t('devpacks.updateDialog.skip') }}
        </NButton>
        <div class="footer__right">
          <template v-if="downloadDone">
            <NButton :type="canLaunch ? 'default' : 'primary'" @click="goToDevpacks">
              {{ t('devpacks.updateDialog.goToDevpacks') }}
            </NButton>
            <NButton
              v-if="canLaunch"
              type="primary"
              :loading="launching"
              @click="void launchInstalled()"
            >
              <template #icon><Play :size="14" /></template>
              {{ t('devpacks.updateDialog.launchNow') }}
            </NButton>
          </template>
          <template v-else>
            <NButton @click="store.closeUpdatePrompt()">
              {{
                downloading
                  ? t('devpacks.updateDialog.background')
                  : t('devpacks.updateDialog.later')
              }}
            </NButton>
            <NButton
              v-if="!downloading"
              type="primary"
              :loading="starting"
              :disabled="store.isDownloading"
              @click="void startDownload()"
            >
              <template #icon><Download :size="14" /></template>
              {{ errorText ? t('devpacks.actions.retry') : t('devpacks.updateDialog.downloadNow') }}
            </NButton>
          </template>
        </div>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.prompt {
  display: grid;
  gap: var(--nw-sp-3);
  min-width: 0;
}

.hero {
  display: grid;
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-3) var(--nw-sp-4);
  border: 1px solid var(--nw-border);
  border-left: 3px solid var(--nw-primary);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
  min-width: 0;
}

.hero__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
}

.hero__badges {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
}

.hero__icon {
  color: var(--nw-primary);
}

.hero__size {
  color: var(--nw-text-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
}

.hero__versions {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.ver {
  font-family: var(--nw-mono);
}

.ver--current {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.hero__arrow {
  align-self: center;
  color: var(--nw-text-3);
}

.ver--target {
  color: var(--nw-text);
  font-size: var(--nw-fs-lg);
  font-weight: 700;
}

.hero__subtitle {
  margin: 0;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-sm);
}

.meta {
  display: grid;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.meta__row {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  font-size: var(--nw-fs-xs);
}

.meta__label {
  flex: none;
  color: var(--nw-text-3);
}

.meta__path {
  flex: 1 1 auto;
  min-width: 0;
  font-family: var(--nw-mono);
  color: var(--nw-text-2);
}

.meta__hint {
  margin: 0;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  line-height: 1.5;
}

.status-bar {
  display: grid;
  gap: var(--nw-sp-2);
}

.status-bar__row {
  display: flex;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
}

.status-bar__metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-3);
  color: var(--nw-text-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  font-variant-numeric: tabular-nums;
}

.status-bar__reused {
  color: var(--nw-success);
}

.mono {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
}

.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
}

.footer__right {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  margin-left: auto;
}
</style>
