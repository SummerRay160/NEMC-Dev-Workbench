/** 插件自定义协议族：nw-plugin:// 沙箱静态页、nw-plugin-icon:// 光栅图标与 nw-media:// 206 流式预览。 */
import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { isContainedPath } from '../infra/fs-probe'
import type { Logger } from '../infra/logger'

interface RegisterMediaArtifactInput {
  readonly pluginId: string
  readonly viewId?: string
  readonly filePath: string
  readonly mimeType: string
  readonly allowedRoots?: readonly string[]
}

interface MediaArtifactFilter {
  readonly pluginId?: string
  readonly viewId?: string
  readonly token?: string
}

export interface PluginProtocols {
  registerHandlers(): void
  setPluginRoots(roots: ReadonlyMap<string, string> | Readonly<Record<string, string>>): void
  setIconRoots(roots: ReadonlyMap<string, string> | Readonly<Record<string, string>>): void
  setPreviewIconRoot(previewId: string, rootDir: string | null): void
  setIconCacheDir(dir: string): void
  registerMediaArtifact(input: RegisterMediaArtifactInput): Promise<string>
  revokeMediaArtifacts(filter?: MediaArtifactFilter): void
  handlePluginRequest(request: Request): Promise<Response>
  handleIconRequest(request: Request): Promise<Response>
  handleMediaRequest(request: Request): Promise<Response>
}

interface MediaArtifactEntry {
  readonly pluginId: string
  readonly viewId?: string
  readonly filePath: string
  readonly mimeType: string
  readonly dedupKey: string
}

interface ProtocolState {
  pluginRoots: Map<string, string>
  iconRoots: Map<string, string>
  readonly previewIconRoots: Map<string, string>
  iconCacheDir: string
  readonly artifacts: Map<string, MediaArtifactEntry>
  readonly artifactIndex: Map<string, string>
  readonly pluginTokens: Map<string, Set<string>>
  readonly maxGlobalArtifacts: number
  readonly maxPluginArtifacts: number
}

const PLUGIN_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: nw-plugin-icon: nw-media:; media-src 'self' blob: nw-media:; " +
  "font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors app://renderer http://localhost:* http://127.0.0.1:*"

const MAX_ICON_BYTES = 512 * 1024
const MAX_GLOBAL_ARTIFACTS = 4096
const MAX_PLUGIN_ARTIFACTS = 1000

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
}

function safeRelativePath(rawPathname: string, defaultPath?: string): string | null {
  if (/%2e/i.test(rawPathname) || /[\\\0]/.test(rawPathname)) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(rawPathname)
  } catch {
    return null
  }
  if (/[\\\0]/.test(decoded)) return null
  const trimmed = decoded.replace(/^\/+/, '')
  const rel = trimmed === '' && defaultPath ? defaultPath : trimmed
  if (!rel || rel.split('/').some((seg) => seg === '..' || seg === '.')) return null
  return rel
}

async function resolveContainedFile(
  rootDir: string,
  relPath: string
): Promise<
  { readonly status: 'ok'; readonly file: string } | { readonly status: 'forbidden' | 'missing' }
> {
  try {
    const realRoot = await realpath(rootDir)
    const candidate = resolve(realRoot, relPath)
    if (!isContainedPath(realRoot, candidate)) return { status: 'forbidden' }
    const realTarget = await realpath(candidate)
    if (!isContainedPath(realRoot, realTarget)) return { status: 'forbidden' }
    const info = await stat(realTarget)
    return info.isFile() ? { status: 'ok', file: realTarget } : { status: 'missing' }
  } catch {
    return { status: 'missing' }
  }
}

const startsWithBytes = (bytes: Buffer, prefix: readonly number[]): boolean =>
  bytes.length >= prefix.length && prefix.every((b, idx) => bytes[idx] === b)

function detectRasterMime(bytes: Buffer): string | null {
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWithBytes(bytes, [0x00, 0x00, 0x01, 0x00])) return 'image/x-icon'
  const isWebp =
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  return isWebp ? 'image/webp' : null
}

