import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProcessRunner } from './process-runner'
import { isDirectory } from './fs-probe'

/** 官方工作站（MC Studio）的下载目录；只读使用，工作台不改写其中的文件。 */
export interface McStudioLocation {
  readonly downloadPath: string
  readonly source: 'registry' | 'drive'
  /** 官方工作站的安装目录（注册表 InstallLocation）；找不到时为 null。 */
  readonly installPath: string | null
}

export type McStudioLocator = (options?: {
  readonly forceRefresh?: boolean
}) => Promise<McStudioLocation | null>

export interface McStudioLocatorOptions {
  readonly platform?: NodeJS.Platform
  readonly checkDir?: (path: string) => Promise<boolean>
  readonly checkDrive?: (driveRoot: string) => Promise<boolean>
}

const REGISTRY_KEY = 'HKCU\\SOFTWARE\\Netease\\MCStudio'

/** `reg query` 的输出：`    DownloadPath    REG_SZ    <下载目录>`。 */
function parseRegValue(output: string, name: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\S+)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/.exec(line)
    if (match && match[1]?.toLowerCase() === name.toLowerCase()) return match[2] ?? null
  }
  return null
}

async function probeMcStudio(
  run: ProcessRunner,
  deps: Required<McStudioLocatorOptions>
): Promise<McStudioLocation | null> {
  if (deps.platform !== 'win32') return null
  const system = process.env['SystemRoot'] ?? 'C:\\Windows'
  const reg = await run(join(system, 'System32', 'reg.exe'), ['query', REGISTRY_KEY], {
    timeoutMs: 5000
  })
  const value = (name: string) => (reg.code === 0 ? parseRegValue(reg.stdout, name) : null)
  const install = value('InstallLocation')
  const installPath = install && (await deps.checkDir(install)) ? install : null
  const fromRegistry = value('DownloadPath')
  if (fromRegistry && (await deps.checkDir(fromRegistry))) {
    return { downloadPath: fromRegistry, source: 'registry', installPath }
  }
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const candidate = `${letter}:\\MCStudioDownload`
    const found = (await deps.checkDrive(`${letter}:\\`)) && (await deps.checkDir(candidate))
    if (found) return { downloadPath: candidate, source: 'drive', installPath }
  }
  return null
}

/**
 * 先读注册表的 DownloadPath，没有或目录不存在时查找各盘根目录的 MCStudioDownload。
 * 缓存会话内最近一次探测结果并合并并发请求；目录失效或传入 forceRefresh 时重新探测。
 */
export function createMcStudioLocator(
  run: ProcessRunner,
  options: McStudioLocatorOptions = {}
): McStudioLocator {
  const deps: Required<McStudioLocatorOptions> = {
    platform: options.platform ?? process.platform,
    checkDir: options.checkDir ?? isDirectory,
    checkDrive:
      options.checkDrive ??
      ((root) =>
        access(root).then(
          () => true,
          () => false
        ))
  }
  let cached: McStudioLocation | null | undefined
  let inflight: Promise<McStudioLocation | null> | null = null
  let generation = 0

  return async (locateOptions) => {
    const forceRefresh = locateOptions?.forceRefresh === true
    if (!forceRefresh && cached !== undefined) {
      if (cached === null) return null
      if (await deps.checkDir(cached.downloadPath)) return cached
      cached = undefined
    }
    if (!forceRefresh && inflight) return inflight

    const myGen = ++generation
    const task = probeMcStudio(run, deps)
      .then((res) => {
        if (myGen === generation) cached = res
        return res
      })
      .finally(() => {
        if (myGen === generation) inflight = null
      })
    inflight = task
    return task
  }
}
