/** 开发包扫描、体积统计与工作线程消息入口。 */
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { parentPort } from 'node:worker_threads'
import {
  createFingerprintAcc,
  DEVPACK_EXECUTABLE,
  DEVPACK_INSTALLED,
  DEVPACK_MANIFEST,
  fingerprintManifestText,
  normalizeLookupKey,
  normalizeManifestRelParts,
  sameFingerprint,
  scanMd5ObjectEntries,
  type Md5TableFingerprint
} from '../../shared/devpacks-manifest'
import { isVersionName, newestFirst } from '../../shared/devpacks-version'
import type { DevPackSource, DevPackSourceKind, DevPackStatus } from '../../shared/dto/devpacks'
import {
  isStrictSubpath,
  runPrepareDownload,
  runVerifyMd5,
  type PrepareDownloadInput,
  type VerifyMd5Input,
  type WorkerJobContext
} from './devpacks-worker-core'

export interface DevPackScanCacheEntry {
  readonly path: string
  readonly source: DevPackSourceKind
  readonly stamp: string
  readonly status: DevPackStatus
  readonly fileCount: number | null
  readonly missing: number
  readonly updating: boolean
  readonly sizeBytes: number | null
  readonly sizeStamp: string | null
  readonly updatedAt: number
}

export interface ScanVersionsInput {
  readonly sources: readonly DevPackSource[]
  readonly cachedEntries: Readonly<Record<string, DevPackScanCacheEntry>>
  readonly platform: NodeJS.Platform
}

export interface ScannedVersionItem {
  readonly version: string
  readonly path: string
  readonly source: DevPackSourceKind
  readonly status: DevPackStatus
  readonly fileCount: number | null
  readonly missing: number
  readonly updating: boolean
  readonly sizeBytes: number | null
}

export interface ScanVersionsResult {
  readonly versions: readonly ScannedVersionItem[]
  readonly updatedEntries: Readonly<Record<string, DevPackScanCacheEntry>>
}

export interface DirSizeTarget {
  readonly path: string
  readonly cachedStamp: string | null
  readonly cachedBytes: number | null
}

export interface DirSizesInput {
  readonly jobId: string
  readonly dirs: readonly DirSizeTarget[]
}

export interface DirSizeProgress {
  readonly jobId: string
  readonly path: string
  readonly bytes: number
  readonly stamp: string
}

export interface DirSizesResult {
  readonly sizes: Readonly<Record<string, number>>
  readonly stamps: Readonly<Record<string, string>>
  readonly cancelled: boolean
}

const SIZE_BATCH = 64
const SCAN_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000
const SCAN_CACHE_MAX_ENTRIES = 200

export type DevPacksWorkerRequest =
  | { readonly id: number; readonly kind: 'cancel'; readonly jobId: string }
  | { readonly id: number; readonly kind: 'scan-versions'; readonly input: ScanVersionsInput }
  | { readonly id: number; readonly kind: 'dir-sizes'; readonly input: DirSizesInput }
  | { readonly id: number; readonly kind: 'verify-md5'; readonly input: VerifyMd5Input }
  | { readonly id: number; readonly kind: 'prepare-download'; readonly input: PrepareDownloadInput }

export type DevPacksWorkerMessage =
  | { readonly id: number; readonly type: 'progress'; readonly progress: unknown }
  | { readonly id: number; readonly type: 'result'; readonly result: unknown }
  | { readonly id: number; readonly type: 'error'; readonly error: string }

function normalizePath(path: string, platform: NodeJS.Platform): string {
  const full = resolve(path).replace(/[\\/]+$/, '')
  return platform === 'win32' ? full.toLowerCase() : full
}

async function probeRegularFile(path: string, followSymlinks: boolean): Promise<boolean> {
  const info = await (followSymlinks ? stat(path) : lstat(path)).catch(() => null)
  return Boolean(info && !info.isSymbolicLink() && info.isFile())
}

async function probeDir(path: string, followSymlinks: boolean): Promise<boolean> {
  const info = await (followSymlinks ? stat(path) : lstat(path)).catch(() => null)
  return Boolean(info && !info.isSymbolicLink() && info.isDirectory())
}

async function isVersionDir(dir: string, followSymlinks: boolean): Promise<boolean> {
  const [exe, manifest] = await Promise.all([
    probeRegularFile(join(dir, DEVPACK_EXECUTABLE), followSymlinks),
    probeRegularFile(join(dir, DEVPACK_MANIFEST), followSymlinks)
  ])
  return exe || manifest
}

