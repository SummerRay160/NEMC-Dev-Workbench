<script setup lang="ts">
/** 独立插件工具窗：承接 #/tools/plugin/:pluginId/:viewId，无主壳、保留顶部拖动区。 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NAlert } from 'naive-ui'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import LoadingSkeleton from '../../../components/base/LoadingSkeleton.vue'
import {
  DeclarativePluginView,
  PluginSandboxFrame,
  usePluginViewPanel
} from '../../../domains/plugins'

const route = useRoute()
const { t } = useI18n()

const pluginId = computed(() => String(route.params.pluginId ?? ''))
const viewId = computed(() => String(route.params.viewId ?? ''))
const projectId = computed(() =>
  typeof route.query.projectId === 'string' ? route.query.projectId : null
)

const { viewState, loading, loadError } = usePluginViewPanel({
  pluginId: () => pluginId.value,
  viewId: () => viewId.value,
  projectId: () => projectId.value
})
</script>

<template>
  <div class="tool-win">
    <header class="tool-win__titlebar">
      <div class="tool-win__titlebar-inner">
        <span class="tool-win__title">
          {{ viewState?.title || t('plugins.toolWindow.title') }}
        </span>
      </div>
    </header>
    <main class="tool-win__body">
      <AsyncReveal
        class="tool-win__reveal"
        :ready="!(loading && !viewState)"
        :placeholder-height="200"
      >
        <template #placeholder>
          <div class="tool-win__skeleton">
            <LoadingSkeleton :count="2" :height="120" />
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
            v-else-if="viewState?.renderer === 'iframe' && viewState.iframeUrl"
            key="iframe"
            class="tool-win__host"
            :plugin-id="pluginId"
            :view-id="viewId"
            :iframe-url="viewState.iframeUrl"
            :plugin-name="viewState.pluginName"
            :trust-level="viewState.trustLevel"
            :source-kind="viewState.sourceKind"
            :project-id="projectId"
          />
          <DeclarativePluginView
            v-else
            key="declarative"
            class="tool-win__host"
            :plugin-id="pluginId"
            :view-id="viewId"
            :project-id="projectId"
            :plugin-name="viewState?.pluginName"
            :trust-level="viewState?.trustLevel"
            :source-kind="viewState?.sourceKind"
            :initial-state="viewState"
          />
        </Transition>
      </AsyncReveal>
    </main>
  </div>
</template>

<style scoped>
.tool-win {
  display: grid;
  grid-template-rows: var(--nw-titlebar-h) minmax(0, 1fr);
  height: 100vh;
  background: var(--nw-bg-base);
  color: var(--nw-text);
}

.tool-win__titlebar {
  background: var(--nw-bg-base);
  border-bottom: 1px solid var(--nw-border);
  user-select: none;
  -webkit-app-region: drag;
}

.tool-win__titlebar-inner {
  display: flex;
  align-items: center;
  min-width: 0;
  margin-left: env(titlebar-area-x, 0px);
  width: env(titlebar-area-width, 100%);
  max-width: calc(100% - env(titlebar-area-x, 0px));
  height: 100%;
  padding: 0 var(--nw-sp-4);
}

.tool-win__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--nw-fs-sm);
  font-weight: 600;
}

.tool-win__body {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: var(--nw-sp-3);
  background: var(--nw-bg-panel);
}

.tool-win__reveal {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 0;
}

.tool-win__skeleton {
  display: grid;
  gap: var(--nw-sp-2);
}

.tool-win__host {
  flex: 1;
  min-height: 0;
}
</style>
