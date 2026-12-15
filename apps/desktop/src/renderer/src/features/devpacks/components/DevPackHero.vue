<script setup lang="ts">
/** 开发包页顶部摘要区：聚焦默认/待下载开发包，并提供可切换页签的实时状态计数条。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NTag } from 'naive-ui'
import { Play } from 'lucide-vue-next'
import type { DevPacksOverview, DevPackVersion } from '../../../../../shared/dto/devpacks'
import MarqueeText from '../../../components/base/MarqueeText.vue'
import StatusDot, { type StatusDotTone } from '../../../components/base/StatusDot.vue'

export type DevPackWorkspaceTab = 'local' | 'channels' | 'settings'
export interface HeroKpi {
  readonly key: DevPackWorkspaceTab
  readonly title: string
  readonly value: string
  readonly sub: string
  readonly color: string
}

const props = defineProps<{
  overview: DevPacksOverview
  kpis: readonly HeroKpi[]
  isDownloading: boolean
  activeDownloadPath: string | null
  checkingUpdates: boolean
  launchingPath: string | null
  busy: boolean
}>()
const emit = defineEmits<{
  switchTab: [tab: DevPackWorkspaceTab]
  launch: [version: DevPackVersion]
  downloadLatest: [version: string]
  checkUpdates: []
  chooseDownloadDir: []
  openStudio: []
  addDir: []
}>()

const { t } = useI18n()
const versions = computed(() => props.overview.versions)
const officialLatest = computed(() => props.overview.officialLatest)
const defaultRow = computed(() => {
  const def = props.overview.defaultVersion
  if (!def) return null
  return versions.value.find((v) => v.path.toLowerCase() === def.path.toLowerCase()) ?? null
})
const defaultDownloading = computed(() => {
  const row = defaultRow.value
  return Boolean(
    row &&
    props.isDownloading &&
    props.activeDownloadPath &&
    row.path.toLowerCase() === props.activeDownloadPath.toLowerCase()
  )
})
const heroParts = computed(() => {
  const ver = defaultRow.value?.version ?? ''
  const match = /^(\d+\.\d+)(\..*)?$/.exec(ver)
  return match ? { main: match[1] ?? ver, build: match[2] ?? '' } : { main: ver, build: '' }
})
const heroDotTone = computed<StatusDotTone>(() => {
  const row = defaultRow.value
  return !row || row.status !== 'ok' || row.updating ? 'warning' : 'success'
})
const heroStatusText = computed(() => {
  const row = defaultRow.value
  if (!row) {
    return versions.value.length === 0
      ? t('devpacks.hero.emptyLabel')
      : t('devpacks.hero.noDefaultLabel')
  }
  if (row.inUse) return t('devpacks.hero.runningLabel')
  return row.status !== 'ok' || row.updating
    ? t('devpacks.hero.attentionLabel')
    : t('devpacks.hero.defaultLabel')
})
</script>

<template>
  <section class="hero nw-rise">
    <div v-if="defaultRow" class="hero__spotlight">
      <div class="hero__eyebrow">
        <StatusDot :tone="heroDotTone" :pulse="Boolean(defaultRow.inUse)" />
        <span class="hero__status">{{ heroStatusText }}</span>
        <NTag
          size="small"
          :type="defaultRow.source === 'workbench' ? 'info' : 'default'"
          :bordered="false"
        >
          {{ t(`devpacks.source.${defaultRow.source}`) }}
        </NTag>
        <span v-if="defaultRow.isLatest" class="latest">{{ t('devpacks.latestTag') }}</span>
      </div>
      <div class="hero__primary">
        <div class="hero__version" :title="defaultRow.path">
          <span class="hero__main">{{ heroParts.main }}</span>
          <span v-if="heroParts.build" class="hero__build">{{ heroParts.build }}</span>
        </div>
        <NButton
          type="primary"
          size="small"
          :disabled="defaultRow.status === 'incomplete' || defaultDownloading"
          :loading="launchingPath === defaultRow.path"
          @click="emit('launch', defaultRow)"
        >
          <template #icon><Play :size="14" /></template>
          {{ t('devpacks.hero.launchAction') }}
        </NButton>
      </div>
    </div>

    <div v-else class="hero__spotlight">
      <div class="hero__eyebrow">
        <StatusDot tone="warning" />
        <span class="hero__status">{{ heroStatusText }}</span>
      </div>
      <h2 class="hero__heading">
        {{ officialLatest ? t('devpacks.hero.readyHeading') : t('devpacks.hero.emptyHeading') }}
      </h2>
      <div class="hero__dir">
        <span class="hero__dir-label">{{ t('devpacks.empty.targetDirLabel') }}</span>
        <MarqueeText
          class="hero__path"
          :text="overview.downloadDir.path"
          :title="overview.downloadDir.path"
        />
        <NButton
          text
          size="small"
          :disabled="isDownloading || busy"
          @click="emit('chooseDownloadDir')"
        >
          {{ t('devpacks.empty.changeLocation') }}
        </NButton>
      </div>
      <div class="hero__actions">
        <NButton
          v-if="officialLatest"
          type="primary"
          :disabled="isDownloading"
          @click="emit('downloadLatest', officialLatest)"
        >
          {{ t('devpacks.actions.oneClickDownload', { version: officialLatest }) }}
        </NButton>
        <NButton v-else type="primary" :loading="checkingUpdates" @click="emit('checkUpdates')">
          {{ t('devpacks.actions.checkOfficial') }}
        </NButton>
        <NButton v-if="overview.studioAvailable" @click="emit('openStudio')">
          {{ t('devpacks.actions.openStudio') }}
        </NButton>
        <NButton v-if="versions.length === 0" :disabled="busy" @click="emit('addDir')">
          {{ t('devpacks.actions.addDir') }}
        </NButton>
      </div>
    </div>

    <div class="hero__counters">
      <button
        v-for="(kpi, i) in kpis"
        :key="kpi.key"
        type="button"
        class="hero__counter nw-rise"
        :style="{ '--i': i + 1, '--tone': kpi.color }"
        @click="emit('switchTab', kpi.key)"
      >
        <span class="hero__kpi-label">{{ kpi.title }}</span>
        <b :title="kpi.value">{{ kpi.value }}</b>
        <span class="hero__kpi-sub"><i />{{ kpi.sub }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.hero {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-4);
  padding: var(--nw-sp-4) var(--nw-sp-5);
  overflow: hidden;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: linear-gradient(120deg, var(--nw-primary-soft), transparent 55%), var(--nw-bg-raised);
}
.hero__spotlight {
  display: grid;
  flex: 1 1 280px;
  gap: var(--nw-sp-2);
  min-width: 0;
}
.hero__eyebrow,
.hero__primary,
.hero__dir,
.hero__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
}
.hero__primary {
  gap: var(--nw-sp-3);
}
.hero__status {
  font-size: var(--nw-fs-sm);
  font-weight: 500;
  color: var(--nw-text-2);
}
.hero__heading {
  margin: 0;
  font-size: var(--nw-fs-xl);
  font-weight: 600;
  color: var(--nw-text);
}
.hero__version {
  display: inline-flex;
  align-items: baseline;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  font-family: var(--nw-mono);
  line-height: 1.15;
  white-space: nowrap;
}
.hero__main {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--nw-fs-display);
  font-weight: 700;
  color: var(--nw-text);
}
.hero__build {
  flex: none;
  font-size: var(--nw-fs-lg);
  color: var(--nw-text-3);
}
.hero__dir {
  flex-wrap: nowrap;
  max-width: 520px;
  padding: var(--nw-sp-1) var(--nw-sp-3);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
  font-size: var(--nw-fs-xs);
}
.hero__dir-label {
  flex: none;
  color: var(--nw-text-3);
}
.hero__path {
  flex: 0 1 auto;
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
.hero__actions {
  margin-top: var(--nw-sp-1);
}
.latest {
  padding: 0 7px;
  border: 1px solid var(--nw-gold);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-gold-soft);
  color: var(--nw-gold);
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  line-height: 20px;
}
.hero__counters {
  display: grid;
  grid-template-columns: repeat(3, minmax(112px, 1fr));
  align-items: stretch;
  min-width: 0;
}
.hero__counter {
  display: grid;
  grid-template-rows: 18px 26px 18px;
  align-items: center;
  justify-items: center;
  gap: 2px;
  min-width: 0;
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border: 0;
  border-radius: var(--nw-radius-md);
  background: transparent;
  color: var(--nw-text-2);
  font: inherit;
  cursor: pointer;
  transition: background-color var(--nw-dur) var(--nw-ease);
}
.hero__counter + .hero__counter {
  position: relative;
}
.hero__counter + .hero__counter::before {
  content: '';
  position: absolute;
  left: 0;
  top: 18%;
  bottom: 18%;
  width: 1px;
  background: var(--nw-border-strong);
}
.hero__counter:hover {
  background: var(--nw-bg-overlay);
}
.hero__kpi-label {
  font-size: var(--nw-fs-xs);
  line-height: 18px;
  color: var(--nw-text-3);
  white-space: nowrap;
}
.hero__counter b {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-md);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 26px;
  color: var(--nw-text);
  transition: color var(--nw-dur) var(--nw-ease);
}
.hero__counter:hover b {
  color: var(--tone);
}
.hero__kpi-sub {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--nw-fs-xs);
  line-height: 18px;
  white-space: nowrap;
}
.hero__kpi-sub i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--tone);
}
@media (max-width: 820px) {
  .hero {
    padding: var(--nw-sp-4);
  }
  .hero__counters {
    width: 100%;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .hero__counter {
    padding: var(--nw-sp-2) var(--nw-sp-1);
  }
}
</style>
