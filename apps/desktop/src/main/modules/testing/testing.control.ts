/** 开发测试的运行状态与批量停止端口，供项目删除与退出应用前检查使用。 */
import { fail, isOk, ok, type Result } from '@workbench/shared'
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

export function createTestingControl(ctx: TestingCtx, timing?: ControlTiming): TestingControl {
  return {
    hasRunning: (projectId) => ctx.registry.hasLive(projectId),
    runningCount: (projectId) => ctx.registry.listLive(projectId).length,
    runningDevpacks: () =>
      ctx.registry.listLive().map((s) => ({
        path: s.devpackPath ?? null,
        version: s.devpackVersion ?? null
      })),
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
