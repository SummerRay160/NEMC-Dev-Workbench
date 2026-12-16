/** 零后端 GitHub 插件市场目录：多源直连回退（无第三方 CDN）、ETag 缓存与非阻断 Ed25519 验签。 */
import { createPublicKey, verify } from 'node:crypto'
import { z } from 'zod'
import {
  PLUGIN_PERMISSIONS,
  PLUGIN_TIERS,
  type PluginPermission,
  type PluginTrustLevel
} from '@workbench/plugin-contract'
import { fail, isOk, mapConcurrent, ok, type Result } from '@workbench/shared'
import type { PluginMarketCatalog, PluginRegistryEntry } from '../../../../shared/dto/plugins'
import { createJsonStore, type JsonStore } from '../../../infra/json-store'
import type { Logger } from '../../../infra/logger'
import type { PluginNetPort } from '../plugins.ports'
import { resolveAndCacheRemoteIcon } from './icons'

const MARKET_REPO = 'etrnex-studio/NEMC-Dev-Workbench-Plugins'
const MARKET_RAW_URL = `https://raw.githubusercontent.com/${MARKET_REPO}/main/dist/registry.v1.json`
const MARKET_PAGES_URL = `https://etrnex-studio.github.io/NEMC-Dev-Workbench-Plugins/dist/registry.v1.json`
const MARKET_API_URL = `https://api.github.com/repos/${MARKET_REPO}/contents/dist/registry.v1.json`

const rawEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  description: z.string().optional().default(''),
  author: z.string().optional().default(''),
  repository: z.string().min(1),
  releaseTag: z.string().min(1),
  downloadUrl: z.string().url(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/i),
  iconUrl: z.string().url().optional(),
  trustLevel: z.enum(['official', 'verified', 'community']).optional(),
  signature: z.string().optional(),
  tier: z.enum(PLUGIN_TIERS),
  permissions: z.array(z.enum(PLUGIN_PERMISSIONS)).optional().default([])
})

const rawCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  entries: z.array(rawEntrySchema)
})

const cacheFileSchema = z.object({
  fetchedAt: z.number(),
  sourceUrl: z.string(),
  etag: z.string().nullable(),
  entries: z.array(rawEntrySchema)
})

type RawCatalogEntry = z.infer<typeof rawEntrySchema>
export type MarketCacheFile = z.infer<typeof cacheFileSchema>

const CACHE_TTL_MS = 5 * 60 * 1000

/** 构造市场源 URL 列表：可选自定义镜像前缀 -> GitHub Raw -> GitHub Pages -> GitHub API。 */
export function buildMarketSourceUrls(mirrorPrefix?: string | null): readonly string[] {
  const urls: string[] = []
  const trimmed = mirrorPrefix?.trim()
  if (trimmed && trimmed.startsWith('https://')) {
    urls.push(`${trimmed.replace(/\/+$/, '')}/dist/registry.v1.json`)
  }
  urls.push(MARKET_RAW_URL, MARKET_PAGES_URL, MARKET_API_URL)
  return urls
}

function decodeGithubContentsIfNeeded(rawText: string): string {
  const parsed = JSON.parse(rawText) as { readonly encoding?: unknown; readonly content?: unknown }
  if (parsed.encoding === 'base64' && typeof parsed.content === 'string') {
    return Buffer.from(parsed.content.replace(/\s+/g, ''), 'base64').toString('utf8')
  }
  return rawText
}

function parseCatalogJson(rawText: string): Result<readonly RawCatalogEntry[]> {
  try {
    const text = decodeGithubContentsIfNeeded(rawText)
    const parsed = rawCatalogSchema.safeParse(JSON.parse(text))
    if (!parsed.success) {
      return fail('unknown', '插件市场目录格式无效', { code: 'plugin_market_unavailable' })
    }
    const valid = parsed.data.entries.filter((e) => e.downloadUrl.startsWith('https://'))
    return ok(valid)
  } catch {
    return fail('unknown', '插件市场目录无法解析', { code: 'plugin_market_unavailable' })
  }
}

export function verifyEntrySignature(
  entry: Pick<RawCatalogEntry, 'id' | 'version' | 'sha256' | 'downloadUrl' | 'signature'>,
  publicKeys: readonly string[]
): boolean {
  if (!entry.signature || publicKeys.length === 0) return false
  const payload = Buffer.from(
    `${entry.id}@${entry.version}:${entry.sha256.toLowerCase()}:${entry.downloadUrl}`,
    'utf8'
  )
  const sigBuf = Buffer.from(entry.signature, 'base64')
  for (const keyPem of publicKeys) {
    try {
      const key = createPublicKey(keyPem)
      if (verify(null, payload, key, sigBuf)) return true
    } catch {
      // 忽略单个公钥解析或验签异常，继续尝试后续公钥
    }
  }
  return false
}

function resolveTrustBadge(
  entry: RawCatalogEntry,
  publicKeys: readonly string[]
): { readonly trustLevel: PluginTrustLevel; readonly signatureVerified: boolean } {
  const verified = verifyEntrySignature(entry, publicKeys)
  if (!verified) return { trustLevel: 'community', signatureVerified: false }
  const level: PluginTrustLevel = entry.trustLevel === 'official' ? 'official' : 'verified'
  return { trustLevel: level, signatureVerified: true }
}

