import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLUGIN_STATES, type PluginManifest } from '@workbench/plugin-contract'
import { crc32, isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Logger } from '../../../infra/logger'
import { createPluginsModule } from '../index'
import type { PluginWorkerHostCallbacks, PluginWorkerHostPort, PluginsDeps } from '../plugins.ports'
import { canTransitionPluginState, transitionPluginState } from './index'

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

const noopLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
}

function createFakeWorkerHost(behavior?: {
  failActivateVersions?: ReadonlySet<string>
  onCall?: (pluginId: string, method: string, payload: unknown) => void
}) {
  const running = new Map<string, { version: string }>()
  let capturedCallbacks: PluginWorkerHostCallbacks | null = null
  const createWorkerHost = (callbacks: PluginWorkerHostCallbacks): PluginWorkerHostPort => {
    capturedCallbacks = callbacks
    return {
      async startWorker(opts) {
        running.set(opts.pluginId, { version: opts.version })
        return { pid: 1234 }
      },
      async stopWorker(pluginId) {
        running.delete(pluginId)
      },
      async callPlugin<T = unknown>(
        pluginId: string,
        call: { readonly capability: string; readonly method: string; readonly payload?: unknown }
      ): Promise<T> {
        behavior?.onCall?.(pluginId, call.method, call.payload)
        const active = running.get(pluginId)
        if (
          call.method === 'activate' &&
          active &&
          behavior?.failActivateVersions?.has(active.version)
        ) {
          throw new Error('激活崩溃')
        }
        return undefined as T
      },
      notifyPlugin: () => undefined,
      touchActivity: () => undefined,
      isRunning: (id) => running.has(id),
      workerPid: (id) => (running.has(id) ? 1234 : null),
      activePluginIds: () => [...running.keys()],
      activeCount: () => running.size,
      resetFault: () => undefined,
      killAll: async () => void running.clear(),
      dispose: () => void running.clear()
    }
  }
  return { createWorkerHost, getCallbacks: () => capturedCallbacks }
}

let tempRoot: string

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'nw-plugin-lifecycle-'))
})

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true })
})

function buildDeps(
  tempDir: string,
  over: Partial<PluginsDeps> = {}
): { deps: PluginsDeps; events: Array<[string, unknown]> } {
  const events: Array<[string, unknown]> = []
  const fake = createFakeWorkerHost()
  const deps: PluginsDeps = {
    createWorkerHost: fake.createWorkerHost,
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
      spawn: async () => ({ handleId: 'h1', pid: 999 }),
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
      registerMediaArtifact: async () => 'nw-media://artifact/t1',
      revokeMediaArtifacts: () => undefined
    },
    testing: {
      listInstances: async () => [],
      callMcdkTool: async () => null,
      executeMcdkCode: async () => null,
      isDllInUse: async () => false
    },
    projects: { getSnapshot: async () => null },
    dialogs: {
      chooseArchive: async () => ok(join(tempDir, 'p.nwplugin')),
      chooseDevDir: async () => ok(join(tempDir, 'dev'))
    },
    openToolWindow: async () => 'win-1',
    publish: (ch, payload) => void events.push([ch, payload]),
    storageRoot: async () => ok(join(tempDir, 'storage')),
    userDataDir: join(tempDir, 'user-data'),
    logger: noopLogger,
    appVersion: '1.0.0',
    ...over
  }
  return { deps, events }
}

async function writeArchive(
  path: string,
  manifest: PluginManifest,
  extra: Record<string, string | Uint8Array> = {}
) {
  const buf = makeZip({
    'plugin.json': JSON.stringify(manifest),
    'index.mjs': 'export async function activate() {}',
    ...extra
  })
  await writeFile(path, buf)
}

