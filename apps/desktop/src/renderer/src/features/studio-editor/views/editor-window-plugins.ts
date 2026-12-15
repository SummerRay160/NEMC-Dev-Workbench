/** 编辑器窗口的插件插槽状态：收集并注入插件域与停靠面板，随插件启停实时同步。 */
import { computed, onBeforeUnmount, provide, ref, watch, type ComputedRef, type Ref } from 'vue'
import type {
  EditorWindowState,
  StudioEditorPluginDomainSpec
} from '../../../../../shared/dto/studio-editor'
import { pluginsApi } from '../../../domains/plugins'
import { usePluginsStore } from '../../../stores/plugins.store'
import {
  pluginDomainKey,
  STUDIO_PLUGIN_SLOTS_KEY,
  type PluginEditorDomainKey
} from '../components/plugin-slots'

export function provideWindowPluginSlots(opts: {
  readonly state: Ref<EditorWindowState | null>
  readonly projectId: ComputedRef<string | null>
  readonly activeFilePath: ComputedRef<string | null>
  readonly onReloadState: () => void
}): {
  readonly activePluginDomainKey: Ref<PluginEditorDomainKey | null>
  readonly pluginDomains: ComputedRef<readonly StudioEditorPluginDomainSpec[]>
  readonly activePluginDomain: ComputedRef<StudioEditorPluginDomainSpec | null>
} {
  const pluginsStore = usePluginsStore()
  pluginsStore.start()

  const activePluginDomainKey = ref<PluginEditorDomainKey | null>(null)
  const pluginDomains = computed(() => opts.state.value?.pluginDomains ?? [])
  const pluginDockPanels = computed(() => opts.state.value?.pluginDockPanels ?? [])

  provide(STUDIO_PLUGIN_SLOTS_KEY, {
    projectId: opts.projectId,
    activeFilePath: opts.activeFilePath,
    pluginDomains,
    pluginDockPanels
  })

  const activePluginDomain = computed(() =>
    activePluginDomainKey.value
      ? (pluginDomains.value.find((d) => pluginDomainKey(d) === activePluginDomainKey.value) ??
        null)
      : null
  )

  watch(pluginDomains, (list) => {
    if (
      activePluginDomainKey.value &&
      !list.some((d) => pluginDomainKey(d) === activePluginDomainKey.value)
    ) {
      activePluginDomainKey.value = null
    }
  })

  const unsub = pluginsApi.onChanged(opts.onReloadState)
  onBeforeUnmount(unsub)

  return { activePluginDomainKey, pluginDomains, activePluginDomain }
}