function parseSuffixRange(endStr: string, size: number) {
  const suffix = Number(endStr)
  return Number.isSafeInteger(suffix) && suffix > 0
    ? { start: Math.max(0, size - suffix), end: size - 1 }
    : null
}

function parseForwardRange(startStr: string, endStr: string, size: number) {
  const start = Number(startStr)
  const rawEnd = endStr ? Number(endStr) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(rawEnd) || start > rawEnd) return null
  const end = Math.min(rawEnd, size - 1)
  return start >= 0 && start <= end ? { start, end } : null
}

function parseByteRange(
  headerValue: string,
  size: number
): { readonly start: number; readonly end: number } | null {
  const match = size > 0 ? headerValue.trim().match(/^bytes=(\d*)-(\d*)$/i) : null
  if (!match) return null
  const [, startStr = '', endStr = ''] = match
  if (!startStr && !endStr) return null
  return !startStr ? parseSuffixRange(endStr, size) : parseForwardRange(startStr, endStr, size)
}

function serveMediaRange(
  entry: MediaArtifactEntry,
  method: string,
  size: number
): (rangeHeader: string | null) => Response {
  return (rangeHeader) => {
    const parsed = rangeHeader ? parseByteRange(rangeHeader, size) : null
    if (rangeHeader && !parsed) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
    const length = parsed ? parsed.end - parsed.start + 1 : size
    const body =
      method === 'HEAD'
        ? null
        : length === 0
          ? new Uint8Array(0)
          : (Readable.toWeb(
              createReadStream(
                entry.filePath,
                parsed ? { start: parsed.start, end: parsed.end } : undefined
              )
            ) as ReadableStream)
    const headers: Record<string, string> = {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(length),
      'Content-Type': entry.mimeType
    }
    if (parsed) headers['Content-Range'] = `bytes ${parsed.start}-${parsed.end}/${size}`
    return new Response(body, { status: parsed ? 206 : 200, headers })
  }
}

