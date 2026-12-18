<script setup lang="ts">
/** GitHub 市场页签：展示静态索引条目、信任等级、版本状态并触发安装或升级。 */
import { useI18n } from 'vue-i18n'
import { Download, RefreshCw } from 'lucide-vue-next'
import { NAlert, NButton, NCard, NTag } from 'naive-ui'
import type { PluginMarketCatalog, PluginRegistryEntry } from '../../../../../shared/dto/plugins'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import EmptyState from '../../../components/base/EmptyState.vue'
import LoadingSkeleton from '../../../components/base/LoadingSkeleton.vue'
import PluginIcon from '../../../components/domain/PluginIcon.vue'
import { trustTagTone } from '../composables/plugins-badges'

defineProps<{
  catalog: PluginMarketCatalog | null
  entries: readonly PluginRegistryEntry[]
  loading: boolean
  inspectBusy: boolean
}>()

const emit = defineEmits<{
  refresh: []
  install: [pluginId: string]
}>()

const { t } = useI18n()

function actionLabelKey(entry: PluginRegistryEntry): string {
  if (entry.updateAvailable) return 'plugins.market.upgrade'
  if (entry.installedVersion) return 'plugins.market.reinstall'
  return 'plugins.market.install'
}
</script>

<template>
  <div class="market-tab">
    <div class="market-tab__bar">
      <div class="market-tab__meta">
        <span v-if="catalog">{{
          t('plugins.market.fetchedAt', { time: new Date(catalog.fetchedAt).toLocaleString() })
        }}</span>
        <NTag v-if="catalog?.stale" size="small" :bordered="false" type="warning">
          {{ t('plugins.market.stale') }}
        </NTag>
      </div>
      <NButton size="small" :loading="loading" @click="emit('refresh')">
        <template #icon><RefreshCw :size="14" /></template>
        {{ t('plugins.market.refresh') }}
      </NButton>
    </div>

    <NAlert v-if="catalog?.stale" type="warning" :title="t('plugins.market.staleTitle')">
      {{ t('plugins.market.staleDesc') }}
    </NAlert>

    <AsyncReveal :ready="!loading || Boolean(catalog)" :placeholder-height="180">
      <template #placeholder>
        <div class="market-tab__grid">
          <LoadingSkeleton :count="3" :height="136" />
        </div>
      </template>

      <NCard v-if="entries.length === 0" size="small">
        <EmptyState
          :title="t('plugins.market.emptyTitle')"
          :description="t('plugins.market.emptyDesc')"
        />
      </NCard>

      <div v-else v-nw-reflow class="market-tab__grid">
        <article
          v-for="(entry, index) in entries"
          :key="entry.id"
          class="market-card nw-rise"
          :style="{ '--i': index }"
        >
          <div class="market-card__head">
            <PluginIcon
              :plugin-id="entry.id"
              :name="entry.name"
              :icon-url="entry.iconUrl"
              :size="40"
              :radius="9"
            />
            <div class="market-card__title">
              <div class="market-card__name" :title="entry.name">{{ entry.name }}</div>
              <div class="market-card__sub">
                <span>{{ entry.author }}</span>
                <span>·</span>
                <span class="market-card__ver">{{ `v${entry.version}` }}</span>
              </div>
            </div>
            <NTag size="small" :bordered="false" :type="trustTagTone(entry.trustLevel)">
              {{ t(`plugins.trust.${entry.trustLevel}`) }}
            </NTag>
          </div>
          <p class="market-card__desc" :title="entry.description">{{ entry.description }}</p>
          <div class="market-card__foot">
            <span class="market-card__meta">
              {{ t(`plugins.tiers.${entry.tier}`) }}
              <template v-if="entry.installedVersion">
                · {{ t('plugins.market.installedVer', { ver: entry.installedVersion }) }}
              </template>
            </span>
            <NButton
              size="small"
              :type="entry.updateAvailable || !entry.installedVersion ? 'primary' : 'default'"
              :secondary="Boolean(entry.installedVersion && !entry.updateAvailable)"
              :loading="inspectBusy"
              @click="emit('install', entry.id)"
            >
              <template #icon><Download :size="14" /></template>
              {{ t(actionLabelKey(entry)) }}
            </NButton>
          </div>
        </article>
      </div>
    </AsyncReveal>
  </div>
</template>

<style scoped>
.market-tab {
  display: grid;
  gap: var(--nw-sp-3);
}

.market-tab__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  flex-wrap: wrap;
}

.market-tab__meta {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.market-tab__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: var(--nw-sp-3);
}

.market-card {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  min-width: 0;
  contain: layout style;
  content-visibility: auto;
  contain-intrinsic-size: auto 156px;
  padding: var(--nw-sp-4);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-raised);
  transition:
    border-color var(--nw-dur) var(--nw-ease),
    background-color var(--nw-dur) var(--nw-ease);
}

.market-card:hover {
  border-color: var(--nw-border-strong);
  background: var(--nw-bg-strong);
}

.market-card__head {
  display: flex;
  align-items: flex-start;
  gap: var(--nw-sp-3);
}

.market-card__title {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}

.market-card__name {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.market-card__sub {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.market-card__ver {
  font-family: var(--nw-mono);
}

.market-card__desc {
  margin: 0;
  flex: 1;
  font-size: var(--nw-fs-xs);
  line-height: 1.55;
  color: var(--nw-text-2);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.market-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  padding-top: var(--nw-sp-2);
  border-top: 1px solid var(--nw-border);
}

.market-card__meta {
  min-width: 0;
  font-size: 11px;
  color: var(--nw-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