async function listWorkbenchVersionDirs(root: string): Promise<string[]> {
  const rootInfo = await lstat(root).catch(() => null)
  if (!rootInfo || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return []
  const realRoot = await realpath(root).catch(() => null)
  if (!realRoot) return []
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue
    const dir = join(root, entry.name)
    const realDir = await realpath(dir).catch(() => null)
    if (!realDir || !isStrictSubpath(realDir, realRoot)) continue
    if (isVersionName(entry.name) || (await isVersionDir(dir, false))) out.push(dir)
  }
  return out
}

async function listSourceVersionDirs(source: DevPackSource): Promise<string[]> {
  if (source.kind === 'workbench') return listWorkbenchVersionDirs(source.path)
  if (await isVersionDir(source.path, true)) return [source.path]
  const entries = await readdir(source.path, { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const entry of entries) {
    const dir = join(source.path, entry.name)
    const folder = entry.isDirectory() || (entry.isSymbolicLink() && (await probeDir(dir, true)))
    if (folder && (isVersionName(entry.name) || (await isVersionDir(dir, true)))) out.push(dir)
  }
  return out
}

async function stampOf(dir: string, followSymlinks: boolean): Promise<string> {
  const reader = followSymlinks ? stat : lstat
  const parts = await Promise.all(
    [DEVPACK_MANIFEST, DEVPACK_INSTALLED, DEVPACK_EXECUTABLE].map((name) =>
      reader(join(dir, name)).then(
        (s) => (s.isSymbolicLink() ? '-' : `${s.size}:${s.mtimeMs}`),
        () => '-'
      )
    )
  )
  return parts.join('|')
}

async function sizeStampOf(dir: string): Promise<string> {
  const [d, m] = await Promise.all([
    lstat(dir).then(
      (s) => (s.isSymbolicLink() ? '-' : String(s.mtimeMs)),
      () => '-'
    ),
    lstat(join(dir, DEVPACK_MANIFEST)).then(
      (s) => (s.isSymbolicLink() ? '-' : String(s.mtimeMs)),
      () => '-'
    )
  ])
  return `${d}|${m}`
}

async function inspectManifestDir(dir: string): Promise<{
  readonly fileCount: number
  readonly missing: number
  readonly fingerprint: Md5TableFingerprint
} | null> {
  const text = await readFile(join(dir, DEVPACK_MANIFEST), 'utf8').catch(() => null)
  if (text === null) return null
  const names = await readdir(dir, { recursive: true }).catch(() => [] as string[])
  const caseInsensitive = process.platform === 'win32'
  const existing = new Set<string>()
  for (const rel of names) existing.add(normalizeLookupKey(rel, caseInsensitive))
  const acc = createFingerprintAcc()
  let fileCount = 0
  let missing = 0
  const ok = scanMd5ObjectEntries(text, (key, val) => {
    acc.add(key, val)
    if (val === null) return
    fileCount += 1
    const parts = normalizeManifestRelParts(key)
    if (!parts || !existing.has(normalizeLookupKey(parts.join('/'), caseInsensitive))) missing += 1
  })
  return ok ? { fileCount, missing, fingerprint: acc.finish() } : null
}

async function inspectVersionFresh(
  dir: string,
  source: DevPackSourceKind
): Promise<Omit<ScannedVersionItem, 'sizeBytes'>> {
  const [exe, inspected] = await Promise.all([
    probeRegularFile(join(dir, DEVPACK_EXECUTABLE), source !== 'workbench'),
    inspectManifestDir(dir)
  ])
  let updating = false
  if (source === 'mcstudio' && inspected) {
    const curText = await readFile(join(dir, DEVPACK_INSTALLED), 'utf8').catch(() => null)
    const curFp = curText ? fingerprintManifestText(curText) : null
    if (curFp) updating = !sameFingerprint(inspected.fingerprint, curFp)
  }
  const missing = inspected ? inspected.missing : 0
  const status: DevPackStatus = !exe || missing > 0 ? 'incomplete' : inspected ? 'ok' : 'unknown'
  return {
    version: basename(dir),
    path: dir,
    source,
    status,
    fileCount: inspected ? inspected.fileCount : null,
    missing,
    updating
  }
}

function pruneCacheEntries(
  entries: Map<string, DevPackScanCacheEntry>,
  now: number
): Record<string, DevPackScanCacheEntry> {
  const active = [...entries.entries()].filter(
    ([, item]) => now - item.updatedAt <= SCAN_CACHE_TTL_MS
  )
  active.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  return Object.fromEntries(active.slice(0, SCAN_CACHE_MAX_ENTRIES))
}

export async function runScanVersions(input: ScanVersionsInput): Promise<ScanVersionsResult> {
  const now = Date.now()
  const unique = new Map<string, ScannedVersionItem>()
  const mergedEntries = new Map<string, DevPackScanCacheEntry>(Object.entries(input.cachedEntries))

  for (const s of input.sources) {
    if (!s.present) continue
    for (const dir of await listSourceVersionDirs(s)) {
      const key = normalizePath(dir, input.platform)
      if (unique.has(key)) continue
      const stamp = await stampOf(dir, s.kind !== 'workbench')
      const cached = mergedEntries.get(key)
      const hit = cached && cached.stamp === stamp && cached.source === s.kind
      const item: ScannedVersionItem = hit
        ? {
            version: basename(dir),
            path: dir,
            source: s.kind,
            status: cached.status,
            fileCount: cached.fileCount,
            missing: cached.missing,
            updating: cached.updating,
            sizeBytes: cached.sizeBytes
          }
        : { ...(await inspectVersionFresh(dir, s.kind)), sizeBytes: cached?.sizeBytes ?? null }
      unique.set(key, item)
      mergedEntries.set(key, {
        path: dir,
        source: s.kind,
        stamp,
        status: item.status,
        fileCount: item.fileCount,
        missing: item.missing,
        updating: item.updating,
        sizeBytes: item.sizeBytes,
        sizeStamp: cached?.sizeStamp ?? null,
        updatedAt: now
      })
    }
  }

  return {
    versions: [...unique.values()].sort((a, b) => newestFirst(a.version, b.version)),
    updatedEntries: pruneCacheEntries(mergedEntries, now)
  }
}

async function computeSingleDirSize(dir: string, ctx: WorkerJobContext): Promise<number | null> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  const files = entries
    .filter((e) => e.isFile() && !e.isSymbolicLink())
    .map((e) => join(e.parentPath, e.name))
  let total = 0
  for (let i = 0; i < files.length; i += SIZE_BATCH) {
    if (ctx.isCancelled()) return null
    const batch = await Promise.all(
      files.slice(i, i + SIZE_BATCH).map((f) =>
        lstat(f).then(
          (s) => (!s.isSymbolicLink() && s.isFile() ? s.size : 0),
          () => 0
        )
      )
    )
    for (const size of batch) total += size
  }
  return total
}

