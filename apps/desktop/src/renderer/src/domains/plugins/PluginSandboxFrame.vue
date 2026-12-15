<script setup lang="ts">
/** 沙箱插件视图宿主：通过 nw-plugin:// 加载受限 iframe，校验来源并同步主题 CSS 变量。 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { fail, isOk, type Result } from '@workbench/shared'
import { ExternalLink, RefreshCw } from 'lucide-vue-next'
import { NButton } from 'naive-ui'
import type { PluginTrustLevel, ProjectAssetFilter } from '@workbench/plugin-contract'
import type { PluginInstallSourceKind } from '../../../../shared/dto/plugins'
import EmptyState from '../../components/base/EmptyState.vue'
import { useRequest } from '../../composables/use-request'
import { useSettingsStore } from '../../stores/settings.store'
import PluginAttributionBar from './PluginAttributionBar.vue'
import { pluginsApi } from './plugins-api'

const props = withDefaults(
  defineProps<{
    pluginId: string
    viewId: string
    iframeUrl: string
    pluginName?: string
    trustLevel?: PluginTrustLevel
    sourceKind?: PluginInstallSourceKind
    projectId?: string | null
    showOpenWindow?: boolean
    embedded?: boolean
  }>(),
  {
    pluginName: '',
    trustLevel: 'community',
    sourceKind: undefined,
    projectId: null,
    showOpenWindow: false,
    embedded: false
  }
)

const { t } = useI18n()
const { run, failureText } = useRequest()
const settings = useSettingsStore()
const frameRef = ref<HTMLIFrameElement | null>(null)
const reloadToken = ref(0)

const expectedOrigin = computed(() => `nw-plugin://${props.pluginId}`)

const safeSrc = computed(() => {
  if (!props.iframeUrl.startsWith(`${expectedOrigin.value}/`)) return ''
  const sep = props.iframeUrl.includes('?') ? '&' : '?'
  return reloadToken.value > 0 ? `${props.iframeUrl}${sep}_r=${reloadToken.value}` : props.iframeUrl
})

function collectThemeTokens(): { scheme: string; tokens: Record<string, string> } {
  const root = document.documentElement
  const computedStyle = getComputedStyle(root)
  const tokens: Record<string, string> = {}
  for (let i = 0; i < root.style.length; i += 1) {
    const prop = root.style[i]
    if (prop && prop.startsWith('--nw-')) {
      tokens[prop] = computedStyle.getPropertyValue(prop).trim()
    }
  }
  return {
    scheme: root.style.colorScheme || 'dark',
    tokens
  }
}

function pushTheme(): void {
  const target = frameRef.value?.contentWindow
  if (!target || !safeSrc.value) return
  const payload = collectThemeTokens()
  target.postMessage({ type: 'nw:theme', ...payload }, expectedOrigin.value)
}

function onFrameLoad(): void {
  pushTheme()
}

watch(
  () => settings.activeTheme,
  () => pushTheme(),
  { flush: 'post' }
)

interface SandboxRpcEnvelope {
  type: string
  id?: string
  action?: string
  payload?: unknown
}

function isRpcEnvelope(data: unknown): data is SandboxRpcEnvelope {
  return typeof data === 'object' && data !== null && 'type' in data
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStringField(payload: unknown, key: string): string | null {
  if (!isRecord(payload)) return null
  const val = payload[key]
  return typeof val === 'string' && val.length > 0 ? val : null
}

async function handleSnapshotRpc(payload: unknown): Promise<Result<unknown>> {
  const projectId = readStringField(payload, 'projectId')
  if (!projectId) return fail('invalid', 'Missing projectId', { code: 'invalid_request' })
  return pluginsApi.projectSnapshot(props.pluginId, projectId)
}

async function handleAssetsRpc(payload: unknown): Promise<Result<unknown>> {
  const projectId = readStringField(payload, 'projectId')
  if (!projectId) return fail('invalid', 'Missing projectId', { code: 'invalid_request' })
  const rawFilter = isRecord(payload) && isRecord(payload.filter) ? payload.filter : undefined
  return pluginsApi.projectAssets({
    pluginId: props.pluginId,
    projectId,
    filter: rawFilter as ProjectAssetFilter | undefined
  })
}

async function handleAssetMediaRpc(payload: unknown): Promise<Result<unknown>> {
  const projectId = readStringField(payload, 'projectId')
  const relativePath = readStringField(payload, 'relativePath')
  if (!projectId || !relativePath) {
    return fail('invalid', 'Missing projectId or relativePath', { code: 'invalid_request' })
  }
  return pluginsApi.projectAssetMedia({
    pluginId: props.pluginId,
    projectId,
    relativePath,
    viewId: props.viewId
  })
}

function dispatchSandboxRpc(action: string, payload: unknown): Promise<Result<unknown>> {
  switch (action) {
    case 'projects.list':
      return pluginsApi.projectList(props.pluginId)
    case 'projects.getSnapshot':
      return handleSnapshotRpc(payload)
    case 'projects.listAssets':
      return handleAssetsRpc(payload)
    case 'projects.resolveAssetMedia':
      return handleAssetMediaRpc(payload)
    default:
      return pluginsApi.panelRpc({
        pluginId: props.pluginId,
        viewId: props.viewId,
        action,
        payload,
        projectId: props.projectId
      })
  }
}

async function handleFrameMessage(event: MessageEvent): Promise<void> {
  if (event.origin !== expectedOrigin.value) return
  if (event.source !== frameRef.value?.contentWindow) return
  if (!isRpcEnvelope(event.data)) return
  if (event.data.type === 'nw:ready') {
    pushTheme()
    return
  }
  if (event.data.type !== 'nw:rpc' || typeof event.data.action !== 'string') return
  const result = await dispatchSandboxRpc(event.data.action, event.data.payload)
  const reply = isOk(result)
    ? { type: 'nw:rpc-result', id: event.data.id, ok: true, value: result.value }
    : {
        type: 'nw:rpc-result',
        id: event.data.id,
        ok: false,
        error: failureText(result) ?? result.message
      }
  frameRef.value?.contentWindow?.postMessage(reply, expectedOrigin.value)
}

const unsubIframe = pluginsApi.onIframeMessage((ev) => {
  if (ev.pluginId !== props.pluginId || ev.viewId !== props.viewId) return
  frameRef.value?.contentWindow?.postMessage(
    { type: 'nw:event', payload: ev.message },
    expectedOrigin.value
  )
})

onMounted(() => window.addEventListener('message', handleFrameMessage))
onBeforeUnmount(() => {
  window.removeEventListener('message', handleFrameMessage)
  unsubIframe()
})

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
  <div class="sandbox-host" :class="{ 'is-embedded': embedded }">
    <PluginAttributionBar
      :plugin-name="pluginName || pluginId"
      :trust-level="trustLevel"
      :source-kind="sourceKind"
      :embedded="embedded"
    >
      <template #actions>
        <NButton
          size="tiny"
          quaternary
          :aria-label="t('plugins.actions.refresh')"
          @click="reloadToken += 1"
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
    <Transition name="nw-fade" mode="out-in">
      <iframe
        v-if="safeSrc"
        :key="safeSrc"
        ref="frameRef"
        class="sandbox-host__frame"
        sandbox="allow-scripts allow-same-origin"
        :src="safeSrc"
        @load="onFrameLoad"
      />
      <div v-else key="invalid" class="sandbox-host__invalid">
        <EmptyState
          :title="t('plugins.sandbox.invalidUrlTitle')"
          :description="t('plugins.sandbox.invalidUrlDesc')"
        />
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.sandbox-host {
  display: flex;
  flex-direction: column;
  min-height: 280px;
  min-width: 0;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-panel);
  overflow: hidden;
}

.sandbox-host.is-embedded {
  border: 0;
  border-radius: 0;
  background: transparent;
}

.sandbox-host__frame {
  flex: 1;
  width: 100%;
  min-height: 240px;
  border: 0;
  background: transparent;
}

.sandbox-host__invalid {
  flex: 1;
  display: grid;
  place-items: center;
  padding: var(--nw-sp-4);
}
</style>
