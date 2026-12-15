/** 开发包在线下载管线：前置校验、清单 MD5 原子落盘、Worker 单遍复用预检与 8 并发流式下载。 */
import { join } from 'node:path'
import { fail, isOk, ok, runPool, type Failure, type Result } from '@workbench/shared'
import { normalizeManifestRelParts } from '../../../shared/devpacks-manifest'
import { isVersionName } from '../../../shared/devpacks-version'
import type { DevPackDownloadProgress, DevPackTrack } from '../../../shared/dto/devpacks'
import { isAllowedDevpackCdnUrl, type CachedChannelVersion } from './devpacks.channels'
import { parseDownloadManifest, type DownloadManifestData } from './devpacks.manifest'
import {
  ensureManifestDirs,
  ensureSafeDownloadTarget,
  ensureSafeTargetFilePath,
  selectDonorDirs,
  validateTargetLocation,
  writeAtomicManifest
} from './devpacks.paths'
import {
  buildErrorProgress,
  createSpeedTracker,
  createThrottledPublisher,
  emitImmediateProgress,
  type ActiveDownloadJob,
  type SpeedTracker
} from './devpacks.progress'
import type { DownloadManager, DownloadManagerDeps } from './devpacks.types'

export type { DownloadManager, DownloadManagerDeps } from './devpacks.types'

const DOWNLOAD_CONCURRENCY = 8

type TargetCtx = Awaited<ReturnType<DownloadManagerDeps['resolveTargetContext']>>

interface DownloadSlot {
  job: ActiveDownloadJob | null
  readonly abort: AbortController
  targetDir: string | null
}

const buildFileUrl = (patchUrl: string, relParts: readonly string[]): string =>
  `${patchUrl.replace(/\/patch\.json(?:[?#].*)?$/, '')}/${relParts.map(encodeURIComponent).join('/')}`

async function resolveRemoteVersion(
  deps: DownloadManagerDeps,
  version: string,
  track: DevPackTrack
): Promise<Result<CachedChannelVersion>> {
  let remote = await deps.findRemoteVersion(version, track)
  if (!remote) {
    await deps.refreshChannels()
    remote = await deps.findRemoteVersion(version, track)
  }
  if (!remote) {
    return fail('invalid', `渠道清单中找不到开发包 ${version}`, {
      code: 'devpack_version_not_found',
      params: { version }
    })
  }
  if (!isAllowedDevpackCdnUrl(remote.patchUrl)) {
    return fail('invalid', `不允许的地址：${remote.patchUrl}`, {
      code: 'url_not_allowed',
      params: { url: remote.patchUrl }
    })
  }
  return ok(remote)
}

async function downloadSingleManifestFile(
  deps: DownloadManagerDeps,
  job: ActiveDownloadJob,
  input: {
    readonly key: string
    readonly patchUrl: string
    readonly expectedMd5: string | undefined
    readonly tracker: SpeedTracker
    readonly verifiedDirs: Set<string>
  }
): Promise<Result<number>> {
  const parts = normalizeManifestRelParts(input.key)
  const url = parts ? buildFileUrl(input.patchUrl, parts) : ''
  if (!parts || !input.expectedMd5 || !isAllowedDevpackCdnUrl(url)) {
    const code = !parts || !input.expectedMd5 ? 'manifest_invalid' : 'url_not_allowed'
    return fail('invalid', code === 'manifest_invalid' ? '清单条目无效' : `不允许的地址：${url}`, {
      code,
      ...(code === 'url_not_allowed' ? { params: { url } } : {})
    })
  }
  const safeDest = await ensureSafeTargetFilePath({
    targetDir: job.targetDir,
    parts,
    jobId: job.jobId,
    norm: deps.norm,
    verified: input.verifiedDirs
  })
  if (!isOk(safeDest)) return safeDest
  const res = await deps.cdn.downloadFile({
    url,
    dest: safeDest.value,
    expectedMd5: input.expectedMd5,
    partSuffix: job.jobId,
    signal: job.abort.signal,
    onProgress: (received) => input.tracker.recordActive(input.key, received)
  })
  if (!isOk(res)) return res
  input.tracker.finishFile(input.key, res.value.bytes)
  return ok(res.value.bytes)
}

