/** Studio 编辑器插件插槽上下文：在窗口壳、域切换栏与停靠槽位间共享插件域与面板列表。 */
import type { ComputedRef, InjectionKey } from 'vue'
import type {
  StudioEditorPluginDockSpec,
  StudioEditorPluginDomainSpec
} from '../../../../../shared/dto/studio-editor'

export type PluginEditorDomainKey = `plugin:${string}:${string}`

export interface StudioPluginSlotsContext {
  readonly projectId: ComputedRef<string | null>
  readonly activeFilePath: ComputedRef<string | null>
  readonly pluginDomains: ComputedRef<readonly StudioEditorPluginDomainSpec[]>
  readonly pluginDockPanels: ComputedRef<readonly StudioEditorPluginDockSpec[]>
}

export const STUDIO_PLUGIN_SLOTS_KEY: InjectionKey<StudioPluginSlotsContext> =
  Symbol('studio-plugin-slots')

export function pluginDomainKey(
  spec: Pick<StudioEditorPluginDomainSpec, 'pluginId' | 'id'>
): PluginEditorDomainKey {
  return `plugin:${spec.pluginId}:${spec.id}`
}
