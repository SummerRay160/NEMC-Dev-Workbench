/** 组合根的开发测试部分：开发套件（MCDK、Tracy Profiler）、测试存档与日志、性能分析窗口；模块之间经这里的端口协作。 */
import { join } from 'node:path'
import type { DialogTitle, FileDialogs } from './infra/file-dialogs'
import { freePort } from './infra/free-port'
import { createJsonStore } from './infra/json-store'
import type { Logger } from './infra/logger'
import type { AppPaths } from './infra/paths'
import { openPath } from './infra/shell-paths'
import type { Publish } from './ipc/events'
import type { SettingsService } from './modules/settings'
import { windowStyleOf } from './modules/mcdk'
import {
  createTestingModule,
  emptySavesFile,
  savesFileSchema,
  type TestingDeps
} from './modules/testing'
import { createLogWindow } from './windows/log-window'
import { createToolkits } from './bootstrap-toolkits'
import { createPerfWindow } from './windows/perf-window'
import type { RendererEntry } from './windows/main-window'

/** 开发包真实的游戏数据目录：%APPDATA%\MinecraftPE_Netease（不隔离的测试存档放在这里）。 */
function gameDataDir(): string | null {
  const roaming = process.env['APPDATA']
  return roaming ? join(roaming, 'MinecraftPE_Netease') : null
}

interface DevTestPorts {
  readonly paths: AppPaths
  readonly logger: Logger
  readonly entry: RendererEntry
  readonly publish: Publish
  readonly settings: SettingsService
  readonly dialogs: FileDialogs
  readonly chooseSave: (o: {
    title: DialogTitle
    defaultName: string
    extensions: string[]
  }) => ReturnType<TestingDeps['chooseSave']>
  readonly storageRoot: TestingDeps['storage']['root']
  readonly mcdk: TestingDeps['mcdk']
  readonly projects: TestingDeps['projects']
  readonly devpacks: TestingDeps['devpacks']
  readonly openInEditor: TestingDeps['openInEditor']
  readonly openTracy: TestingDeps['openTracy']
  readonly connectTracy: TestingDeps['connectTracy']
  readonly plugins?: TestingDeps['plugins']
}

function createTesting(p: DevTestPorts) {
  const logWindow = createLogWindow(p.entry)
  return createTestingModule({
    platform: process.platform,
    gameData: gameDataDir(),
    mcdk: p.mcdk,
    plugins: p.plugins,
    storage: {
      root: p.storageRoot,
      overrides: async () => (await p.settings.get()).projectStorage,
      async setOverride(projectId, dir) {
        const { [projectId]: _old, ...rest } = (await p.settings.get()).projectStorage
        await p.settings.update({ projectStorage: dir ? { ...rest, [projectId]: dir } : rest })
      }
    },
    openStore: (file) =>
      createJsonStore({
        file,
        schema: savesFileSchema,
        defaults: emptySavesFile,
        logger: p.logger
      }),
    projects: p.projects,
    devpacks: p.devpacks,
    publish: p.publish,
    freePort,
    openPath,
    chooseDir: () => p.dialogs.choosePath({ title: 'storageRoot', kind: 'directory' }),
    chooseSave: (name) =>
      p.chooseSave({ title: 'exportLog', defaultName: name, extensions: ['log'] }),
    openLogWindow: logWindow.open,
    extendLogWindow: logWindow.extend,
    setLogWindowSider: logWindow.setSidebarCollapsed,
    setLogWindowPinned: logWindow.setPinned,
    openPerfWindow: createPerfWindow(p.entry),
    openTracy: p.openTracy,
    connectTracy: p.connectTracy,
    openInEditor: p.openInEditor,
    logger: p.logger
  })
}

/** 开发套件与开发测试：开发测试经端口使用 MCDK、Tracy Profiler、项目的包、开发包与存储根目录。 */
export function createDevTestModules(
  p: Omit<DevTestPorts, 'mcdk' | 'devpacks' | 'openTracy' | 'connectTracy'> & {
    devpacks: {
      current(): ReturnType<TestingDeps['devpacks']['defaultVersion']>
      command: TestingDeps['devpacks']['command']
    }
  }
) {
  const { mcdk, tracy, pythonEnv } = createToolkits(p)
  const testing = createTesting({
    ...p,
    mcdk: {
      status: () => mcdk.service.status(),
      cli: () => mcdk.service.cli(),
      launch: () => mcdk.options.launch(),
      windowStyleOf
    },
    devpacks: { defaultVersion: () => p.devpacks.current(), command: p.devpacks.command },
    openTracy: (file) => tracy.service.open(file),
    connectTracy: (pid) => tracy.service.connect(pid)
  })
  return { mcdk, tracy, pythonEnv, testing }
}
