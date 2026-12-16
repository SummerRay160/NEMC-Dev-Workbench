/** plugins 模块出口：安装、12 态生命周期、三层运行时、任务中心与跨模块适配器（docs/architecture/plugins.md）。 */
import type { AnyRoute } from '../../ipc/router'
import { pluginsRoutes } from './plugins.ipc'
import type {
  EditorPluginsPort,
  McpPluginsPort,
  PluginsDeps,
  QuitPluginsPort,
  TestingPluginsPort
} from './plugins.ports'
import { createPluginsRuntime, type PluginsService } from './plugins.service'

export { PLUGINS_DIR } from './storage'
export type { McpPluginsPort, PluginsDeps, TestingPluginsPort } from './plugins.ports'

export interface PluginsModule {
  readonly service: PluginsService
  readonly routes: AnyRoute[]
  readonly testingPort: TestingPluginsPort
  readonly mcpPort: McpPluginsPort
  readonly editorPort: EditorPluginsPort
  readonly quitPort: QuitPluginsPort
  readonly storageBusy: () => boolean
  readonly start: () => Promise<void>
  readonly dispose: () => Promise<void>
}

export function createPluginsModule(deps: PluginsDeps): PluginsModule {
  const runtime = createPluginsRuntime(deps)
  return {
    service: runtime.service,
    routes: pluginsRoutes(runtime.service),
    testingPort: runtime.testingPort,
    mcpPort: runtime.mcpPort,
    editorPort: runtime.editorPort,
    quitPort: runtime.quitPort,
    storageBusy: runtime.storageBusy,
    start: runtime.start,
    dispose: runtime.dispose
  }
}
