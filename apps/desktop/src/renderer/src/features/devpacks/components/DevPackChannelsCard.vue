<script setup lang="ts">
/** 官方版本渠道卡片：推荐版本横幅 + 分轨切换 + 嵌入式版本列表。 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NCard, NTab, NTabs, NTag, NTooltip } from 'naive-ui'
import type {
  DevPackChannelsView,
  DevPackDownloadProgress,
  DevPackRemoteVersion,
  DevPackTrack,
  DevPackVersion
} from '../../../../../shared/dto/devpacks'
import { formatBytes } from '../../../components/base/format-bytes'
import HelpTip from '../../../components/base/HelpTip.vue'
import { formatDateTimeMin } from '../../../lib/date-format'
import { isDownloadStageActive } from '../../../stores/devpacks.store'

const props = defineProps<{
  channels: DevPackChannelsView | null
  versions: readonly DevPackVersion[]
  activeDownload: DevPackDownloadProgress | null
  checkingUpdates: boolean
}>()
const emit = defineEmits<{ checkUpdates: []; download: [version: DevPackRemoteVersion] }>()
const { t } = useI18n()
const track = ref<DevPackTrack>('stable')
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null

onMounted(() => void (timer = setInterval(() => void (now.value = Date.now()), 30_000)))
onBeforeUnmount(() => void (timer !== null && clearInterval(timer)))

const currentTrack = computed(() => (props.channels ? props.channels.tracks[track.value] : null))
const listedVersions = computed(() => currentTrack.value?.versions.slice(0, 10) ?? [])
const featured = computed(() => {
  const rec = currentTrack.value?.recommendedVersion
  return rec && currentTrack.value
    ? (currentTrack.value.versions.find((v) => v.version === rec) ?? null)
    : null
})
const isAnyDownloading = computed(
  () => props.activeDownload !== null && isDownloadStageActive(props.activeDownload.stage)
)
const activePercent = computed(() => {
  const p = props.activeDownload
  if (!p) return 0
  const ratio =
    p.bytesTotal > 0
      ? p.bytesDone / p.bytesTotal
      : p.filesTotal > 0
        ? p.filesDone / p.filesTotal
        : 0
  return Math.max(0, Math.min(100, Math.floor(ratio * 100)))
})
const relativeTime = computed(() => {
  if (!props.channels) return ''
  const diffMin = Math.floor((now.value - props.channels.fetchedAt) / 60_000)
  if (diffMin < 1) return t('devpacks.channels.justNow')
  if (diffMin < 60) return t('devpacks.channels.minutesAgo', { n: diffMin })
  const diffHr = Math.floor(diffMin / 60)
  return diffHr < 24
    ? t('devpacks.channels.hoursAgo', { n: diffHr })
    : formatDateTimeMin(props.channels.fetchedAt)
})
const exactTime = computed(() =>
  props.channels ? formatDateTimeMin(props.channels.fetchedAt) : ''
)
function splitVersion(version: string): { main: string; build: string } {
  const match = /^(\d+\.\d+)(\..*)?$/.exec(version)
  return match ? { main: match[1] ?? version, build: match[2] ?? '' } : { main: version, build: '' }
}
type LocalMatch = 'ok' | 'workbench-incomplete' | 'readonly-incomplete' | 'none'
function localMatchOf(version: string): LocalMatch {
  const matches = props.versions.filter((v) => v.version === version)
  if (matches.some((v) => v.status === 'ok')) return 'ok'
  if (matches.some((v) => v.source === 'workbench' && v.status === 'incomplete')) {
    return 'workbench-incomplete'
  }
  return matches.some((v) => v.status === 'incomplete') ? 'readonly-incomplete' : 'none'
}
const isDownloadingVersion = (version: string): boolean =>
  isAnyDownloading.value && props.activeDownload?.version === version
const actionLabel = (match: LocalMatch): string =>
  match === 'workbench-incomplete' ? t('devpacks.actions.repair') : t('devpacks.actions.download')
</script>

<template>
  <NCard size="small" class="channels-card">
    <NAlert v-if="!channels" type="default" :show-icon="false">
      <div class="channels__unavailable">
        <span>{{ t('devpacks.channels.unavailable') }}</span>
        <NButton size="small" :loading="checkingUpdates" @click="emit('checkUpdates')">
          {{ t('devpacks.actions.checkUpdates') }}
        </NButton>
      </div>
    </NAlert>
    <div v-else class="channels">
      <div class="channels__toolbar">
        <NTabs v-model:value="track" type="segment" size="small" class="channels__segment">
          <NTab name="stable" :tab="t('devpacks.channels.tracks.stable')" />
          <NTab name="beta" :tab="t('devpacks.channels.tracks.beta')" />
        </NTabs>
        <div class="channels__meta">
          <NTag v-if="channels.stale" size="small" type="warning" :bordered="false">
            {{ t('devpacks.channels.stale') }}
          </NTag>
          <span class="channels__time" :title="exactTime">{{ relativeTime }}</span>
          <HelpTip :text="t('devpacks.channels.help')" />
        </div>
      </div>
      <div v-if="featured && currentTrack" class="featured nw-grid-fade" :class="`is-${track}`">
        <div class="featured__left">
          <div class="featured__top">
            <NTooltip>
              <template #trigger>
                <span v-if="track === 'stable'" class="latest">{{
                  t('devpacks.channels.latestStable')
                }}</span>
                <NTag v-else size="small" type="info" :bordered="false">
                  {{ t('devpacks.channels.latestBeta') }}
                </NTag>
              </template>
              {{ t('devpacks.channels.recommendedHint') }}
            </NTooltip>
            <span class="featured__meta">
              {{
                t('devpacks.channels.featuredMeta', {
                  count: currentTrack.versions.length,
                  size: formatBytes(featured.size)
                })
              }}
            </span>
          </div>
          <div class="featured__version">
            <span class="featured__main">{{ splitVersion(featured.version).main }}</span>
            <span class="featured__build">{{ splitVersion(featured.version).build }}</span>
          </div>
        </div>
        <div class="featured__action">
          <NTag
            v-if="isDownloadingVersion(featured.version)"
            size="small"
            type="info"
            :bordered="false"
          >
            {{ t('devpacks.channels.downloadingPercent', { percent: activePercent }) }}
          </NTag>
          <NTag
            v-else-if="localMatchOf(featured.version) === 'ok'"
            size="small"
            type="success"
            :bordered="false"
          >
            {{ t('devpacks.channels.installed') }}
          </NTag>
          <NButton
            v-else
            type="primary"
            size="small"
            :disabled="isAnyDownloading || !featured.available"
            @click="emit('download', featured)"
          >
            {{ actionLabel(localMatchOf(featured.version)) }}
          </NButton>
        </div>
      </div>
      <div v-if="listedVersions.length === 0" class="channels__none">
        {{ t('devpacks.channels.emptyTrack') }}
      </div>
      <div v-else class="channels__list">
        <div
          v-for="v in listedVersions"
          :key="`${v.track}:${v.version}`"
          class="ch-row"
          :class="[`is-${track}`, { 'is-recommended': v.isRecommended }]"
        >
          <div class="ch-row__version" :title="v.version">
            <span class="ch-row__main">{{ splitVersion(v.version).main }}</span>
            <span class="ch-row__build">{{ splitVersion(v.version).build }}</span>
          </div>
          <div class="ch-row__tags">
            <NTooltip v-if="v.isRecommended">
              <template #trigger>
                <span v-if="track === 'stable'" class="latest">
                  {{ t('devpacks.channels.latestStable') }}
                </span>
                <NTag v-else size="small" type="info" :bordered="false">
                  {{ t('devpacks.channels.latestBeta') }}
                </NTag>
              </template>
              {{ t('devpacks.channels.recommendedHint') }}
            </NTooltip>
            <NTag
              v-else-if="track === 'stable' && v.version === currentTrack?.previousVersion"
              size="small"
              :bordered="false"
            >
              {{ t('devpacks.channels.previousStable') }}
            </NTag>
            <NTag v-if="!v.available" size="small" type="warning" :bordered="false">
              {{ t('devpacks.channels.unavailableTag') }}
            </NTag>
          </div>
          <span class="ch-row__size">{{ formatBytes(v.size) }}</span>
          <div class="ch-row__action">
            <NTag v-if="isDownloadingVersion(v.version)" size="small" type="info" :bordered="false">
              {{ t('devpacks.channels.downloadingPercent', { percent: activePercent }) }}
            </NTag>
            <NTag
              v-else-if="localMatchOf(v.version) === 'ok'"
              size="small"
              type="success"
              :bordered="false"
            >
              {{ t('devpacks.channels.installed') }}
            </NTag>
            <NTooltip v-else :disabled="localMatchOf(v.version) !== 'readonly-incomplete'">
              <template #trigger>
                <NButton
                  size="small"
                  :disabled="isAnyDownloading || !v.available"
                  @click="emit('download', v)"
                >
                  {{ actionLabel(localMatchOf(v.version)) }}
                </NButton>
              </template>
              {{ t('devpacks.channels.readonlyIncompleteTip') }}
            </NTooltip>
          </div>
        </div>
      </div>
    </div>
  </NCard>
</template>

<style scoped>
.channels-card {
  overflow: hidden;
}
.channels {
  display: grid;
  gap: var(--nw-sp-3);
  min-width: 0;
}
.channels__unavailable,
.channels__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  min-width: 0;
}
.channels__segment {
  width: auto;
}
.channels__meta,
.featured__top {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
}
.channels__time,
.featured__meta {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  white-space: nowrap;
}
.featured {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  min-width: 0;
  padding: var(--nw-sp-4);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
}
.featured.is-stable {
  background:
    radial-gradient(360px 140px at 0% 0%, var(--nw-gold-soft), transparent 72%),
    color-mix(in srgb, var(--nw-bg-strong) 26%, var(--nw-bg-raised));
}
.featured.is-beta {
  background:
    radial-gradient(360px 140px at 0% 0%, var(--nw-info-soft), transparent 72%),
    color-mix(in srgb, var(--nw-bg-strong) 26%, var(--nw-bg-raised));
}
.featured__left {
  display: grid;
  gap: var(--nw-sp-1);
  min-width: 0;
}
.featured__version,
.ch-row__version {
  display: inline-flex;
  align-items: baseline;
  min-width: 0;
  overflow: hidden;
  font-family: var(--nw-mono);
  white-space: nowrap;
}
.featured__main {
  font-size: var(--nw-fs-xl);
  font-weight: 700;
  color: var(--nw-text);
}
.featured__build {
  font-size: var(--nw-fs-md);
  color: var(--nw-text-3);
}
.featured__action,
.ch-row__action {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}
.channels__none {
  padding: var(--nw-sp-3) 0;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}
.channels__list {
  display: grid;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-raised);
}
.ch-row {
  display: grid;
  grid-template-columns: minmax(120px, 152px) minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--nw-sp-3);
  min-width: 0;
  padding: 10px var(--nw-sp-4);
  transition: background-color var(--nw-dur-fast) var(--nw-ease);
}
.ch-row + .ch-row {
  border-top: 1px solid var(--nw-border);
}
.ch-row:hover {
  background: color-mix(in srgb, var(--nw-bg-strong) 48%, transparent);
}
.ch-row.is-recommended.is-stable {
  background: color-mix(in srgb, var(--nw-gold-soft) 72%, transparent);
  box-shadow: inset 2px 0 0 var(--nw-gold);
}
.ch-row.is-recommended.is-stable:hover {
  background: var(--nw-gold-soft);
}
.ch-row.is-recommended.is-beta {
  background: color-mix(in srgb, var(--nw-info-soft) 72%, transparent);
  box-shadow: inset 2px 0 0 var(--nw-info);
}
.ch-row.is-recommended.is-beta:hover {
  background: var(--nw-info-soft);
}
.ch-row__main {
  font-size: var(--nw-fs-md);
  font-weight: 600;
}
.ch-row__build {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}
.ch-row__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--nw-sp-1);
  min-width: 0;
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
.ch-row__size {
  color: var(--nw-text-2);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-sm);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}
@media (max-width: 820px) {
  .ch-row {
    grid-template-columns: minmax(0, 1fr) auto auto;
    row-gap: var(--nw-sp-2);
  }
  .ch-row__tags {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}
</style>
