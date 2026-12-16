/** 日志来源的登记：运行中的实例追读会话日志并刷新状态；已结束的实例与打开的历史日志保留到用户移除。 */
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { LogChunk, LogSourceView } from '../../../../shared/dto/logs'
import {
  isRunning,
  type TestInstanceState,
  type TestInstanceView
} from '../../../../shared/dto/testing'
import type { Logger } from '../../../infra/logger'
import type { Publish } from '../../../ipc/events'
import { createLogBuffer, type LogBuffer, type LogWriter } from './logs.files'
import type { McdkCliPort, McdkTargetPort, SessionPort } from '../testing.ports'
import { flushRest, newTail, readNewLines, sessionLogOf, type TailState } from './logs.tail'

const TICK_MS = 700
/** 每几次拉取日志刷新一次状态（mcdk ps）。 */
const STATE_EVERY = 3

export interface LogSource {
  readonly id: string
  readonly kind: 'live' | 'history'
  readonly projectId: string
  readonly projectName: string
  readonly saveId: string
  readonly saveName: string
  readonly startedAt: number
  readonly buffer: LogBuffer
  endedAt: number | null
  state: TestInstanceState | null
  readyCount: number
  live: boolean
  /** 运行中的实例才有。 */
  target: McdkTargetPort | null
  /** 会话日志读到的位置。 */
  tail: TailState
  /** 重载资源时的进入次数；进入次数超过它说明已重新进入存档。没有在重新进入时为 null。 */
  reentering: number | null
  writer: LogWriter | null
  /** 启动该实例使用的开发包目录与版本号。 */
  readonly devpackPath?: string | null
  readonly devpackVersion?: string | null
  readonly isolation?: 'full' | 'worlds' | 'none'
  gamePid?: number | null
  readonly debuggerPort?: number | null
  readonly injectedPlugins?: readonly string[]
  readonly dllPaths?: readonly string[]
}

type SourceInit = Omit<
  LogSource,
  'buffer' | 'endedAt' | 'state' | 'readyCount' | 'live' | 'tail' | 'reentering'
>

const STATES: Readonly<Record<string, TestInstanceState>> = {
  process_started: 'starting',
  game_ready: 'ready',
  game_unavailable: 'unavailable',
  exited: 'exited',
  lost: 'lost'
}

const stateOf = (session: SessionPort): TestInstanceState => STATES[session.state] ?? 'lost'

const ended = (state: TestInstanceState | null): boolean => state !== null && !isRunning(state)

export interface RegistryDeps {
  readonly cli: () => Promise<Result<McdkCliPort>>
  readonly publish: Publish
  readonly logger: Logger
  /** 实例结束时（游戏退出或驱动消失）。 */
  readonly onEnded: (source: LogSource, session: SessionPort | null) => Promise<void> | void
}

export interface Registry {
  addLive(init: SourceInit): LogSource
  addHistory(init: Omit<SourceInit, 'target' | 'writer'>, texts: readonly string[]): LogSource
  get(id: string): LogSource | undefined
  list(): LogSourceView[]
  /** 存档正在运行或最近一次运行的实例。 */
  instanceOf(saveId: string): TestInstanceView | null
  liveOf(saveId: string): LogSource | undefined
  findLive(match: (source: LogSource) => boolean): LogSource | undefined
  listLive(projectId?: string): LogSource[]
  hasLive(projectId?: string): boolean
  dismiss(id: string): Result<null>
  /** 来源的状态在登记表之外改了（例如开始重新进入）：通知界面。 */
  touch(source: LogSource): void
  read(id: string, since: number): Result<LogChunk>
  /** 立即拉取一次（force 为 true 时同步刷新一次 mcdk ps 状态）。 */
  tick(force?: boolean): Promise<void>
}

export const viewOf = (s: LogSource): LogSourceView => ({
  id: s.id,
  projectId: s.projectId,
  projectName: s.projectName,
  saveId: s.saveId,
  saveName: s.saveName,
  kind: s.kind,
  state: s.state,
  startedAt: s.startedAt,
  endedAt: s.endedAt,
  reentering: s.reentering !== null,
  lineCount: s.buffer.stats().count,
  errorCount: s.buffer.stats().errors
})