describe('12 态生命周期状态机', () => {
  it('校验精确 12 态与合法转移矩阵', () => {
    expect(PLUGIN_STATES).toHaveLength(12)
    expect(canTransitionPluginState('pending_consent', 'enabled_dormant')).toBe(true)
    expect(canTransitionPluginState('pending_consent', 'installed_disabled')).toBe(true)
    expect(canTransitionPluginState('invalid', 'active')).toBe(false)
    expect(isOk(transitionPluginState('faulted', 'enabled_dormant'))).toBe(true)
    expect(isOk(transitionPluginState('discovered', 'active'))).toBe(false)
  })

  it('installConfirm 支持单步启用并区分 enableNow 开关', async () => {
    const { deps } = buildDeps(tempRoot)
    const mod = createPluginsModule(deps)
    const zipA = join(tempRoot, 'a.nwplugin')
    const zipB = join(tempRoot, 'b.nwplugin')

    await writeArchive(zipA, {
      schemaVersion: 1,
      id: 'tier0-demo',
      name: 'Tier 0 Demo',
      version: '1.0.0',
      tier: 'declarative',
      engines: { pluginApi: '^1.0.0' },
      activationEvents: [],
      permissions: ['testing:packs']
    })
    await writeArchive(zipB, {
      schemaVersion: 1,
      id: 'disabled-demo',
      name: 'Disabled Demo',
      version: '1.0.0',
      tier: 'declarative',
      engines: { pluginApi: '^1.0.0' },
      activationEvents: [],
      permissions: []
    })

    const prevA = await mod.service.inspectSource({ kind: 'archive', filePath: zipA })
    expect(isOk(prevA)).toBe(true)
    if (!isOk(prevA)) return
    const installedA = await mod.service.installConfirm({
      previewId: prevA.value.previewId,
      enableNow: true,
      grantedPermissions: ['testing:packs']
    })
    expect(isOk(installedA) && installedA.value.state).toBe('enabled_dormant')
    expect(isOk(installedA) && installedA.value.enabled).toBe(true)

    const prevB = await mod.service.inspectSource({ kind: 'archive', filePath: zipB })
    expect(isOk(prevB)).toBe(true)
    if (!isOk(prevB)) return
    const installedB = await mod.service.installConfirm({
      previewId: prevB.value.previewId,
      enableNow: false,
      grantedPermissions: []
    })
    expect(isOk(installedB) && installedB.value.state).toBe('installed_disabled')
    expect(isOk(installedB) && installedB.value.enabled).toBe(false)
  })

  it('原子升级执行 onMigrate；新版本首次激活失败自动回滚并支持手动 rollback', async () => {
    const migrateCalls: unknown[] = []
    const worker = createFakeWorkerHost({
      failActivateVersions: new Set(['2.0.0']),
      onCall: (_id, method, payload) => {
        if (method === 'migrate') migrateCalls.push(payload)
      }
    })
    const { deps } = buildDeps(tempRoot, { createWorkerHost: worker.createWorkerHost })
    const mod = createPluginsModule(deps)

    const makeManifest = (version: string): PluginManifest => ({
      schemaVersion: 1,
      id: 'cinema-plugin',
      name: 'Cinema',
      version,
      tier: 'worker',
      main: 'index.mjs',
      engines: { pluginApi: '^1.0.0' },
      activationEvents: ['onStartup'],
      permissions: ['fs:data']
    })

    const zip1 = join(tempRoot, 'v1.nwplugin')
    const zip11 = join(tempRoot, 'v11.nwplugin')
    const zip2 = join(tempRoot, 'v2.nwplugin')
    await writeArchive(zip1, makeManifest('1.0.0'))
    await writeArchive(zip11, makeManifest('1.1.0'))
    await writeArchive(zip2, makeManifest('2.0.0'))

    const p1 = await mod.service.inspectSource({ kind: 'archive', filePath: zip1 })
    expect(isOk(p1)).toBe(true)
    if (!isOk(p1)) return
    const d1 = await mod.service.installConfirm({
      previewId: p1.value.previewId,
      enableNow: true,
      grantedPermissions: ['fs:data']
    })
    expect(isOk(d1) && d1.value.state).toBe('active')

    const p11 = await mod.service.inspectSource({ kind: 'archive', filePath: zip11 })
    expect(isOk(p11)).toBe(true)
    if (!isOk(p11)) return
    const d11 = await mod.service.installConfirm({
      previewId: p11.value.previewId,
      enableNow: true,
      grantedPermissions: ['fs:data']
    })
    expect(isOk(d11) && d11.value.version).toBe('1.1.0')
    expect(isOk(d11) && d11.value.previousVersion).toBe('1.0.0')
    expect(migrateCalls).toEqual([{ fromVersion: '1.0.0', toVersion: '1.1.0' }])

    // 升级到首次激活崩溃的 2.0.0：应自动回滚至 1.1.0
    const p2 = await mod.service.inspectSource({ kind: 'archive', filePath: zip2 })
    expect(isOk(p2)).toBe(true)
    if (!isOk(p2)) return
    const d2 = await mod.service.installConfirm({
      previewId: p2.value.previewId,
      enableNow: true,
      grantedPermissions: ['fs:data']
    })
    expect(isOk(d2) && d2.value.version).toBe('1.1.0')
    expect(isOk(d2) && d2.value.faultReason).toContain('自动回滚')

    // 若从 1.0.0 升级到 1.1.0 后再手动 rollback 验证（使用新插件验证手动回滚）
    const manualZip1 = join(tempRoot, 'm1.nwplugin')
    const manualZip2 = join(tempRoot, 'm2.nwplugin')
    await writeArchive(manualZip1, { ...makeManifest('1.0.0'), id: 'manual-rb' })
    await writeArchive(manualZip2, { ...makeManifest('1.2.0'), id: 'manual-rb' })
    const mp1 = await mod.service.inspectSource({ kind: 'archive', filePath: manualZip1 })
    if (!isOk(mp1)) throw new Error('unexpected')
    await mod.service.installConfirm({
      previewId: mp1.value.previewId,
      enableNow: true,
      grantedPermissions: ['fs:data']
    })
    const mp2 = await mod.service.inspectSource({ kind: 'archive', filePath: manualZip2 })
    if (!isOk(mp2)) throw new Error('unexpected')
    await mod.service.installConfirm({
      previewId: mp2.value.previewId,
      enableNow: true,
      grantedPermissions: ['fs:data']
    })
    const rolled = await mod.service.rollback('manual-rb')
    expect(isOk(rolled) && rolled.value.version).toBe('1.0.0')
    const versions = await readdir(
      join(tempRoot, 'storage', 'plugins', 'packages', 'manual-rb', 'versions')
    )
    expect(versions).toEqual(['1.0.0'])
  })

  it('卸载时检测运行中测试 DLL 占用并拦截，释放后可清理版本与数据目录', async () => {
    let dllBusy = true
    const isDllInUse = vi.fn(async () => dllBusy)
    const { deps } = buildDeps(tempRoot, {
      testing: {
        listInstances: async () => [],
        callMcdkTool: async () => null,
        executeMcdkCode: async () => null,
        isDllInUse
      }
    })
    const mod = createPluginsModule(deps)
    const devDir = join(tempRoot, 'dev-dll')
    await mkdir(join(devDir, 'bin'), { recursive: true })
    await writeFile(join(devDir, 'bin', 'cinema.dll'), 'dll')
    await writeFile(
      join(devDir, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'dll-plugin',
        name: 'DLL Plugin',
        version: '1.0.0',
        tier: 'declarative',
        engines: { pluginApi: '^1.0.0' },
        activationEvents: [],
        permissions: ['testing:mcdk-dll'],
        contributes: { mcdk: { id: 'cinema', dllPath: 'bin/cinema.dll' } }
      })
    )

    const prev = await mod.service.inspectSource({ kind: 'dev-dir', dirPath: devDir })
    if (!isOk(prev)) throw new Error('inspect failed')
    await mod.service.installConfirm({
      previewId: prev.value.previewId,
      enableNow: true,
      grantedPermissions: ['testing:mcdk-dll']
    })

    const blocked = await mod.service.uninstall('dll-plugin')
    expect(!isOk(blocked) && blocked.code).toBe('plugin_dll_in_use')

    dllBusy = false
    const removed = await mod.service.uninstall('dll-plugin', true)
    expect(isOk(removed)).toBe(true)
    const listed = await mod.service.list()
    expect(isOk(listed) && listed.value.plugins).toHaveLength(0)
  })

  it('预览图标使用 nw-plugin-icon://preview/ 并分离 pluginRoots 与 iconRoots（禁用插件仍可显示图标）', async () => {
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    let pluginRoots: Record<string, string> = {}
    let iconRoots: Record<string, string> = {}
    const previewRoots = new Map<string, string>()

    const { deps } = buildDeps(tempRoot, {
      protocols: {
        setPluginRoots: (r) =>
          void (pluginRoots =
            r instanceof Map ? Object.fromEntries(r) : { ...(r as Record<string, string>) }),
        setIconRoots: (r) =>
          void (iconRoots =
            r instanceof Map ? Object.fromEntries(r) : { ...(r as Record<string, string>) }),
        setPreviewIconRoot: (id, rootDir) => {
          if (rootDir) previewRoots.set(id, rootDir)
          else previewRoots.delete(id)
        },
        setIconCacheDir: () => undefined,
        registerMediaArtifact: async () => 'nw-media://artifact/t1',
        revokeMediaArtifacts: () => undefined
      }
    })
    const mod = createPluginsModule(deps)

    const zipPath = join(tempRoot, 'icon-demo.nwplugin')
    await writeArchive(
      zipPath,
      {
        schemaVersion: 1,
        id: 'icon-demo',
        name: 'Icon Demo',
        version: '1.0.0',
        tier: 'declarative',
        icon: { path: 'assets/icon.png' },
        engines: { pluginApi: '^1.0.0' },
        activationEvents: [],
        permissions: []
      },
      { 'assets/icon.png': pngBytes }
    )

    const prev = await mod.service.inspectSource({ kind: 'archive', filePath: zipPath })
    expect(isOk(prev)).toBe(true)
    if (!isOk(prev)) return
    expect(prev.value.icon).toEqual({
      kind: 'file',
      url: `nw-plugin-icon://preview/${prev.value.previewId}/assets/icon.png`
    })
    expect(previewRoots.has(prev.value.previewId)).toBe(true)

    const installed = await mod.service.installConfirm({
      previewId: prev.value.previewId,
      enableNow: false,
      grantedPermissions: []
    })
    expect(isOk(installed) && installed.value.state).toBe('installed_disabled')
    expect(previewRoots.has(prev.value.previewId)).toBe(false)
    expect(pluginRoots['icon-demo']).toBeUndefined()
    expect(iconRoots['icon-demo']).toBeDefined()
  })
})
