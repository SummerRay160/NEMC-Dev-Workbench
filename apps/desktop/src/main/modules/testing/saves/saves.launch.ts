/** 启动一次开发测试：收集包、写 MCDK 配置、按存档的隔离方式启动，并登记实例开始拉取日志。 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { TestLaunchInput } from '../../../../shared/dto/testing'
import { pathExists } from '../../../infra/fs-probe'
import type { JsonStore } from '../../../infra/json-store'
import { modpcPort } from '../inspect'
import { openLogWriter, type Registry } from '../logs'
import { newSaveId } from '../testing.ids'
import { laneOf, SHARED_SESSION, sessionOf } from '../testing.isolation'
import { mcdkProjectOf, type TestingPaths } from '../testing.paths'
import type {
  ContributedAuxPack,
  McdkCliPort,
  ProjectPacksPort,
  TestingDeps
} from '../testing.ports'
import { nameTaken, putSave } from '../testing.records'
import type { SavesFile, TestSave } from '../testing.schema'
import { buildMcdkConfig, RUN_SETS } from './saves.config'
import {
  applyOptionsTxt,
  applyWindowStyleOverride,
  cleanupStaleRuntimePlugins,
  recordLaunchLedger,
  resolveContributions,
  resolveMcdkPlugins,
  restoreOptionsTxt
} from './saves.plugins'

export interface LaunchLocks {
  readonly saves: Set<string>
  shared: boolean
}

export interface LaunchCtx {
  readonly deps: TestingDeps
  readonly registry: Registry
  readonly store: JsonStore<SavesFile>
  readonly paths: TestingPaths
  readonly locks?: LaunchLocks
}

/** 新建时不能与已有存档同名；再次启动已有存档不检查，早先建下的同名存档仍能启动。 */
function saveFor(file: SavesFile, input: TestLaunchInput): Result<TestSave> {
  if (input.saveId === null && nameTaken(file.saves, input)) {
    return fail('invalid', `这个项目已有名为“${input.name.trim()}”的测试存档`, {
      code: 'duplicate_name',
      params: { name: input.name.trim() }
    })
  }
  const base = {
    name: input.name,
    options: input.options,
    resetWorld: input.resetWorld,
    extraProjectIds: [...input.extraProjectIds]
  }
  if (input.saveId === null) {
    return ok({
      ...base,
      id: newSaveId(),
      projectId: input.projectId,
      isolation: input.isolation,
      devpackVersion: null,
      devpackPath: input.devpackPath,
      createdAt: Date.now(),
      lastLaunchedAt: null,
      lastError: null
    })
  }
  const found = file.saves.find((s) => s.id === input.saveId && s.projectId === input.projectId)
  if (!found) return fail('invalid', '找不到这个测试存档', { code: 'unknown_save' })
  return ok({ ...found, ...base, isolation: found.isolation, devpackPath: input.devpackPath })
}

/** 不隔离的测试共用真实的游戏数据目录，同一时间只能运行一个。 */
function sharedBusy(ctx: LaunchCtx, save: TestSave): Result<null> {
  const busy =
    save.isolation === 'none' &&
    (Boolean(ctx.locks?.shared) ||
      ctx.registry.findLive((s) => s.target?.session === SHARED_SESSION) !== undefined)
  return busy
    ? fail('invalid', '已有一个不隔离的测试在运行，请先结束它', { code: 'shared_busy' })
    : ok(null)
}

/**
 * 不隔离时 MCDK 不会自动打开 MCP 服务（读取状态、重载与动态调试都靠它），要显式打开；
 * 它也不分配端口（默认 19133），自己找一个空闲的，避免与其他工具冲突。
 */
async function setsFor(deps: TestingDeps, save: TestSave): Promise<readonly string[]> {
  if (save.isolation !== 'none') return RUN_SETS
  return [
    ...RUN_SETS,
    'mcp_server_config.enabled=true',
    `mcp_server_config.server_port=${await deps.freePort()}`
  ]
}

interface Collected {
  readonly main: ProjectPacksPort
  readonly packDirs: string[]
  readonly worldSource: string | null
}

/** 主项目与一起装载的项目的包目录；主项目是世界类项目（根目录有 level.dat）时由地图源目录处理它的包。 */
async function collect(ctx: LaunchCtx, ids: readonly string[]): Promise<Result<Collected>> {
  const projects: ProjectPacksPort[] = []
  for (const id of ids) {
    const project = await ctx.deps.projects.packsOf(id)
    if (!isOk(project)) return project
    projects.push(project.value)
  }
  const [main, ...rest] = projects
  if (!main) return fail('invalid', '找不到项目', { code: 'unknown_project' })
  const worldSource =
    main.world === '.' ||
    (main.world === undefined && (await pathExists(join(main.dir, 'level.dat'))))
      ? main.dir
      : null
  const dirsOf = (p: ProjectPacksPort) => p.packs.map((pack) => join(p.dir, pack.path))
  const packDirs = [...(worldSource ? [] : dirsOf(main)), ...rest.flatMap(dirsOf)]
  if (!packDirs.length && !worldSource) {
    return fail('invalid', '项目中没有可装载的行为包或资源包', { code: 'no_packs' })
  }
  return ok({ main, packDirs, worldSource })
}