const instanceView = (s: LogSource): TestInstanceView => ({
  id: s.id,
  saveId: s.saveId,
  projectId: s.projectId,
  state: s.state ?? 'exited',
  readyCount: s.readyCount,
  startedAt: s.startedAt,
  endedAt: s.endedAt,
  errorCount: s.buffer.stats().errors
})

interface Shared {
  readonly sources: Map<string, LogSource>
  changed(projectId: string): void
  publishSources(): void
}

interface PullCtx {
  readonly deps: RegistryDeps
  readonly shared: Shared
}

/** 新的日志行写入内存与文件，并推送给界面；错误数变化时同步刷新来源列表。 */
function append({ deps, shared }: PullCtx, s: LogSource, texts: readonly string[]): void {
  if (!texts.length) return
  const prevErrors = s.buffer.stats().errors
  const lines = s.buffer.append(texts, Date.now())
  s.writer?.write(lines)
  const next = lines.at(-1)?.seq ?? 0
  deps.publish('logs:appended', { sourceId: s.id, lines, next, dropped: 0 })
  if (s.buffer.stats().errors !== prevErrors) shared.publishSources()
}

/** 追读会话日志的新行；文件暂时读不了（例如还没建出来）时下次再试。 */
async function pullLogs(ctx: PullCtx, s: LogSource): Promise<void> {
  if (!s.target) return
  const texts = await readNewLines(sessionLogOf(s.target), s.tail).catch(() => [])
  append(ctx, s, texts)
}

function nextSessionPatch(s: LogSource, session: SessionPort | null) {
  const state = session ? stateOf(session) : 'lost'
  const readyCount = session?.readyCount ?? s.readyCount
  const gamePid = session?.gamePid ?? null
  if (state === s.state && readyCount === s.readyCount && gamePid === (s.gamePid ?? null)) {
    return null
  }
  const reentering = s.reentering !== null && readyCount > s.reentering ? null : s.reentering
  return { state, readyCount, gamePid, reentering }
}

async function finishSource(
  pullCtx: PullCtx,
  s: LogSource,
  session: SessionPort | null
): Promise<void> {
  await pullLogs(pullCtx, s)
  append(pullCtx, s, flushRest(s.tail))
  s.live = false
  s.endedAt = Date.now()
  await s.writer?.close()
  s.writer = null
  try {
    await pullCtx.deps.onEnded(s, session)
  } catch (error) {
    pullCtx.deps.logger.warn('testing', `测试结束回调执行失败：${String(error)}`)
  }
}

async function updateSource(
  pullCtx: PullCtx,
  s: LogSource,
  session: SessionPort | null
): Promise<void> {
  const patch = nextSessionPatch(s, session)
  if (!patch) return
  Object.assign(s, patch)
  if (ended(patch.state)) await finishSource(pullCtx, s, session)
  pullCtx.shared.changed(s.projectId)
}

/** 按项目目录分组查询状态（各项目并行）；会话记录不见了视为驱动已消失。 */
async function refreshLiveSources(
  pullCtx: PullCtx,
  cli: McdkCliPort,
  live: readonly LogSource[]
): Promise<void> {
  const projects = [...new Set(live.map((s) => s.target?.project ?? ''))]
  await Promise.all(
    projects.map(async (project) => {
      const listed = await cli.ps(project)
      if (!isOk(listed)) return
      const mine = live.filter((x) => x.target?.project === project)
      await Promise.all(
        mine.map((s) =>
          updateSource(pullCtx, s, listed.value.find((x) => x.name === s.target?.session) ?? null)
        )
      )
    })
  )
}

