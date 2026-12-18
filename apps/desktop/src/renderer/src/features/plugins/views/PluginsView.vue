<script setup lang="ts">
/** 插件中心视图：单入口管理已安装插件、GitHub 市场、本地/仓库安装来源与嵌入式面板。 */
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { RefreshCw } from 'lucide-vue-next'
import { NButton, NCard, NTab, NTabs } from 'naive-ui'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import EmptyState from '../../../components/base/EmptyState.vue'
import LoadingSkeleton from '../../../components/base/LoadingSkeleton.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import SearchInput from '../../../components/base/SearchInput.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import PluginCardItem from '../components/PluginCardItem.vue'
import PluginDetailPanel from '../components/PluginDetailPanel.vue'
import PluginInstallDialog from '../components/PluginInstallDialog.vue'
import PluginMarketTab from '../components/PluginMarketTab.vue'
import PluginSourceTab from '../components/PluginSourceTab.vue'
import { usePluginsHub } from '../composables/use-plugins-hub'

const { t } = useI18n()
const hub = usePluginsHub()

const searchHints = computed(() => [
  t('plugins.searchHints.name'),
  t('plugins.searchHints.id'),
  t('plugins.searchHints.desc')
])

onMounted(() => {
  hub.store.start()
})

function activePluginId(): string {
  return hub.selectedDetail.value?.id ?? ''
}
</script>

