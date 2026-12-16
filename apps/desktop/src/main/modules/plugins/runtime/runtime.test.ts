import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginManifest } from '@workbench/plugin-contract'
import { isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  protocol: { handle: vi.fn() }
}))

import type { Logger } from '../../../infra/logger'
import { createRouteCaller } from '../../../ipc/router'
import { createPluginProtocols } from '../../../windows/plugin-protocol'
import { createPluginsModule } from '../index'
import type { PluginWorkerHostCallbacks, PluginWorkerHostPort, PluginsDeps } from '../plugins.ports'
import { createTaskRegistry } from './tasks'

const noopLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
}

let tempRoot: string

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'nw-plugin-runtime-'))
})

afterEach(async () => {
  vi.useRealTimers()
  await rm(tempRoot, { recursive: true, force: true })
})

describe('TaskRegistry 节流与取消传播', () => {
  it('将高频进度更新合并为 150ms 节流广播，并向 Worker 传播取消事件', async () => {
    vi.useFakeTimers()
    const published: Array<{ channel: string; payload: unknown }> = []
    const cancelled: string[] = []
    const registry = createTaskRegistry({
      publish: (channel, payload) => void published.push({ channel, payload }),
      onCancelToWorker: (pluginId, taskId) => void cancelled.push(`${pluginId}:${taskId}`),
      throttleMs: 150
    })

    const taskId = registry.start('cinema', 'Cinema', { title: '录制导出' })
    registry.progress('cinema', taskId, { progress: 10, detail: 'step 1' })
    registry.progress('cinema', taskId, { progress: 40, detail: 'step 2' })
    registry.progress('cinema', taskId, { progress: 80, detail: 'step 3' })
    expect(published.filter((e) => e.channel === 'plugins:task-updated')).toHaveLength(0)

    vi.advanceTimersByTime(150)
    const updates = published.filter((e) => e.channel === 'plugins:task-updated')
    expect(updates).toHaveLength(1)
    const payload = updates[0]?.payload as { tasks: Array<{ progress: number }> }
    expect(payload.tasks[0]?.progress).toBe(80)
    expect(registry.activeTaskCount()).toBe(1)

    registry.log('cinema', taskId, 'frame 120 encoded')
    expect(published.some((e) => e.channel === 'plugins:log-line')).toBe(true)

    const cancelRes = registry.cancelTask(taskId)
    expect(isOk(cancelRes)).toBe(true)
    expect(cancelled).toEqual([`cinema:${taskId}`])
    expect(registry.activeTaskCount()).toBe(0)
    registry.dispose()
  })

  it('dismissTask 仅移除非运行中任务并立即广播，clearFailedTasks 批量清空全部失败任务', () => {
    const published: Array<{ channel: string; payload: { tasks: Array<{ taskId: string }> } }> = []
    const registry = createTaskRegistry({
      publish: (channel, payload) => {
        if (channel === 'plugins:task-updated') {
          published.push({
            channel,
            payload: payload as unknown as { tasks: Array<{ taskId: string }> }
          })
        }
      },
      onCancelToWorker: () => undefined,
      throttleMs: 150
    })

    const runningId = registry.start('cinema', 'Cinema', { title: '运行中任务' })
    const failedA = registry.start('cinema', 'Cinema', { title: '失败任务 A' })
    const failedB = registry.start('cinema', 'Cinema', { title: '失败任务 B' })
    const doneId = registry.start('cinema', 'Cinema', { title: '已完成任务' })
    registry.finish('cinema', failedA, { status: 'failed', detail: 'boom A' })
    registry.finish('cinema', failedB, { status: 'failed', detail: 'boom B' })
    registry.finish('cinema', doneId, { status: 'completed' })

    // 运行中任务与不存在任务均为安全 no-op
    expect(isOk(registry.dismissTask(runningId))).toBe(true)
    expect(isOk(registry.dismissTask('missing-id'))).toBe(true)
    expect(registry.listTasks().map((t) => t.taskId)).toContain(runningId)

    // 单条关闭失败任务 A，立即推送快照
    expect(isOk(registry.dismissTask(failedA))).toBe(true)
    expect(registry.listTasks().map((t) => t.taskId)).not.toContain(failedA)
    expect(published.at(-1)?.payload.tasks.map((t) => t.taskId)).not.toContain(failedA)

    // 批量清空剩余失败任务，保留运行中与已完成任务
    expect(isOk(registry.clearFailedTasks())).toBe(true)
    expect(registry.listTasks().map((t) => t.taskId)).toEqual([runningId, doneId])
    expect(published.at(-1)?.payload.tasks.map((t) => t.taskId)).toEqual([runningId, doneId])
    registry.dispose()
  })
})

