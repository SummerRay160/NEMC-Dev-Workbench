import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fail, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createJsonStore } from '../../infra/json-store'
import { buildMcdkConfig } from './saves/saves.config'
import { exitReason, formatExitCode } from './saves/saves.exit'
import { createRegistry } from './logs/logs.registry'
import { launchTest } from './saves/saves.launch'
import { createLogBuffer } from './logs/logs.files'
import { pathsOf } from './testing.paths'
import type { McdkCliPort, SessionPort, TestingDeps } from './testing.ports'
import { emptySavesFile, savesFileSchema, type TestSave } from './testing.schema'

const options = {
  gameMode: 'creative',
  worldType: 'flat',
  seed: 42,
  cheats: true,
  keepInventory: true,
  daylightCycle: false,
  weatherCycle: true
} as const

/** 测试用的项目 ID（ULID 格式）。 */
const PROJECT = '01M8730XEW4C865XVQ1J197WHP'

const save: TestSave = {
  id: 's0123456789',
  projectId: PROJECT,
  name: '冒烟测试',
  isolation: 'full',
  options,
  resetWorld: true,
  devpackVersion: null,
  devpackPath: null,
  extraProjectIds: [],
  createdAt: 1,
  lastLaunchedAt: null,
  lastError: null
}

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

describe('MCDK 配置', () => {
  it('普通项目装载包目录，不重置世界；地图项目指向源目录并按存档设置重置', () => {
    const addon = buildMcdkConfig({
      save,
      options: {},
      packDirs: ['D:/p/bp'],
      worldSource: null,
      gameExe: 'g.exe'
    })
    expect(addon).toMatchObject({
      included_mod_dirs: [{ path: 'D:/p/bp', hot_reload: true, enabled: true }],
      reset_world: false,
      world_source_path: '',
      world_type: 2,
      game_mode: 1,
      do_daylight_cycle: false
    })
    expect(JSON.stringify(addon)).not.toMatch(/urs|user_id|cookie/i)
    const map = buildMcdkConfig({
      save,
      options: { auto_join_game: false, world_type: 9 },
      packDirs: [],
      worldSource: 'D:/map',
      gameExe: 'g.exe'
    })
    expect(map).toMatchObject({
      reset_world: true,
      world_source_path: 'D:/map',
      auto_join_game: false,
      world_type: 2
    })
  })
})

describe('存档记录', () => {
  it('早先的存档按 worlds 级别读出，旧版本记下的退出码文本丢掉', () => {
    const { isolation: _drop, ...legacy } = save
    const file = savesFileSchema.parse({
      version: 2,
      saves: [{ ...legacy, lastError: '游戏以退出码 3221226505 结束' }]
    })
    expect(file.saves[0]).toMatchObject({ isolation: 'worlds', lastError: null })
  })

  it('其余旧的文本原因保留为原文；不合格的记录单独丢掉', () => {
    const file = savesFileSchema.parse({
      version: 2,
      saves: [
        { ...save, lastError: '启动失败' },
        { ...save, projectId: '../x' }
      ]
    })
    expect(file.saves).toHaveLength(1)
    expect(file.saves[0]?.lastError).toEqual({ code: 'text', message: '启动失败' })
  })
})

describe('退出码', () => {
  it('十六进制显示；只记录进入存档前的异常退出', () => {
    expect(formatExitCode(3221226505)).toBe('0xC0000409')
    expect(formatExitCode(1)).toBe('1')
    expect(exitReason({ code: 3221226505, stopped: false, readyCount: 0 })).toMatchObject({
      code: 'exit_fast_fail',
      params: { exitCode: '0xC0000409' }
    })
    expect(exitReason({ code: 7, stopped: false, readyCount: 0 })).toMatchObject({
      code: 'exit_code',
      params: { exitCode: '7' }
    })
    expect(exitReason({ code: 3221226505, stopped: false, readyCount: 1 })).toBeNull()
    expect(exitReason({ code: 5, stopped: true, readyCount: 0 })).toBeNull()
    expect(exitReason({ code: 0, stopped: false, readyCount: 0 })).toBeNull()
  })
})

describe('日志缓冲', () => {
  it('按游标读取，统计错误行', () => {
    const buffer = createLogBuffer()
    buffer.append(['[INFO] a', '[ERROR] b', 'Traceback (most recent call last):'], 1)
    expect(buffer.read(1).lines.map((l) => l.text)).toEqual([
      '[ERROR] b',
      'Traceback (most recent call last):'
    ])
    expect(buffer.read(3)).toMatchObject({ lines: [], next: 3, dropped: 0 })
    expect(buffer.stats()).toEqual({ count: 3, errors: 2 })
  })
})

