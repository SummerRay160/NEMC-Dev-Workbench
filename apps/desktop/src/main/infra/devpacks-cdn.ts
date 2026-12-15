/** 开发包远程通道元数据抓取（GitHub API）与官方 CDN 清单/文件流式 MD5 下载适配器。 */
import { createHash } from 'node:crypto'
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fail, isOk, ok, type Failure, type Result } from '@workbench/shared'
import { isAllowedDevpackCdnUrl, isValidMd5Hex } from '../../shared/devpacks-manifest'
import { publicSession } from './public-session'
import { readCapped } from './response-body'
import { createWebApi, type WebApi } from './web-api'

export { isAllowedDevpackCdnUrl }

const DEVPACK_GITHUB_PREFIX = 'https://api.github.com/repos/etrnex-studio/nemc-devpack-update/'
export const DEVPACK_CHANNELS_URL = `${DEVPACK_GITHUB_PREFIX}contents/data/modpc/channels.json?ref=main`
export const DEVPACK_LATEST_URL = `${DEVPACK_GITHUB_PREFIX}contents/data/pack-setting/latest.json?ref=main`
export const DEVPACK_PATCH_MAX_BYTES = 32 * 1024 * 1024
const PATCH_TIMEOUT_MS = 60_000
const FILE_TIMEOUT_MS = 60_000
const PROGRESS_INTERVAL_MS = 100
const RETRY_DELAYS_MS = [500, 1500, 3500] as const
const GITHUB_HEADERS = {
  Accept: 'application/vnd.github.raw+json',
  'X-GitHub-Api-Version': '2022-11-28'
} as const

type GitHubFetchResult =
  | { readonly status: 304; readonly etag: string | null }
  | { readonly status: 200; readonly text: string; readonly etag: string | null }

interface DevPackPatchRequest {
  readonly url: string
  readonly expectedMd5: string
  readonly signal?: AbortSignal
}

interface DevPackCdnFileRequest {
  readonly url: string
  readonly dest: string
  readonly expectedMd5: string
  readonly partSuffix?: string
  readonly maxBytes?: number
  readonly onProgress?: (received: number, total: number) => void
  readonly signal?: AbortSignal
}

export type CdnFetchLike = (url: string, init: RequestInit) => Promise<Response>

export interface DevPacksCdnClient {
  fetchChannels(etag?: string | null): Promise<Result<GitHubFetchResult>>
  fetchLatest(): Promise<Result<{ readonly text: string; readonly etag: string | null }>>
  fetchPatch(
    request: DevPackPatchRequest
  ): Promise<Result<{ readonly text: string; readonly bytes: number }>>
  downloadFile(request: DevPackCdnFileRequest): Promise<Result<{ readonly bytes: number }>>
}

interface DevPacksCdnOptions {
  readonly api?: WebApi
  readonly fetchImpl?: CdnFetchLike
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  readonly now?: () => number
}

const cancelledFail = () => fail('unknown', '下载已取消', { code: 'cancelled' })
const channelsFail = (reason: string) =>
  fail('unknown', `通道清单请求失败：${reason}`, {
    code: 'devpack_channels_unavailable',
    params: { reason }
  })
