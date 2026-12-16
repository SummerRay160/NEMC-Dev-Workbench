import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginManifest } from '@workbench/plugin-contract'
import { crc32, fail, isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Logger } from '../../../infra/logger'
import { createRouteCaller } from '../../../ipc/router'
import { createPluginsModule } from '../index'
import type { PluginWorkerHostPort, PluginsDeps } from '../plugins.ports'
import { normalizePluginMcpToolName } from './mcp-adapter'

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

let tempRoot: string

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'nw-plugin-integrations-'))
})

afterEach(async () => {
  vi.useRealTimers()
  await rm(tempRoot, { recursive: true, force: true })
})

function buildDeps(
  over: Partial<PluginsDeps> = {},
  workerBehavior?: {
    onCall?: (pluginId: string, method: string, payload: unknown) => Promise<unknown> | unknown
  }
): PluginsDeps {
  const running = new Set<string>()
  return {
    createWorkerHost: (): PluginWorkerHostPort => ({
      async startWorker(opts) {
        running.add(opts.pluginId)
        return { pid: 888 }
      },
      async stopWorker(id) {
        running.delete(id)
      },
      async callPlugin<T = unknown>(
        pluginId: string,
        call: { readonly capability: string; readonly method: string; readonly payload?: unknown }
      ): Promise<T> {
        if (workerBehavior?.onCall) {
          return (await workerBehavior.onCall(pluginId, call.method, call.payload)) as T
        }
        return undefined as T
      },
      notifyPlugin: () => undefined,
      touchActivity: () => undefined,
      isRunning: (id) => running.has(id),
      workerPid: (id) => (running.has(id) ? 888 : null),
      activePluginIds: () => [...running],
      activeCount: () => running.size,
      resetFault: () => undefined,
      killAll: async () => void running.clear(),
      dispose: () => void running.clear()
    }),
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
      spawn: async () => ({ handleId: 'h', pid: 999 }),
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
    appVersion: '1.0.0',
    arch: 'x64',
    ...over
  }
}

