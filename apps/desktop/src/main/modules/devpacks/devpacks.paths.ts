/** 开发包下载目录的安全边界校验、原子清单写入与只读复用源排序。 */
import { lstat, mkdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { fail, ok, type Result } from '@workbench/shared'
import {
  DEVPACK_MANIFEST,
  isManifestRootDir,
  normalizeManifestDirParts
} from '../../../shared/devpacks-manifest'
import { majorMinorOf, newestFirst } from '../../../shared/devpacks-version'
import type { DevPackVersion } from '../../../shared/dto/devpacks'
import type { McStudioLocation } from '../../infra/mcstudio-locator'
import { resolveRealWithFallback } from './devpacks.cleanup'
import { isInside } from './devpacks.scan'

const overlaps = (a: string, b: string): boolean => isInside(a, b) || isInside(b, a)

/** 校验下载目标目录（含 realpath 别名）不与只读来源重叠，且不与校验任务冲突。 */
export async function validateTargetLocation(input: {
  readonly targetDir: string
  readonly version: string
  readonly mcstudio: McStudioLocation | null
  readonly norm: (path: string) => string
  readonly isVerifying: (path: string) => boolean
}): Promise<Result<null>> {
  const realTarget = (await resolveRealWithFallback(input.targetDir)) ?? input.targetDir
  const targetNorm = input.norm(input.targetDir)
  const realTargetNorm = input.norm(realTarget)
  const blocked: string[] = []
  if (input.mcstudio) {
    blocked.push(input.mcstudio.downloadPath)
    if (input.mcstudio.installPath) blocked.push(input.mcstudio.installPath)
  }
  const resolvedBlocked = await Promise.all(
    blocked.map(async (dir) => (await resolveRealWithFallback(dir)) ?? dir)
  )
  const hitRaw = blocked.some((dir) => overlaps(targetNorm, input.norm(dir)))
  const hitReal = resolvedBlocked.some((dir) => overlaps(realTargetNorm, input.norm(dir)))
  if (hitRaw || hitReal) {
    return fail('invalid', '下载目标目录与只读目录冲突', { code: 'devpack_unsafe_path' })
  }
  if (input.isVerifying(input.targetDir)) {
    return fail('invalid', `开发包 ${input.version} 正在校验中`, {
      code: 'devpack_busy',
      params: { version: input.version }
    })
  }
  return ok(null)
}

async function ensureRealDir(dir: string): Promise<boolean> {
  const info = await lstat(dir).catch(() => null)
  if (!info) {
    await mkdir(dir, { recursive: true })
    return true
  }
  return !info.isSymbolicLink() && info.isDirectory()
}

/** 校验并建立下载根目录与版本子目录，拒绝符号链接与目录越界。 */
export async function ensureSafeDownloadTarget(
  downloadDir: string,
  targetDir: string,
  norm: (path: string) => string
): Promise<Result<null>> {
  if (!(await ensureRealDir(downloadDir)) || !(await ensureRealDir(targetDir))) {
    return fail('invalid', '下载目录为符号链接或非目录', { code: 'devpack_unsafe_path' })
  }
  const [realRoot, realTarget] = await Promise.all([
    realpath(downloadDir).catch(() => null),
    realpath(targetDir).catch(() => null)
  ])
  if (!realRoot || !realTarget) {
    return fail('invalid', '无法解析下载目录真实路径', { code: 'devpack_unsafe_path' })
  }
  const nr = norm(realRoot)
  const nt = norm(realTarget)
  if (norm(dirname(nt)) !== nr || !nt.startsWith(nr + sep)) {
    return fail('invalid', '目标目录越出下载根目录', { code: 'devpack_unsafe_path' })
  }
  return ok(null)
}

/** 先写入临时分片文件再原子重命名为 patch.json，拒绝已存在的符号链接目标。 */
export async function writeAtomicManifest(
  targetDir: string,
  jobSuffix: string,
  text: string
): Promise<void> {
  const dest = join(targetDir, DEVPACK_MANIFEST)
  const part = `${dest}.part.${jobSuffix}`
  for (const p of [dest, part]) {
    const info = await lstat(p).catch(() => null)
    if (info && (info.isSymbolicLink() || info.isDirectory())) {
      throw new Error('devpack_unsafe_path')
    }
  }
  await writeFile(part, text, 'utf8')
  try {
    await rename(part, dest)
  } catch (error) {
    await rm(part, { force: true }).catch(() => undefined)
    throw error
  }
}

async function ensureSingleSafeDir(
  current: string,
  realRootNorm: string,
  norm: (path: string) => string
): Promise<boolean> {
  const existing = await lstat(current).catch(() => null)
  if (!existing) await mkdir(current).catch(() => undefined)
  const info = existing ?? (await lstat(current).catch(() => null))
  if (!info || info.isSymbolicLink() || !info.isDirectory()) return false
  const realDir = await realpath(current).catch(() => null)
  return Boolean(realDir && norm(realDir).startsWith(realRootNorm + sep))
}

async function ensureSafeDirChain(input: {
  readonly targetDir: string
  readonly realRootNorm: string
  readonly dirParts: readonly string[]
  readonly norm: (path: string) => string
  readonly verified: Set<string>
}): Promise<boolean> {
  let cur = input.targetDir
  for (const seg of input.dirParts) {
    cur = join(cur, seg)
    if (input.verified.has(cur)) continue
    if (!(await ensureSingleSafeDir(cur, input.realRootNorm, input.norm))) return false
    input.verified.add(cur)
  }
  return true
}

/** 落盘单文件前校验每级父目录与目标/分片路径均非符号链接且严格位于版本目录内。 */
export async function ensureSafeTargetFilePath(input: {
  readonly targetDir: string
  readonly parts: readonly string[]
  readonly jobId: string
  readonly norm: (path: string) => string
  readonly verified: Set<string>
}): Promise<Result<string>> {
  const realRoot = await realpath(input.targetDir).catch(() => null)
  if (!realRoot) return fail('invalid', '下载目录不可访问', { code: 'devpack_unsafe_path' })
  const okChain = await ensureSafeDirChain({
    targetDir: input.targetDir,
    realRootNorm: input.norm(realRoot),
    dirParts: input.parts.slice(0, -1),
    norm: input.norm,
    verified: input.verified
  })
  if (!okChain) {
    return fail('invalid', '父目录包含符号链接或越出版本目录', { code: 'devpack_unsafe_path' })
  }
  const dest = join(input.targetDir, ...input.parts)
  const part = `${dest}.part.${input.jobId}`
  for (const p of [dest, part]) {
    const info = await lstat(p).catch(() => null)
    if (info && (info.isSymbolicLink() || info.isDirectory())) {
      return fail('invalid', '目标文件路径包含符号链接或目录冲突', { code: 'devpack_unsafe_path' })
    }
  }
  return ok(dest)
}

/** 在下载完成后补建 patch.json 声明的空目录，逐级校验 containment 与符号链接。 */
export async function ensureManifestDirs(
  targetDir: string,
  dirs: readonly string[],
  norm: (path: string) => string
): Promise<Result<null>> {
  const realRoot = await realpath(targetDir).catch(() => null)
  if (!realRoot) return fail('invalid', '下载目录不可访问', { code: 'devpack_unsafe_path' })
  const realRootNorm = norm(realRoot)
  const verified = new Set<string>()
  for (const dir of dirs) {
    if (isManifestRootDir(dir)) continue
    const parts = normalizeManifestDirParts(dir)
    if (!parts) return fail('invalid', '清单包含不安全目录路径', { code: 'devpack_unsafe_path' })
    const okChain = await ensureSafeDirChain({
      targetDir,
      realRootNorm,
      dirParts: parts,
      norm,
      verified
    })
    if (!okChain) {
      return fail('invalid', '目录路径越界或命中符号链接', { code: 'devpack_unsafe_path' })
    }
  }
  return ok(null)
}

/** 按同主次系列优先、完整包优先、新版本优先排序，筛选跨版本只读复用源目录。 */
export function selectDonorDirs(input: {
  readonly versions: readonly DevPackVersion[]
  readonly targetDir: string
  readonly targetVersion: string
  readonly norm: (path: string) => string
  readonly same: (a: string, b: string) => boolean
}): string[] {
  const targetSeries = majorMinorOf(input.targetVersion)
  const seen = new Set<string>()
  const candidates = input.versions.filter((v) => {
    if (input.same(v.path, input.targetDir)) return false
    const key = input.norm(v.path)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  candidates.sort((a, b) => {
    const aSameSeries = targetSeries !== null && majorMinorOf(a.version) === targetSeries ? 0 : 1
    const bSameSeries = targetSeries !== null && majorMinorOf(b.version) === targetSeries ? 0 : 1
    if (aSameSeries !== bSameSeries) return aSameSeries - bSameSeries
    if ((a.status === 'ok') !== (b.status === 'ok')) return a.status === 'ok' ? -1 : 1
    return newestFirst(a.version, b.version)
  })
  return candidates.map((v) => v.path)
}

/** 判断版本目标目录在下载开始前是否已存在，用于区分全新下载与补全修复。 */
export const targetDirExists = (dir: string): Promise<boolean> =>
  stat(dir).then(
    () => true,
    () => false
  )

/** 取消全新下载后安全清理未完成的版本目录，不主动建目录，拒绝符号链接与目录越界。 */
export async function removeCancelledTargetDir(input: {
  readonly downloadDir: string
  readonly targetDir: string
  readonly norm: (path: string) => string
  readonly onError: (reason: string) => void
}): Promise<void> {
  try {
    const info = await lstat(input.targetDir).catch(() => null)
    if (!info || info.isSymbolicLink() || !info.isDirectory()) return
    const [realRoot, realTarget] = await Promise.all([
      realpath(input.downloadDir).catch(() => null),
      realpath(input.targetDir).catch(() => null)
    ])
    if (!realRoot || !realTarget) return
    const rootNorm = input.norm(realRoot)
    const targetNorm = input.norm(realTarget)
    if (rootNorm === targetNorm || !isInside(targetNorm, rootNorm)) return
    await rm(input.targetDir, { recursive: true, force: true })
  } catch (error) {
    input.onError(String(error))
  }
}
