/** 开发包远程通道元数据解析、ETag 缓存与 latest.json 降级适配。 */
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { z } from 'zod'
import { isValidMd5Hex } from '../../../shared/devpacks-manifest'
import { isVersionName, newestFirst } from '../../../shared/devpacks-version'
import type {
  DevPackChannelsView,
  DevPackRemoteTrack,
  DevPackTrack
} from '../../../shared/dto/devpacks'
import type { DevPacksCdnClient } from '../../infra/devpacks-cdn'
import type { JsonStore } from '../../infra/json-store'
import type { Logger } from '../../infra/logger'

const DEVPACK_CDN_PREFIXES = [
  'https://g79.gdl.netease.com/',
  'https://x19.gdl.netease.com/'
] as const

const MAX_TRACK_VERSIONS = 10
const CACHE_FRESH_MS = 6 * 60 * 60 * 1000
const EXCLUDED_KEYS = new Set(['PCLauncher_x64', 'PCLauncher', 'PcCpp', 'launcher_x64'])

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

const hasUnsafeUrlSegment = (text: string): boolean =>
  text.includes('\\') || /\/\.{1,2}(?:\/|$)/.test(text) || hasControlChar(text)

function isAllowedParsedCdnUrl(parsed: URL): boolean {
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port)
    return false
  if (parsed.hostname !== 'g79.gdl.netease.com' && parsed.hostname !== 'x19.gdl.netease.com') {
    return false
  }
  const decoded = decodeURIComponent(parsed.pathname)
  return !hasUnsafeUrlSegment(parsed.pathname) && !hasUnsafeUrlSegment(decoded)
}