const tooLargeFail = (maxBytes: number) => {
  const limit = `${Math.round(maxBytes / 1024 ** 2)} MB`
  return fail('invalid', `文件超过 ${limit}`, { code: 'download_too_large', params: { limit } })
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Error('cancelled'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('cancelled'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function createAttemptSignal(
  timeoutMs: number,
  external?: AbortSignal
): { readonly signal: AbortSignal; readonly cleanup: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
  const onAbort = (): void => controller.abort(external?.reason ?? new Error('cancelled'))
  if (external?.aborted) onAbort()
  else external?.addEventListener('abort', onAbort, { once: true })
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', onAbort)
    }
  }
}

function isRedirectError(error: unknown): boolean {
  if (typeof error === 'string') return error.toLowerCase().includes('redirect')
  const seen = new Set<unknown>()
  let cur: unknown = error
  for (let depth = 0; cur && typeof cur === 'object' && depth < 8 && !seen.has(cur); depth += 1) {
    seen.add(cur)
    const obj = cur as { message?: unknown; code?: unknown; cause?: unknown }
    const msg = typeof obj.message === 'string' ? obj.message.toLowerCase() : ''
    const code = typeof obj.code === 'string' ? obj.code.toLowerCase() : ''
    if (msg.includes('redirect') || code.includes('redirect')) return true
    cur = obj.cause
  }
  return false
}

async function readPatchBody(
  res: Response,
  expectedMd5: string
): Promise<Result<{ readonly text: string; readonly bytes: number }>> {
  const body = await readCapped(res, DEVPACK_PATCH_MAX_BYTES)
  if (!body) return tooLargeFail(DEVPACK_PATCH_MAX_BYTES)
  if (createHash('md5').update(body).digest('hex') !== expectedMd5.toLowerCase()) {
    return fail('invalid', '清单校验不符', { code: 'digest_mismatch' })
  }
  return ok({ text: new TextDecoder().decode(body), bytes: body.byteLength })
}

function createThrottledEmitter(
  onProgress: ((received: number, total: number) => void) | undefined,
  total: number,
  now: () => number
): (received: number, force?: boolean) => void {
  let lastReportAt = 0
  let lastReported = -1
  return (received, force = false) => {
    if (!onProgress || received === lastReported) return
    const t = now()
    if (!force && lastReportAt > 0 && t - lastReportAt < PROGRESS_INTERVAL_MS) return
    lastReportAt = t
    lastReported = received
    onProgress(received, total)
  }
}

interface PartWriter {
  readonly write: (chunk: Uint8Array) => Promise<void>
  readonly close: (failed: boolean) => Promise<void>
  readonly error: () => Error | null
}

function createPartWriter(partPath: string): PartWriter {
  const out: WriteStream = createWriteStream(partPath)
  let streamError: Error | null = null
  let rejectDrain: ((err: Error) => void) | null = null
  out.on('error', (err) => {
    streamError = err
    rejectDrain?.(err)
    rejectDrain = null
  })
  return {
    error: () => streamError,
    write(chunk) {
      if (streamError) return Promise.reject(streamError)
      if (out.write(chunk)) return Promise.resolve()
      return new Promise<void>((resolve, reject) => {
        const onDrain = (): void => {
          rejectDrain = null
          resolve()
        }
        rejectDrain = (err) => (out.off('drain', onDrain), reject(err))
        out.once('drain', onDrain)
      })
    },
    close(failed) {
      if (failed || streamError || out.destroyed || out.writableEnded) {
        out.destroy()
        return Promise.resolve()
      }
      return new Promise<void>((resolve) => {
        const done = (): void => (out.off('close', done), resolve())
        out.once('error', done)
        out.once('close', done)
        out.end(done)
      })
    }
  }
}

async function pumpBodyToWriter(
  res: Response,
  request: DevPackCdnFileRequest,
  ctx: { readonly writer: PartWriter; readonly now: () => number }
): Promise<Result<{ readonly bytes: number; readonly md5: string }>> {
  const maxBytes = request.maxBytes ?? Number.POSITIVE_INFINITY
  const total = Number(res.headers.get('content-length')) || 0
  const hash = createHash('md5')
  const reader = res.body?.getReader()
  const emit = createThrottledEmitter(request.onProgress, total, ctx.now)
  let received = 0
  while (reader) {
    const step = await reader.read()
    if (step.done) break
    if (request.signal?.aborted) {
      await reader.cancel()
      return cancelledFail()
    }
    received += step.value.byteLength
    if (received > maxBytes) {
      await reader.cancel()
      return tooLargeFail(maxBytes)
    }
    hash.update(step.value)
    await ctx.writer.write(step.value)
    emit(received)
  }
  emit(received, true)
  return ok({ bytes: received, md5: hash.digest('hex') })
}

async function writeBodyToPart(
  res: Response,
  request: DevPackCdnFileRequest,
  ctx: { readonly part: string; readonly now: () => number }
): Promise<Result<{ readonly bytes: number; readonly md5: string }>> {
  const maxBytes = request.maxBytes ?? Number.POSITIVE_INFINITY
  if ((Number(res.headers.get('content-length')) || 0) > maxBytes) {
    await res.body?.cancel()
    return tooLargeFail(maxBytes)
  }
  const writer = createPartWriter(ctx.part)
  let failed = true
  try {
    const resPump = await pumpBodyToWriter(res, request, { writer, now: ctx.now })
    failed = !isOk(resPump)
    return resPump
  } catch (err) {
    await res.body?.cancel().catch(() => undefined)
    const reason = (writer.error() ?? (err instanceof Error ? err : new Error(String(err)))).message
    return fail('unknown', `写入文件失败：${reason}`, {
      code: 'download_failed',
      params: { reason }
    })
  } finally {
    await writer.close(failed)
  }
}

async function finalizePart(
  written: Result<{ readonly bytes: number; readonly md5: string }>,
  expectedMd5: string,
  paths: { readonly part: string; readonly dest: string }
): Promise<Result<{ readonly bytes: number }>> {
  if (!isOk(written)) return written
  if (written.value.md5 !== expectedMd5.toLowerCase()) {
    return fail('invalid', '文件 MD5 校验不符', { code: 'digest_mismatch' })
  }
  await rename(paths.part, paths.dest)
  return ok({ bytes: written.value.bytes })
}

async function githubGet(
  api: WebApi,
  url: string,
  etag?: string | null
): Promise<Result<GitHubFetchResult>> {
  const headers: Record<string, string> = etag
    ? { ...GITHUB_HEADERS, 'If-None-Match': etag }
    : { ...GITHUB_HEADERS }
  try {
    const res = await api(url, { headers })
    if (res.status === 304) return ok({ status: 304, etag: res.headers['etag'] ?? etag ?? null })
    if (res.status === 200)
      return ok({ status: 200, text: res.text, etag: res.headers['etag'] ?? null })
    return channelsFail(`HTTP ${res.status}`)
  } catch (error) {
    return channelsFail(error instanceof Error ? error.message : String(error))
  }
}

function validateCdnTarget(url: string, expectedMd5: string): Result<null> {
  if (!isAllowedDevpackCdnUrl(url)) {
    return fail('invalid', `不允许的地址：${url}`, { code: 'url_not_allowed', params: { url } })
  }
  if (!isValidMd5Hex(expectedMd5)) {
    return fail('invalid', '清单摘要格式无效', { code: 'manifest_invalid' })
  }
  return ok(null)
}

type CdnResponseOutcome =
  | { readonly ok: true; readonly res: Response }
  | { readonly ok: false; readonly result: Failure; readonly retryable: boolean }

async function fetchCdnResponse(
  fetchImpl: CdnFetchLike,
  url: string,
  opts: { readonly timeoutMs: number; readonly signal?: AbortSignal }
): Promise<CdnResponseOutcome> {
  if (opts.signal?.aborted) return { ok: false, result: cancelledFail(), retryable: false }
  const attempt = createAttemptSignal(opts.timeoutMs, opts.signal)
  try {
    const res = await fetchImpl(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: attempt.signal
    })
    if (res.ok) return { ok: true, res }
    await res.body?.cancel()
    return {
      ok: false,
      result: fail('unknown', `下载失败（HTTP ${res.status}）`, {
        code: 'download_http',
        params: { status: res.status }
      }),
      retryable: res.status === 429 || res.status >= 500
    }
  } catch (error) {
    if (opts.signal?.aborted) return { ok: false, result: cancelledFail(), retryable: false }
    const reason = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      result: fail('unknown', `下载失败：${reason}`, {
        code: 'download_failed',
        params: { reason }
      }),
      retryable: !isRedirectError(error)
    }
  } finally {
    attempt.cleanup()
  }
}

