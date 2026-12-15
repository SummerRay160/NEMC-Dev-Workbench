/** mcdk 命令行的类型化封装：只用 MCDK 文档 docs/cli.md 记载的命令与 JSON 输出，按退出码给出失败原因。 */
import { randomBytes } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { fail, ok, type Result } from '@workbench/shared'
import type { McdkCliResult } from '../../../shared/dto/mcdk'
import { isDirectory } from '../../infra/fs-probe'
import type { ProcessResult, ProcessRunner } from '../../infra/process-runner'

const sessionSchema = z.object({
  name: z.string(),
  state: z.string(),
  gamePid: z.number().nullable().optional(),
  readyCount: z.number().default(0),
  laneRoot: z.string().default(''),
  worldFolderName: z.string().default(''),
  exitCode: z.number().nullable().optional(),
  stopped: z.boolean().optional()
})

type McdkSession = z.infer<typeof sessionSchema>

/** 一次启动：项目目录（.mcdev 所在）、配置文件、会话名与 Lane 目录。 */
/** 隔离会话：会话名、Lane 级别与目录。 */
interface McdkLane {
  readonly session: string
  readonly level: 'full' | 'worlds'
  readonly root: string
}

interface McdkRunArgs {
  readonly project: string
  readonly config: string
  /** null 为不隔离：MCDK 的 default 会话，直接使用真实的游戏数据目录。 */
  readonly lane: McdkLane | null
  readonly sets: readonly string[]
  /** 保存即热更新；不加时 run 关闭全部自动热更新，代码何时生效由重载决定。 */
  readonly hotReload: boolean
  /** 后台模式：游戏窗口不抢前台。 */
  readonly background: boolean
  /** 追加或合并到 MCDK 子进程的环境变量（如 MCDEV_PLUGINS）。 */
  readonly env?: Readonly<Record<string, string>>
}

export interface McdkCallImage {
  readonly data: string
  readonly mimeType: string
}

/** 工具调用的结果：退出码为 0 时 ok；output 为工具的文字输出，失败时为原因与输出。 */
interface McdkCallResult {
  readonly ok: boolean
  readonly output: string
  /** 只有工具的文字输出（不含失败原因），工具把结果写成 JSON 文本时从这里解析。 */
  readonly text: string
  /** 工具给出的结构化结果（structuredContent）；没有时为 null。 */
  readonly structured: unknown
  /** 工具返回的图片块（例如 capture_game_window）。 */
  readonly images: readonly McdkCallImage[]
}

export interface McdkCli {
  run(args: McdkRunArgs): Promise<Result<McdkSession>>
  ps(project: string): Promise<Result<McdkSession[]>>
  call(target: McdkTarget, tool: string, args: object): Promise<Result<McdkCallResult>>
  stop(target: McdkTarget): Promise<Result<null>>
  laneRemove(target: McdkTarget, laneRoot: string): Promise<Result<null>>
}

/** 会话所在的项目目录与会话名。 */
interface McdkTarget {
  readonly project: string
  readonly session: string
}

const REASONS: Readonly<Record<number, string>> = {
  2: 'MCDK 用法错误（命令或参数不被当前版本支持）',
  3: '配置错误，或找不到会话',
  4: '启动失败（端口被占用、进程无法创建，或多开组件被拦截）',
  5: '游戏意外退出',
  6: '等待超时',
  7: '工具返回错误'
}

/** stderr 的最后一行通常就是原因（MCDK 以 [ERROR] 开头）。 */
function failureOf(result: ProcessResult): Result<never> {
  if (result.error === 'not_found')
    return fail('invalid', '找不到 mcdk.exe', { code: 'mcdk_missing' })
  if (result.error === 'timeout')
    return fail('unknown', 'MCDK 没有及时响应', { code: 'mcdk_timeout' })
  const last = result.stderr.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? ''
  const reason = REASONS[result.code ?? -1] ?? `MCDK 运行失败（退出码 ${result.code}）`
  const detail = last.replace(/^\[ERROR\]\s*/, '')
  const known = REASONS[result.code ?? -1] !== undefined
  return fail('unknown', detail ? `${reason}：${detail}` : reason, {
    code: known ? `mcdk_exit_${result.code}` : 'mcdk_failed',
    params: { exitCode: result.code ?? -1, detail }
  })
}

function parsed<T>(result: ProcessResult, schema: z.ZodType<T>): Result<T> {
  if (result.code !== 0) return failureOf(result)
  try {
    const value = schema.safeParse(JSON.parse(result.stdout))
    if (value.success) return ok(value.data)
  } catch {
    // 输出不是 JSON：按格式无法识别处理
  }
  return fail('unknown', 'MCDK 的输出无法识别', { code: 'mcdk_output' })
}

interface ToolOutput {
  readonly content?: { type?: string; text?: string; data?: string; mimeType?: string }[]
  readonly structuredContent?: unknown
}

/** call 的输出是工具结果的 JSON：取出其中的文本、图片块与结构化结果；不是这种格式时原样作为文本。 */
export function toolResult(stdout: string): {
  text: string
  structured: unknown
  images: readonly McdkCallImage[]
} {
  try {
    const result = JSON.parse(stdout) as ToolOutput
    if (Array.isArray(result.content)) {
      const text = result.content
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n')
      const images = result.content
        .filter(
          (c): c is { type: 'image'; data: string; mimeType: string } =>
            c.type === 'image' && typeof c.data === 'string' && typeof c.mimeType === 'string'
        )
        .map((c) => ({ data: c.data, mimeType: c.mimeType }))
      return { text, structured: result.structuredContent ?? null, images }
    }
  } catch {
    // 不是 JSON
  }
  return { text: stdout.trim(), structured: null, images: [] }
}