describe('跨模块适配器与 IPC 路由集成', () => {
  it('TestingPluginsPort 汇总贡献、校验 DLL SHA256 与冲突检测，safeMode 跳过全部插件', async () => {
    const dllBytes = Buffer.from('native-dll-bytes')
    const dllSha = createHash('sha256').update(dllBytes).digest('hex')
    const manifest: PluginManifest = {
      schemaVersion: 1,
      id: 'cinema-cap',
      name: 'Cinema Cap',
      version: '1.0.0',
      tier: 'worker',
      main: 'index.mjs',
      engines: { pluginApi: '^1.0.0' },
      activationEvents: ['onBeforeTestLaunch'],
      permissions: [
        'testing:packs',
        'testing:mcdk-dll',
        'testing:window-style',
        'testing:options-txt',
        'mcp:tools',
        'editor:slots'
      ],
      contributes: {
        commands: [{ id: 'record', title: '开始录制' }],
        views: [
          { id: 'panel', title: '导演台', slot: 'editor-domain', renderer: 'declarative' },
          {
            id: 'dock',
            title: '关键帧',
            slot: 'editor-dock',
            renderer: 'iframe',
            entry: 'ui/dock.html'
          }
        ],
        packs: [
          {
            id: 'director-rp',
            kind: 'resource',
            path: 'packs/director_rp',
            worldStateImpact: 'mutating'
          }
        ],
        mcdk: {
          id: 'cinema-native',
          injectionMode: 'env',
          priority: 10,
          variants: [
            {
              arch: 'x64',
              dllPath: 'bin/cinema_x64.dll',
              sha256: dllSha,
              mcdkVersionRange: '>=1.6.0'
            }
          ],
          windowStyle: { alwaysOnTop: true, size: { width: 1280, height: 720 } },
          optionsTxt: { gfx_vsync: 0 }
        },
        mcpTools: [
          {
            name: 'start-shot',
            title: 'Start Shot',
            description: 'Start camera shot',
            risk: 'local',
            inputSchema: {
              type: 'object',
              properties: { name: { type: 'string' } },
              required: ['name']
            }
          }
        ],
        editor: {
          domains: [{ id: 'cinema', title: 'Cinema', viewId: 'panel' }],
          dockTabs: [
            {
              id: 'keyframes',
              title: 'Keyframes',
              viewId: 'dock',
              dockSlot: 'bottom',
              domains: ['*']
            }
          ]
        }
      }
    }

    const zipPath = join(tempRoot, 'cinema.nwplugin')
    await writeFile(
      zipPath,
      makeZip({
        'plugin.json': JSON.stringify(manifest),
        'index.mjs': 'export async function activate() {}',
        'packs/director_rp/manifest.json': '{}',
        'bin/cinema_x64.dll': dllBytes,
        'ui/dock.html': '<html></html>'
      })
    )

    const mod = createPluginsModule(
      buildDeps(
        {
          mcpPermissions: async () => ({ plugin_cinema_cap_start_shot: 'allow' })
        },
        {
          onCall: (_id, method, payload) => {
            if (method === 'mcpToolCall') return { captured: payload }
            return undefined
          }
        }
      )
    )
    const callRoute = createRouteCaller(mod.routes, noopLogger)
    const prev = await callRoute('plugins:inspect-source', { kind: 'archive', filePath: zipPath })
    if (!isOk(prev)) throw new Error('inspect failed')
    const installed = await callRoute('plugins:install-confirm', {
      previewId: prev.value.previewId,
      enableNow: true,
      grantedPermissions: manifest.permissions
    })
    expect(isOk(installed)).toBe(true)

    const safe = await mod.testingPort.getLaunchContributions({
      projectId: 'p1',
      saveId: 's1',
      isolation: 'full',
      mcdkVersion: '1.6.5',
      safeMode: true
    })
    expect(isOk(safe) && safe.value.activePluginIds).toEqual([])
    expect(isOk(safe) && safe.value.packs).toEqual([])

    const contrib = await mod.testingPort.getLaunchContributions({
      projectId: 'p1',
      saveId: 's1',
      isolation: 'full',
      mcdkVersion: '1.6.5'
    })
    expect(isOk(contrib)).toBe(true)
    if (!isOk(contrib)) return
    expect(contrib.value.packs).toHaveLength(1)
    expect(contrib.value.mcdkPlugins[0]?.injectionMode).toBe('env')
    expect(contrib.value.windowStyle?.size).toEqual({ width: 1280, height: 720 })
    expect(contrib.value.optionsTxt).toEqual({ gfx_vsync: 0 })

    // 版本不兼容检测
    const badVer = await mod.testingPort.getLaunchContributions({
      projectId: 'p1',
      saveId: 's1',
      isolation: 'full',
      mcdkVersion: '1.5.0'
    })
    expect(!isOk(badVer) && badVer.code).toBe('plugin_mcdk_incompatible')

    // writeBack 检查 mutating 包
    const wb = await mod.testingPort.notifyBeforeWriteBack({ projectId: 'p1', saveId: 's1' })
    expect(isOk(wb) && wb.value.hasMutatingPlugin).toBe(true)
    expect(isOk(wb) && wb.value.mutatingPluginIds).toEqual(['cinema-cap'])

    // MCP 与 Editor 适配器，及详情页实时 MCP 权限映射
    const detail = await callRoute('plugins:get', { pluginId: 'cinema-cap' })
    expect(isOk(detail)).toBe(true)
    if (isOk(detail)) {
      expect(detail.value.mcpTools[0]?.permission).toBe('allow')
    }
    const mcpTools = mod.mcpPort.listDynamicMcpTools()
    expect(mcpTools).toHaveLength(1)
    expect(mcpTools[0]?.toolName).toBe('plugin_cinema_cap_start_shot')
    const mcpRes = await mod.mcpPort.callDynamicMcpTool('cinema-cap', 'start-shot', {
      name: 'intro'
    })
    expect(isOk(mcpRes)).toBe(true)

    const slots = mod.editorPort.listEditorSlots()
    expect(slots.domains).toHaveLength(1)
    expect(slots.dockPanels[0]?.renderer).toBe('iframe')
    expect(mod.editorPort.listCommands()).toHaveLength(1)

    // 再装一个声明同一 mcdk.id 的开发插件，触发 mcdk_plugin_conflict
    const dupDir = join(tempRoot, 'dup-plugin')
    await mkdir(join(dupDir, 'bin'), { recursive: true })
    await writeFile(join(dupDir, 'bin', 'x.dll'), 'x')
    await writeFile(
      join(dupDir, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'dup-plugin',
        name: 'Dup',
        version: '1.0.0',
        tier: 'declarative',
        engines: { pluginApi: '^1.0.0' },
        activationEvents: [],
        permissions: ['testing:mcdk-dll'],
        contributes: { mcdk: { id: 'cinema-native', dllPath: 'bin/x.dll' } }
      })
    )
    const dupPrev = await mod.service.inspectSource({ kind: 'dev-dir', dirPath: dupDir })
    if (!isOk(dupPrev)) throw new Error('dup inspect failed')
    await mod.service.installConfirm({
      previewId: dupPrev.value.previewId,
      enableNow: true,
      grantedPermissions: ['testing:mcdk-dll']
    })
    const conflict = await mod.testingPort.getLaunchContributions({
      projectId: 'p1',
      saveId: 's1',
      isolation: 'full',
      mcdkVersion: '1.6.5'
    })
    expect(!isOk(conflict) && conflict.code).toBe('mcdk_plugin_conflict')
  })

  it('onBeforeTestLaunch 钩子超时 5 秒有界放行，不阻塞测试启动', async () => {
    let hookEntered!: () => void
    const entered = new Promise<void>((resolve) => {
      hookEntered = resolve
    })
    const mod = createPluginsModule(
      buildDeps(
        {},
        {
          onCall: (_id, method) => {
            if (method === 'beforeTestLaunch') {
              hookEntered()
              return new Promise(() => undefined)
            }
            return undefined
          }
        }
      )
    )
    const devDir = join(tempRoot, 'hung-hook')
    await mkdir(devDir, { recursive: true })
    await writeFile(join(devDir, 'index.mjs'), 'export async function activate() {}')
    await writeFile(
      join(devDir, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'hung-hook',
        name: 'Hung Hook',
        version: '1.0.0',
        tier: 'worker',
        main: 'index.mjs',
        engines: { pluginApi: '^1.0.0' },
        activationEvents: ['onBeforeTestLaunch'],
        permissions: []
      })
    )
    const prev = await mod.service.inspectSource({ kind: 'dev-dir', dirPath: devDir })
    if (!isOk(prev)) throw new Error('inspect failed')
    await mod.service.installConfirm({
      previewId: prev.value.previewId,
      enableNow: true,
      grantedPermissions: []
    })

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const promise = mod.testingPort.getLaunchContributions({
      projectId: 'p1',
      saveId: 's1',
      isolation: 'full'
    })
    await entered
    await vi.advanceTimersByTimeAsync(5_100)
    const res = await promise
    expect(isOk(res)).toBe(true)
  })

  it('plugins:shared-tools install 调用 commitSharedToolArchive 完成 SHA256 校验落盘并支持取消提示', async () => {
    const toolZip = makeZip({ 'bin/ffmpeg.exe': 'binary' })
    const toolPath = join(tempRoot, 'ffmpeg.zip')
    await writeFile(toolPath, toolZip)
    const toolSha = createHash('sha256').update(toolZip).digest('hex')

    const devDir = join(tempRoot, 'shared-consumer')
    await mkdir(devDir, { recursive: true })
    await writeFile(
      join(devDir, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'shared-consumer',
        name: 'Shared Consumer',
        version: '1.0.0',
        tier: 'declarative',
        engines: { pluginApi: '^1.0.0' },
        activationEvents: [],
        permissions: [],
        contributes: { sharedTools: [{ id: 'ffmpeg', version: '7.0.0', sha256: toolSha }] }
      })
    )

    let cancelled = true
    const mod = createPluginsModule(
      buildDeps({
        dialogs: {
          chooseArchive: async () =>
            cancelled ? fail('invalid', '已取消', { code: 'cancelled' }) : ok(toolPath),
          chooseDevDir: async () => ok('')
        }
      })
    )
    const callRoute = createRouteCaller(mod.routes, noopLogger)
    const prev = await callRoute('plugins:inspect-source', { kind: 'dev-dir', dirPath: devDir })
    if (!isOk(prev)) throw new Error('inspect failed')
    await callRoute('plugins:install-confirm', {
      previewId: prev.value.previewId,
      enableNow: true,
      grantedPermissions: []
    })

    const initialList = await callRoute('plugins:shared-tools', { action: 'list' })
    expect(isOk(initialList) && initialList.value[0]?.installed).toBe(false)

    // 用户取消选包时返回 shared_tool_not_found
    const cancelledRes = await callRoute('plugins:shared-tools', {
      action: 'install',
      toolId: 'ffmpeg',
      version: '7.0.0',
      sha256: toolSha
    })
    expect(!isOk(cancelledRes) && cancelledRes.code).toBe('shared_tool_not_found')

    // 指定 archivePath 直接校验并原子落盘
    const installedRes = await callRoute('plugins:shared-tools', {
      action: 'install',
      toolId: 'ffmpeg',
      version: '7.0.0',
      sha256: toolSha,
      archivePath: toolPath
    })
    expect(isOk(installedRes)).toBe(true)
    if (isOk(installedRes)) {
      expect(installedRes.value[0]?.installed).toBe(true)
      expect(installedRes.value[0]?.path).toContain('ffmpeg')
    }
    cancelled = false
  })

  it('normalizePluginMcpToolName 对超长名称截断至 64 字符内且保持确定性无冲突，start 后通知刷新动态工具', async () => {
    const longA = normalizePluginMcpToolName(
      'very-long-third-party-plugin-identifier-alpha',
      'export_cinematic_camera_sequence_with_audio_tracks_a'
    )
    const longB = normalizePluginMcpToolName(
      'very-long-third-party-plugin-identifier-alpha',
      'export_cinematic_camera_sequence_with_audio_tracks_b'
    )
    expect(longA.length).toBeLessThanOrEqual(64)
    expect(longB.length).toBeLessThanOrEqual(64)
    expect(longA).toMatch(/^[a-z][a-z0-9_]{0,63}$/)
    expect(longB).toMatch(/^[a-z][a-z0-9_]{0,63}$/)
    expect(longA).not.toBe(longB)
    expect(
      normalizePluginMcpToolName(
        'very-long-third-party-plugin-identifier-alpha',
        'export_cinematic_camera_sequence_with_audio_tracks_a'
      )
    ).toBe(longA)

    const onPluginsChanged = vi.fn()
    const mod = createPluginsModule(buildDeps({ onPluginsChanged }))
    await mod.start()
    expect(onPluginsChanged).toHaveBeenCalledTimes(1)
  })
})