const parseUrlSafe = (raw: string): URL | null => {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

async function handlePluginReq(state: ProtocolState, request: Request): Promise<Response> {
  const parsed = parseUrlSafe(request.url)
  if (!parsed) return new Response(null, { status: 400 })
  if (parsed.protocol !== 'nw-plugin:') return new Response(null, { status: 404 })
  const rawPath = request.url.replace(/^nw-plugin:\/\/[^/?#]*/i, '').split(/[?#]/, 1)[0] ?? ''
  if (/%2e/i.test(rawPath) || rawPath.split('/').some((seg) => seg === '..')) {
    return new Response(null, { status: 403 })
  }
  const root = state.pluginRoots.get(parsed.hostname)
  if (!root) return new Response(null, { status: 404 })
  const rel = safeRelativePath(parsed.pathname, 'index.html')
  if (!rel) return new Response(null, { status: 403 })
  const resolved = await resolveContainedFile(root, rel)
  if (resolved.status !== 'ok') {
    return new Response(null, { status: resolved.status === 'forbidden' ? 403 : 404 })
  }
  const content = await readFile(resolved.file)
  const mime = MIME_BY_EXT[extname(resolved.file).toLowerCase()] ?? 'application/octet-stream'
  return new Response(content, {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Security-Policy': PLUGIN_CSP,
      'X-Content-Type-Options': 'nosniff'
    }
  })
}

async function resolveScopedIcon(
  rel: string,
  roots: ReadonlyMap<string, string>,
  fallbackRoots?: ReadonlyMap<string, string>
): Promise<string | null> {
  const slash = rel.indexOf('/')
  if (slash <= 0 || slash === rel.length - 1) return null
  const key = rel.slice(0, slash)
  const root = roots.get(key) ?? fallbackRoots?.get(key)
  if (!root) return null
  const res = await resolveContainedFile(root, rel.slice(slash + 1))
  return res.status === 'ok' ? res.file : null
}

async function resolveIconFile(state: ProtocolState, parsed: URL): Promise<string | null> {
  const rel = safeRelativePath(parsed.pathname)
  if (!rel) return null
  if (parsed.hostname === 'cache') {
    if (!state.iconCacheDir) return null
    const res = await resolveContainedFile(state.iconCacheDir, rel)
    return res.status === 'ok' ? res.file : null
  }
  if (parsed.hostname === 'preview') return resolveScopedIcon(rel, state.previewIconRoots)
  if (parsed.hostname === 'pkg') {
    return resolveScopedIcon(rel, state.iconRoots, state.pluginRoots)
  }
  return null
}

async function handleIconReq(state: ProtocolState, request: Request): Promise<Response> {
  const parsed = parseUrlSafe(request.url)
  if (!parsed) return new Response(null, { status: 400 })
  if (parsed.protocol !== 'nw-plugin-icon:') return new Response(null, { status: 404 })
  const file = await resolveIconFile(state, parsed)
  if (!file) return new Response(null, { status: 404 })
  const info = await stat(file).catch(() => null)
  if (!info || !info.isFile() || info.size > MAX_ICON_BYTES) {
    return new Response(null, { status: 413 })
  }
  const bytes = await readFile(file)
  const mime = detectRasterMime(bytes)
  if (!mime) return new Response(null, { status: 415 })
  return new Response(bytes, {
    status: 200,
    headers: { 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff' }
  })
}

async function handleMediaReq(state: ProtocolState, request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  }
  const parsed = parseUrlSafe(request.url)
  if (!parsed) return new Response(null, { status: 400 })
  if (parsed.protocol !== 'nw-media:' || parsed.hostname !== 'artifact') {
    return new Response(null, { status: 404 })
  }
  const token = parsed.pathname.replace(/^\/+/, '')
  if (!/^[a-f0-9]{48}$/i.test(token)) return new Response(null, { status: 404 })
  const entry = state.artifacts.get(token)
  if (!entry) return new Response(null, { status: 404 })
  touchArtifactLru(state, token, entry)
  const info = await stat(entry.filePath).catch(() => null)
  if (!info || !info.isFile()) return new Response(null, { status: 404 })
  const rangeHeader = request.headers.get('range')
  return serveMediaRange(entry, request.method, info.size)(rangeHeader)
}

const makeArtifactDedupKey = (pluginId: string, viewId: string | undefined, filePath: string) =>
  `${pluginId}\0${viewId ?? ''}\0${process.platform === 'win32' ? filePath.toLowerCase() : filePath}`

function deleteArtifact(state: ProtocolState, token: string, entry: MediaArtifactEntry): void {
  state.artifacts.delete(token)
  if (state.artifactIndex.get(entry.dedupKey) === token) state.artifactIndex.delete(entry.dedupKey)
  const bucket = state.pluginTokens.get(entry.pluginId)
  if (!bucket) return
  bucket.delete(token)
  if (bucket.size === 0) state.pluginTokens.delete(entry.pluginId)
}

function touchArtifactLru(state: ProtocolState, token: string, entry: MediaArtifactEntry): void {
  state.artifacts.delete(token)
  state.artifacts.set(token, entry)
  const bucket = state.pluginTokens.get(entry.pluginId) ?? new Set<string>()
  bucket.delete(token)
  bucket.add(token)
  state.pluginTokens.set(entry.pluginId, bucket)
}

function evictOldest(
  state: ProtocolState,
  mapOrSet: { size: number; keys(): IterableIterator<string>; delete(k: string): boolean },
  limit: number
): void {
  while (mapOrSet.size >= limit) {
    const oldest = mapOrSet.keys().next().value
    if (!oldest) break
    const entry = state.artifacts.get(oldest)
    if (entry) deleteArtifact(state, oldest, entry)
    else mapOrSet.delete(oldest)
  }
}

function evictArtifactsIfNeeded(state: ProtocolState, pluginId: string): void {
  const bucket = state.pluginTokens.get(pluginId)
  if (bucket) evictOldest(state, bucket, state.maxPluginArtifacts)
  evictOldest(state, state.artifacts, state.maxGlobalArtifacts)
}

async function registerArtifact(
  state: ProtocolState,
  input: RegisterMediaArtifactInput
): Promise<string> {
  const realFile = await realpath(input.filePath)
  const info = await stat(realFile)
  if (!info.isFile()) throw new Error('媒体产物不是普通文件')
  if (input.allowedRoots && input.allowedRoots.length > 0) {
    const roots = await Promise.all(input.allowedRoots.map((r) => realpath(r).catch(() => null)))
    if (!roots.some((r) => r !== null && isContainedPath(r, realFile))) {
      throw new Error('媒体产物路径越出插件允许目录')
    }
  }
  const dedupKey = makeArtifactDedupKey(input.pluginId, input.viewId, realFile)
  const existingToken = state.artifactIndex.get(dedupKey)
  const existing = existingToken ? state.artifacts.get(existingToken) : undefined
  if (existingToken && existing) {
    touchArtifactLru(state, existingToken, { ...existing, mimeType: input.mimeType })
    return `nw-media://artifact/${existingToken}`
  }
  evictArtifactsIfNeeded(state, input.pluginId)
  const token = randomBytes(24).toString('hex')
  const entry: MediaArtifactEntry = {
    pluginId: input.pluginId,
    viewId: input.viewId,
    filePath: realFile,
    mimeType: input.mimeType,
    dedupKey
  }
  state.artifactIndex.set(dedupKey, token)
  touchArtifactLru(state, token, entry)
  return `nw-media://artifact/${token}`
}

interface PluginProtocolDeps {
  readonly logger?: Logger
  readonly maxGlobalArtifacts?: number
  readonly maxPluginArtifacts?: number
}

function revokeArtifacts(state: ProtocolState, filter?: MediaArtifactFilter): void {
  if (!filter) {
    state.artifacts.clear()
    state.artifactIndex.clear()
    state.pluginTokens.clear()
    return
  }
  for (const [token, entry] of [...state.artifacts.entries()]) {
    if (filter.token && token !== filter.token) continue
    if (filter.pluginId && entry.pluginId !== filter.pluginId) continue
    if (filter.viewId !== undefined && entry.viewId !== filter.viewId) continue
    deleteArtifact(state, token, entry)
  }
}

export function createPluginProtocols(deps: PluginProtocolDeps = {}): PluginProtocols {
  const state: ProtocolState = {
    pluginRoots: new Map(),
    iconRoots: new Map(),
    previewIconRoots: new Map(),
    iconCacheDir: '',
    artifacts: new Map(),
    artifactIndex: new Map(),
    pluginTokens: new Map(),
    maxGlobalArtifacts: deps.maxGlobalArtifacts ?? MAX_GLOBAL_ARTIFACTS,
    maxPluginArtifacts: deps.maxPluginArtifacts ?? MAX_PLUGIN_ARTIFACTS
  }
  const handlePluginRequest = (request: Request) => handlePluginReq(state, request)
  const handleIconRequest = (request: Request) => handleIconReq(state, request)
  const handleMediaRequest = (request: Request) => handleMediaReq(state, request)
  const toMap = (r: ReadonlyMap<string, string> | Readonly<Record<string, string>>) =>
    r instanceof Map ? new Map(r) : new Map(Object.entries(r))
  return {
    registerHandlers() {
      protocol.handle('nw-plugin', handlePluginRequest)
      protocol.handle('nw-plugin-icon', handleIconRequest)
      protocol.handle('nw-media', handleMediaRequest)
      deps.logger?.info('plugins', '已注册插件渲染与媒体流自定义协议')
    },
    setPluginRoots: (roots) => void (state.pluginRoots = toMap(roots)),
    setIconRoots: (roots) => void (state.iconRoots = toMap(roots)),
    setPreviewIconRoot: (id, dir) =>
      void (dir ? state.previewIconRoots.set(id, dir) : state.previewIconRoots.delete(id)),
    setIconCacheDir: (dir) => void (state.iconCacheDir = dir),
    registerMediaArtifact: (input) => registerArtifact(state, input),
    revokeMediaArtifacts: (filter) => revokeArtifacts(state, filter),
    handlePluginRequest,
    handleIconRequest,
    handleMediaRequest
  }
}