/** 一个会话：ps 给出它的状态，测试中改成已退出。 */
function fakeCli(): McdkCliPort & { sessions: SessionPort[] } {
  const cli = {
    sessions: [
      {
        name: 'nw-s0123456789',
        state: 'game_ready',
        readyCount: 1,
        laneRoot: '',
        worldFolderName: ''
      }
    ],
    run: vi.fn(async () => ok(cli.sessions[0] as SessionPort)),
    ps: vi.fn(async () => ok(cli.sessions)),
    call: vi.fn(async () => ok({ ok: true, output: '', text: '', structured: null })),
    stop: vi.fn(async () => ok(null)),
    laneRemove: vi.fn(async () => ok(null))
  }
  return cli
}

describe('实例登记', () => {
  it('追读会话日志（含模组与错误行）、刷新状态，结束后保留来源直到移除', async () => {
    const project = await mkdtemp(join(tmpdir(), 'nw-registry-'))
    const log = join(project, '.mcdev', 'sessions', 'nw-s0123456789.log')
    await mkdir(dirname(log), { recursive: true })
    await writeFile(log, '[Python] [INFO][Developer] hello\r\n[Python] [ERROR] bo')
    const cli = fakeCli()
    const publish = vi.fn()
    const onEnded = vi.fn()
    const registry = createRegistry({ cli: async () => ok(cli), publish, logger, onEnded })
    const target = { project, session: 'nw-s0123456789' }
    const source = registry.addLive({
      id: 'i1',
      kind: 'live',
      projectId: PROJECT,
      projectName: '项目',
      saveId: save.id,
      saveName: save.name,
      startedAt: 1,
      target,
      writer: null
    })
    await registry.tick()
    expect(registry.read('i1', 0)).toMatchObject({ kind: 'ok', value: { next: 1 } })
    await appendFile(log, 'om\n[Python] tail without newline')
    await registry.tick()
    // 运行中新增错误行时，来源列表同步刷新错误计数
    expect(publish).toHaveBeenCalledWith(
      'logs:sources-changed',
      expect.arrayContaining([expect.objectContaining({ id: 'i1', errorCount: 1 })])
    )
    cli.sessions = [{ ...cli.sessions[0]!, state: 'exited', exitCode: 1 }]
    await registry.tick()
    expect(source).toMatchObject({ live: false, state: 'exited', readyCount: 1 })
    const read = registry.read('i1', 0)
    expect(read.kind === 'ok' && read.value.lines.map((l) => l.text)).toEqual([
      '[Python] [INFO][Developer] hello',
      '[Python] [ERROR] boom',
      '[Python] tail without newline'
    ])
    expect(registry.instanceOf(save.id)).toMatchObject({ state: 'exited', errorCount: 1 })
    expect(onEnded).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenCalledWith(
      'logs:appended',
      expect.objectContaining({ sourceId: 'i1' })
    )
    expect(registry.dismiss('i1').kind).toBe('ok')
    expect(registry.list()).toEqual([])
    await rm(project, { recursive: true, force: true })
  })
})