function toRegistryEntryView(input: {
  readonly entry: RawCatalogEntry
  readonly publicKeys: readonly string[]
  readonly installedVersion: string | null
}): PluginRegistryEntry {
  const { entry, publicKeys, installedVersion } = input
  const trust = resolveTrustBadge(entry, publicKeys)
  return {
    id: entry.id,
    name: entry.name,
    version: entry.version,
    description: entry.description,
    author: entry.author,
    repository: entry.repository,
    releaseTag: entry.releaseTag,
    downloadUrl: entry.downloadUrl,
    sha256: entry.sha256.toLowerCase(),
    ...(entry.iconUrl ? { iconUrl: entry.iconUrl } : {}),
    trustLevel: trust.trustLevel,
    ...(entry.signature ? { signature: entry.signature } : {}),
    signatureVerified: trust.signatureVerified,
    tier: entry.tier,
    permissions: entry.permissions as readonly PluginPermission[],
    installedVersion,
    updateAvailable: installedVersion !== null && installedVersion !== entry.version
  }
}

export function createMarketCacheStore(
  file: string,
  logger: Logger
): JsonStore<MarketCacheFile | null> {
  return createJsonStore({
    file,
    schema: cacheFileSchema.nullable(),
    defaults: () => null,
    logger
  })
}

async function fetchFromSources(input: {
  readonly net: PluginNetPort
  readonly urls: readonly string[]
  readonly cached: MarketCacheFile | null
  readonly logger: Logger
}): Promise<
  Result<{
    readonly entries: readonly RawCatalogEntry[]
    readonly sourceUrl: string
    readonly etag: string | null
  }>
> {
  for (const url of input.urls) {
    try {
      const etag = input.cached?.sourceUrl === url ? input.cached.etag : null
      const res = await input.net.fetchText(url, { etag, timeoutMs: 12_000 })
      if (res.notModified && input.cached) {
        return ok({ entries: input.cached.entries, sourceUrl: url, etag: res.etag ?? etag })
      }
      if (res.status < 200 || res.status >= 300) continue
      const parsed = parseCatalogJson(res.text)
      if (isOk(parsed)) return ok({ entries: parsed.value, sourceUrl: url, etag: res.etag })
    } catch (error) {
      input.logger.warn('plugins', `市场源拉取失败 ${url}：${String(error)}`)
    }
  }
  return fail('unknown', '无法获取插件市场目录', { code: 'plugin_market_unavailable' })
}

export async function loadMarketCatalog(input: {
  readonly forceRefresh: boolean
  readonly net: PluginNetPort
  readonly cacheStore: JsonStore<MarketCacheFile | null>
  readonly mirrorPrefix?: string | null
  readonly publicKeys: readonly string[]
  readonly installedVersions: ReadonlyMap<string, string>
  readonly logger: Logger
  readonly now: () => number
}): Promise<Result<PluginMarketCatalog>> {
  const cached = await input.cacheStore.read()
  const freshEnough = cached !== null && input.now() - cached.fetchedAt < CACHE_TTL_MS
  if (!input.forceRefresh && freshEnough) {
    return ok(
      buildCatalogView({
        cache: cached,
        stale: false,
        publicKeys: input.publicKeys,
        installedVersions: input.installedVersions
      })
    )
  }
  const urls = buildMarketSourceUrls(input.mirrorPrefix)
  const fetched = await fetchFromSources({ net: input.net, urls, cached, logger: input.logger })
  if (!isOk(fetched)) {
    if (cached) {
      return ok(
        buildCatalogView({
          cache: cached,
          stale: true,
          publicKeys: input.publicKeys,
          installedVersions: input.installedVersions
        })
      )
    }
    return fetched
  }
  const nextCache: MarketCacheFile = {
    fetchedAt: input.now(),
    sourceUrl: fetched.value.sourceUrl,
    etag: fetched.value.etag,
    entries: [...fetched.value.entries]
  }
  await input.cacheStore.write(nextCache)
  return ok(
    buildCatalogView({
      cache: nextCache,
      stale: false,
      publicKeys: input.publicKeys,
      installedVersions: input.installedVersions
    })
  )
}

function buildCatalogView(input: {
  readonly cache: MarketCacheFile
  readonly stale: boolean
  readonly publicKeys: readonly string[]
  readonly installedVersions: ReadonlyMap<string, string>
}): PluginMarketCatalog {
  return {
    fetchedAt: input.cache.fetchedAt,
    sourceUrl: input.cache.sourceUrl,
    stale: input.stale,
    entries: input.cache.entries.map((entry) =>
      toRegistryEntryView({
        entry,
        publicKeys: input.publicKeys,
        installedVersion: input.installedVersions.get(entry.id) ?? null
      })
    )
  }
}

async function resolveEntryIcon(
  entry: PluginRegistryEntry,
  ctx: { readonly net: PluginNetPort; readonly iconsCacheDir: string; readonly tmpRoot: string }
): Promise<PluginRegistryEntry> {
  if (!entry.iconUrl) return entry
  const spec = await resolveAndCacheRemoteIcon({
    id: entry.id,
    name: entry.name,
    version: entry.version,
    iconUrl: entry.iconUrl,
    net: ctx.net,
    iconsCacheDir: ctx.iconsCacheDir,
    tmpRoot: ctx.tmpRoot
  })
  if (spec.kind === 'file') return { ...entry, iconUrl: spec.url }
  const { iconUrl: _omitted, ...rest } = entry
  return rest
}

/** 将市场条目中的远程图标缓存为 nw-plugin-icon://cache/...，校验失败时清空以回退首字母图标。 */
export async function resolveMarketCatalogIcons(
  catalog: PluginMarketCatalog,
  ctx: { readonly net: PluginNetPort; readonly iconsCacheDir: string; readonly tmpRoot: string }
): Promise<PluginMarketCatalog> {
  const entries = await mapConcurrent(catalog.entries, 4, (entry) => resolveEntryIcon(entry, ctx))
  return { ...catalog, entries }
}
