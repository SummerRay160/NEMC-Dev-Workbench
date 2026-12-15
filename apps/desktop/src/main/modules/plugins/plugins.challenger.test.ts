/** 插件存储并发竞态、熔断隔离、同版本回滚与凭据隔离回归探针。 */
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginManifest } from '@workbench/plugin-contract'
import { crc32, isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Logger } from '../../infra/logger'
import { createPluginsModule } from './index'
import type { PluginWorkerHostCallbacks, PluginWorkerHostPort, PluginsDeps } from './plugins.ports'
import { commitSharedToolArchive } from './storage'

function makeZip(entries: Readonly<Record<string, string | Uint8Array>>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content)
    const crc = crc32(data)
    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    nameBuf.copy(local, 30)
    localParts.push(local, data)
    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800, 8)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centralParts.push(central)
    offset += local.length + data.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(entries).length, 8)
  eocd.writeUInt16LE(Object.keys(entries).length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

const noopLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} }

function createControllableWorkerHost(failVersions = new Set<string>()) {
  const running = new Map<string, { version: string; emitter: EventEmitter }>()
  let callbacks: PluginWorkerHostCallbacks | null = null
  const crashTimes = new Map<string, number[]>()

  const factory = (cb: PluginWorkerHostCallbacks): PluginWorkerHostPort => {
    callbacks = cb
    return {
      async startWorker(opts) {
        const emitter = new EventEmitter()
        running.set(opts.pluginId, { version: opts.version, emitter })
        return { pid: 4444 }
      },
      async stopWorker(pluginId) {
        running.delete(pluginId)
      },
      async callPlugin<T = unknown>(
        pluginId: string,
        call: { readonly capability: string; readonly method: string }
      ): Promise<T> {
        const cur = running.get(pluginId)
        if (call.method === 'activate' && cur && failVersions.has(cur.version)) {
          throw new Error('激活崩溃')
        }
        return undefined as T
      },
      notifyPlugin: () => undefined,
      touchActivity: () => undefined,
      isRunning: (id) => running.has(id),
      workerPid: (id) => (running.has(id) ? 4444 : null),
      activePluginIds: () => [...running.keys()],
      activeCount: () => running.size,
      resetFault: (id) => void crashTimes.delete(id),
      killAll: async () => void running.clear(),
      dispose: () => void running.clear()
    }
  }
  return {
    factory,
    getCallbacks: () => callbacks,
    simulateCrash(pluginId: string, now: number) {
      running.delete(pluginId)
      const list = [...(crashTimes.get(pluginId) ?? []).filter((t) => t >= now - 60_000), now]
      crashTimes.set(pluginId, list)
      if (list.length >= 3) {
        callbacks?.onFaulted?.({ pluginId, reason: '60s 熔断', crashCount: list.length })
      } else {
        callbacks?.onUnexpectedExit?.(pluginId, 1)
      }
    }
  }
}

