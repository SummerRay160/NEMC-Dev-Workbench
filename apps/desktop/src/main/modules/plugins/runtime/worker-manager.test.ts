/** WorkerManager 单元测试：进程池饱和时保持健康插件为 enabled_dormant 而非误标 faulted。 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginManifest } from '@workbench/plugin-contract'
import { isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginsDeps, PluginWorkerHostPort } from '../plugins.ports'
import type { PersistedPluginRecord } from '../storage'
import { createTaskRegistry } from './tasks'
import { createWorkerManager, type RuntimePluginLookup } from './worker-manager'

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

function makeRecord(id: string): PersistedPluginRecord {
  return {
    id,
    name: id,
    activeVersion: '1.0.0',
    previousVersion: null,
    enabled: true,
    state: 'enabled_dormant',
    trustLevel: 'community',
    sourceKind: 'archive',
    sourceRef: `local://${id}.nwplugin`,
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

function makeManifest(id: string): PluginManifest {
  return {
    schemaVersion: 1,
    id,
    name: id,
    version: '1.0.0',
    description: '',
    author: 'test',
    tier: 'worker',
    main: 'index.js',
    engines: { workbench: '^1.0.0', pluginApi: '^1.0.0' },
    permissions: [],
    activationEvents: ['onStartup']
  }
}

describe('createWorkerManager', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-worker-mgr-'))
    await writeFile(join(root, 'index.js'), 'export function activate() {}', 'utf8')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('3 个 Worker 均繁忙时第 4 个插件保持 enabled_dormant 并返回 plugin_worker_busy', async () => {
    const records = new Map<string, PersistedPluginRecord>([
      ['p1', makeRecord('p1')],
      ['p2', makeRecord('p2')],
      ['p3', makeRecord('p3')],
      ['p4', makeRecord('p4')]
    ])
    const activeWorkers = new Set<string>()
    const busyErr = Object.assign(new Error('插件工作进程池已满且均处于繁忙状态'), {
      code: 'plugin_worker_busy'
    })

    const workerHost: PluginWorkerHostPort = {
      startWorker: vi.fn(async ({ pluginId }) => {
        if (activeWorkers.size >= 3) throw busyErr
        activeWorkers.add(pluginId)
        return { pid: 100 + activeWorkers.size }
      }),
      stopWorker: vi.fn(async (id) => {
        activeWorkers.delete(id)
      }),
      callPlugin: vi.fn(async () => undefined as never),
      notifyPlugin: vi.fn(),
      touchActivity: vi.fn(),
      isRunning: (id) => activeWorkers.has(id),
      workerPid: () => null,
      activePluginIds: () => [...activeWorkers],
      activeCount: () => activeWorkers.size,
      resetFault: vi.fn(),
      killAll: vi.fn(async () => undefined),
      dispose: vi.fn()
    }

    const emitChanged = vi.fn()
    const deps = {
      sidecar: { killForPlugin: vi.fn(async () => undefined) },
      protocols: { revokeMediaArtifacts: vi.fn() },
      logger,
      now: () => 200
    } as unknown as PluginsDeps

    const tasks = createTaskRegistry({ publish: vi.fn(), onCancelToWorker: vi.fn() })
    const manager = createWorkerManager({
      deps,
      workerHost,
      tasks,
      getBaseRoot: () => root,
      getPlugin: async (id): Promise<RuntimePluginLookup | null> => {
        const record = records.get(id)
        return record ? { record, manifest: makeManifest(id), rootDir: root } : null
      },
      saveRecord: async (id, change) => {
        const cur = records.get(id)
        if (cur) records.set(id, change(cur))
      },
      onUpgradeActivationFailed: vi.fn(async () => undefined),
      syncProtocolRoots: vi.fn(async () => undefined),
      emitChanged
    })

    for (const id of ['p1', 'p2', 'p3']) {
      expect(await manager.ensureActive(id, 'onStartup')).toEqual(ok(null))
    }

    const fourth = await manager.ensureActive('p4', 'onStartup')
    expect(isOk(fourth)).toBe(false)
    if (!isOk(fourth)) {
      expect(fourth.code).toBe('plugin_worker_busy')
    }
    expect(records.get('p4')?.state).toBe('enabled_dormant')
    expect(records.get('p4')?.faultReason).toBeNull()
    expect(emitChanged).toHaveBeenCalledWith('p4')
    tasks.dispose()
  })
})