describe('启动', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-testing-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('写配置与 .mcwb/.gitignore，以隔离会话启动并登记实例', async () => {
    const projectDir = join(root, 'project')
    await mkdir(join(projectDir, '.mcwb'), { recursive: true })
    await writeFile(join(projectDir, '.mcwb', '.gitignore'), 'images/cache')
    const cli = fakeCli()
    const deps = {
      storage: { root: async () => ok(join(root, 'store')), overrides: async () => ({}) },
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
        status: vi.fn(),
        cli: async () => ok(cli),
        launch: async () => ({ config: { user_name: 'dev' }, hotReload: true, background: false })
      },
      publish: vi.fn(),
      freePort: async () => 19133,
      logger
    } as unknown as TestingDeps
    const paths = await pathsOf(deps)
    if (paths.kind !== 'ok') throw new Error('paths')
    const store = createJsonStore({
      file: paths.value.savesFile,
      schema: savesFileSchema,
      defaults: emptySavesFile,
      logger
    })
    const registry = createRegistry({
      cli: async () => ok(cli),
      publish: vi.fn(),
      logger,
      onEnded: vi.fn()
    })
    const input = { ...save, saveId: null, devpackPath: null }
    const done = await launchTest({ deps, registry, store, paths: paths.value }, input)
    expect(done.kind).toBe('ok')
    const id = done.kind === 'ok' ? done.value.id : ''
    const config = JSON.parse(
      await readFile(join(projectDir, '.mcwb', 'mcdk', 'configs', `${id}.json`), 'utf8')
    )
    expect(config.included_mod_dirs[0].path).toBe(join(projectDir, 'bp'))
    expect(config.game_executable_path).toBe('D:/g/Minecraft.Windows.exe')
    expect(config.user_name).toBe('dev')
    expect(await readFile(join(projectDir, '.mcwb', '.gitignore'), 'utf8')).toBe(
      'images/cache\nmcdk/\n'
    )
    expect(cli.run).toHaveBeenCalledWith(
      expect.objectContaining({
        project: join(projectDir, '.mcwb', 'mcdk'),
        lane: { session: `nw-${id}`, level: 'full', root: paths.value.lane(PROJECT, id) },
        hotReload: true
      })
    )
    expect(registry.liveOf(id)).toBeDefined()
    expect((await store.read()).saves).toHaveLength(1)

    const ctx = { deps, registry, store, paths: paths.value }
    const duplicate = await launchTest(ctx, { ...input, name: ` ${save.name.toUpperCase()} ` })
    expect(duplicate.kind).toBe('invalid')
    // 并发启动的两个新存档都记下，互不覆盖
    const both = await Promise.all([
      launchTest(ctx, { ...input, name: 'A' }),
      launchTest(ctx, { ...input, name: 'B' })
    ])
    expect(both.map((r) => r.kind)).toEqual(['ok', 'ok'])
    expect((await store.read()).saves.map((s) => s.name).sort()).toEqual(['A', 'B', save.name])

    // 不隔离：不建 Lane，世界放在真实存档目录且按存档区分，自己分配 MCP 端口；同一时间只能运行一个
    const shared = await launchTest(ctx, { ...input, name: 'C', isolation: 'none' })
    if (shared.kind !== 'ok') throw new Error('shared')
    const sharedConfig = JSON.parse(
      await readFile(
        join(projectDir, '.mcwb', 'mcdk', 'configs', `${shared.value.id}.json`),
        'utf8'
      )
    )
    expect(sharedConfig).toMatchObject({
      world_folder_name: `nw_${shared.value.id}`,
      pack_link_mode: 'world'
    })
    const lastRun = vi.mocked(cli.run).mock.calls.at(-1) ?? []
    expect(lastRun[0]?.lane).toBeNull()
    expect(lastRun[0]?.sets.some((s) => s.startsWith('mcp_server_config.server_port='))).toBe(true)
    expect(lastRun[0]?.sets).toContain('mcp_server_config.enabled=true')
    const second = await launchTest(ctx, { ...input, name: 'D', isolation: 'none' })
    expect(second.kind).toBe('invalid')

    // 并发拉起两个不隔离存档（尚未登记到 registry 前）应由 locks 拦截其中一个，避免共享目录碰撞
    const freshRegistry = createRegistry({
      cli: async () => ok(cli),
      publish: vi.fn(),
      logger,
      onEnded: vi.fn()
    })
    const lockCtx = {
      deps,
      registry: freshRegistry,
      store,
      paths: paths.value,
      locks: { saves: new Set<string>(), shared: false }
    }
    const raced = await Promise.all([
      launchTest(lockCtx, { ...input, name: 'Race1', isolation: 'none' }),
      launchTest(lockCtx, { ...input, name: 'Race2', isolation: 'none' })
    ])
    expect(raced.map((r) => r.kind).sort()).toEqual(['invalid', 'ok'])
  })

  it('存档记录的 devpackPath 已失效时自动回退到默认开发包并清空失效路径', async () => {
    const projectDir = join(root, 'project-fallback')
    await mkdir(join(projectDir, '.mcwb'), { recursive: true })
    const cli = fakeCli()
    const command = vi.fn(async (path: string | null) =>
      path !== null
        ? fail('invalid', '路径不在最近一次扫描结果中', { code: 'unknown_path' })
        : ok({ exe: 'D:/wb/3.10/Minecraft.Windows.exe', version: '3.10.0.1' })
    )
    const deps = {
      storage: { root: async () => ok(join(root, 'store-fallback')), overrides: async () => ({}) },
      projects: {
        packsOf: async () =>
          ok({
            id: PROJECT,
            name: '项目',
            dir: projectDir,
            packs: [{ path: 'bp', kind: 'behavior' as const }]
          })
      },
      devpacks: { defaultVersion: async () => null, command },
      mcdk: {
        status: vi.fn(),
        cli: async () => ok(cli),
        launch: async () => ({ config: {}, hotReload: true, background: false })
      },
      publish: vi.fn(),
      freePort: async () => 19133,
      logger
    } as unknown as TestingDeps
    const paths = await pathsOf(deps)
    if (paths.kind !== 'ok') throw new Error('paths')
    const store = createJsonStore({
      file: paths.value.savesFile,
      schema: savesFileSchema,
      defaults: emptySavesFile,
      logger
    })
    const registry = createRegistry({
      cli: async () => ok(cli),
      publish: vi.fn(),
      logger,
      onEnded: vi.fn()
    })
    const done = await launchTest(
      { deps, registry, store, paths: paths.value },
      { ...save, saveId: null, name: '旧路径存档', devpackPath: 'D:/removed-custom/3.8.0.1' }
    )
    expect(done.kind).toBe('ok')
    if (done.kind === 'ok') {
      expect(done.value.devpackPath).toBeNull()
      expect(done.value.devpackVersion).toBe('3.10.0.1')
    }
    expect(command).toHaveBeenNthCalledWith(1, 'D:/removed-custom/3.8.0.1', [])
    expect(command).toHaveBeenNthCalledWith(2, null, [])
  })
})
