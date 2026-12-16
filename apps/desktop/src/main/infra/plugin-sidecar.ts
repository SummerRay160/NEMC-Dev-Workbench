/** Tier 2 插件 Sidecar 宿主：realpath 边界约束、显式 argv 无壳拉起、输出有界与整树终止。 */
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import type { PluginSidecarHandle, PluginSidecarOutputChunk } from '@workbench/plugin-contract'
import { isContainedPath, sha256OfFile } from './fs-probe'
import type { Logger } from './logger'
import { filterWorkerEnv } from './worker-env'

interface PluginSidecarSpawnOptions {
  readonly pluginId: string
  readonly specId: string
  readonly executablePath: string
  readonly allowedRoots: readonly string[]
  readonly args?: readonly string[]
  readonly cwd?: string
  readonly expectedSha256?: string | null
  readonly onOutput?: (chunk: PluginSidecarOutputChunk) => void
  readonly onExit?: (code: number | null) => void
}

interface PluginSidecarEntry {
  readonly handleId: string
  readonly pluginId: string
  readonly specId: string
  readonly pid: number
}

export interface PluginSidecarHost {
  spawn(options: PluginSidecarSpawnOptions): Promise<PluginSidecarHandle>
  kill(handleId: string): Promise<void>
  killForPlugin(pluginId: string): Promise<void>
  killAll(): Promise<void>
  activeCount(pluginId?: string): number
  activeHandles(): readonly PluginSidecarEntry[]
}

interface ActiveSidecar {
  readonly handleId: string
  readonly pluginId: string
  readonly specId: string
  readonly pid: number
  readonly child: ChildProcessWithoutNullStreams
  readonly closed: Promise<void>
  readonly notifyExit: (code: number | null) => void
  stopping: boolean
}

const MAX_LINE_CHARS = 8192
const TASKKILL_TIMEOUT_MS = 5000

async function resolveContainedExecutable(
  executablePath: string,
  allowedRoots: readonly string[]
): Promise<string> {
  if (allowedRoots.length === 0) throw new Error('未声明 Sidecar 允许目录')
  const realExe = await realpath(executablePath)
  const info = await stat(realExe)
  if (!info.isFile()) throw new Error('Sidecar 可执行路径不是普通文件')
  const realRoots = await Promise.all(allowedRoots.map((root) => realpath(root).catch(() => null)))
  if (!realRoots.some((root) => root !== null && isContainedPath(root, realExe))) {
    throw new Error('Sidecar 可执行路径越出插件允许目录')
  }
  return realExe
}

function createBoundedLineSplitter(
  stream: 'stdout' | 'stderr',
  emit?: (chunk: PluginSidecarOutputChunk) => void
) {
  let pending = ''
  const sendLine = (line: string): void => {
    if (!emit || !line) return
    const bounded = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}...` : line
    emit({ stream, text: bounded })
  }
  return {
    push(text: string): void {
      if (!emit) return
      const lines = (pending + text).split(/\r\n|\r|\n/)
      pending = lines.pop() ?? ''
      if (pending.length > MAX_LINE_CHARS) {
        sendLine(pending)
        pending = ''
      }
      for (const line of lines) sendLine(line)
    },
    flush(): void {
      if (pending) sendLine(pending)
      pending = ''
    }
  }
}

async function terminateProcessTree(entry: ActiveSidecar): Promise<void> {
  if (process.platform === 'win32' && entry.pid > 0) {
    await new Promise<void>((resolve) => {
      execFile(
        'taskkill',
        ['/PID', String(entry.pid), '/T', '/F'],
        { windowsHide: true, timeout: TASKKILL_TIMEOUT_MS },
        (error) => {
          if (error) {
            try {
              entry.child.kill('SIGKILL')
            } catch {
              // 进程已退出时忽略终止异常。
            }
          }
          resolve()
        }
      )
    })
  } else {
    try {
      entry.child.kill('SIGKILL')
    } catch {
      // 进程已退出时忽略终止异常。
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      entry.closed,
      new Promise<void>((resolve) => (timer = setTimeout(resolve, 1000)))
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function spawnSidecarEntry(
  active: Map<string, ActiveSidecar>,
  logger: Logger,
  options: PluginSidecarSpawnOptions
): Promise<PluginSidecarHandle> {
  const exe = await resolveContainedExecutable(options.executablePath, options.allowedRoots)
  if (options.expectedSha256) {
    const actual = await sha256OfFile(exe)
    if (actual !== options.expectedSha256.toLowerCase()) {
      throw new Error('Sidecar 可执行文件 SHA256 校验不符')
    }
  }
  const cwd = options.cwd ? await realpath(options.cwd) : undefined
  const child = spawn(exe, [...(options.args ?? [])], {
    cwd,
    shell: false,
    windowsHide: true,
    env: filterWorkerEnv()
  })
  const pid = await new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', () => resolve(child.pid ?? 0))
  })
  const handleId = randomUUID()
  const stdoutLines = createBoundedLineSplitter('stdout', options.onOutput)
  const stderrLines = createBoundedLineSplitter('stderr', options.onOutput)
  let resolveClosed!: () => void
  const closed = new Promise<void>((resolve) => (resolveClosed = resolve))
  let exitNotified = false
  const notifyExit = (code: number | null): void => {
    if (exitNotified) return
    exitNotified = true
    options.onExit?.(code)
  }
  const entry: ActiveSidecar = {
    handleId,
    pluginId: options.pluginId,
    specId: options.specId,
    pid,
    child,
    closed,
    notifyExit,
    stopping: false
  }
  active.set(handleId, entry)
  child.stdout.on('data', (chunk: Buffer) => stdoutLines.push(chunk.toString('utf8')))
  child.stderr.on('data', (chunk: Buffer) => stderrLines.push(chunk.toString('utf8')))
  child.once('close', (code) => {
    stdoutLines.flush()
    stderrLines.flush()
    if (active.get(handleId) === entry) active.delete(handleId)
    resolveClosed()
    notifyExit(entry.stopping ? null : code)
  })
  logger.info('plugins', `已启动 Sidecar：${options.pluginId}/${options.specId}（pid=${pid}）`)
  return { handleId, pid }
}

export function createPluginSidecarHost(deps: { readonly logger: Logger }): PluginSidecarHost {
  const active = new Map<string, ActiveSidecar>()
  const killOne = async (handleId: string): Promise<void> => {
    const entry = active.get(handleId)
    if (!entry) return
    entry.stopping = true
    active.delete(handleId)
    await terminateProcessTree(entry)
    entry.notifyExit(null)
  }
  return {
    spawn: (options) => spawnSidecarEntry(active, deps.logger, options),
    kill: killOne,
    killForPlugin: (pluginId) =>
      Promise.all(
        [...active.values()].filter((e) => e.pluginId === pluginId).map((e) => killOne(e.handleId))
      ).then(() => undefined),
    killAll: () => Promise.all([...active.keys()].map((id) => killOne(id))).then(() => undefined),
    activeCount: (pluginId) =>
      pluginId ? [...active.values()].filter((e) => e.pluginId === pluginId).length : active.size,
    activeHandles: () =>
      [...active.values()].map((e) => ({
        handleId: e.handleId,
        pluginId: e.pluginId,
        specId: e.specId,
        pid: e.pid
      }))
  }
}
