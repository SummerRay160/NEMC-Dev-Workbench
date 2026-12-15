/** 插件面板视图状态加载器：统一经由 pluginsApi.panelState 激活视图、校验权限并订阅更新。 */
import { onBeforeUnmount, ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { isOk } from '@workbench/shared'
import type { PluginDeclarativeViewState } from '../../../../shared/dto/plugins'
import { useRequest } from '../../composables/use-request'
import { pluginsApi } from './plugins-api'

export interface UsePluginViewPanelInput {
  readonly pluginId: () => string
  readonly viewId: () => string
  readonly projectId?: () => string | null
}

export interface UsePluginViewPanelResult {
  readonly viewState: ShallowRef<PluginDeclarativeViewState | null>
  readonly loading: Ref<boolean>
  readonly loadError: Ref<string | null>
  readonly loadState: () => Promise<void>
}

export function appendIframeContext(iframeUrl: string, activeFilePath?: string | null): string {
  if (!activeFilePath) return iframeUrl
  const sep = iframeUrl.includes('?') ? '&' : '?'
  return `${iframeUrl}${sep}activeFilePath=${encodeURIComponent(activeFilePath)}`
}

export function usePluginViewPanel(input: UsePluginViewPanelInput): UsePluginViewPanelResult {
  const { t } = useI18n()
  const { failureText } = useRequest()
  const viewState = shallowRef<PluginDeclarativeViewState | null>(null)
  const loading = ref(false)
  const loadError = ref<string | null>(null)
  let generation = 0

  async function loadState(): Promise<void> {
    const pluginId = input.pluginId()
    const viewId = input.viewId()
    const projectId = input.projectId ? input.projectId() : null
    const current = ++generation
    if (!pluginId || !viewId) {
      viewState.value = null
      loadError.value = null
      loading.value = false
      return
    }
    loading.value = true
    loadError.value = null
    const result = await pluginsApi.panelState(pluginId, viewId, projectId)
    if (current !== generation) return
    loading.value = false
    if (isOk(result)) {
      viewState.value = result.value
    } else {
      viewState.value = null
      loadError.value = failureText(result) ?? t('plugins.declarative.loadFailed')
    }
  }

  watch(
    () => [input.pluginId(), input.viewId(), input.projectId ? input.projectId() : null] as const,
    () => {
      viewState.value = null
      void loadState()
    },
    { immediate: true }
  )

  const unsubView = pluginsApi.onViewUpdated((ev) => {
    if (ev.pluginId === input.pluginId() && ev.viewId === input.viewId()) {
      viewState.value = ev.state
      loadError.value = null
    }
  })
  onBeforeUnmount(unsubView)

  return { viewState, loading, loadError, loadState }
}
