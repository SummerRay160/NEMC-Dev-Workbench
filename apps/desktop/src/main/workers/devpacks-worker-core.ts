/** 开发包 Worker 核心：路径安全校验、MD5 流式校验与下载前单遍复用预检。 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, unlink } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { runPool } from '@workbench/shared'
import {
  DEVPACK_MANIFEST,
  normalizeLookupKey,
  normalizeManifestRelParts,
  scanMd5ObjectEntries
} from '../../shared/devpacks-manifest'
import type { DevPackVerifyProgress, DevPackVerifyResult } from '../../shared/dto/devpacks'

const HASH_LIMIT = 4
const REPORT_EVERY = 100
const REPORT_MS = 250
const VERIFY_LIST_LIMIT = 50

export interface VerifyMd5Input {
  readonly jobId: string
  readonly dir: string
}

export type VerifyMd5Result =
  | { readonly foundManifest: false }
  | { readonly foundManifest: true; readonly result: DevPackVerifyResult }

export interface PrepareDownloadInput {
  readonly jobId: string
  readonly targetDir: string
  readonly jobSuffix: string
  readonly manifestEntries: readonly { readonly key: string; readonly md5: string }[]
  readonly donorDirs: readonly string[]
}

export interface PrepareDownloadProgress {
  readonly jobId: string
  readonly stage: 'preflight' | 'copying'
  readonly filesTotal: number
  readonly filesDone: number
  readonly alreadyValidCount: number
  readonly reusedFromLocalCount: number
}

export interface PrepareDownloadResult {
  readonly alreadyValidCount: number
  readonly reusedFromLocalCount: number
  readonly missingKeys: readonly string[]
  readonly cancelled: boolean
}

export interface WorkerJobContext {
  readonly isCancelled: () => boolean
}

interface SafeRoot {
  readonly dir: string
  readonly real: string
  readonly cache: Map<string, boolean>
}

interface ParsedManifestItem {
  readonly key: string
  readonly parts: string[]
  readonly md5: string
}

interface DonorState {
  readonly root: SafeRoot
  readonly manifestMd5: Map<string, string> | null
}

export function isStrictSubpath(childReal: string, parentReal: string): boolean {
  const a = process.platform === 'win32' ? childReal.toLowerCase() : childReal
  const b = process.platform === 'win32' ? parentReal.toLowerCase() : parentReal
  return a.startsWith(b + sep)
}

async function verifySafeDirChain(root: SafeRoot, dirParts: readonly string[]): Promise<boolean> {
  let current = root.dir
  for (const seg of dirParts) {
    current = join(current, seg)
    const cached = root.cache.get(current)
    if (cached !== undefined) {
      if (!cached) return false
      continue
    }
    const info = await lstat(current).catch(() => null)
    const realSeg =
      info && !info.isSymbolicLink() && info.isDirectory()
        ? await realpath(current).catch(() => null)
        : null
    const ok = Boolean(realSeg && isStrictSubpath(realSeg, root.real))
    root.cache.set(current, ok)
    if (!ok) return false
  }
  return true
}

async function verifyContainedFile(
  root: SafeRoot,
  parts: readonly string[]
): Promise<string | null> {
  if (!(await verifySafeDirChain(root, parts.slice(0, -1)))) return null
  const filePath = join(root.dir, ...parts)
  const info = await lstat(filePath).catch(() => null)
  if (!info || info.isSymbolicLink() || !info.isFile()) return null
  const realFile = await realpath(filePath).catch(() => null)
  return realFile && isStrictSubpath(realFile, root.real) ? filePath : null
}

async function md5FileStream(file: string, isCancelled: () => boolean): Promise<string | null> {
  const hash = createHash('md5')
  const stream = createReadStream(file)
  try {
    for await (const chunk of stream) {
      if (isCancelled()) {
        stream.destroy()
        return null
      }
      hash.update(chunk as Buffer)
    }
    return hash.digest('hex')
  } catch {
    stream.destroy()
    return ''
  }
}

export async function runVerifyMd5(
  input: VerifyMd5Input,
  ctx: WorkerJobContext,
  onProgress?: (progress: DevPackVerifyProgress) => void
): Promise<VerifyMd5Result> {
  const text = await readFile(join(input.dir, DEVPACK_MANIFEST), 'utf8').catch(() => null)
  if (text === null) return { foundManifest: false }
  const entries: Array<{
    readonly key: string
    readonly parts: string[] | null
    readonly md5: string
  }> = []
  const ok = scanMd5ObjectEntries(text, (key, val) => {
    if (val !== null)
      entries.push({ key, parts: normalizeManifestRelParts(key), md5: val.toLowerCase() })
  })
  if (!ok) return { foundManifest: false }

  const realRoot = await realpath(input.dir).catch(() => null)
  const safeRoot: SafeRoot | null = realRoot
    ? { dir: input.dir, real: realRoot, cache: new Map() }
    : null
  const total = entries.length
  const missing: string[] = []
  const mismatched: string[] = []
  let done = 0
  let lastDone = 0
  let lastAt = Date.now()
  onProgress?.({ path: input.dir, done: 0, total })

  await runPool(entries, { limit: HASH_LIMIT, stop: ctx.isCancelled }, async (entry) => {
    const safeFile =
      safeRoot && entry.parts ? await verifyContainedFile(safeRoot, entry.parts) : null
    if (!safeFile) {
      if (missing.length < VERIFY_LIST_LIMIT) missing.push(entry.key)
    } else {
      const actual = await md5FileStream(safeFile, ctx.isCancelled)
      if (actual === null) return
      if (actual !== entry.md5 && mismatched.length < VERIFY_LIST_LIMIT) mismatched.push(entry.key)
    }
    done += 1
    if (done - lastDone >= REPORT_EVERY || Date.now() - lastAt >= REPORT_MS || done === total) {
      lastDone = done
      lastAt = Date.now()
      onProgress?.({ path: input.dir, done, total })
    }
  })

  return {
    foundManifest: true,
    result: { path: input.dir, total, mismatched, missing, cancelled: ctx.isCancelled() }
  }
}

async function sweepPartFiles(rootDir: string): Promise<void> {
  const entries = await readdir(rootDir, { recursive: true, withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isFile() || !entry.name.includes('.part.')) continue
    const full = join(entry.parentPath, entry.name)
    const info = await lstat(full).catch(() => null)
    if (info && !info.isSymbolicLink() && info.isFile()) await unlink(full).catch(() => undefined)
  }
}

async function ensureSingleSafeDir(root: SafeRoot, current: string): Promise<boolean> {
  if (root.cache.get(current)) return true
  const existing = await lstat(current).catch(() => null)
  if (!existing) await mkdir(current).catch(() => undefined)
  const info = existing ?? (await lstat(current).catch(() => null))
  if (!info || info.isSymbolicLink() || !info.isDirectory()) return false
  const realSeg = await realpath(current).catch(() => null)
  if (!realSeg || !isStrictSubpath(realSeg, root.real)) return false
  root.cache.set(current, true)
  return true
}

async function ensureSafeParentDirs(root: SafeRoot, dirParts: readonly string[]): Promise<boolean> {
  let current = root.dir
  for (const seg of dirParts) {
    current = join(current, seg)
    if (!(await ensureSingleSafeDir(root, current))) return false
  }
  return true
}

async function copyFileVerifiedSinglePass(
  src: string,
  dest: string,
  opts: {
    readonly expectedMd5: string
    readonly jobSuffix: string
    readonly isCancelled: () => boolean
  }
): Promise<boolean> {
  const part = `${dest}.part.${opts.jobSuffix}`
  const reader = createReadStream(src)
  const writer = createWriteStream(part)
  const hash = createHash('md5')
  let streamErr: Error | null = null
  let rejectDrain: ((err: Error) => void) | null = null
  writer.on('error', (err) => {
    streamErr = err
    rejectDrain?.(err)
    rejectDrain = null
  })
  let aborted = false
  try {
    for await (const chunk of reader) {
      if (opts.isCancelled() || streamErr) {
        aborted = true
        break
      }
      const buf = chunk as Buffer
      hash.update(buf)
      if (!writer.write(buf)) {
        await new Promise<void>((resolve, reject) => {
          const onDrain = (): void => {
            rejectDrain = null
            resolve()
          }
          rejectDrain = (e) => {
            writer.off('drain', onDrain)
            reject(e)
          }
          writer.once('drain', onDrain)
        })
      }
    }
    if (aborted || streamErr) return false
    await new Promise<void>((resolve, reject) => {
      writer.once('error', reject)
      writer.end(() => resolve())
    })
    if (hash.digest('hex') !== opts.expectedMd5.toLowerCase()) return false
    await rename(part, dest)
    return true
  } catch {
    return false
  } finally {
    reader.destroy()
    writer.destroy()
    await rm(part, { force: true }).catch(() => undefined)
  }
}

async function loadDonorStates(donorDirs: readonly string[]): Promise<DonorState[]> {
  const out: DonorState[] = []
  const ci = process.platform === 'win32'
  for (const dir of donorDirs) {
    const info = await lstat(dir).catch(() => null)
    if (!info || info.isSymbolicLink() || !info.isDirectory()) continue
    const real = await realpath(dir).catch(() => null)
    if (!real) continue
    let manifestMd5: Map<string, string> | null = null
    const text = await readFile(join(dir, DEVPACK_MANIFEST), 'utf8').catch(() => null)
    if (text !== null) {
      const map = new Map<string, string>()
      const parsed = scanMd5ObjectEntries(text, (k, v) => {
        if (v !== null) map.set(normalizeLookupKey(k, ci), v.toLowerCase())
      })
      if (parsed) manifestMd5 = map
    }
    out.push({ root: { dir, real, cache: new Map() }, manifestMd5 })
  }
  return out
}

interface PrepareContext {
  readonly input: PrepareDownloadInput
  readonly targetRoot: SafeRoot
  readonly ctx: WorkerJobContext
  readonly onProgress?: (progress: PrepareDownloadProgress) => void
}

function createStageReporter(
  p: PrepareContext,
  stage: 'preflight' | 'copying',
  filesTotal: number
): (filesDone: number, alreadyValidCount: number, reusedFromLocalCount: number) => void {
  let lastReport = Date.now()
  return (filesDone, alreadyValidCount, reusedFromLocalCount) => {
    if (!p.onProgress) return
    if (Date.now() - lastReport < REPORT_MS && filesDone < filesTotal) return
    lastReport = Date.now()
    p.onProgress({
      jobId: p.input.jobId,
      stage,
      filesTotal,
      filesDone,
      alreadyValidCount,
      reusedFromLocalCount
    })
  }
}

async function runPreflightPass(
  parsed: readonly ParsedManifestItem[],
  p: PrepareContext
): Promise<{ readonly alreadyValidCount: number; readonly remaining: ParsedManifestItem[] }> {
  const remaining: ParsedManifestItem[] = []
  let alreadyValidCount = 0
  let done = 0
  const report = createStageReporter(p, 'preflight', parsed.length)
  await runPool(parsed, { limit: HASH_LIMIT, stop: p.ctx.isCancelled }, async (entry) => {
    const existing = await verifyContainedFile(p.targetRoot, entry.parts)
    const valid = existing
      ? (await md5FileStream(existing, p.ctx.isCancelled)) === entry.md5
      : false
    if (p.ctx.isCancelled()) return
    if (valid) alreadyValidCount += 1
    else remaining.push(entry)
    report(++done, alreadyValidCount, 0)
  })
  return { alreadyValidCount, remaining }
}

async function tryReuseItemFromDonors(
  entry: ParsedManifestItem,
  donors: readonly DonorState[],
  p: PrepareContext
): Promise<boolean> {
  const lookup = normalizeLookupKey(entry.parts.join('/'), process.platform === 'win32')
  for (const donor of donors) {
    if (p.ctx.isCancelled()) return false
    if (donor.manifestMd5 && donor.manifestMd5.get(lookup) !== entry.md5) continue
    const src = await verifyContainedFile(donor.root, entry.parts)
    if (!src) continue
    if (!(await ensureSafeParentDirs(p.targetRoot, entry.parts.slice(0, -1)))) {
      throw new Error('devpack_unsafe_path')
    }
    const copied = await copyFileVerifiedSinglePass(src, join(p.targetRoot.dir, ...entry.parts), {
      expectedMd5: entry.md5,
      jobSuffix: p.input.jobSuffix,
      isCancelled: p.ctx.isCancelled
    })
    if (copied) return true
  }
  return false
}

async function runReusePass(
  remaining: readonly ParsedManifestItem[],
  alreadyValidCount: number,
  p: PrepareContext
): Promise<{ readonly reusedFromLocalCount: number; readonly missingKeys: string[] }> {
  const donors = await loadDonorStates(p.input.donorDirs)
  const missingKeys: string[] = []
  let reusedFromLocalCount = 0
  let copyDone = 0
  const report = createStageReporter(p, 'copying', remaining.length)
  await runPool(remaining, { limit: HASH_LIMIT, stop: p.ctx.isCancelled }, async (entry) => {
    const copied = await tryReuseItemFromDonors(entry, donors, p)
    if (p.ctx.isCancelled()) return
    if (copied) reusedFromLocalCount += 1
    else missingKeys.push(entry.key)
    report(++copyDone, alreadyValidCount, reusedFromLocalCount)
  })
  return { reusedFromLocalCount, missingKeys }
}

export async function runPrepareDownload(
  input: PrepareDownloadInput,
  ctx: WorkerJobContext,
  onProgress?: (progress: PrepareDownloadProgress) => void
): Promise<PrepareDownloadResult> {
  const rootInfo = await lstat(input.targetDir).catch(() => null)
  if (!rootInfo || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new Error('devpack_unsafe_path')
  }
  const targetRoot: SafeRoot = {
    dir: input.targetDir,
    real: await realpath(input.targetDir),
    cache: new Map()
  }
  await sweepPartFiles(input.targetDir)
  const parsed: ParsedManifestItem[] = input.manifestEntries.map((item) => {
    const parts = normalizeManifestRelParts(item.key)
    if (!parts) throw new Error('devpack_unsafe_path')
    return { key: item.key, parts, md5: item.md5.toLowerCase() }
  })
  const p: PrepareContext = { input, targetRoot, ctx, onProgress }
  const preflight = await runPreflightPass(parsed, p)
  if (ctx.isCancelled() || preflight.remaining.length === 0) {
    return {
      alreadyValidCount: preflight.alreadyValidCount,
      reusedFromLocalCount: 0,
      missingKeys: preflight.remaining.map((r) => r.key),
      cancelled: ctx.isCancelled()
    }
  }
  const reused = await runReusePass(preflight.remaining, preflight.alreadyValidCount, p)
  return {
    alreadyValidCount: preflight.alreadyValidCount,
    reusedFromLocalCount: reused.reusedFromLocalCount,
    missingKeys: reused.missingKeys,
    cancelled: ctx.isCancelled()
  }
}
