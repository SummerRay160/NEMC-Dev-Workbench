<script setup lang="ts">
/** 插件独立侧栏页面宿主：全高铺满渲染目标插件视图，并在插件禁用或缺失时优雅降级。 */
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton } from 'naive-ui'
import EmptyState from '../../../components/base/EmptyState.vue'
import LoadingSkeleton from '../../../components/base/LoadingSkeleton.vue'
import { PluginViewHost } from '../../../domains/plugins'
import PageLayout from '../../../layouts/PageLayout.vue'
import { usePluginsStore } from '../../../stores/plugins.store'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const pluginsStore = usePluginsStore()

const pluginId = computed(() => String(route.params.pluginId ?? ''))
const viewId = computed(() => String(route.params.viewId ?? ''))

onMounted(() => {
  pluginsStore.start()
})

const sidebarPage = computed(
  () =>
    pluginsStore.sidebarPages.find(
      (item) => item.pluginId === pluginId.value && item.viewId === viewId.value
    ) ?? null
)

const pluginSummary = computed(
  () => pluginsStore.plugins.find((item) => item.id === pluginId.value) ?? null
)

const isUnavailable = computed(
  () =>
    pluginsStore.loaded &&
    !pluginsStore.loading &&
    (!pluginSummary.value || !pluginSummary.value.enabled || !sidebarPage.value)
)

function goToHub(): void {
  void router.push({ name: 'plugins' })
}
</script>

<template>
  <PageLayout fill wide>
    <div v-if="!pluginsStore.loaded && pluginsStore.loading" class="sidebar-page__loading">
      <LoadingSkeleton :count="2" :height="120" />
    </div>
    <div v-else-if="isUnavailable" class="sidebar-page__empty">
      <EmptyState
        :title="t('plugins.sidebarPage.unavailableTitle')"
        :description="t('plugins.sidebarPage.unavailableDesc')"
      >
        <template #action>
          <NButton type="primary" @click="goToHub">
            {{ t('plugins.sidebarPage.backToHub') }}
          </NButton>
        </template>
      </EmptyState>
    </div>
    <PluginViewHost
      v-else
      :key="`${pluginId}:${viewId}`"
      class="sidebar-page__host"
      :plugin-id="pluginId"
      :view-id="viewId"
      :plugin-name="sidebarPage?.pluginName ?? pluginSummary?.name ?? ''"
      :trust-level="sidebarPage?.trustLevel ?? pluginSummary?.trustLevel ?? 'community'"
      :source-kind="sidebarPage?.sourceKind ?? pluginSummary?.sourceKind"
      :show-open-window="true"
    />
  </PageLayout>
</template>

<style scoped>
.sidebar-page__loading {
  display: grid;
  gap: var(--nw-sp-2);
  align-content: start;
}

.sidebar-page__empty {
  height: 100%;
  display: grid;
  place-items: center;
}

.sidebar-page__host {
  height: 100%;
  min-height: 0;
}
</style>