describe('Tier 0/1/2 运行时、熔断与权限桥', () => {
  it('Tier 0 静态 schemaPath 无需启动 Worker 即可渲染面板，Tier 1 熔断后可重置恢复', async () => {
    const startSpy = vi.fn(async () => ({ pid: 555 }))
    const callSpy = vi.fn<(method: string) => Promise<void>>(async () => undefined)
    const resetSpy = vi.fn()
    const pluginRootsHistory: Array<Record<string, string>> = []
    const iconRootsHistory: Array<Record<string, string>> = []
    let callbacks!: PluginWorkerHostCallbacks
    const running = new Set<string>()
    const workerHostFactory = (cb: PluginWorkerHostCallbacks): PluginWorkerHostPort => {
      callbacks = cb
      return {
        async startWorker(opts) {
          running.add(opts.pluginId)
          return startSpy()
        },
        async stopWorker(id) {
          running.delete(id)
        },
        async callPlugin<T = unknown>(_id: string, call: { readonly method: string }): Promise<T> {
          callSpy(call.method)
          return undefined as T
        },
        notifyPlugin: () => undefined,
        touchActivity: () => undefined,
        isRunning: (id) => running.has(id),
        workerPid: (id) => (running.has(id) ? 555 : null),
        activePluginIds: () => [...running],
        activeCount: () => running.size,
        resetFault: resetSpy,
        killAll: async () => void running.clear(),
        dispose: () => void running.clear()
      }
    }

    const sidecarSpawns: unknown[] = []
    const deps: PluginsDeps = {
      createWorkerHost: workerHostFactory,
      net: {
        fetchText: async () => ({
          status: 404,
          notModified: false,
          text: '',
          etag: null,
          finalUrl: ''
        }),
        downloadFile: async () => ({ size: 0, sha256: '0'.repeat(64), finalUrl: '' })
      },
      sidecar: {
        spawn: async (opts) => {
          sidecarSpawns.push(opts)
          return { handleId: 'sc-1', pid: 777 }
        },
        kill: async () => undefined,
        killForPlugin: async () => undefined,
        killAll: async () => undefined,
        activeCount: () => 0,
        activeHandles: () => []
      },
      protocols: {
        setPluginRoots: (r) =>
          void pluginRootsHistory.push(
            r instanceof Map ? Object.fromEntries(r) : { ...(r as Record<string, string>) }
          ),
        setIconRoots: (r) =>
          void iconRootsHistory.push(
            r instanceof Map ? Object.fromEntries(r) : { ...(r as Record<string, string>) }
          ),
        setPreviewIconRoot: () => undefined,
        setIconCacheDir: () => undefined,
        registerMediaArtifact: async () => 'nw-media://artifact/tok',
        revokeMediaArtifacts: () => undefined
      },
      testing: {
        listInstances: async () => [],
        callMcdkTool: async () => ({ ok: true }),
        executeMcdkCode: async () => ({ ok: true }),
        isDllInUse: async () => false
      },
      projects: {
        getSnapshot: async (id) => ({
          id,
          name: 'Proj',
          kind: 'addon',
          dir: join(tempRoot, 'proj'),
          behaviorPackDirs: [],
          resourcePackDirs: [],
          worldDir: null
        })
      },
      dialogs: {
        chooseArchive: async () => ok(''),
        chooseDevDir: async () => ok('')
      },
      openToolWindow: async () => 'win',
      publish: () => undefined,
      storageRoot: async () => ok(join(tempRoot, 'storage')),
      userDataDir: join(tempRoot, 'user-data'),
      logger: noopLogger,
      appVersion: '1.0.0'
    }

    const mod = createPluginsModule(deps)
    // 安装 Tier 0 静态 schemaPath 插件
    const tier0Dir = join(tempRoot, 'tier0')
    await mkdir(join(tier0Dir, 'ui'), { recursive: true })
    await writeFile(
      join(tier0Dir, 'ui', 'panel.json'),
      JSON.stringify({ type: 'alert', variant: 'info', message: 'Static UI ready' })
    )
    const tier0Manifest: PluginManifest = {
      schemaVersion: 1,
      id: 'tier0-panel',
      name: 'Tier0 Panel',
      version: '1.0.0',
      tier: 'declarative',
      engines: { pluginApi: '^1.0.0' },
      activationEvents: [],
      permissions: [],
      contributes: {
        views: [
          {
            id: 'main',
            title: 'Main',
            slot: 'plugins-hub',
            renderer: 'declarative',
            schemaPath: 'ui/panel.json'
          }
        ]
      }
    }
    await writeFile(join(tier0Dir, 'plugin.json'), JSON.stringify(tier0Manifest))
    const prev0 = await mod.service.inspectSource({ kind: 'dev-dir', dirPath: tier0Dir })
    if (!isOk(prev0)) throw new Error('inspect failed')
    await mod.service.installConfirm({
      previewId: prev0.value.previewId,
      enableNow: true,
      grantedPermissions: []
    })
    const panelRes = await mod.service.panelState({ pluginId: 'tier0-panel', viewId: 'main' })
    expect(isOk(panelRes) && panelRes.value.schema?.type).toBe('alert')
    expect(startSpy).not.toHaveBeenCalled()

    // 安装 Tier 1/2 插件测试 RPC 权限与熔断恢复
    const workerDir = join(tempRoot, 'worker-dev')
    await mkdir(join(workerDir, 'bin'), { recursive: true })
    await writeFile(join(workerDir, 'index.mjs'), 'export async function activate() {}')
    await writeFile(join(workerDir, 'bin', 'tool.exe'), 'exe')
    await writeFile(
      join(workerDir, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'worker-demo',
        name: 'Worker Demo',
        version: '1.0.0',
        tier: 'sidecar',
        main: 'index.mjs',
        engines: { pluginApi: '^1.0.0' },
        activationEvents: ['onView:studio'],
        permissions: ['fs:project-read', 'fs:data', 'sidecar:spawn'],
        contributes: {
          views: [{ id: 'studio', title: 'Studio', slot: 'plugins-hub', renderer: 'declarative' }],
          sidecar: [{ id: 'ffmpeg', executable: 'bin/tool.exe' }]
        }
      })
    )
    const prevW = await mod.service.inspectSource({ kind: 'dev-dir', dirPath: workerDir })
    if (!isOk(prevW)) throw new Error('inspect failed')
    await mod.service.installConfirm({
      previewId: prevW.value.previewId,
      enableNow: true,
      grantedPermissions: ['fs:project-read', 'fs:data', 'sidecar:spawn']
    })
    await mod.service.openView({ pluginId: 'worker-demo', viewId: 'studio', mode: 'inline' })
    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(callSpy.mock.calls.filter((c) => c[0] === 'activate')).toHaveLength(1)

    // RPC 权限校验：允许已授权的 projects / storage / sidecar，拒绝未授权的 testing:mcdk-execute
    const snap = await callbacks.onHostCall({
      pluginId: 'worker-demo',
      capability: 'projects',
      method: 'getSnapshot',
      payload: { projectId: 'p1' }
    })
    expect((snap as { id: string }).id).toBe('p1')

    await callbacks.onHostCall({
      pluginId: 'worker-demo',
      capability: 'sidecar',
      method: 'spawn',
      payload: { specId: 'ffmpeg', args: ['-v'] }
    })
    expect(sidecarSpawns).toHaveLength(1)

    await expect(
      callbacks.onHostCall({
        pluginId: 'worker-demo',
        capability: 'testing',
        method: 'mcdkBridge.executeCode',
        payload: { instanceId: 'i1', side: 'server', code: 'print(1)' }
      })
    ).rejects.toThrow()

    // 触发 3 次崩溃熔断回调 -> 进入 faulted 并从 pluginRoots 移除，再通过 setEnabled 重置恢复
    callbacks.onFaulted?.({ pluginId: 'worker-demo', reason: '60 秒内崩溃 3 次', crashCount: 3 })
    await vi.waitFor(async () => {
      const faultedDetail = await mod.service.get('worker-demo')
      expect(isOk(faultedDetail) && faultedDetail.value.state).toBe('faulted')
      expect(pluginRootsHistory.at(-1)?.['worker-demo']).toBeUndefined()
      expect(iconRootsHistory.at(-1)?.['worker-demo']).toBeDefined()
    })

    const resetDetail = await mod.service.setEnabled('worker-demo', true)
    expect(isOk(resetDetail) && resetDetail.value.state).toBe('enabled_dormant')
    expect(resetSpy).toHaveBeenCalledWith('worker-demo')
  })
})

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])

