/** 查找本机 Blockbench 可执行程序：按标准安装目录、PATH 与系统注册表探测，并在进程内缓存结果。 */
import { basename, join } from 'node:path'
import type { ExecutableFinder, HostInfo } from './executables'
import { isFile } from './fs-probe'
import type { ProcessRunner } from './process-runner'

export type BlockbenchLocator = () => Promise<string | null>

const REG_TIMEOUT_MS = 3000

const UNINSTALL_KEYS = [
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\blockbench',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\blockbench',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\blockbench'
] as const

const APP_PATHS_KEY =
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Blockbench.exe'
const OPEN_CMD_KEY = 'HKCU\\SOFTWARE\\Classes\\Applications\\Blockbench.exe\\shell\\open\\command'

function windowsStandardCandidates(env: HostInfo['env']): string[] {
  const roots = [
    env['LOCALAPPDATA'] && join(env['LOCALAPPDATA'], 'Programs', 'Blockbench'),
    env['ProgramFiles'] && join(env['ProgramFiles'], 'Blockbench'),
    env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)'], 'Blockbench')
  ]
  return roots
    .filter((root): root is string => Boolean(root))
    .map((root) => join(root, 'Blockbench.exe'))
}

async function firstExistingFile(
  files: readonly string[],
  winOnlyExe = false
): Promise<string | null> {
  for (const file of files) {
    if (winOnlyExe && basename(file).toLowerCase() !== 'blockbench.exe') continue
    if (await isFile(file)) return file
  }
  return null
}

function normalizeExeCandidate(raw: string): string {
  let text = raw.trim()
  if (text.startsWith('"') && text.includes('"', 1)) {
    const end = text.indexOf('"', 1)
    const after = text.slice(end + 1).trim()
    if (!after || /^,\s*-?\d+$/.test(after)) text = text.slice(1, end)
  }
  text = text.replace(/\s*,\s*-?\d+$/, '').trim()
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    text = text.slice(1, -1).trim()
  }
  return text
}

function extractCommandExe(raw: string): string {
  const trimmed = raw.trim()
  const quoted = /^"([^"]+)"/.exec(trimmed)
  if (quoted?.[1]) return quoted[1]
  const exeMatch = /^(.+?\.exe)(?:\s|$)/i.exec(trimmed)
  return exeMatch?.[1] ?? trimmed
}

function parseDefaultRegValue(output: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*\S+\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/.exec(line)
    if (match?.[1]) return match[1]
  }
  return null
}

function parseNamedRegValue(output: string, name: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\S+)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/.exec(line)
    if (match && match[1]?.toLowerCase() === name.toLowerCase()) return match[2] ?? null
  }
  return null
}

async function queryRegistryKey(
  run: ProcessRunner,
  regExe: string,
  args: readonly string[]
): Promise<string | null> {
  const res = await run(regExe, args, { timeoutMs: REG_TIMEOUT_MS })
  return res.code === 0 ? res.stdout : null
}

function candidatesFromUninstallStdout(stdout: string): string[] {
  const out: string[] = []
  const installDir = parseNamedRegValue(stdout, 'InstallLocation')
  if (installDir) {
    const clean = normalizeExeCandidate(installDir)
    if (clean)
      out.push(clean.toLowerCase().endsWith('.exe') ? clean : join(clean, 'Blockbench.exe'))
  }
  const displayIcon = parseNamedRegValue(stdout, 'DisplayIcon')
  if (displayIcon) {
    const clean = normalizeExeCandidate(displayIcon)
    if (clean) out.push(clean)
  }
  return out
}

async function queryWindowsRegistry(host: HostInfo, run: ProcessRunner): Promise<string | null> {
  const systemRoot = host.env['SystemRoot'] ?? host.env['WINDIR'] ?? 'C:\\Windows'
  const regExe = join(systemRoot, 'System32', 'reg.exe')
  const appPathsOut = await queryRegistryKey(run, regExe, ['query', APP_PATHS_KEY, '/ve'])
  if (appPathsOut) {
    const raw = parseDefaultRegValue(appPathsOut)
    if (raw) {
      const hit = await firstExistingFile([normalizeExeCandidate(raw)], true)
      if (hit) return hit
    }
  }
  for (const key of UNINSTALL_KEYS) {
    const out = await queryRegistryKey(run, regExe, ['query', key])
    if (!out) continue
    const hit = await firstExistingFile(candidatesFromUninstallStdout(out), true)
    if (hit) return hit
  }
  const openCmdOut = await queryRegistryKey(run, regExe, ['query', OPEN_CMD_KEY, '/ve'])
  if (!openCmdOut) return null
  const rawCmd = parseDefaultRegValue(openCmdOut)
  if (!rawCmd) return null
  return firstExistingFile([normalizeExeCandidate(extractCommandExe(rawCmd))], true)
}

async function scanWindows(
  find: ExecutableFinder,
  host: HostInfo,
  run?: ProcessRunner
): Promise<string | null> {
  const standard = await firstExistingFile(windowsStandardCandidates(host.env), true)
  if (standard) return standard
  const pathHits = [...(await find('Blockbench', [])), ...(await find('blockbench', []))]
  const fromPath = await firstExistingFile(pathHits, true)
  if (fromPath) return fromPath
  return run ? queryWindowsRegistry(host, run) : null
}

async function scanDarwin(find: ExecutableFinder, host: HostInfo): Promise<string | null> {
  const candidates = ['/Applications/Blockbench.app/Contents/MacOS/Blockbench']
  if (host.env['HOME']) {
    candidates.push(
      join(host.env['HOME'], 'Applications', 'Blockbench.app', 'Contents', 'MacOS', 'Blockbench')
    )
  }
  const direct = await firstExistingFile(candidates)
  if (direct) return direct
  return firstExistingFile(await find('blockbench', []))
}

async function scanLinux(find: ExecutableFinder): Promise<string | null> {
  const candidates = await find('blockbench', [
    '/usr/bin',
    '/usr/local/bin',
    '/snap/bin',
    '/var/lib/flatpak/exports/bin'
  ])
  return firstExistingFile(candidates)
}

/** 创建带进程内缓存的 Blockbench 定位器；缓存路径不再是文件时自动重扫。 */
export function createBlockbenchLocator(
  find: ExecutableFinder,
  host: HostInfo,
  run?: ProcessRunner
): BlockbenchLocator {
  let cached: string | null = null
  return async () => {
    if (cached && (await isFile(cached))) return cached
    if (host.platform === 'win32') cached = await scanWindows(find, host, run)
    else if (host.platform === 'darwin') cached = await scanDarwin(find, host)
    else cached = await scanLinux(find)
    return cached
  }
}