async function runSingleFileAttempt(
  request: DevPackCdnFileRequest,
  deps: { readonly fetchImpl: CdnFetchLike; readonly now: () => number }
): Promise<{ readonly result: Result<{ readonly bytes: number }>; readonly retryable: boolean }> {
  const fetched = await fetchCdnResponse(deps.fetchImpl, request.url, {
    timeoutMs: FILE_TIMEOUT_MS,
    signal: request.signal
  })
  if (!fetched.ok) return { result: fetched.result, retryable: fetched.retryable }
  const part = `${request.dest}${request.partSuffix ? `.part.${request.partSuffix}` : '.part'}`
  await mkdir(dirname(request.dest), { recursive: true })
  try {
    const written = await writeBodyToPart(fetched.res, request, { part, now: deps.now })
    const result = await finalizePart(written, request.expectedMd5, { part, dest: request.dest })
    return { result, retryable: false }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return {
      result: fail('unknown', `下载失败：${reason}`, {
        code: 'download_failed',
        params: { reason }
      }),
      retryable: false
    }
  } finally {
    await rm(part, { force: true }).catch(() => undefined)
  }
}

async function fetchPatchWithImpl(
  fetchImpl: CdnFetchLike,
  request: DevPackPatchRequest
): Promise<Result<{ readonly text: string; readonly bytes: number }>> {
  const valid = validateCdnTarget(request.url, request.expectedMd5)
  if (!isOk(valid)) return valid
  const fetched = await fetchCdnResponse(fetchImpl, request.url, {
    timeoutMs: PATCH_TIMEOUT_MS,
    signal: request.signal
  })
  return fetched.ok ? readPatchBody(fetched.res, request.expectedMd5) : fetched.result
}