<template>
  <PageLayout>
    <PageHeader :title="t('nav.plugins')" :crumbs="[t('nav.groups.tools'), t('nav.plugins')]">
      <template #meta>
        <span>{{ t('plugins.intro') }}</span>
        <span v-if="hub.store.runtime" class="hub-runtime">
          {{
            t('plugins.runtimeBadge', {
              active: hub.store.runtime.activeWorkers,
              max: hub.store.runtime.maxActiveWorkers
            })
          }}
        </span>
      </template>
      <template #actions>
        <NButton :loading="hub.store.loading" @click="hub.refreshAll">
          <template #icon><RefreshCw :size="15" /></template>
          {{ t('plugins.actions.refresh') }}
        </NButton>
      </template>
    </PageHeader>

    <NTabs v-model:value="hub.activeTab.value" type="line" class="hub-tabs">
      <NTab name="installed">
        {{ t('plugins.tabs.installed', { n: hub.store.plugins.length }) }}
      </NTab>
      <NTab name="market">{{ t('plugins.tabs.market') }}</NTab>
      <NTab name="sources">{{ t('plugins.tabs.sources') }}</NTab>
      <template v-if="hub.activeTab.value !== 'sources'" #suffix>
        <SearchInput
          v-model:value="hub.search.value"
          size="small"
          class="hub-search"
          :placeholder="t('plugins.searchPlaceholder')"
          :placeholders="searchHints"
        />
      </template>
    </NTabs>

    <Transition name="nw-fade" mode="out-in">
      <div v-if="hub.activeTab.value === 'installed'" key="installed">
        <AsyncReveal :ready="hub.store.loaded || !hub.store.loading" :placeholder-height="180">
          <template #placeholder>
            <div class="hub-skeleton-list">
              <LoadingSkeleton :count="4" :height="76" />
            </div>
          </template>
          <NCard v-if="hub.store.plugins.length === 0" size="small">
            <EmptyState :title="t('plugins.empty.title')" :description="t('plugins.empty.desc')">
              <template #action>
                <div class="hub-empty-actions">
                  <NButton type="primary" @click="hub.activeTab.value = 'market'">
                    {{ t('plugins.empty.browseMarket') }}
                  </NButton>
                  <NButton @click="hub.activeTab.value = 'sources'">
                    {{ t('plugins.empty.addSource') }}
                  </NButton>
                </div>
              </template>
            </EmptyState>
          </NCard>
          <div v-else class="hub-split">
            <div class="hub-list-panel">
              <div v-if="hub.filteredPlugins.value.length === 0" class="hub-list-empty">
                <EmptyState :title="t('plugins.empty.searchEmpty')" />
              </div>
              <PluginCardItem
                v-for="(item, index) in hub.filteredPlugins.value"
                :key="item.id"
                class="nw-rise"
                :style="{ '--i': index }"
                :plugin="item"
                :selected="hub.selectedId.value === item.id"
                :busy="hub.actionBusy.value"
                @select="hub.selectPlugin(item.id)"
                @toggle="(v) => hub.toggleEnabled(item.id, v)"
              />
            </div>
            <div class="hub-detail">
              <Transition name="nw-side" mode="out-in">
                <div :key="hub.selectedId.value ?? 'empty'" class="hub-detail__pane">
                  <AsyncReveal
                    :ready="!(hub.detailLoading.value && !hub.selectedDetail.value)"
                    :placeholder-height="240"
                  >
                    <template #placeholder>
                      <div class="hub-skeleton-list">
                        <LoadingSkeleton :count="2" :height="140" />
                      </div>
                    </template>
                    <PluginDetailPanel
                      v-if="hub.selectedDetail.value"
                      :detail="hub.selectedDetail.value"
                      :selected-view-id="hub.selectedViewId.value"
                      :logs="hub.liveLogs.value"
                      :busy="hub.actionBusy.value"
                      @toggle="(v) => hub.toggleEnabled(activePluginId(), v)"
                      @reload="hub.reloadPlugin(activePluginId())"
                      @rollback="hub.rollbackPlugin(activePluginId())"
                      @uninstall="(rm) => hub.uninstallPlugin(activePluginId(), rm)"
                      @run-command="(cid) => hub.executeCommand(activePluginId(), cid)"
                      @open-window="(vid) => hub.openViewWindow(activePluginId(), vid)"
                      @select-view="(vid) => hub.selectPlugin(activePluginId(), vid)"
                      @clear-logs="hub.clearLogs"
                    />
                    <div v-else class="hub-detail-empty">
                      <EmptyState :title="t('plugins.detail.pickPrompt')" />
                    </div>
                  </AsyncReveal>
                </div>
              </Transition>
            </div>
          </div>
        </AsyncReveal>
      </div>

      <PluginMarketTab
        v-else-if="hub.activeTab.value === 'market'"
        key="market"
        :catalog="hub.marketCatalog.value"
        :entries="hub.filteredMarket.value"
        :loading="hub.marketLoading.value"
        :inspect-busy="hub.inspectBusy.value"
        @refresh="hub.loadMarket(true)"
        @install="(id) => hub.inspectSource({ kind: 'market', pluginId: id })"
      />

      <PluginSourceTab
        v-else
        key="sources"
        :busy="hub.inspectBusy.value"
        @inspect-github="(repo, tag) => hub.inspectSource({ kind: 'github', repo, tag })"
        @pick-archive="hub.pickAndInspectArchive"
        @pick-dev-dir="hub.pickAndInspectDevDir"
      />
    </Transition>

    <PluginInstallDialog
      :preview="hub.installPreview.value"
      :busy="hub.installBusy.value"
      @close="hub.installPreview.value = null"
      @confirm="hub.confirmInstall"
    />
  </PageLayout>
</template>

<style scoped>
.hub-runtime {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  color: var(--nw-text-3);
}

.hub-tabs :deep(.n-tabs-nav) {
  align-items: center;
  border-bottom: 1px solid var(--nw-border);
}

.hub-tabs :deep(.n-tabs-nav-scroll-content) {
  border-bottom: 0 !important;
}

.hub-tabs :deep(.n-tabs-nav__suffix) {
  display: flex;
  align-items: center;
  padding-bottom: 6px;
}

.hub-search {
  width: min(260px, 42vw);
}

.hub-skeleton-list {
  display: grid;
  gap: var(--nw-sp-2);
}

.hub-empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--nw-sp-2);
}

.hub-split {
  display: grid;
  grid-template-columns: minmax(256px, 316px) minmax(0, 1fr);
  gap: var(--nw-sp-4);
  align-items: start;
}

.hub-list-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-raised);
  overflow: hidden;
}

.hub-list-empty {
  padding: var(--nw-sp-5) var(--nw-sp-3);
}

.hub-detail {
  min-width: 0;
}

.hub-detail__pane {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}

.hub-detail-empty {
  padding: var(--nw-sp-6);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-raised);
}

@media (max-width: 940px) {
  .hub-split {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