export async function runDirSizes(
  input: DirSizesInput,
  ctx: WorkerJobContext,
  onProgress?: (progress: DirSizeProgress) => void
): Promise<DirSizesResult> {
  const sizes: Record<string, number> = {}
  const stamps: Record<string, string> = {}
  for (const target of input.dirs) {
    if (ctx.isCancelled()) return { sizes, stamps, cancelled: true }
    const stamp = await sizeStampOf(target.path)
    if (target.cachedStamp === stamp && target.cachedBytes !== null) {
      sizes[target.path] = target.cachedBytes
      stamps[target.path] = stamp
      onProgress?.({ jobId: input.jobId, path: target.path, bytes: target.cachedBytes, stamp })
      continue
    }
    const bytes = await computeSingleDirSize(target.path, ctx)
    if (bytes === null) return { sizes, stamps, cancelled: true }
    sizes[target.path] = bytes
    stamps[target.path] = stamp
    onProgress?.({ jobId: input.jobId, path: target.path, bytes, stamp })
  }
  return { sizes, stamps, cancelled: false }
}

const cancelledJobs = new Set<string>()

async function dispatchRequest(
  req: DevPacksWorkerRequest,
  emitProgress: (progress: unknown) => void
): Promise<unknown> {
  if (req.kind === 'cancel') {
    cancelledJobs.add(req.jobId)
    return null
  }
  if (req.kind === 'scan-versions') return runScanVersions(req.input)
  const jobId = req.input.jobId
  const ctx: WorkerJobContext = { isCancelled: () => cancelledJobs.has(jobId) }
  try {
    if (req.kind === 'dir-sizes') return await runDirSizes(req.input, ctx, emitProgress)
    if (req.kind === 'verify-md5') return await runVerifyMd5(req.input, ctx, emitProgress)
    return await runPrepareDownload(req.input, ctx, emitProgress)
  } finally {
    cancelledJobs.delete(jobId)
  }
}

if (parentPort) {
  const port = parentPort
  port.on('message', (req: DevPacksWorkerRequest) => {
    const emitProgress = (progress: unknown): void => {
      port.postMessage({ id: req.id, type: 'progress', progress } satisfies DevPacksWorkerMessage)
    }
    void dispatchRequest(req, emitProgress).then(
      (result) => {
        port.postMessage({ id: req.id, type: 'result', result } satisfies DevPacksWorkerMessage)
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        port.postMessage({
          id: req.id,
          type: 'error',
          error: message
        } satisfies DevPacksWorkerMessage)
      }
    )
  })
}