/** 严格校验官方 CDN 白名单：仅允许 g79/x19 HTTPS 前缀，拒绝凭据、端口与路径回溯。 */
export function isAllowedDevpackCdnUrl(rawUrl: string): boolean {
  if (
    !DEVPACK_CDN_PREFIXES.some((prefix) => rawUrl.startsWith(prefix)) ||
    hasUnsafeUrlSegment(rawUrl)
  ) {
    return false
  }
  const pathPart = rawUrl.split(/[?#]/, 1)[0] ?? ''
  if (/%2e|%5c/i.test(pathPart)) return false
  try {
    return isAllowedParsedCdnUrl(new URL(rawUrl))
  } catch {
    return false
  }
}

const nullableVersion = z
  .string()
  .nullable()
  .transform((v) => (v && isVersionName(v) ? v : null))

const cachedVersionSchema = z.object({
  version: z.string().refine(isVersionName),
  track: z.enum(['stable', 'beta']),
  activeChannels: z.array(z.string()).max(32),
  md5: z.string().refine(isValidMd5Hex),
  size: z.number().nonnegative(),
  patchUrl: z.string().refine(isAllowedDevpackCdnUrl),
  available: z.boolean()
})

const cachedTrackSchema = z.object({
  recommendedVersion: nullableVersion,
  previousVersion: nullableVersion,
  versions: z.array(z.unknown()).transform((items) =>
    items.flatMap((item) => {
      const parsed = cachedVersionSchema.safeParse(item)
      return parsed.success ? [parsed.data] : []
    })
  )
})

export const devPacksChannelsCacheSchema = z.object({
  version: z.literal(1),
  fetchedAt: z.number(),
  source: z.enum(['channels', 'latest']),
  etag: z.string().nullable(),
  updatedAt: z.string(),
  officialLatest: nullableVersion,
  tracks: z.object({ stable: cachedTrackSchema, beta: cachedTrackSchema })
})

export type CachedChannelVersion = z.infer<typeof cachedVersionSchema>
type CachedChannelTrack = z.infer<typeof cachedTrackSchema>
export type DevPacksChannelsCache = z.infer<typeof devPacksChannelsCacheSchema>

const upstreamVersionSchema = z.object({
  version: z.string(),
  entity_key: z.string().optional(),
  track: z.string(),
  active_channels: z.array(z.string()).optional(),
  md5: z.string(),
  size: z.number().nonnegative(),
  patch_url: z.string(),
  available: z.boolean()
})

const upstreamTrackSchema = z.object({
  recommended_version: z.string().nullable().optional(),
  previous_version: z.string().nullable().optional(),
  versions: z.array(z.unknown())
})

const upstreamChannelsSchema = z.object({
  schema_version: z.literal(1),
  updated_at: z.string(),
  tracks: z.object({
    stable: upstreamTrackSchema.optional(),
    beta: upstreamTrackSchema.optional()
  })
})

const latestEntitySchema = z.object({
  md5: z.string(),
  size: z.number().nonnegative(),
  url: z.string()
})

const latestJsonSchema = z.object({
  stable_new_haldra_x64: z.string().optional(),
  stable_haldra_x64: z.string().optional(),
  beta_haldra_x64: z.string().optional(),
  entities: z.record(z.string(), z.unknown())
})

function dedupeAndCap(items: readonly CachedChannelVersion[]): CachedChannelVersion[] {
  const seen = new Set<string>()
  const sorted = [...items].sort((a, b) => newestFirst(a.version, b.version))
  const out: CachedChannelVersion[] = []
  for (const item of sorted) {
    if (seen.has(item.version)) continue
    seen.add(item.version)
    out.push(item)
    if (out.length >= MAX_TRACK_VERSIONS) break
  }
  return out
}

function toCachedUpstreamVersion(
  entry: unknown,
  targetTrack: DevPackTrack
): CachedChannelVersion | null {
  const parsed = upstreamVersionSchema.safeParse(entry)
  if (!parsed.success) return null
  const v = parsed.data
  if (v.track !== targetTrack || EXCLUDED_KEYS.has(v.entity_key ?? '')) return null
  if (!isVersionName(v.version) || !isValidMd5Hex(v.md5) || !isAllowedDevpackCdnUrl(v.patch_url)) {
    return null
  }
  return {
    version: v.version,
    track: targetTrack,
    activeChannels: v.active_channels ?? [],
    md5: v.md5.toLowerCase(),
    size: v.size,
    patchUrl: v.patch_url,
    available: v.available
  }
}

function parseUpstreamTrack(
  raw: z.infer<typeof upstreamTrackSchema> | undefined,
  targetTrack: DevPackTrack
): CachedChannelTrack {
  if (!raw) return { recommendedVersion: null, previousVersion: null, versions: [] }
  const valid = raw.versions
    .map((entry) => toCachedUpstreamVersion(entry, targetTrack))
    .filter((v): v is CachedChannelVersion => v !== null)
  const versions = dedupeAndCap(valid)
  const rec = raw.recommended_version
  const prev = raw.previous_version
  const recommendedVersion =
    rec && isVersionName(rec) && !EXCLUDED_KEYS.has(rec) ? rec : (versions[0]?.version ?? null)
  const previousVersion = prev && isVersionName(prev) && !EXCLUDED_KEYS.has(prev) ? prev : null
  return { recommendedVersion, previousVersion, versions }
}

function safeJsonParse(rawText: string): unknown {
  try {
    return JSON.parse(rawText)
  } catch {
    return null
  }
}

/** 解析首选通道清单 channels.json；排除 launcher_x64 与非法条目的有效版本均为空时返回 null。 */
function parseChannelsJson(
  rawText: string,
  etag: string | null,
  now: number
): DevPacksChannelsCache | null {
  const parsed = upstreamChannelsSchema.safeParse(safeJsonParse(rawText))
  if (!parsed.success) return null
  const stable = parseUpstreamTrack(parsed.data.tracks.stable, 'stable')
  const beta = parseUpstreamTrack(parsed.data.tracks.beta, 'beta')
  if (stable.versions.length === 0 && beta.versions.length === 0) return null
  return {
    version: 1,
    fetchedAt: now,
    source: 'channels',
    etag,
    updatedAt: parsed.data.updated_at,
    officialLatest: stable.recommendedVersion,
    tracks: { stable, beta }
  }
}

interface LatestPointers {
  readonly stableNew: string | null
  readonly stablePrev: string | null
  readonly beta: string | null
}

function validPointer(val: string | undefined): string | null {
  return val && !EXCLUDED_KEYS.has(val) && isVersionName(val) ? val : null
}

function classifyLatestTrack(key: string, url: string, ptrs: LatestPointers): DevPackTrack | null {
  if (url.includes('Haldra') && url.includes('netease_mcs_')) return 'stable'
  if (url.includes('Haldra') && url.includes('netease_release2_')) return 'beta'
  if (key === ptrs.stableNew || key === ptrs.stablePrev) return 'stable'
  if (key === ptrs.beta) return 'beta'
  return null
}

function activeChannelsFor(key: string, ptrs: LatestPointers): string[] {
  const out: string[] = []
  if (key === ptrs.stableNew) out.push('stable_new_haldra_x64')
  if (key === ptrs.stablePrev) out.push('stable_haldra_x64')
  if (key === ptrs.beta) out.push('beta_haldra_x64')
  return out
}

function buildLatestTrack(
  items: readonly CachedChannelVersion[],
  recPtr: string | null,
  prevPtr: string | null
): CachedChannelTrack {
  const versions = dedupeAndCap(items)
  const recommendedVersion =
    recPtr && versions.some((v) => v.version === recPtr) ? recPtr : (versions[0]?.version ?? null)
  const previousVersion = prevPtr && versions.some((v) => v.version === prevPtr) ? prevPtr : null
  return { recommendedVersion, previousVersion, versions }
}

/** 解析降级镜像 latest.json：提取 Haldra stable/beta 条目并过滤非版本实体。 */
function parseLatestJson(rawText: string, now: number): DevPacksChannelsCache | null {
  const parsed = latestJsonSchema.safeParse(safeJsonParse(rawText))
  if (!parsed.success) return null
  const ptrs: LatestPointers = {
    stableNew: validPointer(parsed.data.stable_new_haldra_x64),
    stablePrev: validPointer(parsed.data.stable_haldra_x64),
    beta: validPointer(parsed.data.beta_haldra_x64)
  }
  const buckets: Record<DevPackTrack, CachedChannelVersion[]> = { stable: [], beta: [] }
  for (const [key, item] of Object.entries(parsed.data.entities)) {
    if (EXCLUDED_KEYS.has(key) || !isVersionName(key)) continue
    const ent = latestEntitySchema.safeParse(item)
    if (!ent.success) continue
    const { md5, size, url } = ent.data
    if (!isValidMd5Hex(md5) || !isAllowedDevpackCdnUrl(url)) continue
    const track = classifyLatestTrack(key, url, ptrs)
    if (!track) continue
    buckets[track].push({
      version: key,
      track,
      activeChannels: activeChannelsFor(key, ptrs),
      md5: md5.toLowerCase(),
      size,
      patchUrl: url,
      available: true
    })
  }
  const stable = buildLatestTrack(buckets.stable, ptrs.stableNew, ptrs.stablePrev)
  const beta = buildLatestTrack(buckets.beta, ptrs.beta, null)
  if (stable.versions.length === 0 && beta.versions.length === 0) return null
  return {
    version: 1,
    fetchedAt: now,
    source: 'latest',
    etag: null,
    updatedAt: new Date(now).toISOString(),
    officialLatest: stable.recommendedVersion,
    tracks: { stable, beta }
  }
}

function toTrackView(track: DevPackTrack, data: CachedChannelTrack): DevPackRemoteTrack {
  return {
    track,
    recommendedVersion: data.recommendedVersion,
    previousVersion: data.previousVersion,
    versions: data.versions.map((v) => ({
      version: v.version,
      track: v.track,
      activeChannels: v.activeChannels,
      size: v.size,
      available: v.available,
      isRecommended: v.version === data.recommendedVersion
    }))
  }
}

function toChannelsView(cache: DevPacksChannelsCache, stale: boolean): DevPackChannelsView {
  return {
    fetchedAt: cache.fetchedAt,
    updatedAt: cache.updatedAt,
    stale,
    source: cache.source,
    tracks: {
      stable: toTrackView('stable', cache.tracks.stable),
      beta: toTrackView('beta', cache.tracks.beta)
    }
  }
}

export interface ChannelsManagerDeps {
  readonly cdn: Pick<DevPacksCdnClient, 'fetchChannels' | 'fetchLatest'>
  readonly store: JsonStore<DevPacksChannelsCache | null>
  readonly logger: Logger
  readonly now?: () => number
}

export interface ChannelsManager {
  getCached(): Promise<DevPackChannelsView | null>
  refresh(): Promise<Result<DevPackChannelsView>>
  findVersion(version: string, track: DevPackTrack): Promise<CachedChannelVersion | null>
}

interface ChannelsCtx {
  readonly deps: ChannelsManagerDeps
  readonly now: () => number
  cached: DevPacksChannelsCache | null | undefined
  inflight: Promise<Result<DevPackChannelsView>> | null
  lastFetchFailed: boolean
}

async function ensureLoaded(ctx: ChannelsCtx): Promise<DevPacksChannelsCache | null> {
  if (ctx.cached === undefined) ctx.cached = await ctx.deps.store.read()
  return ctx.cached
}

async function saveCache(
  ctx: ChannelsCtx,
  next: DevPacksChannelsCache
): Promise<DevPackChannelsView> {
  ctx.cached = next
  ctx.lastFetchFailed = false
  await ctx.deps.store.write(next)
  return toChannelsView(next, false)
}

async function tryFallbackLatest(
  ctx: ChannelsCtx,
  reason: string
): Promise<Result<DevPackChannelsView>> {
  const lt = await ctx.deps.cdn.fetchLatest()
  if (isOk(lt)) {
    const parsed = parseLatestJson(lt.value.text, ctx.now())
    if (parsed) return ok(await saveCache(ctx, parsed))
    reason = '降级清单格式无效'
  } else {
    reason = lt.message
  }
  ctx.lastFetchFailed = true
  ctx.deps.logger.warn('devpacks', `获取开发包通道清单失败：${reason}`)
  if (ctx.cached) return ok(toChannelsView(ctx.cached, true))
  return fail('unknown', `无法获取开发包通道清单：${reason}`, {
    code: 'devpack_channels_unavailable',
    params: { reason }
  })
}

async function runChannelsRefresh(ctx: ChannelsCtx): Promise<Result<DevPackChannelsView>> {
  const existing = await ensureLoaded(ctx)
  const ch = await ctx.deps.cdn.fetchChannels(existing?.etag ?? null)
  if (!isOk(ch)) {
    ctx.deps.logger.warn('devpacks', `channels.json 请求失败，回退查询 latest.json：${ch.message}`)
    return tryFallbackLatest(ctx, ch.message)
  }
  if (ch.value.status === 304 && existing) {
    return ok(
      await saveCache(ctx, {
        ...existing,
        fetchedAt: ctx.now(),
        etag: ch.value.etag ?? existing.etag
      })
    )
  }
  if (ch.value.status === 200) {
    const parsed = parseChannelsJson(ch.value.text, ch.value.etag, ctx.now())
    if (parsed) return ok(await saveCache(ctx, parsed))
    ctx.deps.logger.warn('devpacks', 'channels.json 格式无效，回退查询 latest.json')
  }
  return tryFallbackLatest(ctx, 'channels.json 无效')
}

export function createChannelsManager(deps: ChannelsManagerDeps): ChannelsManager {
  const ctx: ChannelsCtx = {
    deps,
    now: deps.now ?? Date.now,
    cached: undefined,
    inflight: null,
    lastFetchFailed: false
  }

  return {
    async getCached() {
      const current = await ensureLoaded(ctx)
      if (!current) return null
      const stale = ctx.lastFetchFailed || ctx.now() - current.fetchedAt > CACHE_FRESH_MS
      return toChannelsView(current, stale)
    },
    refresh() {
      if (ctx.inflight) return ctx.inflight
      const task = runChannelsRefresh(ctx).finally(() => {
        if (ctx.inflight === task) ctx.inflight = null
      })
      ctx.inflight = task
      return task
    },
    async findVersion(version, track) {
      const current = await ensureLoaded(ctx)
      return current?.tracks[track].versions.find((v) => v.version === version) ?? null
    }
  }
}