describe('plugins 并发共享池、熔断锁定、同版本保护与凭据隔离探针', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-plugins-chal-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('commitSharedToolArchive 并发竞态仅落盘一次、拒绝未校验预置目录并在失败时清空 tmp', async () => {
    const baseRoot = join(root, 'plugins')
    const tmpRoot = join(baseRoot, 'tmp')
    const zipBuf = makeZip({ 'bin/ffmpeg.exe': 'ok' })
    const zipPath = join(root, 'ffmpeg.zip')
    await writeFile(zipPath, zipBuf)
    const sha = createHash('sha256').update(zipBuf).digest('hex')

    const race = await Promise.all(
      Array.from({ length: 5 }, () =>
        commitSharedToolArchive({
          baseRoot,
          tmpRoot,
          toolId: 'ffmpeg',
          version: '7.1.0',
          expectedSha256: sha,
          archivePath: zipPath,
          reuseIfVerified: false
        })
      )
    )
    expect(race.filter((r) => isOk(r))).toHaveLength(1)
    expect(race.filter((r) => !isOk(r) && r.code === 'shared_tool_exists')).toHaveLength(4)

    // 预置未带 .nw-shared.json 的恶意目录时，即使 reuseIfVerified=true 也必须拒绝复用或覆写
    const poisoned = join(baseRoot, 'shared', 'eviltool', `1.0.0-${'a'.repeat(64)}`)
    await mkdir(poisoned, { recursive: true })
    await writeFile(join(poisoned, 'bin.exe'), 'poisoned')
    const poisonedRes = await commitSharedToolArchive({
      baseRoot,
      tmpRoot,
      toolId: 'eviltool',
      version: '1.0.0',
      expectedSha256: 'a'.repeat(64),
      archivePath: zipPath,
      reuseIfVerified: true
    })
    expect(!isOk(poisonedRes) && poisonedRes.code).toBe('shared_tool_exists')

    const badSha = await commitSharedToolArchive({
      baseRoot,
      tmpRoot,
      toolId: 'ffmpeg',
      version: '7.2.0',
      expectedSha256: 'f'.repeat(64),
      archivePath: zipPath
    })
    expect(!isOk(badSha) && badSha.code).toBe('digest_mismatch')
    expect(await readdir(tmpRoot).catch(() => [])).toEqual([])
  })

  it('3 次崩溃熔断锁定 nw-plugin:// 与 runCommand/openView，且 DTO 不含网易 Cookie 或 secrets.json', async () => {
    const worker = createControllableWorkerHost()
    let currentRoots: Record<string, string> = {}
    const deps: PluginsDeps = {
      createWorkerHost: worker.factory,
      net: {
        fetchText: async () => ({
          status: 404,
          notModified: false,
          text: '',
          etag: null,
          finalUrl: ''
        }),
        downloadFile: async () => ({ size: 0, sha256: '', finalUrl: '' })
      },
      sidecar: {
        spawn: async () => ({ handleId: 'h', pid: 1 }),
        kill: async () => undefined,
        killForPlugin: async () => undefined,
        killAll: async () => undefined,
        activeCount: () => 0,
        activeHandles: () => []
      },
      protocols: {
        setPluginRoots: (r) =>
          void (currentRoots =
            r instanceof Map ? Object.fromEntries(r) : { ...(r as Record<string, string>) }),
        setIconRoots: () => undefined,
        setPreviewIconRoot: () => undefined,
        setIconCacheDir: () => undefined,
        registerMediaArtifact: async () => 'nw-media://artifact/tok',
        revokeMediaArtifacts: () => undefined
      },
      testing: {
        listInstances: async () => [],
        callMcdkTool: async () => null,
        executeMcdkCode: async () => null,
        isDllInUse: async () => false
      },
      projects: {
        getSnapshot: async (id) => ({
          id,
          name: 'SafeProj',
          kind: 'addon',
          dir: join(root, 'proj'),
          behaviorPackDirs: [],
          resourcePackDirs: [],
          worldDir: null
        })
      },
      dialogs: { chooseArchive: async () => ok(''), chooseDevDir: async () => ok('') },
      openToolWindow: async () => 'win-1',
      publish: () => undefined,
      storageRoot: async () => ok(join(root, 'storage')),
      userDataDir: join(root, 'user-data'),
      logger: noopLogger,
      appVersion: '1.0.0'
    }

    const mod = createPluginsModule(deps)
    const manifest: PluginManifest = {
      schemaVersion: 1,
      id: 'breaker-demo',
      name: 'Breaker Demo',
      version: '1.0.0',
      tier: 'worker',
      main: 'index.mjs',
      engines: { pluginApi: '^1.0.0' },
      activationEvents: ['onCommand:boom'],
      permissions: ['ui:webview', 'fs:project-read'],
      contributes: {
        commands: [{ id: 'boom', title: 'Boom' }],
        views: [
          { id: 'v1', title: 'V1', slot: 'plugins-hub', renderer: 'iframe', entry: 'ui/index.html' }
        ]
      }
    }
    const zip = join(root, 'breaker.nwplugin')
    await writeFile(
      zip,
      makeZip({
        'plugin.json': JSON.stringify(manifest),
        'index.mjs': 'export async function activate() {}',
        'ui/index.html': '<h1>ok</h1>'
      })
    )
    const prev = await mod.service.inspectSource({ kind: 'archive', filePath: zip })
    if (!isOk(prev)) throw new Error('inspect failed')
    await mod.service.installConfirm({
      previewId: prev.value.previewId,
      enableNow: true,
      grantedPermissions: ['ui:webview', 'fs:project-read']
    })
    expect(currentRoots['breaker-demo']).toBeDefined()

    for (let i = 1; i <= 3; i += 1) {
      await mod.service.runCommand({ pluginId: 'breaker-demo', commandId: 'boom' })
      worker.simulateCrash('breaker-demo', 1000 * i)
      await new Promise((r) => setTimeout(r, 10))
    }

    const detail = await mod.service.get('breaker-demo')
    expect(isOk(detail) && detail.value.state).toBe('faulted')
    expect(currentRoots['breaker-demo']).toBeUndefined()
    const cmdBlocked = await mod.service.runCommand({ pluginId: 'breaker-demo', commandId: 'boom' })
    expect(!isOk(cmdBlocked) && cmdBlocked.code).toBe('plugin_faulted')
    const viewBlocked = await mod.service.openView({
      pluginId: 'breaker-demo',
      viewId: 'v1',
      mode: 'window'
    })
    expect(!isOk(viewBlocked) && viewBlocked.code).toBe('plugin_faulted')

    // 校验 list / get / getSnapshot 不含 Cookie 或 secrets 键
    const listSnap = await mod.service.list()
    const dumped = JSON.stringify(listSnap) + JSON.stringify(detail)
    expect(dumped).not.toMatch(/cookies?|secrets\.json|gho_|NEMC_MCP_TOKEN/i)
    const projSnap = await worker.getCallbacks()?.onHostCall({
      pluginId: 'breaker-demo',
      capability: 'projects',
      method: 'getSnapshot',
      payload: { projectId: 'p1' }
    })
    expect(Object.keys(projSnap as Record<string, unknown>).sort()).toEqual([
      'behaviorPackDirs',
      'dir',
      'id',
      'kind',
      'name',
      'resourcePackDirs',
      'worldDir'
    ])
  })

  it('同版本覆盖安装若激活失败不应毁坏已安装版本目录', async () => {
    const failVersions = new Set<string>()
    const worker = createControllableWorkerHost(failVersions)
    const mod = createPluginsModule({
      createWorkerHost: worker.factory,
      net: {
        fetchText: async () => ({
          status: 404,
          notModified: false,
          text: '',
          etag: null,
          finalUrl: ''
        }),
        downloadFile: async () => ({ size: 0, sha256: '', finalUrl: '' })
      },
      sidecar: {
        spawn: async () => ({ handleId: 'h', pid: 1 }),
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
        registerMediaArtifact: async () => 'nw-media://artifact/tok',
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
      storageRoot: async () => ok(join(root, 'storage')),
      userDataDir: join(root, 'user-data'),
      logger: noopLogger,
      appVersion: '1.0.0'
    })

    const m: PluginManifest = {
      schemaVersion: 1,
      id: 'same-ver',
      name: 'SameVer',
      version: '1.0.0',
      tier: 'worker',
      main: 'index.mjs',
      engines: { pluginApi: '^1.0.0' },
      activationEvents: ['onStartup'],
      permissions: []
    }
    const zipGood = join(root, 'good.nwplugin')
    await writeFile(
      zipGood,
      makeZip({ 'plugin.json': JSON.stringify(m), 'index.mjs': 'export const ok = 1' })
    )
    const p1 = await mod.service.inspectSource({ kind: 'archive', filePath: zipGood })
    if (!isOk(p1)) throw new Error('inspect failed')
    await mod.service.installConfirm({
      previewId: p1.value.previewId,
      enableNow: true,
      grantedPermissions: []
    })

    // 重新安装同版本但包含坏入口文件
    const zipBad = join(root, 'bad.nwplugin')
    await writeFile(zipBad, makeZip({ 'plugin.json': JSON.stringify(m), 'index.mjs': 'BROKEN' }))
    const p2 = await mod.service.inspectSource({ kind: 'archive', filePath: zipBad })
    if (!isOk(p2)) throw new Error('inspect failed')
    failVersions.add('1.0.0')
    await mod.service.installConfirm({
      previewId: p2.value.previewId,
      enableNow: true,
      grantedPermissions: []
    })

    const detail = await mod.service.get('same-ver')
    expect(isOk(detail) && detail.value.previousVersion).toBeNull()
    const preserved = await readFile(
      join(root, 'storage', 'plugins', 'packages', 'same-ver', 'versions', '1.0.0', 'index.mjs'),
      'utf8'
    )
    expect(preserved).toBe('export const ok = 1')
  })
})
