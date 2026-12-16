import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fail, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pathExists } from '../../../infra/fs-probe'
import { createJsonStore } from '../../../infra/json-store'
import { createTestingModule } from '../index'
import { createRegistry } from '../logs/logs.registry'
import { worldDirOf } from '../testing.isolation'
import { pathsOf } from '../testing.paths'
import type { McdkCliPort, PluginLaunchContributions, TestingDeps } from '../testing.ports'
import { emptySavesFile, savesFileSchema } from '../testing.schema'
import { exitReason } from './saves.exit'
import { launchTest } from './saves.launch'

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

function fakeCli(gamePid = 5566): McdkCliPort {
  return {
    run: vi.fn(async () =>
      ok({
        name: 'nw-s',
        state: 'process_started',
        readyCount: 0,
        gamePid,
        laneRoot: '',
        worldFolderName: ''
      })
    ),
    ps: vi.fn(async () => ok([])),
    call: vi.fn(async () => ok({ ok: true, output: '', text: '', structured: null })),
    stop: vi.fn(async () => ok(null)),
    laneRemove: vi.fn(async () => ok(null))
  }
}

describe('插件能力联动测试（Cap 1 / 2 / 4、安全启动与闪退归因）', () => {
  let root: string
  let projectDir: string
  let storeRoot: string
  let gameData: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-saves-plugins-'))
    projectDir = join(root, 'project')
    storeRoot = join(root, 'store')
    gameData = join(root, 'appdata', 'MinecraftPE_Netease')
    await mkdir(join(projectDir, 'bp'), { recursive: true })
    await mkdir(join(projectDir, '.mcwb'), { recursive: true })
    await mkdir(gameData, { recursive: true })
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function setupEnv(overrides: Partial<TestingDeps> = {}) {
    const cli = fakeCli()
    const deps = {
      platform: 'win32' as const,
      gameData,
      storage: {
        root: async () => ok(storeRoot),
        overrides: async () => ({}),
        setOverride: async () => undefined
      },
      openStore: (file: string) =>
        createJsonStore({
          file,
          schema: savesFileSchema,
          defaults: emptySavesFile,
          logger
        }),
      projects: {
        packsOf: async () =>
          ok({
            id: PROJECT,
            name: '项目',
            dir: projectDir,
            packs: [{ path: 'bp', kind: 'behavior' as const }]
          })
      },
      devpacks: {
        defaultVersion: async () => null,
        command: async () => ok({ exe: 'D:/g/Minecraft.Windows.exe', version: '3.10' })
      },
      mcdk: {
        status: vi.fn(async () => ({
          state: 'found' as const,
          path: 'D:/mcdk/mcdk.exe',
          source: 'path' as const,
          version: '1.6.5',
          minimumVersion: '1.6.5',
          customPath: null,
          lane: true,
          profiler: true
        })),
        cli: async () => ok(cli),
        launch: async () => ({
          config: {
            window_style: { always_on_top: false, opacity: 200 },
            plugins: [
              { enable: true, path: 'D:/user/user.dll', id: 'same-id', config: {}, priority: 1 }
            ]
          },
          hotReload: false,
          background: false
        })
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
      logger,
      ...overrides
    } as unknown as TestingDeps
    const paths = await pathsOf(deps)
    if (paths.kind !== 'ok') throw new Error('paths')
    const store = deps.openStore(paths.value.savesFile)
    const registry = createRegistry({
      cli: async () => ok(cli),
      publish: deps.publish,
      logger,
      onEnded: vi.fn()
    })
    return { deps, paths: paths.value, store, registry, cli }
  }

  it('注入 auxPacks/DLL/windowStyle/optionsTxt(full-only) 并写入 runtime-plugins.json 与 gamePid', async () => {
    const auxDir = join(root, 'plugin-pkg', 'packs', 'aux_rp')
    await mkdir(auxDir, { recursive: true })
    const auxUuid = '11111111-2222-3333-4444-555555555555'
    await writeFile(join(auxDir, 'manifest.json'), JSON.stringify({ header: { uuid: auxUuid } }))

    const contrib: PluginLaunchContributions = {
      activePluginIds: ['cinema-cap'],
      packs: [
        {
          pluginId: 'cinema-cap',
          packId: 'aux-rp',
          kind: 'resource',
          path: auxDir,
          worldStateImpact: 'mutating',
          hotReload: false
        }
      ],
      mcdkPlugins: [
        // id 与用户显式配置冲突时应被用户配置覆盖，不重复注入
        {
          pluginId: 'cinema-cap',
          mcdkId: 'same-id',
          dllPath: 'D:/plugin/ignored.dll',
          injectionMode: 'config',
          priority: 9,
          defaultConfig: {}
        },
        {
          pluginId: 'cinema-cap',
          mcdkId: 'cfg-plugin',
          dllPath: 'D:/plugin/cfg.dll',
          injectionMode: 'config',
          priority: 10,
          defaultConfig: { fps: 60 }
        },
        {
          pluginId: 'cinema-cap',
          mcdkId: 'env-plugin',
          dllPath: 'D:/plugin/env.dll',
          injectionMode: 'env',
          priority: 20,
          defaultConfig: {}
        }
      ],
      windowStyle: { alwaysOnTop: true, size: { width: 1280, height: 720 } },
      optionsTxt: { gfx_vsync: 0, mp_enable_chat: false }
    }
    const plugins = {
      getLaunchContributions: vi.fn(async () => ok(contrib)),
      notifyTestEnded: vi.fn(async () => undefined),
      notifyBeforeWriteBack: vi.fn(async () =>
        ok({ hasMutatingPlugin: true, mutatingPluginIds: ['cinema-cap'] })
      )
    }
    const { deps, paths, store, registry, cli } = await setupEnv({ plugins })

    const res = await launchTest(
      { deps, paths, store, registry },
      {
        projectId: PROJECT,
        saveId: null,
        name: 'CinemaRun',
        isolation: 'full',
        options: baseOptions,
        resetWorld: false,
        extraProjectIds: [],
        devpackPath: null
      }
    )
    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    const saveId = res.value.id

    const mcdkConfig = JSON.parse(
      await readFile(join(projectDir, '.mcwb', 'mcdk', 'configs', `${saveId}.json`), 'utf8')
    )
    expect(mcdkConfig.included_mod_dirs).toEqual([
      { path: join(projectDir, 'bp'), hot_reload: true, enabled: true },
      { path: auxDir, hot_reload: false, enabled: true }
    ])
    expect(mcdkConfig.plugins).toEqual([
      { enable: true, path: 'D:/user/user.dll', id: 'same-id', config: {}, priority: 1 },
      {
        enable: true,
        path: 'D:/plugin/cfg.dll',
        id: 'cfg-plugin',
        config: { fps: 60 },
        priority: 10
      }
    ])
    expect(mcdkConfig.window_style).toEqual({
      always_on_top: true,
      opacity: 200,
      fixed_size: [1280, 720]
    })
    expect(cli.run).toHaveBeenCalledWith(
      expect.objectContaining({ env: { MCDEV_PLUGINS: 'D:/plugin/env.dll' } })
    )
    // 不污染项目目录
    expect(await pathExists(join(projectDir, 'aux_rp'))).toBe(false)

    // full 隔离无原 options.txt 时创建 .nw-created 标记
    const optFile = join(
      paths.lane(PROJECT, saveId),
      'MinecraftPE_Netease',
      'minecraftpe',
      'options.txt'
    )
    expect(await pathExists(`${optFile}.nw-created`)).toBe(true)
    expect(await readFile(optFile, 'utf8')).toBe('gfx_vsync:0\nmp_enable_chat:0\n')

    const ledger = JSON.parse(
      await readFile(join(paths.saveDir(PROJECT, saveId), 'runtime-plugins.json'), 'utf8')
    )
    expect(ledger).toMatchObject({
      injectedPlugins: ['cinema-cap'],
      mutatingPluginIds: ['cinema-cap'],
      optionsTxtMarker: 'created'
    })
    expect(ledger.auxPacks[0].uuid).toBe(auxUuid)

    const live = registry.liveOf(saveId)
    expect(live?.gamePid).toBe(5566)
    expect(live?.injectedPlugins).toEqual(['cinema-cap'])
  })

  it('safeMode 跳过插件贡献并清理上次残留的 world_resource_packs 与 .nw-backup', async () => {
    const { deps, paths, store, registry, cli } = await setupEnv({
      plugins: {
        getLaunchContributions: vi.fn(),
        notifyTestEnded: vi.fn(),
        notifyBeforeWriteBack: vi.fn()
      }
    })
    // 预先创建不隔离存档与崩溃残留
    const saveId = 's1234567890'
    await store.write({
      version: 2,
      saves: [
        {
          id: saveId,
          projectId: PROJECT,
          name: 'NoneSave',
          isolation: 'none',
          options: baseOptions,
          resetWorld: false,
          devpackVersion: null,
          devpackPath: null,
          extraProjectIds: [],
          createdAt: 1,
          lastLaunchedAt: null,
          lastError: null
        }
      ]
    })
    const staleUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    const noneWorld = worldDirOf(paths, { id: saveId, projectId: PROJECT, isolation: 'none' })!
    await mkdir(noneWorld, { recursive: true })
    await writeFile(
      join(noneWorld, 'world_resource_packs.json'),
      JSON.stringify([
        { pack_id: staleUuid, version: [1, 0, 0] },
        { pack_id: '99999999-9999-9999-9999-999999999999', version: [1, 0, 0] }
      ])
    )
    const saveDir = paths.saveDir(PROJECT, saveId)
    await mkdir(saveDir, { recursive: true })
    await writeFile(
      join(saveDir, 'runtime-plugins.json'),
      JSON.stringify({
        injectedPlugins: ['old-plugin'],
        mutatingPluginIds: [],
        auxPacks: [
          { pluginId: 'old-plugin', packId: 'rp', kind: 'resource', path: 'x', uuid: staleUuid }
        ],
        optionsTxtMarker: null
      })
    )

    const res = await launchTest(
      { deps, paths, store, registry },
      {
        projectId: PROJECT,
        saveId,
        name: 'NoneSave',
        isolation: 'none',
        options: baseOptions,
        resetWorld: false,
        extraProjectIds: [],
        devpackPath: null,
        safeMode: true
      }
    )
    expect(res.kind).toBe('ok')
    expect(deps.plugins?.getLaunchContributions).not.toHaveBeenCalled()
    expect(cli.run).toHaveBeenCalledWith(expect.not.objectContaining({ env: expect.anything() }))
    const worldPacks = JSON.parse(
      await readFile(join(noneWorld, 'world_resource_packs.json'), 'utf8')
    )
    expect(worldPacks).toEqual([
      { pack_id: '99999999-9999-9999-9999-999999999999', version: [1, 0, 0] }
    ])
  })

  it('worlds/none 隔离硬性跳过 options.txt 覆盖；空项目仍报 no_packs', async () => {
    const getLaunchContributions = vi.fn(async () =>
      ok({
        activePluginIds: ['p1'],
        packs: [],
        mcdkPlugins: [],
        windowStyle: null,
        optionsTxt: { gfx_vsync: 0 }
      })
    )
    const { deps, paths, store, registry } = await setupEnv({
      plugins: { getLaunchContributions, notifyTestEnded: vi.fn(), notifyBeforeWriteBack: vi.fn() }
    })
    const res = await launchTest(
      { deps, paths, store, registry },
      {
        projectId: PROJECT,
        saveId: null,
        name: 'WorldsSave',
        isolation: 'worlds',
        options: baseOptions,
        resetWorld: false,
        extraProjectIds: [],
        devpackPath: null
      }
    )
    expect(res.kind).toBe('ok')
    if (res.kind === 'ok') {
      const optFile = join(
        paths.lane(PROJECT, res.value.id),
        'MinecraftPE_Netease',
        'minecraftpe',
        'options.txt'
      )
      expect(await pathExists(optFile)).toBe(false)
    }

    const empty = await setupEnv({
      projects: {
        packsOf: async () => ok({ id: PROJECT, name: '空项目', dir: projectDir, packs: [] })
      },
      plugins: { getLaunchContributions, notifyTestEnded: vi.fn(), notifyBeforeWriteBack: vi.fn() }
    })
    const noPacks = await launchTest(
      { deps: empty.deps, paths: empty.paths, store: empty.store, registry: empty.registry },
      {
        projectId: PROJECT,
        saveId: null,
        name: 'Empty',
        isolation: 'full',
        options: baseOptions,
        resetWorld: false,
        extraProjectIds: [],
        devpackPath: null
      }
    )
    expect(noPacks).toMatchObject({ kind: 'invalid', code: 'no_packs' })
  })

  it('插件校验失败阻断启动；异常退出恢复 options.txt 并记录 injectedPlugins 归因', async () => {
    const pluginErr = fail('invalid', '冲突', { code: 'mcdk_plugin_conflict', params: { id: 'x' } })
    const blockedEnv = await setupEnv({
      plugins: {
        getLaunchContributions: async () => pluginErr,
        notifyTestEnded: vi.fn(),
        notifyBeforeWriteBack: vi.fn()
      }
    })
    const blocked = await launchTest(
      {
        deps: blockedEnv.deps,
        paths: blockedEnv.paths,
        store: blockedEnv.store,
        registry: blockedEnv.registry
      },
      {
        projectId: PROJECT,
        saveId: null,
        name: 'Conflict',
        isolation: 'full',
        options: baseOptions,
        resetWorld: false,
        extraProjectIds: [],
        devpackPath: null
      }
    )
    expect(blocked).toMatchObject({ kind: 'invalid', code: 'mcdk_plugin_conflict' })

    // exitReason 归因测试
    expect(
      exitReason({
        code: 0xc0000005,
        stopped: false,
        readyCount: 0,
        injectedPlugins: ['cinema-cap']
      })
    ).toMatchObject({
      code: 'exit_access_violation',
      params: { exitCode: '0xC0000005' },
      injectedPlugins: ['cinema-cap']
    })

    // 端到端通过 createTestingModule 验证结束时恢复 .nw-backup 与记录 injectedPlugins
    const notifyTestEnded = vi.fn(async () => undefined)
    let sessionState = {
      name: '',
      state: 'process_started',
      readyCount: 0,
      gamePid: 7777,
      laneRoot: '',
      worldFolderName: '',
      exitCode: undefined as number | undefined
    }
    const cli: McdkCliPort = {
      run: vi.fn(async (args) => {
        sessionState.name = args.lane?.session ?? 'default'
        return ok(sessionState)
      }),
      ps: vi.fn(async () => ok([sessionState])),
      call: vi.fn(),
      stop: vi.fn(async () => ok(null)),
      laneRemove: vi.fn(async () => ok(null))
    }
    const env = await setupEnv({
      mcdk: {
        status: vi.fn(async () => ({
          state: 'found' as const,
          path: 'D:/mcdk/mcdk.exe',
          source: 'path' as const,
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
            activePluginIds: ['cinema-cap'],
            packs: [],
            mcdkPlugins: [
              {
                pluginId: 'cinema-cap',
                mcdkId: 'c',
                dllPath: 'D:/p/c.dll',
                injectionMode: 'config',
                priority: 0,
                defaultConfig: {}
              }
            ],
            windowStyle: null,
            optionsTxt: { gfx_vsync: 0 }
          }),
        notifyTestEnded,
        notifyBeforeWriteBack: vi.fn()
      }
    })
    const mod = createTestingModule(env.deps)
    const launchRoute = mod.routes.find((r) => r.channel === 'testing:launch')
    const launched = (await launchRoute?.handle({
      projectId: PROJECT,
      saveId: null,
      name: 'CrashRun',
      isolation: 'full',
      options: baseOptions,
      resetWorld: false,
      extraProjectIds: [],
      devpackPath: null
    })) as { kind: 'ok'; value: { id: string } }
    expect(launched.kind).toBe('ok')
    const saveId = launched.value.id
    expect(await mod.control.isDllInUse('D:/p/c.dll')).toBe(true)
    expect(mod.control.activeDllPaths()).toEqual(['D:/p/c.dll'])
    expect(await mod.control.listInstances()).toMatchObject([
      { saveId, gamePid: 7777, isolation: 'full' }
    ])

    // 模拟已有 options.txt.nw-backup 场景并触发异常退出
    const optFile = join(
      env.paths.lane(PROJECT, saveId),
      'MinecraftPE_Netease',
      'minecraftpe',
      'options.txt'
    )
    await writeFile(`${optFile}.nw-backup`, 'gfx_vsync:1\n', 'utf8')
    sessionState = { ...sessionState, state: 'exited', exitCode: 0xc0000005 }
    // 触发 3 次 tick 到达状态刷新周期
    await env.deps.mcdk.cli()
    // 直接通过 testing:overview 轮询前，等待 registry 的 3 次 tick（经由 testingControl.stopAll 等，或 waitStopped）
    // 这里直接验证 stopAll 或短暂等待 poller，手动验证只需调用 overview 之前通过 control.stopAll 触发 tick(true)
    await mod.control.stopAll(PROJECT)
    await vi.waitFor(async () => {
      expect(await readFile(optFile, 'utf8')).toBe('gfx_vsync:1\n')
      expect(await pathExists(`${optFile}.nw-backup`)).toBe(false)
      expect(notifyTestEnded).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: PROJECT,
          saveId,
          exitCode: 0xc0000005,
          readyCount: 0
        })
      )
    })
    const saved = (await env.store.read()).saves.find((s) => s.id === saveId)
    expect(saved?.lastError).toMatchObject({
      code: 'exit_access_violation',
      injectedPlugins: ['cinema-cap']
    })
  })
})
