/** 面板视图打开跟踪与关闭清理单元测试。 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginManifest } from '@workbench/plugin-contract'
import { isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginWorkerHostPort } from '../plugins.ports'
import type { PersistedPluginRecord } from '../storage'
import { createPanelActions, createPanelBridge } from './panels'
import type { WorkerManager } from './worker-manager'

function makeRecord(overrides: Partial<PersistedPluginRecord> = {}): PersistedPluginRecord {
  return {
    id: 'demo-plugin',
    name: 'Demo',
    activeVersion: '1.0.0',
    previousVersion: null,
    enabled: true,
    state: 'active',
    trustLevel: 'community',
    sourceKind: 'archive',
    sourceRef: 'local://demo.nwplugin',
    devLinkPath: null,
    signatureVerified: false,
    sha256: 'a'.repeat(64),
    grantedPermissions: ['ui:webview'],
    faultReason: null,
    crashTimestamps: [],
    installedAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeManifest(): PluginManifest {
  return {
    schemaVersion: 1,
    id: 'demo-plugin',
    name: 'Demo',
    version: '1.0.0',
    description: '',
    author: 'test',
    tier: 'worker',
    main: 'index.js',
    engines: { workbench: '^1.0.0', pluginApi: '^1.0.0' },
    permissions: ['ui:webview'],
    activationEvents: ['onView:main'],
    contributes: {
      views: [
        {
          id: 'main',
          title: 'Main',
          slot: 'sidebar-page',
          renderer: 'iframe',
          entry: 'ui/index.html'
        }
      ]
    }
  }
}

describe('createPanelActions', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-panels-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('panelState 标记视图为打开以阻止空闲回收，panelClose 取消标记并回收视图媒体', async () => {
    const panels = createPanelBridge(vi.fn())
    const revokeViewMedia = vi.fn()
    const workerHost = { isRunning: vi.fn(() => true) } as unknown as PluginWorkerHostPort
    const workerManager = {
      ensureActive: vi.fn(async () => ok(null))
    } as unknown as WorkerManager

    const actions = createPanelActions({
      getPlugin: async () => ({
        record: makeRecord(),
        manifest: makeManifest(),
        rootDir: root
      }),
      workerHost,
      workerManager,
      panels,
      openToolWindow: vi.fn(() => 'win-1'),
      revokeViewMedia
    })

    expect(panels.hasOpenViews('demo-plugin')).toBe(false)
    const stateRes = await actions.panelState({ pluginId: 'demo-plugin', viewId: 'main' })
    expect(isOk(stateRes)).toBe(true)
    expect(panels.hasOpenViews('demo-plugin')).toBe(true)

    await actions.panelClose({ pluginId: 'demo-plugin', viewId: 'main' })
    expect(panels.hasOpenViews('demo-plugin')).toBe(false)
    expect(revokeViewMedia).toHaveBeenCalledWith('demo-plugin', 'main')
  })

  it('插件禁用或熔断时 panelState 不会标记视图为打开', async () => {
    const panels = createPanelBridge(vi.fn())
    const actions = createPanelActions({
      getPlugin: async () => ({
        record: makeRecord({ enabled: false, state: 'installed_disabled' }),
        manifest: makeManifest(),
        rootDir: root
      }),
      workerHost: { isRunning: vi.fn(() => false) } as unknown as PluginWorkerHostPort,
      workerManager: { ensureActive: vi.fn(async () => ok(null)) } as unknown as WorkerManager,
      panels,
      openToolWindow: vi.fn(() => 'win-1')
    })

    await actions.panelState({ pluginId: 'demo-plugin', viewId: 'main' })
    expect(panels.hasOpenViews('demo-plugin')).toBe(false)
  })
})