/** .mcwb/.gitignore 中忽略 mcdk/（会话记录与日志只在本机有效）。 */
async function ignoreRuntime(projectDir: string): Promise<void> {
  const file = join(projectDir, '.mcwb', '.gitignore')
  const text = await readFile(file, 'utf8').catch(() => '')
  if (!text.split(/\r?\n/).includes('mcdk/')) {
    await appendFile(file, `${text && !text.endsWith('\n') ? '\n' : ''}mcdk/\n`)
  }
}

async function writeConfig(
  save: TestSave,
  input: Collected & {
    exe: string
    options: Record<string, unknown>
    auxPacks?: readonly ContributedAuxPack[]
    configPlugins?: readonly Record<string, unknown>[]
    windowStyle?: Record<string, unknown>
  }
): Promise<string> {
  const project = mcdkProjectOf(input.main.dir)
  const file = join(project, 'configs', `${save.id}.json`)
  await mkdir(join(project, 'configs'), { recursive: true })
  await ignoreRuntime(input.main.dir)
  const config = buildMcdkConfig({ save, ...input, gameExe: input.exe })
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return file
}

interface StartInput {
  readonly save: TestSave
  readonly collected: Collected
  readonly cli: McdkCliPort
  readonly config: string
  readonly devpackPath: string
  readonly hotReload: boolean
  readonly background: boolean
  readonly env?: Readonly<Record<string, string>>
  readonly debuggerPort: number | null
  readonly injectedPlugins: readonly string[]
  readonly dllPaths: readonly string[]
}

async function start(ctx: LaunchCtx, input: StartInput): Promise<Result<null>> {
  const { save, collected } = input
  const project = mcdkProjectOf(collected.main.dir)
  const session = sessionOf(save)
  const lane = laneOf(ctx.paths, save)
  if (lane) await mkdir(lane.root, { recursive: true })
  const run = await input.cli.run({
    project,
    config: input.config,
    lane,
    sets: await setsFor(ctx.deps, save),
    hotReload: input.hotReload,
    background: input.background,
    ...(input.env ? { env: input.env } : {})
  })
  if (!isOk(run)) return run
  const startedAt = Date.now()
  ctx.registry.addLive({
    id: `${save.id}-${startedAt}`,
    kind: 'live',
    projectId: save.projectId,
    projectName: collected.main.name,
    saveId: save.id,
    saveName: save.name,
    startedAt,
    target: { project, session },
    writer: await openLogWriter(ctx.paths.logs(save.projectId, save.id), startedAt),
    devpackPath: input.devpackPath,
    devpackVersion: save.devpackVersion,
    isolation: save.isolation,
    gamePid: run.value.gamePid ?? null,
    debuggerPort: input.debuggerPort,
    injectedPlugins: input.injectedPlugins,
    dllPaths: input.dllPaths
  })
  return ok(null)
}

function reserveLaunch(ctx: LaunchCtx, save: TestSave): Result<() => void> {
  if (ctx.registry.liveOf(save.id)) return ok(() => undefined)
  if (ctx.locks?.saves.has(save.id)) {
    return fail('invalid', '这个测试存档正在启动中', { code: 'save_running' })
  }
  const shared = sharedBusy(ctx, save)
  if (!isOk(shared)) return shared
  const locks = ctx.locks
  if (!locks) return ok(() => undefined)
  locks.saves.add(save.id)
  if (save.isolation === 'none') locks.shared = true
  return ok(() => {
    locks.saves.delete(save.id)
    if (save.isolation === 'none') locks.shared = false
  })
}

/** 若存档绑定的开发包路径已不存在，自动回退到默认开发包并清空失效路径。 */
async function resolveDevpackCommand(
  ctx: LaunchCtx,
  chosen: TestSave
): Promise<
  Result<{
    readonly command: { readonly exe: string; readonly version: string }
    readonly devpackPath: string | null
  }>
> {
  const first = await ctx.deps.devpacks.command(chosen.devpackPath, [])
  if (isOk(first)) return ok({ command: first.value, devpackPath: chosen.devpackPath })
  if (chosen.devpackPath === null || first.code !== 'unknown_path') return first
  ctx.deps.logger.warn('testing', `存档“${chosen.name}”指定的开发包已不存在，回退到默认开发包`)
  const fallback = await ctx.deps.devpacks.command(null, [])
  if (!isOk(fallback)) return fallback
  return ok({ command: fallback.value, devpackPath: null })
}

interface PreparedLaunch {
  readonly auxPacks: readonly ContributedAuxPack[]
  readonly configPlugins: readonly Record<string, unknown>[]
  readonly windowStyle: Record<string, unknown> | undefined
  readonly env: Readonly<Record<string, string>> | undefined
  readonly injectedPlugins: readonly string[]
  readonly dllPaths: readonly string[]
}