async function downloadMissingFiles(
  deps: DownloadManagerDeps,
  job: ActiveDownloadJob,
  input: {
    readonly patchUrl: string
    readonly missingKeys: readonly string[]
    readonly md5ByKey: ReadonlyMap<string, string>
    readonly baseFilesDone: number
  }
): Promise<Result<null>> {
  const tracker = createSpeedTracker({
    publish: deps.publishDownload,
    job,
    baseFilesDone: input.baseFilesDone,
    now: deps.now ?? Date.now
  })
  const verifiedDirs = new Set<string>()
  let totalBytes = 0
  let downloadedFiles = 0
  const errorBox: { value: Failure | null } = { value: null }

  await runPool(
    input.missingKeys,
    {
      limit: DOWNLOAD_CONCURRENCY,
      stop: () => job.abort.signal.aborted || errorBox.value !== null
    },
    async (key) => {
      const res = await downloadSingleManifestFile(deps, job, {
        key,
        patchUrl: input.patchUrl,
        expectedMd5: input.md5ByKey.get(key),
        tracker,
        verifiedDirs
      })
      if (!isOk(res)) {
        errorBox.value ??= res
        return void job.abort.abort()
      }
      totalBytes += res.value
      downloadedFiles += 1
    }
  )

  if (job.abort.signal.aborted && (!errorBox.value || errorBox.value.code === 'cancelled')) {
    return fail('unknown', '下载已取消', { code: 'cancelled' })
  }
  if (errorBox.value) return errorBox.value
  emitImmediateProgress(deps.publishDownload, job, {
    filesDone: input.baseFilesDone + downloadedFiles,
    downloadedFiles,
    bytesDone: totalBytes
  })
  return ok(null)
}

async function fetchAndWriteManifest(
  deps: DownloadManagerDeps,
  job: ActiveDownloadJob,
  input: { readonly remote: CachedChannelVersion; readonly downloadDir: string }
): Promise<Result<DownloadManifestData>> {
  const patchRes = await deps.cdn.fetchPatch({
    url: input.remote.patchUrl,
    expectedMd5: input.remote.md5,
    signal: job.abort.signal
  })
  if (!isOk(patchRes)) return patchRes
  const manifest = parseDownloadManifest(patchRes.value.text)
  if (!isOk(manifest)) return manifest
  const safeTarget = await ensureSafeDownloadTarget(input.downloadDir, job.targetDir, deps.norm)
  if (!isOk(safeTarget)) return safeTarget
  await writeAtomicManifest(job.targetDir, job.jobId, patchRes.value.text)
  return manifest
}

async function runPreparePass(
  deps: DownloadManagerDeps,
  job: ActiveDownloadJob,
  input: {
    readonly entries: DownloadManifestData['entries']
    readonly version: string
    readonly ctx: TargetCtx
  }
): Promise<Result<{ readonly baseFilesDone: number; readonly missingKeys: readonly string[] }>> {
  emitImmediateProgress(deps.publishDownload, job, {
    stage: 'preflight',
    filesTotal: input.entries.length,
    filesDone: 0
  })
  const throttled = createThrottledPublisher(deps.publishDownload, job, deps.now ?? Date.now)
  const donorDirs = selectDonorDirs({
    versions: input.ctx.versions,
    targetDir: job.targetDir,
    targetVersion: input.version,
    norm: deps.norm,
    same: deps.same
  })
  const prep = await deps.workerHost.prepareDownload(
    {
      jobId: job.jobId,
      targetDir: job.targetDir,
      jobSuffix: job.jobId,
      manifestEntries: input.entries,
      donorDirs
    },
    (p) =>
      throttled({
        stage: p.stage,
        filesTotal: input.entries.length,
        filesDone: p.stage === 'preflight' ? p.filesDone : p.alreadyValidCount + p.filesDone,
        reusedFiles: p.alreadyValidCount + p.reusedFromLocalCount
      })
  )
  if (job.abort.signal.aborted || prep.cancelled) {
    return fail('unknown', '下载已取消', { code: 'cancelled' })
  }
  const baseFilesDone = prep.alreadyValidCount + prep.reusedFromLocalCount
  emitImmediateProgress(deps.publishDownload, job, {
    stage: 'downloading',
    filesTotal: input.entries.length,
    filesDone: baseFilesDone,
    reusedFiles: baseFilesDone
  })
  return ok({ baseFilesDone, missingKeys: prep.missingKeys })
}

async function executeDownloadJob(
  deps: DownloadManagerDeps,
  job: ActiveDownloadJob,
  input: { readonly remote: CachedChannelVersion; readonly ctx: TargetCtx }
): Promise<Result<DevPackDownloadProgress>> {
  const manifestRes = await fetchAndWriteManifest(deps, job, {
    remote: input.remote,
    downloadDir: input.ctx.downloadDir
  })
  if (!isOk(manifestRes)) return manifestRes
  const { entries, dirs } = manifestRes.value
  const prepRes = await runPreparePass(deps, job, {
    entries,
    version: input.remote.version,
    ctx: input.ctx
  })
  if (!isOk(prepRes)) return prepRes
  if (prepRes.value.missingKeys.length > 0) {
    const dl = await downloadMissingFiles(deps, job, {
      patchUrl: input.remote.patchUrl,
      missingKeys: prepRes.value.missingKeys,
      md5ByKey: new Map(entries.map((e) => [e.key, e.md5])),
      baseFilesDone: prepRes.value.baseFilesDone
    })
    if (!isOk(dl)) return dl
  }
  emitImmediateProgress(deps.publishDownload, job, { stage: 'verifying' })
  const dirRes = await ensureManifestDirs(job.targetDir, dirs, deps.norm)
  if (!isOk(dirRes)) return dirRes
  return ok({ ...job.progress, stage: 'done', filesDone: entries.length, speedBytesPerSec: 0 })
}

