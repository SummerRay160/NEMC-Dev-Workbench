<script setup lang="ts">
/** 工具 › 开发包：顶部摘要 Hero + 下载进度 + 分页工作区（本机版本 / 官方渠道 / 存储与启动设置）。 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NCard, NSpin, NTab, NTabs } from 'naive-ui'
import { CloudDownload, FolderPlus, RefreshCw } from 'lucide-vue-next'
import type { DevPacksOverview } from '../../../../../shared/dto/devpacks'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import CardTitle from '../../../components/base/CardTitle.vue'
import EmptyState from '../../../components/base/EmptyState.vue'
import { formatBytes } from '../../../components/base/format-bytes'
import PageHeader from '../../../components/base/PageHeader.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import { useDevPacksStore } from '../../../stores/devpacks.store'
import { useSettingsStore } from '../../../stores/settings.store'
import DevPackChannelsCard from '../components/DevPackChannelsCard.vue'
import DevPackDownloadPanel from '../components/DevPackDownloadPanel.vue'
import DevPackHero, { type DevPackWorkspaceTab, type HeroKpi } from '../components/DevPackHero.vue'
import DevPackNotices from '../components/DevPackNotices.vue'
import DevPackOverviewCard from '../components/DevPackOverviewCard.vue'
import DevPackRow from '../components/DevPackRow.vue'
import DevPackVerifyPanel from '../components/DevPackVerifyPanel.vue'
import { useDevPacks } from '../composables/use-devpacks'
import { useDevPackVerify } from '../composables/use-devpack-verify'
import { devpackNotices } from '../devpack-notices'

const { t } = useI18n()
const store = useDevPacksStore()
const settingsStore = useSettingsStore()
const packs = useDevPacks()
const verify = useDevPackVerify()

const activeTab = ref<DevPackWorkspaceTab>('local')
const tabInitialized = ref(false)

const overview = computed(() => packs.overview.value)
const supported = computed(() => overview.value?.supported ?? true)
const pinned = computed(() => overview.value?.defaultVersion?.explicit ?? false)
const ordered = computed(() => overview.value?.versions ?? [])
const activeDownload = computed(() => packs.activeDownload.value)
const notices = computed(() =>
  overview.value
    ? devpackNotices(overview.value, activeDownload.value).filter((n) => n.kind !== 'official')
    : []
)

function localKpi(rows: DevPacksOverview['versions']): HeroKpi {
  const okCount = rows.filter((v) => v.status === 'ok').length
  return {
    key: 'local',
    title: t('devpacks.hero.kpi.localTitle'),
    value: String(rows.length),
    sub:
      rows.length > 0
        ? t('devpacks.hero.kpi.localComplete', { n: okCount })
        : t('devpacks.hero.kpi.localNone'),
    color: rows.length > 0 && okCount > 0 ? 'var(--nw-success)' : 'var(--nw-warning)'
  }
}

function officialKpi(rows: DevPacksOverview['versions'], latest: string | null): HeroKpi {
  const hasOfficial = Boolean(latest && rows.some((v) => v.version === latest && v.status === 'ok'))
  return {
    key: 'channels',
    title: t('devpacks.hero.kpi.officialTitle'),
    value: latest ?? '—',
    sub: !latest
      ? t('devpacks.hero.kpi.officialCheck')
      : hasOfficial
        ? t('devpacks.hero.kpi.officialLatest')
        : t('devpacks.hero.kpi.officialUpdate'),
    color: !latest ? 'var(--nw-text-3)' : hasOfficial ? 'var(--nw-success)' : 'var(--nw-warning)'
  }
}

function storageKpi(rows: DevPacksOverview['versions'], keep: number, cleanCount: number): HeroKpi {
  const wbRows = rows.filter((v) => v.source === 'workbench')
  const wbBytes = wbRows.reduce((sum, v) => sum + (store.sizes[v.path] ?? v.sizeBytes ?? 0), 0)
  return {
    key: 'settings',
    title:
      wbRows.length > 0 ? t('devpacks.hero.kpi.storageTitle') : t('devpacks.hero.kpi.policyTitle'),
    value: wbRows.length > 0 ? formatBytes(wbBytes) : t('devpacks.hero.kpi.keepN', { n: keep }),
    sub:
      cleanCount > 0
        ? t('devpacks.hero.kpi.cleanupReady', { n: cleanCount })
        : t('devpacks.hero.kpi.keepLatest', { n: keep }),
    color: cleanCount > 0 ? 'var(--nw-warning)' : 'var(--nw-info)'
  }
}

const heroKpis = computed<readonly HeroKpi[]>(() => {
  const ov = overview.value
  if (!ov) return []
  const keep =
    packs.cleanupPreview.value?.keepCount ?? settingsStore.settings?.devpacks.keepCount ?? 3
  return [
    localKpi(ov.versions),
    officialKpi(ov.versions, ov.officialLatest),
    storageKpi(ov.versions, keep, packs.cleanupPreview.value?.candidates.length ?? 0)
  ]
})

watch(
  overview,
  (next) => {
    if (!next || tabInitialized.value) return
    tabInitialized.value = true
    activeTab.value = next.versions.length > 0 ? 'local' : 'channels'
  },
  { immediate: true }
)

function isRowDownloading(path: string): boolean {
  const dl = activeDownload.value
  return Boolean(
    packs.isDownloading.value && dl && dl.targetDir.toLowerCase() === path.toLowerCase()
  )
}

async function handleConfirmCleanup(done: () => void): Promise<void> {
  if (await packs.runCleanup()) done()
}

onMounted(() => void packs.rescan())
</script>

<template>
  <PageLayout>
    <PageHeader :title="t('nav.devpacks')" :crumbs="[t('nav.groups.tools'), t('nav.devpacks')]">
      <template #meta>
        <span>{{ t('devpacks.intro') }}</span>
      </template>
      <template v-if="supported" #actions>
        <NButton :loading="packs.checkingUpdates.value" @click="packs.checkUpdates">
          <template #icon><CloudDownload :size="16" /></template>
          {{ t('devpacks.actions.checkUpdates') }}
        </NButton>
        <NButton :loading="packs.loading.value" @click="packs.rescan">
          <template #icon><RefreshCw :size="16" /></template>
          {{ t('devpacks.actions.rescan') }}
        </NButton>
        <NButton :disabled="packs.loading.value" @click="packs.addDir">
          <template #icon><FolderPlus :size="16" /></template>
          {{ t('devpacks.actions.addDir') }}
        </NButton>
      </template>
    </PageHeader>

    <AsyncReveal :ready="overview !== null">
      <template #placeholder>
        <NSpin class="devpacks__loading" />
      </template>
      <template v-if="overview">
        <NCard v-if="!overview.supported">
          <EmptyState
            :title="t('devpacks.unsupported.title')"
            :description="t('devpacks.unsupported.desc')"
          />
        </NCard>

        <div v-else class="devpacks__stack">
          <DevPackHero
            :overview="overview"
            :kpis="heroKpis"
            :is-downloading="packs.isDownloading.value"
            :active-download-path="activeDownload?.targetDir ?? null"
            :checking-updates="packs.checkingUpdates.value"
            :launching-path="packs.launching.value"
            :busy="packs.loading.value"
            @switch-tab="(tab) => (activeTab = tab)"
            @launch="packs.launch"
            @download-latest="(ver) => packs.download(ver, 'stable')"
            @check-updates="packs.checkUpdates"
            @choose-download-dir="packs.chooseDownloadDir"
            @open-studio="packs.openStudio"
            @add-dir="packs.addDir"
          />

          <DevPackDownloadPanel
            v-if="activeDownload"
            class="nw-rise"
            :progress="activeDownload"
            :versions="ordered"
            :cancelling="packs.cancellingDownload.value"
            :launching="packs.launching.value"
            @cancel="packs.cancelDownload"
            @dismiss="packs.dismissDownload"
            @retry="packs.retryDownload"
            @launch="packs.launch"
            @open-folder="packs.openFolder"
          />

          <DevPackNotices
            v-if="notices.length"
            class="nw-rise"
            :notices="notices"
            :studio-available="overview.studioAvailable"
            :busy="packs.loading.value"
            :downloading="packs.isDownloading.value"
            @download="(ver) => packs.download(ver, 'stable')"
            @open-studio="packs.openStudio"
            @set-default="packs.setDefault"
          />

          <NTabs v-model:value="activeTab" type="line" class="devpacks__tabs">
            <NTab name="local" :tab="t('devpacks.tabs.local', { n: ordered.length })" />
            <NTab name="channels" :tab="t('devpacks.tabs.channels')" />
            <NTab name="settings" :tab="t('devpacks.tabs.settings')" />
          </NTabs>

          <Transition name="nw-fade" mode="out-in">
            <div v-if="activeTab === 'local'" key="local" class="devpacks__panel">
              <NCard v-if="ordered.length" size="small">
                <template #header>
                  <CardTitle
                    :title="t('devpacks.list.title', { n: ordered.length })"
                    :help="t('devpacks.list.note')"
                  />
                </template>
                <div class="devpacks__list">
                  <div v-for="(version, i) in ordered" :key="version.path" class="devpacks__item">
                    <DevPackRow
                      class="nw-rise"
                      :style="{ '--i': i + 1 }"
                      :version="version"
                      :pinned="pinned && version.isDefault"
                      :launching="packs.launching.value === version.path"
                      :verify-disabled="verify.running.value"
                      :verifying="
                        verify.running.value && verify.target.value?.path === version.path
                      "
                      :downloading="isRowDownloading(version.path)"
                      :size="packs.sizeOf(version.path)"
                      :verify-failed="verify.failed.value.has(version.path)"
                      @launch="packs.launch(version)"
                      @set-default="packs.setDefault(version)"
                      @open="packs.openFolder(version)"
                      @verify="verify.start(version)"
                      @delete-version="packs.deleteVersion(version)"
                    />
                    <DevPackVerifyPanel
                      v-if="verify.target.value?.path === version.path"
                      class="devpacks__verify"
                      :version="verify.target.value.version"
                      :progress="verify.progress.value"
                      :result="verify.result.value"
                      @cancel="verify.cancel"
                      @dismiss="verify.dismiss"
                    />
                  </div>
                </div>
              </NCard>

              <NCard v-else size="small">
                <EmptyState
                  :title="t('devpacks.empty.title')"
                  :description="t('devpacks.empty.desc')"
                >
                  <template #action>
                    <div class="devpacks__empty-actions">
                      <NButton :disabled="packs.loading.value" @click="packs.addDir">
                        {{ t('devpacks.actions.addDir') }}
                      </NButton>
                      <NButton :loading="packs.loading.value" @click="packs.rescan">
                        {{ t('devpacks.actions.rescan') }}
                      </NButton>
                      <NButton :disabled="!overview.studioAvailable" @click="packs.openStudio">
                        {{ t('devpacks.actions.openStudio') }}
                      </NButton>
                    </div>
                  </template>
                </EmptyState>
              </NCard>
            </div>

            <DevPackChannelsCard
              v-else-if="activeTab === 'channels'"
              key="channels"
              :channels="overview.channels"
              :versions="ordered"
              :active-download="activeDownload"
              :checking-updates="packs.checkingUpdates.value"
              @check-updates="packs.checkUpdates"
              @download="(v) => packs.download(v.version, v.track)"
            />

            <DevPackOverviewCard
              v-else
              key="settings"
              :overview="overview"
              :busy="packs.loading.value"
              :downloading="packs.isDownloading.value"
              :cleaning="packs.cleaning.value"
              :cleanup-preview="packs.cleanupPreview.value"
              @remove-dir="packs.removeDir"
              @reset-default="packs.resetDefault"
              @save-args="packs.saveLaunchArgs"
              @open-studio="packs.openStudio"
              @choose-download-dir="packs.chooseDownloadDir"
              @reset-download-dir="packs.resetDownloadDir"
              @open-download-dir="packs.openDownloadDir"
              @preview-cleanup="packs.refreshCleanupPreview"
              @confirm-cleanup="handleConfirmCleanup"
            />
          </Transition>
        </div>
      </template>
    </AsyncReveal>
  </PageLayout>
</template>

<style scoped>
.devpacks__loading {
  justify-self: center;
  padding: var(--nw-sp-6);
}

.devpacks__stack {
  display: grid;
  gap: var(--nw-sp-4);
  min-width: 0;
}

.devpacks__tabs {
  margin-top: var(--nw-sp-1);
}

.devpacks__panel {
  min-width: 0;
}

.devpacks__list {
  display: grid;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
}

.devpacks__item + .devpacks__item {
  border-top: 1px solid var(--nw-border);
}

.devpacks__verify {
  margin: 0 var(--nw-sp-4) var(--nw-sp-3);
}

.devpacks__empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--nw-sp-2);
}
</style>
