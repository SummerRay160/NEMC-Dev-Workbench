<script setup lang="ts">
/** 统一插件视图宿主：经 panelState 激活并校验权限后按 renderer 分派沙箱或声明式宿主。 */
import { computed, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert } from 'naive-ui'
import type { PluginTrustLevel } from '@workbench/plugin-contract'
import type { PluginInstallSourceKind } from '../../../../shared/dto/plugins'
import AsyncReveal from '../../components/base/AsyncReveal.vue'
import LoadingSkeleton from '../../components/base/LoadingSkeleton.vue'
import DeclarativePluginView from './DeclarativePluginView.vue'
import { pluginsApi } from './plugins-api'
import PluginSandboxFrame from './PluginSandboxFrame.vue'
import { appendIframeContext, usePluginViewPanel } from './use-plugin-view-panel'

const props = withDefaults(
  defineProps<{
    pluginId: string
    viewId: string
    projectId?: string | null
    activeFilePath?: string | null
    pluginName?: string
    trustLevel?: PluginTrustLevel
    sourceKind?: PluginInstallSourceKind
    showOpenWindow?: boolean
    embedded?: boolean
  }>(),
  {
    projectId: null,
    activeFilePath: null,
    pluginName: '',
    trustLevel: 'community',
    sourceKind: undefined,
    showOpenWindow: false,
    embedded: false
  }
)

const { t } = useI18n()
const { viewState, loading, loadError } = usePluginViewPanel({
  pluginId: () => props.pluginId,
  viewId: () => props.viewId,
  projectId: () => props.projectId
})

const resolvedIframeUrl = computed(() => {
  const url = viewState.value?.iframeUrl
  return url ? appendIframeContext(url, props.activeFilePath) : ''
})

watch(
  () => [props.pluginId, props.viewId] as const,
  (now, prev) => {
    if (prev && prev[0] && prev[1] && (prev[0] !== now[0] || prev[1] !== now[1])) {
      void pluginsApi.panelClose(prev[0], prev[1])
    }
  }
)

onBeforeUnmount(() => {
  if (props.pluginId && props.viewId) {
    void pluginsApi.panelClose(props.pluginId, props.viewId)
  }
})
</script>

<template>
  <div class="plugin-view-host">
    <AsyncReveal
      class="plugin-view-host__reveal"
      :ready="!(loading && !viewState)"
      :placeholder-height="180"
    >
      <template #placeholder>
        <div class="plugin-view-host__skeleton">
          <LoadingSkeleton :count="2" :height="110" />
        </div>
      </template>
      <Transition name="nw-fade" mode="out-in">
        <NAlert
          v-if="loadError"
          key="load-error"
          type="error"
          :title="t('plugins.declarative.loadFailed')"
        >
          {{ loadError }}
        </NAlert>
        <NAlert
          v-else-if="viewState?.renderer === 'iframe' && viewState.error"
          key="render-error"
          type="error"
          :title="t('plugins.declarative.renderError')"
        >
          {{ viewState.error }}
        </NAlert>
        <PluginSandboxFrame
          v-else-if="viewState?.renderer === 'iframe'"
          key="iframe"
          class="plugin-view-host__inner"
          :plugin-id="pluginId"
          :view-id="viewId"
          :iframe-url="resolvedIframeUrl"
          :plugin-name="viewState.pluginName || pluginName"
          :trust-level="viewState.trustLevel ?? trustLevel"
          :source-kind="viewState.sourceKind ?? sourceKind"
          :project-id="projectId"
          :show-open-window="showOpenWindow"
          :embedded="embedded"
        />
        <DeclarativePluginView
          v-else
          key="declarative"
          class="plugin-view-host__inner"
          :plugin-id="pluginId"
          :view-id="viewId"
          :project-id="projectId"
          :plugin-name="viewState?.pluginName || pluginName"
          :trust-level="viewState?.trustLevel ?? trustLevel"
          :source-kind="viewState?.sourceKind ?? sourceKind"
          :show-open-window="showOpenWindow"
          :embedded="embedded"
          :initial-state="viewState"
        />
      </Transition>
    </AsyncReveal>
  </div>
</template>

<style scoped>
.plugin-view-host {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.plugin-view-host__reveal {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 0;
}

.plugin-view-host__skeleton {
  display: grid;
  gap: var(--nw-sp-2);
}

.plugin-view-host__inner {
  flex: 1;
  min-height: 0;
}
</style>
