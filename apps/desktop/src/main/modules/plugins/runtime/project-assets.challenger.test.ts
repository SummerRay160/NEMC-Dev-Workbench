/** 项目资产扫描越界、隐藏目录拦截、分页极值与 fs:project-read 权限边界回归探针。 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginManifest, ProjectSnapshot } from '@workbench/plugin-contract'
import { crc32, isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Logger } from '../../../infra/logger'
import { createPluginsModule } from '../index'
import { pluginsRoutes } from '../plugins.ipc'
import type { PluginWorkerHostPort, PluginsDeps } from '../plugins.ports'
import { listProjectAssetsForPlugin, resolveProjectAssetMediaForPlugin } from './project-assets'
import { createHostRpcHandler } from './rpc-bridge'

const noopLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} }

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

function makeWorkerHost(): PluginWorkerHostPort {
  const running = new Set<string>()
  return {
    startWorker: async (opts) => {
      running.add(opts.pluginId)
      return { pid: 5001 }
    },
    stopWorker: async (id) => void running.delete(id),
    callPlugin: async () => undefined as never,
    notifyPlugin: () => undefined,
    touchActivity: () => undefined,
    isRunning: (id) => running.has(id),
    workerPid: (id) => (running.has(id) ? 5001 : null),
    activePluginIds: () => [...running],
    activeCount: () => running.size,
    resetFault: () => undefined,
    killAll: async () => void running.clear(),
    dispose: () => void running.clear()
  }
}

function makeSnapshot(projectDir: string, bpDir: string, rpDir: string): ProjectSnapshot {
  return {
    id: 'p1',
    name: 'Proj',
    kind: 'addon',
    dir: projectDir,
    behaviorPackDirs: [bpDir],
    resourcePackDirs: [rpDir],
    worldDir: null
  }
}

describe('project-assets 路径安全、分页极值与插件权限边界探针', () => {
  let root = ''
  let projectDir = ''
  let siblingSecretDir = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-proj-assets-'))
    projectDir = join(root, 'proj')
    siblingSecretDir = join(root, 'proj-secret')
    await mkdir(join(projectDir, 'resource_packs', 'rp', 'textures', 'blocks'), { recursive: true })
    await mkdir(join(projectDir, 'resource_packs', 'rp', 'textures', '.hidden'), {
      recursive: true
    })
    await mkdir(join(projectDir, 'behavior_packs', 'bp', '.git'), { recursive: true })
    await mkdir(join(projectDir, 'resource_packs', 'rp', '.mcwb'), { recursive: true })
    await mkdir(siblingSecretDir, { recursive: true })

    await writeFile(
      join(projectDir, 'resource_packs', 'rp', 'textures', 'blocks', 'stone.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    )
    await writeFile(
      join(projectDir, 'resource_packs', 'rp', 'textures', 'blocks', 'cape.tga'),
      Buffer.from([0, 0, 2, 0, 0, 0, 0, 0])
    )
    await writeFile(
      join(projectDir, 'resource_packs', 'rp', 'textures', '.hidden', 'secret.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47])
    )
    await writeFile(
      join(projectDir, 'resource_packs', 'rp', 'textures', '.DS_Store.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47])
    )
    await writeFile(join(projectDir, 'behavior_packs', 'bp', '.git', 'HEAD.png'), 'ref: main')
    await writeFile(join(projectDir, 'resource_packs', 'rp', '.mcwb', 'state.png'), 'internal')
    await writeFile(join(siblingSecretDir, 'secret.png'), 'SECRET_BYTES')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('拦截兄弟前缀目录、嵌套隐藏目录、联接逃逸、%2e%2e 编码与反斜杠路径', async () => {
    const bpDir = join(projectDir, 'behavior_packs', 'bp')
    const rpDir = join(projectDir, 'resource_packs', 'rp')
    let linked = true
    try {
      await symlink(siblingSecretDir, join(rpDir, 'textures', 'escaped'), 'junction')
    } catch {
      linked = false
    }

    const projects: PluginsDeps['projects'] = {
      getSnapshot: async () => makeSnapshot(projectDir, bpDir, rpDir)
    }

    const listRes = await listProjectAssetsForPlugin(projects, 'p1')
    expect(isOk(listRes)).toBe(true)
    if (!isOk(listRes)) return
    const rels = listRes.value.map((e) => e.relativePath)
    expect(rels).toContain('resource_packs/rp/textures/blocks/stone.png')
    expect(rels).toContain('resource_packs/rp/textures/blocks/cape.tga')
    expect(rels.some((r) => r.includes('.git'))).toBe(false)
    expect(rels.some((r) => r.includes('.mcwb'))).toBe(false)
    expect(rels.some((r) => r.includes('.hidden'))).toBe(false)
    expect(rels.some((r) => r.includes('.DS_Store'))).toBe(false)
    expect(rels.some((r) => r.includes('escaped'))).toBe(false)

    const registered: Array<{
      filePath: string
      mimeType: string
      allowedRoots?: readonly string[]
    }> = []
    const protocols: PluginsDeps['protocols'] = {
      setPluginRoots: () => undefined,
      setIconRoots: () => undefined,
      setPreviewIconRoot: () => undefined,
      setIconCacheDir: () => undefined,
      registerMediaArtifact: async (input) => {
        registered.push(input)
        return `nw-media://tok/${registered.length}`
      },
      revokeMediaArtifacts: () => undefined
    }

    const blockedPaths = [
      '../proj-secret/secret.png',
      'resource_packs/rp/textures/%2e%2e/secret.png',
      'resource_packs/rp/textures/%2E%2E/secret.png',
      'resource_packs\\rp\\textures\\blocks\\stone.png',
      'resource_packs/rp/textures/.hidden/secret.png',
      'behavior_packs/bp/.git/HEAD.png',
      'resource_packs/rp/.mcwb/state.png',
      'resource_packs/rp/textures/.DS_Store.png',
      ...(linked ? ['resource_packs/rp/textures/escaped/secret.png'] : [])
    ]
    for (const rel of blockedPaths) {
      const r = await resolveProjectAssetMediaForPlugin({
        projects,
        protocols,
        pluginId: 'p-a',
        projectId: 'p1',
        relativePath: rel
      })
      expect(r.kind, `Expected unsafe reject for ${rel}`).toBe('invalid')
    }

    const tgaRes = await resolveProjectAssetMediaForPlugin({
      projects,
      protocols,
      pluginId: 'p-a',
      projectId: 'p1',
      relativePath: 'resource_packs/rp/textures/blocks/cape.tga',
      viewId: 'main'
    })
    expect(isOk(tgaRes) && tgaRes.value).toBe('nw-media://tok/1')
    expect(registered[0]?.mimeType).toBe('image/x-tga')
    expect(registered[0]?.allowedRoots?.length).toBe(1)
  })

  it('校验 limit / offset 极值裁剪与 IPC finite 限制', async () => {
    const entries = Array.from({ length: 1050 }, (_, idx) => ({
      relativePath: `textures/t_${String(idx).padStart(4, '0')}.png`,
      dir: 'textures',
      name: `t_${idx}.png`,
      category: 'textures' as const,
      packKind: 'resource' as const,
      packName: 'rp',
      ext: '.png',
      sizeBytes: 12
    }))
    const projects: PluginsDeps['projects'] = {
      getSnapshot: async () => null,
      listProjectAssets: async () => entries
    }

    const rZero = await listProjectAssetsForPlugin(projects, 'p1', { limit: 0, offset: -5 })
    expect(isOk(rZero) && rZero.value.length).toBe(1)
    expect(isOk(rZero) && rZero.value[0]?.relativePath).toBe('textures/t_0000.png')

    const rNeg = await listProjectAssetsForPlugin(projects, 'p1', { limit: -1, offset: 0 })
    expect(isOk(rNeg) && rNeg.value.length).toBe(1)

    const rHuge = await listProjectAssetsForPlugin(projects, 'p1', { limit: 10000, offset: 0 })
    expect(isOk(rHuge) && rHuge.value.length).toBe(1000)

    const rNan = await listProjectAssetsForPlugin(projects, 'p1', {
      limit: Number.NaN,
      offset: Number.NaN
    })
    expect(isOk(rNan) && rNan.value.length).toBe(200)

    const routes = pluginsRoutes({} as never)
    const assetsRoute = routes.find((r) => r.channel === 'plugins:project-assets')
    expect(assetsRoute).toBeDefined()
    expect(
      assetsRoute?.schema.safeParse({
        pluginId: 'p-a',
        projectId: 'p1',
        filter: { limit: Number.NaN }
      }).success
    ).toBe(false)
    expect(
      assetsRoute?.schema.safeParse({
        pluginId: 'p-a',
        projectId: 'p1',
        filter: { categories: ['not-a-category'] }
      }).success
    ).toBe(false)
  })

  it('校验 fs:project-read 缺失、插件停用拦截与 panelClose 精确撤销媒体令牌', async () => {
    const archiveDir = join(root, 'archives')
    await mkdir(archiveDir, { recursive: true })

    const makeArchive = async (
      id: string,
      perms: PluginManifest['permissions']
    ): Promise<string> => {
      const manifest: PluginManifest = {
        schemaVersion: 1,
        id,
        name: id,
        version: '1.0.0',
        tier: 'worker',
        main: 'index.mjs',
        engines: { pluginApi: '^1.0.0' },
        activationEvents: ['onView:v1'],
        permissions: perms,
        contributes: {
          views: [
            {
              id: 'v1',
              title: 'V1',
              slot: 'sidebar-page',
              renderer: 'iframe',
              entry: 'ui/index.html'
            }
          ]
        }
      }
      const zip = makeZip({
        'plugin.json': JSON.stringify(manifest),
        'index.mjs': 'export async function activate() {}',
        'ui/index.html': '<h1>ok</h1>'
      })
      const p = join(archiveDir, `${id}.nwplugin`)
      await writeFile(p, zip)
      return p
    }

    const noPermZip = await makeArchive('no-perm', ['ui:webview'])
    const withPermZip = await makeArchive('with-perm', ['fs:project-read', 'ui:webview'])
    const revokeSpy = vi.fn()
    const mod = createPluginsModule({
      userDataDir: join(root, 'user-data'),
      storageRoot: async () => ok(join(root, 'storage')),
      appVersion: '1.0.0',
      logger: noopLogger,
      createWorkerHost: () => makeWorkerHost(),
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
        registerMediaArtifact: async () => 'nw-media://tok/1',
        revokeMediaArtifacts: revokeSpy
      },
      testing: {
        listInstances: async () => [],
        callMcdkTool: async () => null,
        executeMcdkCode: async () => null,
        isDllInUse: async () => false
      },
      dialogs: { chooseArchive: async () => ok(''), chooseDevDir: async () => ok('') },
      openToolWindow: async () => 'win-1',
      publish: () => undefined,
      projects: {
        listSnapshots: async () => [
          makeSnapshot(
            projectDir,
            join(projectDir, 'behavior_packs', 'bp'),
            join(projectDir, 'resource_packs', 'rp')
          )
        ],
        getSnapshot: async () =>
          makeSnapshot(
            projectDir,
            join(projectDir, 'behavior_packs', 'bp'),
            join(projectDir, 'resource_packs', 'rp')
          )
      }
    })

    const prevNo = await mod.service.inspectSource({ kind: 'archive', filePath: noPermZip })
    if (!isOk(prevNo)) throw new Error(`inspect no-perm failed: ${prevNo.message}`)
    await mod.service.installConfirm({
      previewId: prevNo.value.previewId,
      enableNow: true,
      grantedPermissions: ['ui:webview']
    })

    const prevYes = await mod.service.inspectSource({ kind: 'archive', filePath: withPermZip })
    if (!isOk(prevYes)) throw new Error(`inspect with-perm failed: ${prevYes.message}`)
    await mod.service.installConfirm({
      previewId: prevYes.value.previewId,
      enableNow: true,
      grantedPermissions: ['ui:webview', 'fs:project-read']
    })

    const deniedList = await mod.service.projectList('no-perm')
    expect(!isOk(deniedList) && deniedList.code).toBe('plugin_permission_denied')
    const deniedSnap = await mod.service.projectSnapshot({ pluginId: 'no-perm', projectId: 'p1' })
    expect(!isOk(deniedSnap) && deniedSnap.code).toBe('plugin_permission_denied')
    const deniedAssets = await mod.service.projectAssets({ pluginId: 'no-perm', projectId: 'p1' })
    expect(!isOk(deniedAssets) && deniedAssets.code).toBe('plugin_permission_denied')
    const deniedMedia = await mod.service.projectAssetMedia({
      pluginId: 'no-perm',
      projectId: 'p1',
      relativePath: 'resource_packs/rp/textures/blocks/stone.png'
    })
    expect(!isOk(deniedMedia) && deniedMedia.code).toBe('plugin_permission_denied')

    // 授权插件在启用时可读，停用后立即拒绝
    const allowedList = await mod.service.projectList('with-perm')
    expect(isOk(allowedList) && allowedList.value).toHaveLength(1)
    const allowedMedia = await mod.service.projectAssetMedia({
      pluginId: 'with-perm',
      projectId: 'p1',
      relativePath: 'resource_packs/rp/textures/blocks/stone.png',
      viewId: 'v1'
    })
    expect(isOk(allowedMedia) && allowedMedia.value).toBe('nw-media://tok/1')

    await mod.service.panelClose({ pluginId: 'with-perm', viewId: 'v1' })
    expect(revokeSpy).toHaveBeenCalledWith({ pluginId: 'with-perm', viewId: 'v1' })

    await mod.service.setEnabled('with-perm', false)
    const afterDisableList = await mod.service.projectList('with-perm')
    expect(!isOk(afterDisableList) && afterDisableList.code).toBe('plugin_disabled')
    const afterDisableAssets = await mod.service.projectAssets({
      pluginId: 'with-perm',
      projectId: 'p1'
    })
    expect(!isOk(afterDisableAssets) && afterDisableAssets.code).toBe('plugin_disabled')
    const afterDisableMedia = await mod.service.projectAssetMedia({
      pluginId: 'with-perm',
      projectId: 'p1',
      relativePath: 'resource_packs/rp/textures/blocks/stone.png'
    })
    expect(!isOk(afterDisableMedia) && afterDisableMedia.code).toBe('plugin_disabled')
  })

  it('Worker RPC 桥校验 projects.* 的 fs:project-read 权限并强制绑定宿主 pluginId', async () => {
    const registerSpy = vi.fn(async () => 'nw-media://rpc/1')
    const handler = createHostRpcHandler({
      deps: {
        createWorkerHost: () => makeWorkerHost(),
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
          registerMediaArtifact: registerSpy,
          revokeMediaArtifacts: () => undefined
        },
        testing: {
          listInstances: async () => [],
          callMcdkTool: async () => null,
          executeMcdkCode: async () => null,
          isDllInUse: async () => false
        },
        dialogs: { chooseArchive: async () => ok(''), chooseDevDir: async () => ok('') },
        openToolWindow: async () => 'win-1',
        publish: () => undefined,
        projects: {
          listSnapshots: async () => [
            makeSnapshot(
              projectDir,
              join(projectDir, 'behavior_packs', 'bp'),
              join(projectDir, 'resource_packs', 'rp')
            )
          ],
          getSnapshot: async () =>
            makeSnapshot(
              projectDir,
              join(projectDir, 'behavior_packs', 'bp'),
              join(projectDir, 'resource_packs', 'rp')
            )
        },
        storageRoot: async () => ok(root),
        userDataDir: root,
        logger: noopLogger,
        appVersion: '1.0.0'
      },
      tasks: {} as never,
      panels: {} as never,
      kvStore: {} as never,
      getBaseRoot: () => root,
      getPlugin: async (pluginId) => ({
        record: {
          id: pluginId,
          name: pluginId,
          activeVersion: '1.0.0',
          previousVersion: null,
          state: 'active',
          enabled: true,
          grantedPermissions: pluginId === 'with-perm' ? ['fs:project-read'] : [],
          sourceKind: 'archive',
          sourceRef: 'a.nwplugin',
          devLinkPath: null,
          trustLevel: 'community',
          signatureVerified: false,
          sha256: null,
          faultReason: null,
          crashTimestamps: [],
          installedAt: 1,
          updatedAt: 1
        },
        manifest: {
          schemaVersion: 1,
          id: pluginId,
          name: pluginId,
          version: '1.0.0',
          tier: 'worker',
          main: 'index.mjs',
          engines: { pluginApi: '^1.0.0' },
          activationEvents: ['onStartup'],
          permissions: pluginId === 'with-perm' ? ['fs:project-read'] : []
        },
        rootDir: root
      }),
      notifySidecarOutput: () => undefined
    })

    await expect(
      handler({ pluginId: 'no-perm', capability: 'projects', method: 'list', payload: {} })
    ).rejects.toThrow('fs:project-read')

    await expect(
      handler({
        pluginId: 'with-perm',
        capability: 'projects',
        method: 'resolveAssetMedia',
        payload: {
          pluginId: 'victim-plugin',
          projectId: 'p1',
          relativePath: '../proj-secret/secret.png'
        }
      })
    ).rejects.toThrow()

    const url = await handler({
      pluginId: 'with-perm',
      capability: 'projects',
      method: 'resolveAssetMedia',
      payload: {
        pluginId: 'victim-plugin',
        projectId: 'p1',
        relativePath: 'resource_packs/rp/textures/blocks/stone.png',
        viewId: 'v1'
      }
    })
    expect(url).toBe('nw-media://rpc/1')
    expect(registerSpy).toHaveBeenCalledWith(
      expect.objectContaining({ pluginId: 'with-perm', viewId: 'v1' })
    )
  })
})
