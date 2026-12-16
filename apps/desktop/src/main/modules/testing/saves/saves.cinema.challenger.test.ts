/** Cinema 标杆能力边界探针：零项目污染、MCDEV_PLUGINS 去重、窗口样式白名单与 options.txt 恢复。 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validatePluginManifest, type PluginWindowStyleOverride } from '@workbench/plugin-contract'
import { ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pathExists } from '../../../infra/fs-probe'
import { createJsonStore } from '../../../infra/json-store'
import { createRegistry } from '../logs/logs.registry'
import { worldDirOf } from '../testing.isolation'
import { pathsOf } from '../testing.paths'
import type { McdkCliPort, TestingDeps } from '../testing.ports'
import { emptySavesFile, savesFileSchema } from '../testing.schema'
import { launchTest } from './saves.launch'
import {
  applyOptionsTxt,
  applyWindowStyleOverride,
  cleanupStaleRuntimePlugins,
  resolveMcdkPlugins,
  restoreOptionsTxt
} from './saves.plugins'
import { writeBackWorld } from './worlds/saves.write-back'

const PROJECT = '01M8730XEW4C865XVQ1J197WHP'
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

const baseOptions = {
  gameMode: 'creative',
  worldType: 'flat',
  seed: 42,
  cheats: true,
  keepInventory: true,
  daylightCycle: false,
  weatherCycle: true
} as const

describe('Cinema 能力 1/2/4 边界与安全探针', () => {
  let root = ''
  let projectDir = ''
  let storeRoot = ''
  let gameData = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-cinema-chal-'))
    projectDir = join(root, 'project')
    storeRoot = join(root, 'store')
    gameData = join(root, 'appdata', 'MinecraftPE_Netease')
    await mkdir(join(projectDir, 'bp'), { recursive: true })
    await mkdir(join(projectDir, '.mcwb'), { recursive: true })
    await mkdir(gameData, { recursive: true })
  })

  afterEach(async () => {
    delete process.env['MCDEV_PLUGINS']
    await rm(root, { recursive: true, force: true })
  })

  it('Cap 1 绝不改写 workbench.json，崩溃残留自动剔除 world_behavior_packs，且插件卸载后仍拦截 mutating 写回', async () => {
    const wbFile = join(projectDir, '.mcwb', 'workbench.json')
    await writeFile(wbFile, '{"id":"proj","name":"Untouched"}\n', 'utf8')
    const cli: McdkCliPort = {
      run: vi.fn(async () =>
        ok({
          name: 'nw-s',
          state: 'process_started',
          readyCount: 0,
          gamePid: 99,
          laneRoot: '',
          worldFolderName: ''
        })
      ),
      ps: vi.fn(async () => ok([])),
      call: vi.fn(),
      stop: vi.fn(async () => ok(null)),
      laneRemove: vi.fn(async () => ok(null))
    }
    const deps = {
      platform: 'win32',
      gameData,
      storage: {
        root: async () => ok(storeRoot),
        overrides: async () => ({}),
        setOverride: async () => undefined
      },
      openStore: (file: string) =>
        createJsonStore({ file, schema: savesFileSchema, defaults: emptySavesFile, logger }),
      projects: {
        packsOf: async () =>
          ok({
            id: PROJECT,
            name: 'P',
            dir: projectDir,
            packs: [{ path: 'bp', kind: 'behavior' }],
            world: '.'
          })
      },
      devpacks: {
        defaultVersion: async () => null,
        command: async () => ok({ exe: 'D:/g.exe', version: '3.10' })
      },
      mcdk: {
        status: vi.fn(async () => ({
          state: 'found',
          path: 'D:/m.exe',
          source: 'path',
          version: '1.6.5',
          minimumVersion: '1.6.5',
          customPath: null,
          lane: true,
          profiler: true
        })),
        cli: async () => ok(cli),
        launch: async () => ({ config: {}, hotReload: false, background: false })
      },
      plugins: {
        getLaunchContributions: async () =>
          ok({
            activePluginIds: ['mut-plugin'],
            packs: [
              {
                pluginId: 'mut-plugin',
                packId: 'aux-bp',
                kind: 'behavior',
                path: join(root, 'aux_bp'),
                worldStateImpact: 'mutating',
                hotReload: false
              }
            ],
            mcdkPlugins: [],
            windowStyle: null,
            optionsTxt: {}
          }),
        notifyTestEnded: async () => undefined,
        notifyBeforeWriteBack: async () => ok({ hasMutatingPlugin: false, mutatingPluginIds: [] })
      },
      publish: vi.fn(),
      freePort: async () => 19133,
      openPath: vi.fn(),
      chooseDir: vi.fn(),
      chooseSave: vi.fn(),
      openLogWindow: vi.fn(),
      openInEditor: vi.fn(),
      openTracy: vi.fn(),
      connectTracy: vi.fn(),
      openPerfWindow: vi.fn(),
      extendLogWindow: vi.fn(),
      setLogWindowSider: vi.fn(),
      setLogWindowPinned: vi.fn(),
      logger
    } as unknown as TestingDeps

    const auxDir = join(root, 'aux_bp')
    await mkdir(auxDir, { recursive: true })
    const auxUuid = 'bbbbbbbb-1111-2222-3333-444444444444'
    await writeFile(join(auxDir, 'manifest.json'), JSON.stringify({ header: { uuid: auxUuid } }))
    await mkdir(join(projectDir, 'db'), { recursive: true })
    await writeFile(join(projectDir, 'level.dat'), 'x')

    const paths = await pathsOf(deps)
    if (paths.kind !== 'ok') throw new Error('paths')
    const store = deps.openStore(paths.value.savesFile)
    const registry = createRegistry({
      cli: async () => ok(cli),
      publish: deps.publish,
      logger,
      onEnded: vi.fn()
    })
    const launched = await launchTest(
      { deps, paths: paths.value, store, registry },
      {
        projectId: PROJECT,
        saveId: null,
        name: 'Cap1',
        isolation: 'full',
        options: baseOptions,
        resetWorld: false,
        extraProjectIds: [],
        devpackPath: null
      }
    )
    expect(launched.kind).toBe('ok')
    if (launched.kind !== 'ok') return
    expect(await readFile(wbFile, 'utf8')).toBe('{"id":"proj","name":"Untouched"}\n')

    // 模拟测试世界已生成且含有残留行为包；即使插件已禁用，writeBackWorld 仍必须要求确认
    const wDir = worldDirOf(paths.value, launched.value)!
    await mkdir(join(wDir, 'db'), { recursive: true })
    await writeFile(join(wDir, 'level.dat'), 'dummy')
    await writeFile(
      join(wDir, 'world_behavior_packs.json'),
      JSON.stringify([
        { pack_id: auxUuid, version: [1, 0, 0] },
        { pack_id: 'keep-me', version: [1, 0, 0] }
      ])
    )
    const blockedWb = await writeBackWorld(paths.value, launched.value, {
      project: { id: PROJECT, name: 'P', dir: projectDir, packs: [], world: '.' },
      plugins: deps.plugins
    })
    expect(blockedWb).toMatchObject({ kind: 'invalid', code: 'testing_write_back_mutating' })

    await cleanupStaleRuntimePlugins(paths.value, launched.value)
    const cleaned = JSON.parse(await readFile(join(wDir, 'world_behavior_packs.json'), 'utf8'))
    expect(cleaned).toEqual([{ pack_id: 'keep-me', version: [1, 0, 0] }])
  })

  it('Cap 2 合并 user-wins（含用户显式 disable）与 env/config 通道隔离', () => {
    const resolved = resolveMcdkPlugins(
      {
        plugins: [
          { enable: false, path: 'D:/user/dis.dll', id: 'cinema-id', config: {}, priority: 0 }
        ]
      },
      [
        {
          pluginId: 'p1',
          mcdkId: 'cinema-id',
          dllPath: 'D:/plugin/cinema.dll',
          injectionMode: 'config',
          priority: 10,
          defaultConfig: {}
        },
        {
          pluginId: 'p2',
          mcdkId: 'other-id',
          dllPath: 'D:/plugin/Env.dll',
          injectionMode: 'env',
          priority: 5,
          defaultConfig: {}
        },
        {
          pluginId: 'p3',
          mcdkId: 'dup-env-id',
          dllPath: 'D:/plugin/Env.dll',
          injectionMode: 'config',
          priority: 6,
          defaultConfig: {}
        }
      ]
    )
    expect(resolved.configPlugins).toHaveLength(1)
    expect(resolved.configPlugins[0]?.['enable']).toBe(false)
    expect(resolved.envPlugins).toEqual(['D:/plugin/Env.dll'])
  })

  it('Cap 4 windowStyleOf 过滤未知字段与 mcdkSets；options.txt 仅 full 隔离生效并可双向恢复', async () => {
    const badManifest = validatePluginManifest({
      schemaVersion: 1,
      id: 'ws-bad',
      name: 'WS Bad',
      version: '1.0.0',
      tier: 'declarative',
      engines: { pluginApi: '^1.0.0' },
      activationEvents: [],
      permissions: ['testing:window-style'],
      contributes: { mcdk: { windowStyle: { mcdkSets: ['--evil'], unknownKey: 1 } } }
    })
    expect(badManifest.ok).toBe(false)

    const merged = applyWindowStyleOverride({ window_style: { opacity: 180 } }, {
      alwaysOnTop: true,
      mcdkSets: ['--evil'],
      unknownRaw: 'hack'
    } as unknown as PluginWindowStyleOverride)
    expect(merged).toEqual({ opacity: 180, always_on_top: true })

    const paths = {
      testingRoot: join(root, 'testing'),
      savesFile: join(root, 'saves.json'),
      gameData,
      projectDir: (p: string) => join(root, 'testing', p),
      isCustom: () => false,
      saveDir: (p: string, s: string) => join(root, 'testing', p, s),
      lane: (p: string, s: string) => join(root, 'testing', p, s, 'lane'),
      logs: (p: string, s: string) => join(root, 'logs', p, s),
      snapshots: (p: string, s: string) => join(root, 'snap', p, s)
    }
    const worldsSave = { id: 'sw', projectId: PROJECT, isolation: 'worlds' as const }
    expect(
      await applyOptionsTxt({ paths, save: worldsSave, overrides: { gfx_vsync: 0 }, logger })
    ).toBeNull()

    // full 隔离下若原本无 options.txt，创建 .nw-created 并在退出时连同 options.txt 一并删除
    const fullSave = { id: 'sf', projectId: PROJECT, isolation: 'full' as const }
    const optFile = join(
      paths.lane(PROJECT, 'sf'),
      'MinecraftPE_Netease',
      'minecraftpe',
      'options.txt'
    )
    expect(
      await applyOptionsTxt({ paths, save: fullSave, overrides: { gfx_vsync: 0 }, logger })
    ).toBe('created')
    expect(await pathExists(`${optFile}.nw-created`)).toBe(true)
    await restoreOptionsTxt(paths, fullSave)
    expect(await pathExists(optFile)).toBe(false)
    expect(await pathExists(`${optFile}.nw-created`)).toBe(false)

    // full 隔离下若原本已有 options.txt，创建 .nw-backup 并在退出时恢复原文件内容
    await mkdir(join(paths.lane(PROJECT, 'sf'), 'MinecraftPE_Netease', 'minecraftpe'), {
      recursive: true
    })
    await writeFile(optFile, 'gfx_vsync:1\nother:abc\n', 'utf8')
    expect(
      await applyOptionsTxt({ paths, save: fullSave, overrides: { gfx_vsync: 0 }, logger })
    ).toBe('backup')
    expect(await readFile(optFile, 'utf8')).toBe('gfx_vsync:0\nother:abc\n')
    await restoreOptionsTxt(paths, fullSave)
    expect(await readFile(optFile, 'utf8')).toBe('gfx_vsync:1\nother:abc\n')
    expect(await pathExists(`${optFile}.nw-backup`)).toBe(false)
  })
})
