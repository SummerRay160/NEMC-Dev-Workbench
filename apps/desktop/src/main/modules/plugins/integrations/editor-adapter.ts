/** Studio 编辑器插槽与命令面板适配器：汇聚已启用插件的域按钮、Dock 面板与快捷命令。 */
import type {
  PluginCommandContribution,
  PluginManifest,
  PluginViewContribution
} from '@workbench/plugin-contract'
import type {
  StudioEditorPluginDockSpec,
  StudioEditorPluginDomainSpec
} from '../../../../shared/dto/studio-editor.model-anim'
import type { EditorPluginsPort } from '../plugins.ports'
import type { LoadedActivePlugin } from './testing-adapter'

function collectDomains(input: {
  readonly pluginId: string
  readonly manifest: PluginManifest
  readonly viewById: ReadonlyMap<string, PluginViewContribution>
  readonly out: StudioEditorPluginDomainSpec[]
}): void {
  for (const d of input.manifest.contributes?.editor?.domains ?? []) {
    const view = input.viewById.get(d.viewId)
    if (!view) continue
    input.out.push({
      id: d.id,
      pluginId: input.pluginId,
      title: d.title,
      ...(d.iconName ? { iconName: d.iconName } : {}),
      viewId: d.viewId,
      renderer: view.renderer
    })
  }
}

function collectDocks(input: {
  readonly pluginId: string
  readonly manifest: PluginManifest
  readonly viewById: ReadonlyMap<string, PluginViewContribution>
  readonly out: StudioEditorPluginDockSpec[]
}): void {
  for (const tab of input.manifest.contributes?.editor?.dockTabs ?? []) {
    const view = input.viewById.get(tab.viewId)
    if (!view) continue
    input.out.push({
      id: tab.id,
      pluginId: input.pluginId,
      title: tab.title,
      dockSlot: tab.dockSlot,
      domains: tab.domains,
      viewId: tab.viewId,
      renderer: view.renderer
    })
  }
}

export function createEditorPluginsAdapter(
  listLoadedActiveSync: () => readonly LoadedActivePlugin[]
): EditorPluginsPort {
  return {
    listEditorSlots() {
      const domains: StudioEditorPluginDomainSpec[] = []
      const dockPanels: StudioEditorPluginDockSpec[] = []
      for (const { record, manifest } of listLoadedActiveSync()) {
        if (!record.grantedPermissions.includes('editor:slots')) continue
        const views = manifest.contributes?.views ?? []
        const viewById = new Map(views.map((v) => [v.id, v]))
        collectDomains({ pluginId: record.id, manifest, viewById, out: domains })
        collectDocks({ pluginId: record.id, manifest, viewById, out: dockPanels })
      }
      return { domains, dockPanels }
    },
    listCommands() {
      const out: (PluginCommandContribution & { readonly pluginId: string })[] = []
      for (const { record, manifest } of listLoadedActiveSync()) {
        for (const cmd of manifest.contributes?.commands ?? []) {
          out.push({ ...cmd, pluginId: record.id })
        }
      }
      return out
    }
  }
}
