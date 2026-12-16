/** 插件运行时退出保护、并行销毁与禁用/卸载窗口关闭回归测试。 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginsDeps, PluginWorkerHostPort } from './plugins.ports'
import { createPluginsRuntime } from './plugins.service'
import { createPluginsStateStore, pluginVersionDir } from './storage'

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

describe('plugins runtime quitPort / dispose / window lifecycle', () => {
  let root: string
  let storageDir: string
  let userDataDir: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-plugins-svc-'))
    storageDir = join(root, 'storage')
    userDataDir = join(root, 'userData')
    await mkdir(storageDir, { recursive: true })
    await mkdir(userDataDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  function createDeps(overrides: {
    sidecarCount?: () => number
    killAllSidecars?: () => Promise<void>
    closePluginWindows?: (pluginId: string) => void
    workerHost?: Partial<PluginWorkerHostPort>
  }): PluginsDeps {
    const workerHost: PluginWorkerHostPort = {
      startWorker: vi.fn(async () => ({ pid: 1 })),
      stopWorker: vi.fn(async () => undefined),
      callPlugin: vi.fn(async () => null as never),
      notifyPlugin: vi.fn(),
      touchActivity: vi.fn(),
      isRunning: vi.fn(() => false),
      workerPid: vi.fn(() => null),
      activePluginIds: vi.fn(() => []),
      activeCount: vi.fn(() => 0),
      resetFault: vi.fn(),
      killAll: vi.fn(async () => undefined),
      dispose: vi.fn(),
      ...overrides.workerHost
    }
    return {
      createWorkerHost: () => workerHost,
      net: {
        fetchText: vi.fn(),
        downloadFile: vi.fn()
      },
      sidecar: {
        spawn: vi.fn(),
        kill: vi.fn(async () => undefined),
        killForPlugin: vi.fn(async () => undefined),
        killAll: overrides.killAllSidecars ?? vi.fn(async () => undefined),
        activeCount: overrides.sidecarCount ?? (() => 0),
        activeHandles: () => []
      },
      protocols: {
        setPluginRoots: vi.fn(),
        setIconRoots: vi.fn(),
        setPreviewIconRoot: vi.fn(),
        setIconCacheDir: vi.fn(),
        registerMediaArtifact: vi.fn(async () => 'nw-media://artifact/x'),
        revokeMediaArtifacts: vi.fn()
      },
      testing: {
        listInstances: vi.fn(async () => []),
        callMcdkTool: vi.fn(),
        executeMcdkCode: vi.fn(),
        isDllInUse: vi.fn(async () => false)
      },
      projects: {
        getSnapshot: vi.fn(async () => null)
      },
      dialogs: {
        chooseArchive: vi.fn(async () => ok('')),
        chooseDevDir: vi.fn(async () => ok(''))
      },
      openToolWindow: vi.fn(() => 'win-1'),
      closePluginWindows: overrides.closePluginWindows,
      publish: vi.fn(),
      storageRoot: async () => ok(storageDir),
      userDataDir,
      logger,
      appVersion: '1.0.0'
    }
  }

  it('quitPort.activeTaskCount 计入运行中的 Sidecar，stopAllTasks 并行终止 Sidecar', async () => {
    let sidecars = 2
    const killAllSidecars = vi.fn(async () => {
      sidecars = 0
    })
    const runtime = createPluginsRuntime(
      createDeps({
        sidecarCount: () => sidecars,
        killAllSidecars
      })
    )

    expect(runtime.quitPort.activeTaskCount()).toBe(2)
    await runtime.quitPort.stopAllTasks()
    expect(killAllSidecars).toHaveBeenCalledTimes(1)
    expect(runtime.quitPort.activeTaskCount()).toBe(0)
    await runtime.dispose()
  })

  it('禁用与卸载插件时均调用 closePluginWindows 关闭独立工具窗口', async () => {
    const closePluginWindows = vi.fn()
    const baseRoot = join(storageDir, 'plugins')
    const pkgDir = pluginVersionDir(baseRoot, 'win-plugin', '1.0.0')
    await mkdir(pkgDir, { recursive: true })
    await writeFile(
      join(pkgDir, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'win-plugin',
        name: 'Window Plugin',
        version: '1.0.0',
        description: '',
        author: 'test',
        tier: 'declarative',
        engines: { workbench: '^1.0.0' },
        permissions: [],
        activationEvents: []
      }),
      'utf8'
    )
    const store = createPluginsStateStore(join(userDataDir, 'plugins-state.json'), logger)
    await store.write({
      schemaVersion: 1,
      plugins: {
        'win-plugin': {
          id: 'win-plugin',
          name: 'Window Plugin',
          activeVersion: '1.0.0',
          previousVersion: null,
          enabled: true,
          state: 'enabled_dormant',
          trustLevel: 'community',
          sourceKind: 'archive',
          sourceRef: 'local://win-plugin.nwplugin',
          devLinkPath: null,
          signatureVerified: false,
          sha256: 'a'.repeat(64),
          grantedPermissions: [],
          faultReason: null,
          crashTimestamps: [],
          installedAt: 1,
          updatedAt: 1
        }
      }
    })

    const runtime = createPluginsRuntime(createDeps({ closePluginWindows }))
    const disabled = await runtime.service.setEnabled('win-plugin', false)
    expect(isOk(disabled)).toBe(true)
    expect(closePluginWindows).toHaveBeenNthCalledWith(1, 'win-plugin')

    const uninstalled = await runtime.service.uninstall('win-plugin')
    expect(isOk(uninstalled)).toBe(true)
    expect(closePluginWindows).toHaveBeenNthCalledWith(2, 'win-plugin')
    await runtime.dispose()
  })
})