function createJobRecord(input: {
  readonly jobId: string
  readonly targetDir: string
  readonly remote: CachedChannelVersion
  readonly abort: AbortController
}): ActiveDownloadJob {
  return {
    jobId: input.jobId,
    targetDir: input.targetDir,
    abort: input.abort,
    progress: {
      version: input.remote.version,
      track: input.remote.track,
      targetDir: input.targetDir,
      stage: 'manifest',
      filesTotal: 0,
      filesDone: 0,
      reusedFiles: 0,
      downloadedFiles: 0,
      bytesTotal: input.remote.size,
      bytesDone: 0,
      speedBytesPerSec: 0
    }
  }
}

async function runValidatedJob(
  deps: DownloadManagerDeps,
  job: ActiveDownloadJob,
  input: {
    readonly remote: CachedChannelVersion
    readonly ctx: TargetCtx
    readonly clear: () => void
  }
): Promise<Result<DevPackDownloadProgress>> {
  deps.publishDownload(job.progress)
  try {
    const result = await executeDownloadJob(deps, job, { remote: input.remote, ctx: input.ctx })
    input.clear()
    if (!isOk(result)) {
      deps.publishDownload(buildErrorProgress(job.progress, result))
      return result
    }
    deps.publishDownload(result.value)
    deps.logger.info(
      'devpacks',
      `下载开发包 ${input.remote.version} 完成：复用 ${result.value.reusedFiles}，下载 ${result.value.downloadedFiles}`
    )
    await deps.onCompleted()
    return result
  } catch (error) {
    input.clear()
    const reason = error instanceof Error ? error.message : String(error)
    const code = reason === 'devpack_unsafe_path' ? 'devpack_unsafe_path' : 'download_failed'
    const failure = fail(
      code === 'devpack_unsafe_path' ? 'invalid' : 'unknown',
      code === 'devpack_unsafe_path' ? '下载路径包含符号链接或越界' : `下载失败：${reason}`,
      code === 'devpack_unsafe_path' ? { code } : { code, params: { reason } }
    )
    deps.publishDownload(buildErrorProgress(job.progress, failure))
    return failure
  }
}

async function runReservedStart(
  deps: DownloadManagerDeps,
  slot: DownloadSlot,
  input: {
    readonly version: string
    readonly track: DevPackTrack
    readonly nextJobId: () => string
    readonly clear: () => void
  }
): Promise<Result<DevPackDownloadProgress>> {
  try {
    const remoteRes = await resolveRemoteVersion(deps, input.version, input.track)
    if (slot.abort.signal.aborted) return fail('unknown', '下载已取消', { code: 'cancelled' })
    if (!isOk(remoteRes)) return remoteRes
    const ctx = await deps.resolveTargetContext()
    if (slot.abort.signal.aborted) return fail('unknown', '下载已取消', { code: 'cancelled' })
    const targetDir = join(ctx.downloadDir, input.version)
    slot.targetDir = targetDir
    const locCheck = await validateTargetLocation({
      targetDir,
      version: input.version,
      mcstudio: ctx.mcstudio,
      customDirs: ctx.customDirs,
      norm: deps.norm,
      isVerifying: deps.isVerifying
    })
    if (slot.abort.signal.aborted) return fail('unknown', '下载已取消', { code: 'cancelled' })
    if (!isOk(locCheck)) return locCheck
    const job = createJobRecord({
      jobId: input.nextJobId(),
      targetDir,
      remote: remoteRes.value,
      abort: slot.abort
    })
    slot.job = job
    return await runValidatedJob(deps, job, { remote: remoteRes.value, ctx, clear: input.clear })
  } finally {
    input.clear()
  }
}

export function createDownloadManager(deps: DownloadManagerDeps): DownloadManager {
  let seq = 0
  let slot: DownloadSlot | null = null

  return {
    active: () => slot?.job?.progress ?? null,
    isRunning: () => slot !== null,
    isDownloading: (path) =>
      slot !== null && slot.targetDir !== null && deps.same(slot.targetDir, path),
    cancel() {
      if (!slot) return
      slot.abort.abort()
      if (slot.job) deps.workerHost.cancelJob(slot.job.jobId)
    },
    start({ version, track }) {
      if (deps.platform !== 'win32') {
        return Promise.resolve(fail('invalid', '开发包只支持 Windows', { code: 'windows_only' }))
      }
      if (slot !== null) {
        return Promise.resolve(
          fail('invalid', '已有开发包正在下载中', { code: 'download_running' })
        )
      }
      if (!isVersionName(version)) {
        return Promise.resolve(
          fail('invalid', `无效的开发包版本号：${version}`, {
            code: 'devpack_version_not_found',
            params: { version }
          })
        )
      }
      const mySlot: DownloadSlot = { job: null, abort: new AbortController(), targetDir: null }
      slot = mySlot
      return runReservedStart(deps, mySlot, {
        version,
        track,
        nextJobId: () => `dl-${++seq}`,
        clear: () => {
          if (slot === mySlot) slot = null
        }
      })
    }
  }
}
