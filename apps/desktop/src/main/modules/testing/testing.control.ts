/** 开发测试的运行状态与批量停止端口，供项目删除、插件桥接与退出应用前检查使用。 */
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { TestInstanceInfo } from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { callMcdkTool as invokeMcdkTool, executeCode } from './inspect'
import type { TestingCtx } from './testing.ctx'

const WAIT_STEP_MS = 250
const WAIT_ROUNDS = 12

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export interface TestingControl {
  /** 有测试正在运行（指定项目时只看这个项目）。 */
  hasRunning(projectId?: string): boolean
  /** 运行中的测试实例数量（指定项目时只看这个项目）。 */
  runningCount(projectId?: string): number
  /** 运行中测试实例正在使用的开发包引用。 */
  runningDevpacks(): readonly { readonly path: string | null; readonly version: string | null }[]
  /** 停止指定项目（或全部）正在运行的测试，并等待进程退出释放文件占用。 */
  stopAll(projectId?: string): Promise<Result<null>>
  /** 运行中测试实例注入的原生 DLL 路径列表。 */
  activeDllPaths(): readonly string[]
  isDllInUse(dllPath: string): Promise<boolean>
  listInstances(): Promise<readonly TestInstanceInfo[]>
  callMcdkTool(
    instanceId: string,
    tool: string,
    args?: Readonly<Record<string, unknown>>
  ): Promise<unknown>
  executeMcdkCode(instanceId: string, side: 'client' | 'server', code: string): Promise<unknown>
}

const stillRunning = (projectId?: string): Result<null> =>
  projectId
    ? fail('invalid', '这个项目有测试正在运行，请先结束', { code: 'project_running' })
    : fail('invalid', '有测试正在运行，请先结束', { code: 'tests_running' })

interface ControlTiming {
  readonly waitStepMs?: number
  readonly waitRounds?: number
}

/** 轮询状态直到目标测试全部退出或超时，避免目录仍被游戏或 MCDK 占用。 */
async function waitStopped(
  ctx: TestingCtx,
  projectId: string | undefined,
  timing?: ControlTiming
): Promise<boolean> {
  const rounds = timing?.waitRounds ?? WAIT_ROUNDS
  const stepMs = timing?.waitStepMs ?? WAIT_STEP_MS
  for (let i = 0; i < rounds; i++) {
    await ctx.registry.tick(true)
    if (!ctx.registry.hasLive(projectId)) return true
    await sleep(stepMs)
  }
  return !ctx.registry.hasLive(projectId)
}

async function checkDllInUse(ctx: TestingCtx, dllPath: string): Promise<boolean> {
  const isWin = (ctx.deps.platform ?? process.platform) === 'win32'
  const norm = (p: string) => (isWin ? resolve(p).toLowerCase() : resolve(p))
  const candidates = new Set([norm(dllPath)])
  const real = await realpath(dllPath).catch(() => null)
  if (real) candidates.add(norm(real))
  return ctx.registry
    .listLive()
    .some((s) => (s.dllPaths ?? []).some((p) => candidates.has(norm(p))))
}

function toInstanceInfo(
  s: ReturnType<TestingCtx['registry']['listLive']>[number]
): TestInstanceInfo {
  return {
    instanceId: s.id,
    saveId: s.saveId,
    projectId: s.projectId,
    state: s.state ?? 'starting',
    isolation: s.isolation ?? 'worlds',
    gamePid: s.gamePid ?? null,
    debuggerPort: s.debuggerPort ?? null,
    startedAt: s.startedAt
  }
}

export function createTestingControl(ctx: TestingCtx, timing?: ControlTiming): TestingControl {
  return {
    hasRunning: (projectId) => ctx.registry.hasLive(projectId),
    runningCount: (projectId) => ctx.registry.listLive(projectId).length,
    runningDevpacks: () =>
      ctx.registry.listLive().map((s) => ({
        path: s.devpackPath ?? null,
        version: s.devpackVersion ?? null
      })),
    activeDllPaths: () => [...new Set(ctx.registry.listLive().flatMap((s) => s.dllPaths ?? []))],
    isDllInUse: (dllPath) => checkDllInUse(ctx, dllPath),
    listInstances: async () => ctx.registry.listLive().map(toInstanceInfo),
    async callMcdkTool(instanceId, tool, args) {
      const res = await invokeMcdkTool(ctx, {
        sourceId: instanceId,
        tool,
        args: args ? { ...args } : {}
      })
      if (!isOk(res)) throw new Error(res.message)
      return res.value
    },
    async executeMcdkCode(instanceId, side, code) {
      const res = await executeCode(ctx, { sourceId: instanceId, side, code })
      if (!isOk(res)) throw new Error(res.message)
      return res.value
    },
    async stopAll(projectId) {
      const live = ctx.registry.listLive(projectId)
      if (!live.length) return ok(null)
      const cli = await ctx.deps.mcdk.cli()
      if (!isOk(cli)) return cli
      const results = await Promise.all(
        live.map((source) =>
          source.target ? cli.value.stop(source.target) : Promise.resolve(ok(null))
        )
      )
      const failed = results.find((r) => !isOk(r))
      const stopped = await waitStopped(ctx, projectId, timing)
      if (stopped) return ok(null)
      return failed ?? stillRunning(projectId)
    }
  }
}