function makeBasicHost(): {
  readonly factory: (cb: PluginWorkerHostCallbacks) => PluginWorkerHostPort
  readonly getCallbacks: () => PluginWorkerHostCallbacks
} {
  let callbacks!: PluginWorkerHostCallbacks
  const running = new Set<string>()
  return {
    factory: (cb) => {
      callbacks = cb
      return {
        async startWorker(opts) {
          running.add(opts.pluginId)
          return { pid: 901 }
        },
        async stopWorker(id) {
          running.delete(id)
        },
        async callPlugin<T = unknown>(): Promise<T> {
          return undefined as T
        },
        notifyPlugin: () => undefined,
        touchActivity: () => undefined,
        isRunning: (id) => running.has(id),
        workerPid: (id) => (running.has(id) ? 901 : null),
        activePluginIds: () => [...running],
        activeCount: () => running.size,
        resetFault: () => undefined,
        killAll: async () => void running.clear(),
        dispose: () => void running.clear()
      }
    },
    getCallbacks: () => callbacks
  }
}

describe('sidebar-page 图标解析、项目资产扫描与 nw-media LRU', () => {
  it('预解析 sidebarPages 图标与排序，并在视图图标非法时回退至插件图标', async () => {
    const host = makeBasicHost()
    const mod = createPluginsModule({
      createWorkerHost: host.factory,
      net: {
        fetchText: async () => ({
          status: 404,
          notModified: false,
          text: '',
          etag: null,
          finalUrl: ''
        }),
        downloadFile: async () => ({ size: 0, sha256: '0'.repeat(64), finalUrl: '' })
      },
      sidecar: {
        spawn: async () => ({ handleId: 's', pid: 1 }),
        kill: async () => undefined,
        killForPlugin: async () => undefined,
        killAll: async () => undefined,
        activeCount: () => 0,
        activeHandles: () => []
      },
      protocols: {
        setPluginRoots: () => undefined,
        setIconRoots: () => undefined,
        setPreviewIconRoot: () => undefined,
        setIconCacheDir: () => undefined,
        registerMediaArtifact: async () => 'nw-media://artifact/x',
        revokeMediaArtifacts: () => undefined
      },
      testing: {
        listInstances: async () => [],
        callMcdkTool: async () => null,
        executeMcdkCode: async () => null,
        isDllInUse: async () => false
      },
      projects: { getSnapshot: async () => null },
      dialogs: { chooseArchive: async () => ok(''), chooseDevDir: async () => ok('') },
      openToolWindow: async () => 'win',
      publish: () => undefined,
      storageRoot: async () => ok(join(tempRoot, 'storage')),
      userDataDir: join(tempRoot, 'user-data'),
      logger: noopLogger,
      appVersion: '1.0.0'
    })

    const devDir = join(tempRoot, 'sidebar-plugin')
    await mkdir(join(devDir, 'assets'), { recursive: true })
    await writeFile(join(devDir, 'assets', 'pkg.png'), PNG_HEADER)
    await writeFile(join(devDir, 'assets', 'tab.png'), PNG_HEADER)
    await writeFile(join(devDir, 'assets', 'bad.png'), '<svg></svg>', 'utf8')
    await writeFile(
      join(devDir, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'sidebar-demo',
        name: 'Sidebar Demo',
        version: '1.0.0',
        tier: 'declarative',
        icon: { path: 'assets/pkg.png' },
        engines: { pluginApi: '^1.0.0' },
        activationEvents: [],
        permissions: [],
        contributes: {
          views: [
            {
              id: 'second',
              title: 'Beta View',
              slot: 'sidebar-page',
              renderer: 'declarative',
              icon: 'assets/bad.png',
              schema: { type: 'empty', title: 'B' }
            },
            {
              id: 'first',
              title: 'Alpha View',
              slot: 'sidebar-page',
              renderer: 'declarative',
              order: 10,
              icon: 'assets/tab.png',
              schema: { type: 'empty', title: 'A' }
            }
          ]
        }
      })
    )

    const prev = await mod.service.inspectSource({ kind: 'dev-dir', dirPath: devDir })
    if (!isOk(prev)) throw new Error('inspect failed')
    const detail = await mod.service.installConfirm({
      previewId: prev.value.previewId,
      enableNow: true,
      grantedPermissions: []
    })
    expect(isOk(detail)).toBe(true)
    if (!isOk(detail)) return
    expect(detail.value.sidebarPages).toEqual([
      {
        pluginId: 'sidebar-demo',
        pluginName: 'Sidebar Demo',
        viewId: 'first',
        title: 'Alpha View',
        order: 10,
        icon: { kind: 'file', url: 'nw-plugin-icon://pkg/sidebar-demo/assets/tab.png' },
        renderer: 'declarative',
        trustLevel: 'local',
        sourceKind: 'dev-dir'
      },
      {
        pluginId: 'sidebar-demo',
        pluginName: 'Sidebar Demo',
        viewId: 'second',
        title: 'Beta View',
        order: 100,
        icon: { kind: 'file', url: 'nw-plugin-icon://pkg/sidebar-demo/assets/pkg.png' },
        renderer: 'declarative',
        trustLevel: 'local',
        sourceKind: 'dev-dir'
      }
    ])
  })

  it('校验项目列表、10 类资产扫描跳过规则、路径逃逸拒绝、权限门控与 panel-close 吊销', async () => {
    const projDir = join(tempRoot, 'sample-proj')
    const bpDir = join(projDir, 'behavior_packs', 'bp')
    const rpDir = join(projDir, 'resource_packs', 'rp')
    const outsideDir = join(tempRoot, 'outside-secret')
    await mkdir(join(bpDir, 'entities'), { recursive: true })
    await mkdir(join(bpDir, 'items'), { recursive: true })
    await mkdir(join(bpDir, 'blocks'), { recursive: true })
    await mkdir(join(bpDir, 'scripts'), { recursive: true })
    await mkdir(join(rpDir, 'textures', 'items'), { recursive: true })
    await mkdir(join(rpDir, 'models', 'entity'), { recursive: true })
    await mkdir(join(rpDir, 'animations'), { recursive: true })
    await mkdir(join(rpDir, 'ui'), { recursive: true })
    await mkdir(join(rpDir, 'sounds'), { recursive: true })
    await mkdir(join(projDir, 'db'), { recursive: true })
    await mkdir(join(projDir, '.git'), { recursive: true })
    await mkdir(join(projDir, '.mcwb'), { recursive: true })
    await mkdir(join(projDir, '.mcs'), { recursive: true })
    await mkdir(join(projDir, 'node_modules', 'pkg'), { recursive: true })
    await mkdir(outsideDir, { recursive: true })

    await writeFile(join(bpDir, 'manifest.json'), '{}')
    await writeFile(join(bpDir, 'entities', 'mob.entity.json'), '{}')
    await writeFile(join(bpDir, 'items', 'blade.item.json'), '{}')
    await writeFile(join(bpDir, 'blocks', 'ore.block.json'), '{}')
    await writeFile(join(bpDir, 'scripts', 'main.py'), 'print(1)')
    await writeFile(join(rpDir, 'manifest.json'), '{}')
    await writeFile(join(rpDir, 'pack_icon.png'), PNG_HEADER)
    await writeFile(join(rpDir, 'textures', 'items', 'blade.png'), PNG_HEADER)
    await writeFile(join(rpDir, 'textures', 'terrain_texture.json'), '{}')
    await writeFile(join(rpDir, 'models', 'entity', 'mob.geo.json'), '{}')
    await writeFile(join(rpDir, 'animations', 'mob.animation.json'), '{}')
    await writeFile(join(rpDir, 'ui', 'hud.json'), '{}')
    await writeFile(join(rpDir, 'ui', '_ui_defs.json'), '{}')
    await writeFile(join(rpDir, 'sounds', 'hit.ogg'), 'OggS')
    await writeFile(join(projDir, 'db', '000001.ldb'), 'leveldb')
    await writeFile(join(projDir, '.git', 'HEAD'), 'ref: refs/heads/main')
    await writeFile(join(projDir, '.mcwb', 'workbench.json'), '{}')
    await writeFile(join(projDir, '.mcs', 'work.json'), '{}')
    await writeFile(join(projDir, 'node_modules', 'pkg', 'index.js'), 'x')
    await writeFile(join(outsideDir, 'secret.png'), PNG_HEADER)
    try {
      await symlink(outsideDir, join(projDir, 'escaped-link'), 'junction')
    } catch {
      // 无符号链接权限时跳过该子用例
    }

    const protos = createPluginProtocols()
    const revokeSpy = vi.spyOn(protos, 'revokeMediaArtifacts')
    const snapshot = {
      id: 'proj-1',
      name: 'Sample Project',
      kind: 'addon',
      dir: projDir,
      behaviorPackDirs: [bpDir],
      resourcePackDirs: [rpDir],
      worldDir: null
    }
    const host = makeBasicHost()
    const mod = createPluginsModule({
      createWorkerHost: host.factory,
      net: {
        fetchText: async () => ({
          status: 404,
          notModified: false,
          text: '',
          etag: null,
          finalUrl: ''
        }),
        downloadFile: async () => ({ size: 0, sha256: '0'.repeat(64), finalUrl: '' })
      },
      sidecar: {
        spawn: async () => ({ handleId: 's', pid: 1 }),
        kill: async () => undefined,
        killForPlugin: async () => undefined,
        killAll: async () => undefined,
        activeCount: () => 0,
        activeHandles: () => []
      },
      protocols: protos,
      testing: {
        listInstances: async () => [],
        callMcdkTool: async () => null,
        executeMcdkCode: async () => null,
        isDllInUse: async () => false
      },
      projects: {
        getSnapshot: async (id) => (id === 'proj-1' ? snapshot : null),
        listSnapshots: async () => [snapshot]
      },
      dialogs: { chooseArchive: async () => ok(''), chooseDevDir: async () => ok('') },
      openToolWindow: async () => 'win',
      publish: () => undefined,
      storageRoot: async () => ok(join(tempRoot, 'storage')),
      userDataDir: join(tempRoot, 'user-data'),
      logger: noopLogger,
      appVersion: '1.0.0'
    })

    const installPlugin = async (id: string, perms: readonly 'fs:project-read'[]) => {
      const dir = join(tempRoot, id)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'index.mjs'), 'export async function activate() {}')
      await writeFile(
        join(dir, 'plugin.json'),
        JSON.stringify({
          schemaVersion: 1,
          id,
          name: id,
          version: '1.0.0',
          tier: 'worker',
          main: 'index.mjs',
          engines: { pluginApi: '^1.0.0' },
          activationEvents: [],
          permissions: perms
        })
      )
      const prev = await mod.service.inspectSource({ kind: 'dev-dir', dirPath: dir })
      if (!isOk(prev)) throw new Error('inspect failed')
      await mod.service.installConfirm({
        previewId: prev.value.previewId,
        enableNow: true,
        grantedPermissions: perms
      })
    }

    await installPlugin('reader-ok', ['fs:project-read'])
    await installPlugin('reader-denied', [])
    const callRoute = createRouteCaller(mod.routes, noopLogger)

    // 未授权拦截
    const deniedList = await callRoute('plugins:project-list', { pluginId: 'reader-denied' })
    expect(!isOk(deniedList) && deniedList.code).toBe('plugin_permission_denied')

    // 授权后 IPC 列表、快照与 10 类资产扫描
    const listRes = await callRoute('plugins:project-list', { pluginId: 'reader-ok' })
    expect(isOk(listRes) && listRes.value).toHaveLength(1)

    const assetsRes = await callRoute('plugins:project-assets', {
      pluginId: 'reader-ok',
      projectId: 'proj-1',
      filter: { limit: 2000 }
    })
    expect(isOk(assetsRes)).toBe(true)
    if (!isOk(assetsRes)) return
    const cats = new Set(assetsRes.value.map((a) => a.category))
    expect(cats).toEqual(
      new Set([
        'packs',
        'entities',
        'items',
        'blocks',
        'scripts',
        'textures',
        'models',
        'animations',
        'ui',
        'other'
      ])
    )
    expect(
      assetsRes.value.some((a) =>
        /^(db|\.git|\.mcwb|\.mcs|node_modules|escaped-link)\//.test(a.relativePath)
      )
    ).toBe(false)

    // 媒体解析与去重、安全路径拦截、panel-close 吊销
    const media1 = await callRoute('plugins:project-asset-media', {
      pluginId: 'reader-ok',
      projectId: 'proj-1',
      relativePath: 'resource_packs/rp/textures/items/blade.png',
      viewId: 'browser'
    })
    const media2 = await callRoute('plugins:project-asset-media', {
      pluginId: 'reader-ok',
      projectId: 'proj-1',
      relativePath: 'resource_packs/rp/textures/items/blade.png',
      viewId: 'browser'
    })
    expect(isOk(media1) && media1.value).toMatch(/^nw-media:\/\/artifact\//)
    expect(isOk(media2) && media2.value).toBe(isOk(media1) ? media1.value : null)

    const nonMedia = await callRoute('plugins:project-asset-media', {
      pluginId: 'reader-ok',
      projectId: 'proj-1',
      relativePath: 'resource_packs/rp/ui/hud.json'
    })
    expect(isOk(nonMedia) && nonMedia.value).toBeNull()

    for (const badPath of [
      '',
      '.git/HEAD',
      '.mcwb/workbench.json',
      '../outside.png',
      'a/%2e%2e/b'
    ]) {
      const bad = await callRoute('plugins:project-asset-media', {
        pluginId: 'reader-ok',
        projectId: 'proj-1',
        relativePath: badPath
      })
      expect(!isOk(bad) && bad.code, badPath).toBe('plugin_unsafe_path')
    }

    const unknownProj = await callRoute('plugins:project-assets', {
      pluginId: 'reader-ok',
      projectId: 'no-such-proj'
    })
    expect(!isOk(unknownProj) && unknownProj.code).toBe('unknown_project')

    // Worker RPC 桥接测试
    const rpcAssets = await host.getCallbacks().onHostCall({
      pluginId: 'reader-ok',
      capability: 'projects',
      method: 'listAssets',
      payload: { projectId: 'proj-1', filter: { categories: ['textures'], query: 'blade' } }
    })
    expect((rpcAssets as Array<{ name: string }>).map((x) => x.name)).toEqual(['blade.png'])

    const rpcList = await host.getCallbacks().onHostCall({
      pluginId: 'reader-ok',
      capability: 'projects',
      method: 'list',
      payload: null
    })
    expect(rpcList as unknown[]).toHaveLength(1)

    // 关闭面板即时吊销该 viewId 令牌
    const closeRes = await callRoute('plugins:panel-close', {
      pluginId: 'reader-ok',
      viewId: 'browser'
    })
    expect(isOk(closeRes)).toBe(true)
    expect(revokeSpy).toHaveBeenCalledWith({ pluginId: 'reader-ok', viewId: 'browser' })
    const afterClose = await protos.handleMediaRequest(
      new Request(isOk(media1) ? media1.value! : '')
    )
    expect(afterClose.status).toBe(404)
  })

  it('nw-media:// 注册超限按 LRU 淘汰最旧条目（单插件上限）', async () => {
    const mediaDir = join(tempRoot, 'lru-media')
    await mkdir(mediaDir, { recursive: true })
    const protos = createPluginProtocols({ maxPluginArtifacts: 8, maxGlobalArtifacts: 32 })
    const urls: string[] = []
    for (let i = 0; i < 10; i += 1) {
      const file = join(mediaDir, `f-${i}.png`)
      await writeFile(file, PNG_HEADER)
      urls.push(
        await protos.registerMediaArtifact({
          pluginId: 'lru-plugin',
          viewId: 'v1',
          filePath: file,
          mimeType: 'image/png',
          allowedRoots: [mediaDir]
        })
      )
    }
    const firstEvicted = await protos.handleMediaRequest(new Request(urls[0]!))
    expect(firstEvicted.status).toBe(404)
    const secondEvicted = await protos.handleMediaRequest(new Request(urls[1]!))
    expect(secondEvicted.status).toBe(404)
    const kept = await protos.handleMediaRequest(new Request(urls[9]!))
    expect(kept.status).toBe(200)
  })
})
