/** 插件专用网络客户端：无 Cookie 分区、手动重定向脱敏、Device Flow 精确主机鉴权与流式校验下载。 */
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { net, session, type ClientRequest, type Session } from 'electron'
import {
  attachResponseBuffer,
  headerFirst,
  readResponseText,
  streamResponseToFile,
  type BufferedIncoming
} from './plugin-net-stream'

export interface PluginNetRequestOptions {
  readonly url: string
  readonly session: Session
  readonly redirect: 'manual'
}

export interface PluginNetDeps {
  readonly getToken?: () => Promise<string | null> | string | null
  readonly getSession?: () => Session
  readonly requestFactory?: (options: PluginNetRequestOptions) => ClientRequest
  readonly now?: () => number
}

interface FetchTextOptions {
  readonly etag?: string | null
  readonly maxBytes?: number
  readonly timeoutMs?: number
  readonly accept?: string
  readonly signal?: AbortSignal
}

interface PluginNetTextResult {
  readonly status: number
  readonly notModified: boolean
  readonly text: string
  readonly etag: string | null
  readonly finalUrl: string
}

interface DownloadPluginFileOptions {
  readonly expectedSha256?: string | null
  readonly maxBytes?: number
  readonly timeoutMs?: number
  readonly onProgress?: (received: number, total: number) => void
  readonly signal?: AbortSignal
}

interface DownloadPluginFileResult {
  readonly size: number
  readonly sha256: string
  readonly finalUrl: string
}

export interface PluginNetClient {
  fetchText(url: string, options?: FetchTextOptions): Promise<PluginNetTextResult>
  downloadFile(
    url: string,
    destFile: string,
    options?: DownloadPluginFileOptions
  ): Promise<DownloadPluginFileResult>
}

interface ResolvedDeps {
  readonly getToken?: () => Promise<string | null> | string | null
  readonly getSession: () => Session
  readonly requestFactory: (options: PluginNetRequestOptions) => ClientRequest
  readonly now: () => number
}