async function preparePluginLaunch(
  ctx: LaunchCtx,
  input: {
    readonly save: TestSave
    readonly mcdkConfig: Record<string, unknown>
    readonly devpackVersion: string
    readonly safeMode?: boolean
  }
): Promise<Result<PreparedLaunch>> {
  await cleanupStaleRuntimePlugins(ctx.paths, input.save)
  const contribRes = await resolveContributions({
    deps: ctx.deps,
    save: input.save,
    devpackVersion: input.devpackVersion,
    safeMode: input.safeMode
  })
  if (!isOk(contribRes)) return contribRes
  const contrib = contribRes.value
  const pluginCfg = resolveMcdkPlugins(input.mcdkConfig, contrib.mcdkPlugins)
  const windowStyle = applyWindowStyleOverride(
    input.mcdkConfig,
    contrib.windowStyle,
    ctx.deps.mcdk.windowStyleOf
  )
  const optionsTxtMarker = await applyOptionsTxt({
    paths: ctx.paths,
    save: input.save,
    overrides: contrib.optionsTxt,
    logger: ctx.deps.logger
  })
  const injectedPlugins = await recordLaunchLedger({
    paths: ctx.paths,
    save: input.save,
    contributions: contrib,
    optionsTxtMarker
  })
  return ok({
    auxPacks: contrib.packs,
    configPlugins: pluginCfg.configPlugins,
    windowStyle,
    env:
      pluginCfg.envPlugins.length > 0
        ? { MCDEV_PLUGINS: pluginCfg.envPlugins.join(';') }
        : undefined,
    injectedPlugins,
    dllPaths: pluginCfg.activeDllPaths
  })
}

async function recordStartFailure(
  ctx: LaunchCtx,
  info: {
    readonly save: TestSave
    readonly started: Exclude<Result<null>, { kind: 'ok' }>
    readonly injected: readonly string[]
  }
): Promise<void> {
  const { save, started, injected } = info
  await restoreOptionsTxt(ctx.paths, save)
  ctx.deps.logger.warn('testing', `开发测试启动失败：${started.message}`)
  const lastError = {
    code: started.code ?? 'launch_failed',
    message: started.message,
    ...(started.params ? { params: started.params } : {}),
    ...(injected.length > 0 ? { injectedPlugins: [...injected] } : {})
  }
  await putSave(ctx.store, { ...save, lastError })
}

async function runReservedLaunch(
  ctx: LaunchCtx,
  chosen: TestSave,
  input: TestLaunchInput
): Promise<Result<TestSave>> {
  const collected = await collect(ctx, [input.projectId, ...input.extraProjectIds])
  if (!isOk(collected)) return collected
  const resolved = await resolveDevpackCommand(ctx, chosen)
  if (!isOk(resolved)) return resolved
  const { command, devpackPath } = resolved.value
  const cli = await ctx.deps.mcdk.cli()
  if (!isOk(cli)) return cli
  const save: TestSave = {
    ...chosen,
    devpackPath,
    devpackVersion: command.version,
    lastLaunchedAt: Date.now(),
    lastError: null
  }
  const options = await ctx.deps.mcdk.launch()
  const prepared = await preparePluginLaunch(ctx, {
    save,
    mcdkConfig: options.config,
    devpackVersion: command.version,
    safeMode: input.safeMode
  })
  if (!isOk(prepared)) return prepared
  const config = await writeConfig(save, {
    ...collected.value,
    exe: command.exe,
    options: options.config,
    auxPacks: prepared.value.auxPacks,
    configPlugins: prepared.value.configPlugins,
    windowStyle: prepared.value.windowStyle
  })
  // 先记下存档再启动：启动后的任何失败都不会留下没有记录的存档目录与游戏
  await putSave(ctx.store, save)
  const started = await start(ctx, {
    save,
    collected: collected.value,
    cli: cli.value,
    config,
    devpackPath: dirname(command.exe),
    hotReload: options.hotReload,
    background: options.background,
    env: prepared.value.env,
    debuggerPort: modpcPort(options.config),
    injectedPlugins: prepared.value.injectedPlugins,
    dllPaths: prepared.value.dllPaths
  })
  if (isOk(started)) return ok(save)
  await recordStartFailure(ctx, { save, started, injected: prepared.value.injectedPlugins })
  return started
}

export async function launchTest(
  ctx: LaunchCtx,
  input: TestLaunchInput
): Promise<Result<TestSave>> {
  const chosen = saveFor(await ctx.store.read(), input)
  if (!isOk(chosen)) return chosen
  if (ctx.registry.liveOf(chosen.value.id)) return ok(chosen.value)
  const lease = reserveLaunch(ctx, chosen.value)
  if (!isOk(lease)) return lease
  try {
    return await runReservedLaunch(ctx, chosen.value, input)
  } finally {
    lease.value()
  }
}
