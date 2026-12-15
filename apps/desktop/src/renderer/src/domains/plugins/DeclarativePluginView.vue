<script setup lang="ts">
/** 声明式插件视图宿主：顶部锁定归属栏，加载并订阅视图状态与交互 RPC。 */
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isOk } from '@workbench/shared'
import { ExternalLink, RefreshCw } from 'lucide-vue-next'
import { NAlert, NButton } from 'naive-ui'
import type { PluginTrustLevel } from '@workbench/plugin-contract'
import type {
  PluginDeclarativeViewState,
  PluginInstallSourceKind
} from '../../../../shared/dto/plugins'
import AsyncReveal from '../../components/base/AsyncReveal.vue'
import EmptyState from '../../components/base/EmptyState.vue'
import LoadingSkeleton from '../../components/base/LoadingSkeleton.vue'
import { useRequest } from '../../composables/use-request'
import DeclarativeNodeView from './DeclarativeNodeView.vue'
import PluginAttributionBar from './PluginAttributionBar.vue'
import { pluginsApi } from './plugins-api'

const props = withDefaults(
  defineProps<{
    pluginId: string
    viewId: string
    projectId?: string | null
    pluginName?: string
    trustLevel?: PluginTrustLevel
    sourceKind?: PluginInstallSourceKind
    showOpenWindow?: boolean
    embedded?: boolean
    initialState?: PluginDeclarativeViewState | null
  }>(),
  {
    projectId: null,
    pluginName: '',
    trustLevel: 'community',
    sourceKind: undefined,
    showOpenWindow: false,
    embedded: false,
    initialState: null
  }
)

const { t } = useI18n()
const { run, failureText } = useRequest()
const viewState = shallowRef<PluginDeclarativeViewState | null>(null)
const loading = ref(false)
const actionBusy = ref(false)
const loadError = ref<string | null>(null)
let generation = 0

async function loadState(): Promise<void> {
  const current = ++generation
  loading.value = true
  loadError.value = null
  const result = await pluginsApi.panelState(props.pluginId, props.viewId, props.projectId)
  if (current !== generation) return
  loading.value = false
  if (isOk(result)) {
    viewState.value = result.value
  } else {
    loadError.value = failureText(result) ?? t('plugins.declarative.loadFailed')
  }
}

watch(
  () => [props.pluginId, props.viewId, props.projectId] as const,
  ([pluginId, viewId]) => {
    if (
      props.initialState &&
      props.initialState.pluginId === pluginId &&
      props.initialState.viewId === viewId
    ) {
      viewState.value = props.initialState
      loadError.value = null
      loading.value = false
      return
    }
    void loadState()
  },
  { immediate: true }
)

watch(
  () => props.initialState,
  (next) => {
    if (next && next.pluginId === props.pluginId && next.viewId === props.viewId) {
      viewState.value = next
      loadError.value = null
    }
  }
)

const unsubView = pluginsApi.onViewUpdated((ev) => {
  if (ev.pluginId === props.pluginId && ev.viewId === props.viewId) {
    viewState.value = ev.state
    loadError.value = null
  }
})
onBeforeUnmount(unsubView)

async function handleAction(action: string, payload?: unknown): Promise<void> {
  actionBusy.value = true
  try {
    await run(() =>
      pluginsApi.panelRpc({
        pluginId: props.pluginId,
        viewId: props.viewId,
        action,
        payload,
        projectId: props.projectId
      })
    )
  } finally {
    actionBusy.value = false
  }
}

async function openInWindow(): Promise<void> {
  await run(() =>
    pluginsApi.openView({
      pluginId: props.pluginId,
      viewId: props.viewId,
      mode: 'window',
      projectId: props.projectId
    })
  )
}
</script>

<template>
  <div class="decl-host" :class="{ 'is-embedded': embedded }">
    <PluginAttributionBar
      :plugin-name="viewState?.pluginName || pluginName || pluginId"
      :view-title="viewState?.title"
      :trust-level="viewState?.trustLevel ?? trustLevel"
      :source-kind="viewState?.sourceKind ?? sourceKind"
      :embedded="embedded"
    >
      <template #actions>
        <NButton
          size="tiny"
          quaternary
          :loading="loading"
          :aria-label="t('plugins.actions.refresh')"
          @click="loadState"
        >
          <template #icon><RefreshCw :size="13" /></template>
        </NButton>
        <NButton
          v-if="showOpenWindow"
          size="tiny"
          quaternary
          :aria-label="t('plugins.actions.openWindow')"
          @click="openInWindow"
        >
          <template #icon><ExternalLink :size="13" /></template>
        </NButton>
      </template>
    </PluginAttributionBar>
    <div class="decl-host__body">
      <AsyncReveal :ready="!(loading && !viewState)" :placeholder-height="160">
        <template #placeholder>
          <div class="decl-host__skeleton">
            <LoadingSkeleton :count="2" :height="96" />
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
            v-else-if="viewState?.error"
            key="render-error"
            type="error"
            :title="t('plugins.declarative.renderError')"
          >
            {{ viewState.error }}
          </NAlert>
          <DeclarativeNodeView
            v-else-if="viewState?.schema"
            key="schema"
            :node="viewState.schema"
            :plugin-id="pluginId"
            :view-id="viewId"
            :busy="actionBusy"
            @action="handleAction"
          />
          <EmptyState
            v-else
            key="empty"
            :title="t('plugins.declarative.emptyTitle')"
            :description="t('plugins.declarative.emptyDesc')"
          />
        </Transition>
      </AsyncReveal>
    </div>
  </div>
</template>

<style scoped>
.decl-host {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-panel);
  overflow: hidden;
}

.decl-host.is-embedded {
  border: 0;
  border-radius: 0;
  background: transparent;
}

.decl-host__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--nw-sp-4) var(--nw-sp-5);
}

.decl-host.is-embedded .decl-host__body {
  padding: var(--nw-sp-4);
}

.decl-host__skeleton {
  display: grid;
  gap: var(--nw-sp-2);
}
</style>