interface HopState {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly sentAuth: boolean
  readonly redirects: number
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

interface OpenedResponse {
  readonly stream: BufferedIncoming
  readonly finalUrl: string
  readonly sentAuth: boolean
}

const PARTITION = 'nw-plugins-net'
const MAX_REDIRECTS = 5
const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_TEXT_MAX_BYTES = 4 * 1024 * 1024
const DEFAULT_FILE_MAX_BYTES = 128 * 1024 * 1024

const isGitHubAuthHost = (hostname: string): boolean => {
  const lower = hostname.toLowerCase()
  return lower === 'api.github.com' || lower === 'github.com'
}

function assertSafeRawPath(rawUrl: string): void {
  if (rawUrl.includes('\\')) throw new Error('插件网络地址包含非法路径段')
  const withoutOrigin = rawUrl
    .replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/i, '')
    .replace(/^\/\/[^/?#]*/, '')
  const pathPart = withoutOrigin.split(/[?#]/, 1)[0] ?? ''
  if (pathPart.split(/[\\/]/).some((seg) => seg === '..' || seg === '.') || /%2e/i.test(pathPart)) {
    throw new Error('插件网络地址包含非法路径段')
  }
}

export function validatePluginUrl(rawUrl: string): URL {
  assertSafeRawPath(rawUrl)
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`无效的网络地址：${rawUrl}`)
  }
  if (parsed.protocol !== 'https:') throw new Error(`插件网络仅允许 HTTPS 协议：${parsed.protocol}`)
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('插件网络地址不允许包含用户信息')
  }
  return parsed
}

function nextRedirectHop(hop: HopState, currentUrl: string, redirectUrl: string): HopState {
  if (hop.redirects >= MAX_REDIRECTS) throw new Error('网络重定向次数过多')
  assertSafeRawPath(redirectUrl)
  const authMatch = /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:)?\/\/([^/?#]+)/.exec(redirectUrl)
  if (authMatch?.[1]?.includes('@')) throw new Error('插件网络地址不允许包含用户信息')
  const nextUrl = validatePluginUrl(new URL(redirectUrl, currentUrl).toString()).toString()
  const nextHost = new URL(nextUrl).hostname
  const nextHeaders: Record<string, string> = { ...hop.headers }
  let nextSentAuth = hop.sentAuth
  if (!isGitHubAuthHost(nextHost)) {
    delete nextHeaders['Authorization']
    nextSentAuth = false
  }
  return {
    ...hop,
    url: nextUrl,
    headers: nextHeaders,
    sentAuth: nextSentAuth,
    redirects: hop.redirects + 1
  }
}

function openSingleHop(deps: ResolvedDeps, hop: HopState): Promise<OpenedResponse> {
  const parsed = validatePluginUrl(hop.url)
  return new Promise<OpenedResponse>((resolve, reject) => {
    let settled = false
    let activeStream: BufferedIncoming | null = null
    const req = deps.requestFactory({
      url: parsed.toString(),
      session: deps.getSession(),
      redirect: 'manual'
    })
    const cleanup = (): void => {
      clearTimeout(timer)
      hop.signal?.removeEventListener('abort', onAbort)
    }
    const failHop = (error: unknown): void => {
      const err = error instanceof Error ? error : new Error(String(error))
      cleanup()
      req.abort()
      if (!settled) {
        settled = true
        reject(err)
        return
      }
      activeStream?.abort(err)
    }
    const timer = setTimeout(
      () => failHop(new Error(`网络请求超时：${parsed.hostname}`)),
      hop.timeoutMs
    )
    const onAbort = (): void => failHop(new Error('网络请求已取消'))
    if (hop.signal?.aborted) return void onAbort()
    hop.signal?.addEventListener('abort', onAbort, { once: true })
    for (const [key, value] of Object.entries(hop.headers)) req.setHeader(key, value)
    req.on('redirect', (_code, _method, redirectUrl) => {
      if (settled) return
      settled = true
      cleanup()
      req.abort()
      try {
        resolve(openSingleHop(deps, nextRedirectHop(hop, parsed.toString(), redirectUrl)))
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    req.on('response', (response) => {
      if (settled) return
      settled = true
      activeStream = attachResponseBuffer(response, cleanup)
      resolve({
        stream: activeStream,
        finalUrl: parsed.toString(),
        sentAuth: hop.sentAuth
      })
    })
    req.on('error', failHop)
    req.end()
  })
}

function openWithAuthFallback(
  deps: ResolvedDeps,
  input: {
    readonly url: string
    readonly baseHeaders: Readonly<Record<string, string>>
    readonly timeoutMs: number
    readonly signal?: AbortSignal
  }
): Promise<OpenedResponse> {
  const parsed = validatePluginUrl(input.url)
  const prepare = async (): Promise<OpenedResponse> => {
    const token = isGitHubAuthHost(parsed.hostname) ? await deps.getToken?.() : null
    const headers: Record<string, string> = {
      'User-Agent': 'NEMC-Dev-Workbench',
      ...input.baseHeaders
    }
    const sentAuth = Boolean(token?.trim())
    if (sentAuth && token) headers['Authorization'] = `Bearer ${token.trim()}`
    const base = {
      url: parsed.toString(),
      redirects: 0,
      timeoutMs: input.timeoutMs,
      signal: input.signal
    }
    const first = await openSingleHop(deps, { ...base, headers, sentAuth })
    if (first.stream.response.statusCode === 401 && first.sentAuth) {
      first.stream.drain()
      const anonHeaders = { ...headers }
      delete anonHeaders['Authorization']
      return openSingleHop(deps, { ...base, headers: anonHeaders, sentAuth: false })
    }
    return first
  }
  return prepare()
}

async function performFetchText(
  deps: ResolvedDeps,
  url: string,
  options: FetchTextOptions
): Promise<PluginNetTextResult> {
  const headers: Record<string, string> = {}
  if (options.accept) headers['Accept'] = options.accept
  if (options.etag) headers['If-None-Match'] = options.etag
  const opened = await openWithAuthFallback(deps, {
    url,
    baseHeaders: headers,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: options.signal
  })
  const status = opened.stream.response.statusCode ?? 0
  const etag = headerFirst(opened.stream.response.headers, 'etag')
  if (status === 304) {
    opened.stream.drain()
    return {
      status,
      notModified: true,
      text: '',
      etag: etag ?? options.etag ?? null,
      finalUrl: opened.finalUrl
    }
  }
  if (status < 200 || status >= 300) {
    opened.stream.drain()
    throw new Error(`HTTP 请求失败（HTTP ${status}）`)
  }
  const text = await readResponseText(opened.stream, options.maxBytes ?? DEFAULT_TEXT_MAX_BYTES)
  return { status, notModified: false, text, etag, finalUrl: opened.finalUrl }
}

async function performDownloadFile(
  deps: ResolvedDeps,
  input: {
    readonly url: string
    readonly destFile: string
    readonly options: DownloadPluginFileOptions
  }
): Promise<DownloadPluginFileResult> {
  const partFile = `${input.destFile}.part`
  await mkdir(dirname(input.destFile), { recursive: true })
  try {
    const opened = await openWithAuthFallback(deps, {
      url: input.url,
      baseHeaders: {},
      timeoutMs: input.options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      signal: input.options.signal
    })
    const status = opened.stream.response.statusCode ?? 0
    if (status < 200 || status >= 300) {
      opened.stream.drain()
      throw new Error(`下载失败（HTTP ${status}）`)
    }
    const written = await streamResponseToFile(opened.stream, partFile, {
      maxBytes: input.options.maxBytes ?? DEFAULT_FILE_MAX_BYTES,
      now: deps.now,
      onProgress: input.options.onProgress
    })
    if (
      input.options.expectedSha256 &&
      written.sha256 !== input.options.expectedSha256.toLowerCase()
    ) {
      throw new Error('下载的文件 SHA256 校验不符')
    }
    await rename(partFile, input.destFile)
    return { size: written.size, sha256: written.sha256, finalUrl: opened.finalUrl }
  } finally {
    await rm(partFile, { force: true }).catch(() => undefined)
  }
}

export function createPluginNet(deps: PluginNetDeps = {}): PluginNetClient {
  const resolved: ResolvedDeps = {
    getToken: deps.getToken,
    getSession: deps.getSession ?? (() => session.fromPartition(PARTITION, { cache: false })),
    requestFactory: deps.requestFactory ?? ((opts: PluginNetRequestOptions) => net.request(opts)),
    now: deps.now ?? Date.now
  }
  return {
    fetchText: (url, options = {}) => performFetchText(resolved, url, options),
    downloadFile: (url, destFile, options = {}) =>
      performDownloadFile(resolved, { url, destFile, options })
  }
}