/** 参数超过这个长度时写入临时文件，用 --args-file 传递（命令行长度有限）。 */
const ARGS_INLINE_MAX = 4000

async function withArgs<T>(args: object, use: (flags: string[]) => Promise<T>): Promise<T> {
  const text = JSON.stringify(args)
  if (text.length <= ARGS_INLINE_MAX) return use(['--args', text])
  const file = join(tmpdir(), `nw-mcdk-args-${randomBytes(6).toString('hex')}.json`)
  await writeFile(file, text, 'utf8')
  try {
    return await use(['--args-file', file])
  } finally {
    await rm(file, { force: true })
  }
}

const done = (result: ProcessResult): Result<null> =>
  result.code === 0 ? ok(null) : failureOf(result)

/** 子命令、--project 与其余参数依次排列（--project 必须跟在完整的子命令之后）。 */
interface Invocation {
  readonly command: readonly string[]
  readonly project: string
  readonly rest: readonly string[]
  readonly timeoutMs: number
  readonly env?: Readonly<Record<string, string>>
}

function splitPluginEnv(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
}

function mergeMcdevPlugins(
  base: string | undefined,
  extra: string | undefined
): string | undefined {
  const seen = new Set<string>()
  const merged: string[] = []
  for (const entry of [...splitPluginEnv(base), ...splitPluginEnv(extra)]) {
    const key = process.platform === 'win32' ? entry.toLowerCase() : entry
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(entry)
  }
  return merged.length > 0 ? merged.join(';') : undefined
}

function mergeRunEnv(
  env?: Readonly<Record<string, string>>
): Readonly<Record<string, string>> | undefined {
  if (!env) return undefined
  const mergedPlugins = mergeMcdevPlugins(process.env['MCDEV_PLUGINS'], env['MCDEV_PLUGINS'])
  if (mergedPlugins === undefined) {
    const { MCDEV_PLUGINS: _drop, ...rest } = env
    return Object.keys(rest).length > 0 ? rest : undefined
  }
  return { ...env, MCDEV_PLUGINS: mergedPlugins }
}

export function createMcdkCli(exe: string, run: ProcessRunner): McdkCli {
  const at = (i: Invocation) =>
    run(exe, [...i.command, '--project', i.project, ...i.rest], {
      timeoutMs: i.timeoutMs,
      ...(i.env ? { env: i.env } : {})
    })
  const session = (t: McdkTarget) => ['--session', t.session]
  return {
    async run(a) {
      const rest = [
        ...['--config', a.config],
        ...(a.lane
          ? ['--session', a.lane.session, '--lane', a.lane.level, '--lane-root', a.lane.root]
          : []),
        ...['--detach', '--reuse'],
        ...a.sets.flatMap((s) => ['--set', s]),
        ...(a.hotReload ? ['--hot-reload'] : []),
        ...(a.background ? ['--background'] : [])
      ]
      const env = mergeRunEnv(a.env)
      const result = await at({
        command: ['run'],
        project: a.project,
        rest,
        timeoutMs: 90_000,
        ...(env ? { env } : {})
      })
      return parsed(result, sessionSchema)
    },
    async ps(project) {
      const result = await at({ command: ['ps'], project, rest: ['--all'], timeoutMs: 15_000 })
      return parsed(result, z.array(sessionSchema))
    },
    async call(t, tool, args) {
      const result = await withArgs(args, (flags) =>
        at({
          command: ['call', tool],
          project: t.project,
          rest: [...session(t), ...flags],
          timeoutMs: 180_000
        })
      )
      if (result.error) return failureOf(result)
      const errors = result.code === 0 ? '' : result.stderr.trim()
      const { text, structured, images } = toolResult(result.stdout)
      const output = [text, errors].filter(Boolean).join('\n')
      return ok({ ok: result.code === 0, output, text, structured, images })
    },
    async stop(t) {
      const rest = session(t)
      return done(await at({ command: ['stop'], project: t.project, rest, timeoutMs: 30_000 }))
    },
    async laneRemove(t, laneRoot) {
      const rest = [...session(t), '--lane-root', laneRoot]
      const command = ['lane', 'remove']
      return done(await at({ command, project: t.project, rest, timeoutMs: 30_000 }))
    }
  }
}

const CLI_OUTPUT_MAX = 256 * 1024
const FORBIDDEN_DC = /(?:^|[^A-Za-z0-9_])dc_[A-Za-z0-9_]/i

const clip = (text: string) =>
  text.length > CLI_OUTPUT_MAX
    ? { text: text.slice(0, CLI_OUTPUT_MAX), truncated: true }
    : { text, truncated: false }

/** 受控离箱执行 mcdk 命令行（不经 shell）；按红线拒绝任何 dc_* 参数。 */
export async function runMcdkCli(
  exe: string,
  run: ProcessRunner,
  input: { args: readonly string[]; cwd?: string | null; timeoutMs?: number }
): Promise<Result<McdkCliResult>> {
  if (input.args.some((a) => FORBIDDEN_DC.test(a))) {
    return fail('invalid', '不允许传入 dc_ 开头的参数', { code: 'bad_args' })
  }
  if (input.cwd && !(await isDirectory(input.cwd))) {
    return fail('invalid', '找不到指定的工作目录', { code: 'missing_dir' })
  }
  const started = Date.now()
  const result = await run(exe, input.args, {
    ...(input.cwd ? { cwd: input.cwd } : {}),
    timeoutMs: input.timeoutMs ?? 60_000
  })
  if (result.error === 'not_found' || result.error === 'timeout') return failureOf(result)
  const out = clip(result.stdout)
  const err = clip(result.stderr)
  return ok({
    code: result.code,
    stdout: out.text,
    stderr: err.text,
    truncated: out.truncated || err.truncated,
    durationMs: Date.now() - started
  })
}
