/** 工作台开发包的清理与删除护栏、以及自定义下载目录的安全边界校验。 */
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fail, ok, type Result } from '@workbench/shared'
import type {
  DevPackCleanupCandidate,
  DevPackCleanupPreview,
  DevPackCleanupResult,
  DevPackVersion
} from '../../../shared/dto/devpacks'
import { removeTree, treeSize } from '../../infra/fs-tree'
import type { JsonStore } from '../../infra/json-store'
import type { Logger } from '../../infra/logger'
import type { McStudioLocation } from '../../infra/mcstudio-locator'
import type { SavedDefault } from './devpacks.default'
import { isInside, removeScanCacheEntry, type DevPacksScanCacheFile } from './devpacks.scan'
import { newestFirst } from './devpacks.version'

export interface RunningDevPackRef {
  readonly path: string | null
  readonly version: string | null
}

export interface CleanupDeps {
  readonly norm: (path: string) => string
  readonly same: (a: string, b: string) => boolean
  readonly scanStore: JsonStore<DevPacksScanCacheFile>
  readonly runningDevpacks: () => readonly RunningDevPackRef[]
  readonly isBusy: (path: string) => boolean
  readonly logger: Logger
}

export interface CleanupInput {
  readonly versions: readonly DevPackVersion[]
  readonly downloadDir: string
  readonly savedDefault: SavedDefault | null
  readonly keepCount: number
}

const PROTECTED_STORAGE_SUBDIRS = ['testing', 'toolkits', 'review'] as const

function clampKeepCount(n: number): number {
  return Math.min(20, Math.max(1, Math.trunc(n) || 3))
}

function isInUseByTesting(
  v: DevPackVersion,
  running: readonly RunningDevPackRef[],
  same: (a: string, b: string) => boolean
): boolean {
  return running.some((r) => (r.path !== null ? same(r.path, v.path) : r.version === v.version))
}