async function downloadFileWithRetry(
  request: DevPackCdnFileRequest,
  deps: {
    readonly fetchImpl: CdnFetchLike
    readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
    readonly now: () => number
  }
): Promise<Result<{ readonly bytes: number }>> {
  const valid = validateCdnTarget(request.url, request.expectedMd5)
  if (!isOk(valid)) return valid
  for (let i = 0; i <= RETRY_DELAYS_MS.length; i += 1) {
    const outcome = await runSingleFileAttempt(request, deps)
    if (isOk(outcome.result) || !outcome.retryable || i === RETRY_DELAYS_MS.length) {
      return outcome.result
    }
    try {
      await deps.sleep(RETRY_DELAYS_MS[i] ?? 500, request.signal)
    } catch {
      return cancelledFail()
    }
  }
  return cancelledFail()
}

export function createDevPacksCdnClient(options: DevPacksCdnOptions = {}): DevPacksCdnClient {
  const api = options.api ?? createWebApi([DEVPACK_GITHUB_PREFIX])
  const fetchImpl: CdnFetchLike =
    options.fetchImpl ?? ((url, init) => publicSession().fetch(url, init))
  const sleep = options.sleep ?? defaultSleep
  const now = options.now ?? Date.now
  return {
    fetchChannels: (etag) => githubGet(api, DEVPACK_CHANNELS_URL, etag),
    fetchLatest: async () => {
      const res = await githubGet(api, DEVPACK_LATEST_URL)
      if (!isOk(res)) return res
      return res.value.status === 200
        ? ok({ text: res.value.text, etag: res.value.etag })
        : channelsFail('HTTP 304')
    },
    fetchPatch: (request) => fetchPatchWithImpl(fetchImpl, request),
    downloadFile: (request) => downloadFileWithRetry(request, { fetchImpl, sleep, now })
  }
}