/** 定时拉取：运行中的实例每次拉日志，每 STATE_EVERY 次刷新状态；没有运行中的实例时停下。 */
function createPoller(deps: RegistryDeps, shared: Shared) {
  const pullCtx: PullCtx = { deps, shared }
  let timer: ReturnType<typeof setInterval> | undefined
  let inflightTick: Promise<void> | null = null
  let ticks = 0

  async function runTick(force: boolean): Promise<void> {
    try {
      const live = [...shared.sources.values()].filter((s) => s.live)
      if (!live.length) return void (clearInterval(timer), (timer = undefined))
      await Promise.all(live.map((s) => pullLogs(pullCtx, s)))
      if (!force && ++ticks % STATE_EVERY !== 0) return
      const cli = await deps.cli()
      if (isOk(cli)) await refreshLiveSources(pullCtx, cli.value, live)
    } catch (error) {
      deps.logger.warn('testing', `读取测试日志失败：${String(error)}`)
    }
  }

  async function tick(force = false): Promise<void> {
    if (inflightTick) {
      await inflightTick
      if (!force) return
      if (![...shared.sources.values()].some((s) => s.live)) return
    }
    const current = runTick(force).finally(() => {
      if (inflightTick === current) inflightTick = null
    })
    inflightTick = current
    await current
  }

  return {
    tick,
    start: () => void (timer ??= setInterval(() => void tick(), TICK_MS)).unref?.()
  }
}

/** 新来源的初始运行数据。 */
const blank = () => ({
  buffer: createLogBuffer(),
  endedAt: null,
  readyCount: 0,
  tail: newTail(),
  reentering: null
})

/** 只读的查询：按存档找最近一次运行、运行中的实例等。 */
function queries(sources: Map<string, LogSource>) {
  const latest = (saveId: string): LogSource | undefined =>
    [...sources.values()]
      .filter((s) => s.kind === 'live' && s.saveId === saveId)
      .sort((a, b) => b.startedAt - a.startedAt)[0]
  return {
    get: (id: string) => sources.get(id),
    list: () => [...sources.values()].map(viewOf),
    instanceOf: (saveId: string) => {
      const found = latest(saveId)
      return found ? instanceView(found) : null
    },
    liveOf: (saveId: string) => (latest(saveId)?.live ? latest(saveId) : undefined),
    findLive: (match: (source: LogSource) => boolean) =>
      [...sources.values()].find((s) => s.live && match(s)),
    listLive: (projectId?: string) =>
      [...sources.values()].filter((s) => s.live && (!projectId || s.projectId === projectId)),
    hasLive: (projectId?: string) =>
      [...sources.values()].some((s) => s.live && (!projectId || s.projectId === projectId))
  }
}

const MAX_ENDED_SOURCES = 8

function pruneEndedSources(sources: Map<string, LogSource>): void {
  const ended = [...sources.values()]
    .filter((s) => !s.live)
    .sort((a, b) => (a.endedAt ?? a.startedAt) - (b.endedAt ?? b.startedAt))
  const overflow = ended.length - MAX_ENDED_SOURCES
  for (let i = 0; i < overflow; i += 1) {
    const old = ended[i]
    if (old) sources.delete(old.id)
  }
}

export function createRegistry(deps: RegistryDeps): Registry {
  const sources = new Map<string, LogSource>()
  const publishSources = (): void => {
    deps.publish('logs:sources-changed', [...sources.values()].map(viewOf))
  }
  const changed = (projectId: string): void => {
    pruneEndedSources(sources)
    publishSources()
    deps.publish('testing:changed', { projectId })
  }
  const poller = createPoller(deps, { sources, changed, publishSources })

  function add(source: LogSource): LogSource {
    sources.set(source.id, source)
    changed(source.projectId)
    return source
  }

  return {
    ...queries(sources),
    addLive(init) {
      const source = add({
        ...init,
        ...blank(),
        gamePid: init.gamePid ?? null,
        state: 'starting',
        live: true
      })
      poller.start()
      return source
    },
    addHistory(init, texts) {
      const fresh = blank()
      fresh.buffer.append(texts, init.startedAt)
      const ended = { target: null, writer: null, endedAt: init.startedAt }
      return add({ ...init, ...fresh, ...ended, state: null, live: false })
    },
    touch: (source) => changed(source.projectId),
    dismiss(id) {
      const source = sources.get(id)
      if (!source) return ok(null)
      if (source.live)
        return fail('invalid', '实例还在运行，结束后才能移除', { code: 'source_running' })
      sources.delete(id)
      changed(source.projectId)
      return ok(null)
    },
    read(id, since) {
      const source = sources.get(id)
      if (!source) return fail('invalid', '日志来源不存在', { code: 'unknown_source' })
      return ok({ sourceId: id, ...source.buffer.read(since) })
    },
    tick: poller.tick
  }
}