/** 校验 targetPath 是 downloadDir 的非符号链接直接子目录。 */
async function isSafeWorkbenchChild(
  downloadDir: string,
  targetPath: string,
  norm: (path: string) => string
): Promise<boolean> {
  const rootResolved = resolve(downloadDir)
  const targetResolved = resolve(targetPath)
  if (norm(dirname(targetResolved)) !== norm(rootResolved)) return false
  const [rootInfo, targetInfo] = await Promise.all([
    lstat(rootResolved).catch(() => null),
    lstat(targetResolved).catch(() => null)
  ])
  if (!rootInfo || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return false
  if (!targetInfo || targetInfo.isSymbolicLink() || !targetInfo.isDirectory()) return false
  const [rootReal, targetReal] = await Promise.all([
    realpath(rootResolved).catch(() => null),
    realpath(targetResolved).catch(() => null)
  ])
  if (!rootReal || !targetReal) return false
  const nr = norm(rootReal)
  const nt = norm(targetReal)
  return norm(dirname(nt)) === nr && nt.startsWith(nr + sep)
}

interface PartitionedCleanup {
  readonly candidates: readonly DevPackVersion[]
  readonly skipped: readonly { readonly version: string; readonly reason: string }[]
  readonly keepCount: number
}

function partitionWorkbenchVersions(deps: CleanupDeps, input: CleanupInput): PartitionedCleanup {
  const keepCount = clampKeepCount(input.keepCount)
  const running = deps.runningDevpacks()
  const workbench = input.versions
    .filter((v) => v.source === 'workbench')
    .sort((a, b) => newestFirst(a.version, b.version))

  const topOk = new Set(
    workbench
      .filter((v) => v.status === 'ok')
      .slice(0, keepCount)
      .map((v) => deps.norm(v.path))
  )

  const candidates: DevPackVersion[] = []
  const skipped: { version: string; reason: string }[] = []

  for (const v of workbench) {
    const key = deps.norm(v.path)
    const isDefault =
      v.isDefault || (input.savedDefault !== null && deps.same(v.path, input.savedDefault.path))
    if (isDefault) skipped.push({ version: v.version, reason: 'default' })
    else if (isInUseByTesting(v, running, deps.same))
      skipped.push({ version: v.version, reason: 'in_use' })
    else if (deps.isBusy(v.path)) skipped.push({ version: v.version, reason: 'busy' })
    else if (topOk.has(key)) skipped.push({ version: v.version, reason: 'retained' })
    else candidates.push(v)
  }

  return { candidates, skipped, keepCount }
}

/** 预览自动/手动批量清理将会删除的工作台旧版本。 */
export async function previewWorkbenchCleanup(
  deps: CleanupDeps,
  input: CleanupInput
): Promise<DevPackCleanupPreview> {
  const { candidates, keepCount } = partitionWorkbenchVersions(deps, input)
  const safe: DevPackCleanupCandidate[] = []
  for (const v of candidates) {
    if (await isSafeWorkbenchChild(input.downloadDir, v.path, deps.norm)) {
      safe.push({ version: v.version, path: v.path, sizeBytes: v.sizeBytes })
    }
  }
  return { candidates: safe, keepCount }
}

/** 执行受五重护栏保护的旧版本清理，仅删除安全的 workbench 子目录。 */
export async function runWorkbenchCleanup(
  deps: CleanupDeps,
  input: CleanupInput
): Promise<DevPackCleanupResult> {
  const part = partitionWorkbenchVersions(deps, input)
  const skipped = [...part.skipped]
  const deleted: { version: string; path: string; bytes: number }[] = []
  let freedBytes = 0

  for (const v of part.candidates) {
    if (!(await isSafeWorkbenchChild(input.downloadDir, v.path, deps.norm))) {
      skipped.push({ version: v.version, reason: 'unsafe_path' })
      continue
    }
    const bytes = v.sizeBytes ?? (await treeSize(v.path))
    try {
      await removeTree(v.path)
      await removeScanCacheEntry(deps.scanStore, deps.norm(v.path))
      deleted.push({ version: v.version, path: v.path, bytes })
      freedBytes += bytes
    } catch (error) {
      deps.logger.warn('devpacks', `清理旧版本 ${v.version} 失败：${String(error)}`)
      skipped.push({ version: v.version, reason: 'delete_failed' })
    }
  }

  return { deleted, freedBytes, skipped }
}

/** 手动删除单个工作台版本目录；校验只读来源、占用状态、忙碌状态与路径边界。 */
export async function deleteWorkbenchVersion(
  deps: CleanupDeps,
  input: {
    readonly target: DevPackVersion
    readonly downloadDir: string
  }
): Promise<Result<null>> {
  const { target, downloadDir } = input
  if (target.source !== 'workbench') {
    return fail('invalid', '官方工作站或手动添加的目录为只读来源，不能删除', {
      code: 'devpack_readonly_source'
    })
  }
  if (isInUseByTesting(target, deps.runningDevpacks(), deps.same)) {
    return fail('invalid', `开发包 ${target.version} 正被运行中的测试实例使用`, {
      code: 'devpack_in_use',
      params: { version: target.version }
    })
  }
  if (deps.isBusy(target.path)) {
    return fail('invalid', `开发包 ${target.version} 正在校验或下载中`, {
      code: 'devpack_busy',
      params: { version: target.version }
    })
  }
  if (!(await isSafeWorkbenchChild(downloadDir, target.path, deps.norm))) {
    return fail('invalid', '删除路径越界或包含符号链接', { code: 'devpack_unsafe_path' })
  }
  try {
    await removeTree(target.path)
    await removeScanCacheEntry(deps.scanStore, deps.norm(target.path))
    return ok(null)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return fail('unknown', `删除版本目录失败：${reason}`, {
      code: 'devpack_delete_failed',
      params: { reason }
    })
  }
}

export interface DownloadDirCheckInput {
  readonly chosen: string
  readonly mcstudio: McStudioLocation | null
  readonly storageRoot: string | null
  readonly userDataDir: string
  readonly customDirs: readonly string[]
  readonly norm: (path: string) => string
}

function overlaps(a: string, b: string): boolean {
  return isInside(a, b) || isInside(b, a)
}

/** 解析真实路径；路径尚不存在时回溯最近存在的祖先目录再拼接尾段。 */
export async function resolveRealWithFallback(targetPath: string): Promise<string | null> {
  let cur = resolve(targetPath)
  const tail: string[] = []
  while (true) {
    const real = await realpath(cur).catch(() => null)
    if (real) return tail.length ? join(real, ...tail.reverse()) : real
    const parent = dirname(cur)
    if (parent === cur) return null
    tail.push(basename(cur))
    cur = parent
  }
}

/** 校验用户自选的工作台下载目录：拒绝符号链接、userData 根与受保护/只读目录重叠。 */
export async function validateDownloadDirChoice(
  input: DownloadDirCheckInput
): Promise<Result<null>> {
  const info = await lstat(input.chosen).catch(() => null)
  if (!info || info.isSymbolicLink() || !info.isDirectory()) {
    return fail('invalid', '所选下载目录不存在或为符号链接', { code: 'devpack_unsafe_path' })
  }
  const realChosen = await resolveRealWithFallback(input.chosen)
  if (!realChosen) {
    return fail('invalid', '无法解析所选下载目录的真实路径', { code: 'devpack_unsafe_path' })
  }
  const chosenNorm = input.norm(input.chosen)
  const realChosenNorm = input.norm(realChosen)
  const forbidden: string[] = [input.userDataDir, ...input.customDirs]
  if (input.mcstudio) {
    forbidden.push(input.mcstudio.downloadPath)
    if (input.mcstudio.installPath) forbidden.push(input.mcstudio.installPath)
  }
  if (input.storageRoot) {
    for (const sub of PROTECTED_STORAGE_SUBDIRS) forbidden.push(join(input.storageRoot, sub))
  }
  const resolvedForbidden = await Promise.all(
    forbidden.map(async (dir) => (await resolveRealWithFallback(dir)) ?? dir)
  )
  const hitRaw = forbidden.some((dir) => overlaps(chosenNorm, input.norm(dir)))
  const hitReal = resolvedForbidden.some((dir) => overlaps(realChosenNorm, input.norm(dir)))
  if (hitRaw || hitReal) {
    return fail('invalid', '所选下载目录与受保护目录或只读目录重叠', {
      code: 'devpack_unsafe_path'
    })
  }
  return ok(null)
}
