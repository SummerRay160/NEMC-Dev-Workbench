/** 基于模型命名、实体贴图映射与骨骼上下文的贴图候选自动检索词提取与相关性排序。 */
import type { SceneDocument, TextureResource } from '@workbench/mc-model-anim-engine'
import { parseJsonc } from '@workbench/shared'
import type {
  AssetTextureSearchItem,
  ModelContextRelatedAsset
} from '../../../../../../../../shared/dto/studio-editor'

type TextureMatchTier = 'exact' | 'stem' | 'related' | 'other'

export interface ModelMatchContext {
  readonly modelIdentifier?: string | null
  readonly modelName?: string | null
  readonly modelFilePath?: string | null
  readonly docTextures?: readonly TextureResource[]
  readonly boneNames?: readonly string[]
  readonly relatedAssets?: readonly ModelContextRelatedAsset[]
}

export interface RankedTextureCandidate {
  readonly item: AssetTextureSearchItem
  readonly score: number
  readonly tier: TextureMatchTier
}

interface SignalBuilder {
  readonly exactRefs: Set<string>
  readonly entityStems: Set<string>
  readonly primaryStems: Set<string>
  readonly stemTokens: Set<string>
  readonly primaryTokens: Set<string>
  readonly boneTokens: Set<string>
  readonly orderedHints: string[]
}

const STOP_TOKENS = new Set([
  'geometry',
  'textures',
  'texture',
  'entity',
  'models',
  'model',
  'blocks',
  'block',
  'items',
  'item',
  'default',
  'layer0',
  'png',
  'tga',
  'jpg',
  'jpeg',
  'geo',
  'json',
  'bbmodel',
  'untitled',
  'assets',
  'resource',
  'behavior'
])

function safeParseJsonObject(raw: string | undefined): Record<string, unknown> | null {
  if (!raw || raw.length > 512_000) return null
  try {
    const parsed: unknown = parseJsonc(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function normalizeRef(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replaceAll('\\', '/')
    .replace(/^pack:\/\//i, '')
    .replace(/^[./]+/, '')
    .replace(/\.(png|tga|jpe?g)$/i, '')
}

function fileStem(raw: string): string {
  const clean = normalizeRef(raw)
  const last = clean.split('/').at(-1) ?? ''
  return last.replace(/\.(geo\.json|bbmodel|json)$/i, '')
}

function tokenizeText(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter((tok) => tok.length >= 2 && !STOP_TOKENS.has(tok))
}

function extractRefsFromAsset(rel: ModelContextRelatedAsset): string[] {
  const doc = safeParseJsonObject(rel.text)
  if (!doc) return []
  const ent = (doc['minecraft:client_entity'] ?? doc['minecraft:attachable']) as
    Record<string, unknown> | undefined
  const desc = ent?.['description'] as Record<string, unknown> | undefined
  const texMap = desc?.['textures'] ?? doc['textures']
  if (!texMap || typeof texMap !== 'object' || Array.isArray(texMap)) return []
  return Object.values(texMap as Record<string, unknown>).filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0
  )
}

function collectEntityRefs(relatedAssets: readonly ModelContextRelatedAsset[]): string[] {
  return relatedAssets.flatMap(extractRefsFromAsset)
}

function parseGeometryStems(modelIdentifier: string | null | undefined): string[] {
  if (!modelIdentifier) return []
  const cleaned = modelIdentifier.trim().replace(/^geometry\./i, '')
  if (!cleaned || cleaned.toLowerCase() === 'untitled') return []
  const dotParts = cleaned.split(/[.:/]/).filter(Boolean)
  const tail = dotParts.at(-1)
  return tail ? [cleaned.toLowerCase(), tail.toLowerCase()] : [cleaned.toLowerCase()]
}

function pushHint(list: string[], val: string): void {
  const norm = val.trim().toLowerCase()
  if (norm && !STOP_TOKENS.has(norm) && !list.includes(norm)) list.push(norm)
}

function addTokens(target: Set<string>, raw: string): void {
  for (const tok of tokenizeText(raw)) target.add(tok)
}

function ingestEntitySignals(
  sb: SignalBuilder,
  relatedAssets: readonly ModelContextRelatedAsset[]
): void {
  for (const rawRef of collectEntityRefs(relatedAssets)) {
    const norm = normalizeRef(rawRef)
    const stem = fileStem(norm)
    if (norm) {
      sb.exactRefs.add(norm)
      pushHint(sb.orderedHints, norm)
    }
    if (stem) {
      sb.entityStems.add(stem)
      pushHint(sb.orderedHints, stem)
    }
    addTokens(sb.primaryTokens, norm)
  }
}

function ingestDocTextures(sb: SignalBuilder, textures: readonly TextureResource[]): void {
  for (const tex of textures) {
    for (const cand of [tex.id, tex.path, tex.relativePath]) {
      const norm = normalizeRef(cand)
      if (!norm || norm.startsWith('data:')) continue
      sb.exactRefs.add(norm)
      const stem = fileStem(norm)
      if (stem) sb.entityStems.add(stem)
      addTokens(sb.primaryTokens, norm)
    }
  }
}

function ingestModelIdentity(sb: SignalBuilder, ctx: ModelMatchContext): void {
  const geoStems = parseGeometryStems(ctx.modelIdentifier)
  const fileBasedStem = ctx.modelFilePath ? fileStem(ctx.modelFilePath) : ''
  const nameStem = ctx.modelName ? fileStem(ctx.modelName) : ''
  const tailStem = geoStems.at(-1)
  for (const s of [tailStem, fileBasedStem, nameStem]) {
    if (s && !STOP_TOKENS.has(s)) addTokens(sb.stemTokens, s)
  }
  for (const s of [...geoStems, fileBasedStem, nameStem]) {
    if (!s || STOP_TOKENS.has(s)) continue
    sb.primaryStems.add(s)
    pushHint(sb.orderedHints, s)
    addTokens(sb.primaryTokens, s)
  }
}

function buildSignals(ctx: ModelMatchContext): SignalBuilder {
  const sb: SignalBuilder = {
    exactRefs: new Set<string>(),
    entityStems: new Set<string>(),
    primaryStems: new Set<string>(),
    stemTokens: new Set<string>(),
    primaryTokens: new Set<string>(),
    boneTokens: new Set<string>(),
    orderedHints: []
  }
  ingestEntitySignals(sb, ctx.relatedAssets ?? [])
  ingestDocTextures(sb, ctx.docTextures ?? [])
  ingestModelIdentity(sb, ctx)
  for (const b of ctx.boneNames ?? []) addTokens(sb.boneTokens, b)
  for (const tok of sb.primaryTokens) pushHint(sb.orderedHints, tok)
  return sb
}

function hasExactRefMatch(item: AssetTextureSearchItem, sb: SignalBuilder): boolean {
  const ref = normalizeRef(item.textureRef)
  const rel = normalizeRef(item.relativePath)
  if (sb.exactRefs.has(ref) || sb.exactRefs.has(rel)) return true
  for (const exact of sb.exactRefs) {
    if (rel.endsWith(`/${exact}`) || ref.endsWith(`/${exact}`)) return true
  }
  return false
}

function countOverlap(tokens: ReadonlySet<string>, target: ReadonlySet<string>): number {
  let count = 0
  for (const tok of tokens) {
    if (target.has(tok)) count += 1
  }
  return count
}

function hasStemAffinity(stem: string, stems: ReadonlySet<string>): boolean {
  if (stem.length < 3) return false
  for (const cand of stems) {
    if (cand.length < 3) continue
    if (stem.startsWith(cand) || cand.startsWith(stem) || stem.includes(cand)) return true
  }
  return false
}

function computeRelatedScore(opts: {
  readonly stemAff: boolean
  readonly primaryOverlap: number
  readonly boneOverlap: number
  readonly ratio: number
  readonly packBonus: number
}): number {
  const raw =
    140 +
    (opts.stemAff ? 140 : 0) +
    opts.primaryOverlap * 70 +
    opts.boneOverlap * 20 +
    Math.round(opts.ratio * 100) +
    opts.packBonus
  return Math.min(590, raw)
}

function isRelatedMatch(opts: {
  readonly stemAff: boolean
  readonly stemTokOverlap: number
  readonly primaryOverlap: number
  readonly boneOverlap: number
  readonly ratio: number
}): boolean {
  if (opts.stemAff || opts.stemTokOverlap >= 1 || opts.primaryOverlap >= 2) return true
  return opts.ratio >= 0.5 || (opts.primaryOverlap >= 1 && opts.boneOverlap >= 1)
}

function scoreCandidate(
  item: AssetTextureSearchItem,
  sb: SignalBuilder
): { readonly score: number; readonly tier: TextureMatchTier } {
  const packBonus = item.packKind !== 'devpack' ? 20 : 0
  if (hasExactRefMatch(item, sb)) return { score: 1000 + packBonus, tier: 'exact' }
  const stem = fileStem(item.textureRef)
  if (sb.primaryStems.has(stem) || sb.entityStems.has(stem)) {
    return { score: 650 + packBonus, tier: 'stem' }
  }
  const itemTokens = new Set(tokenizeText(`${item.textureRef} ${item.relativePath}`))
  const stemTokOverlap = countOverlap(itemTokens, sb.stemTokens)
  const primaryOverlap = countOverlap(itemTokens, sb.primaryTokens)
  const boneOverlap = countOverlap(itemTokens, sb.boneTokens)
  const ratio = sb.primaryTokens.size > 0 ? primaryOverlap / sb.primaryTokens.size : 0
  const stemAff = hasStemAffinity(stem, sb.primaryStems) || hasStemAffinity(stem, sb.entityStems)
  if (isRelatedMatch({ stemAff, stemTokOverlap, primaryOverlap, boneOverlap, ratio })) {
    const score = computeRelatedScore({
      stemAff,
      primaryOverlap: primaryOverlap + stemTokOverlap,
      boneOverlap,
      ratio,
      packBonus
    })
    return { score, tier: 'related' }
  }
  return { score: primaryOverlap * 25 + boneOverlap * 10 + packBonus, tier: 'other' }
}

function matchesUserQuery(item: AssetTextureSearchItem, queryTokens: readonly string[]): boolean {
  if (queryTokens.length === 0) return true
  const haystack = `${item.textureRef} ${item.relativePath} ${item.packName}`.toLowerCase()
  return queryTokens.every((tok) => haystack.includes(tok))
}

/** 从模型标识、文件路径、关联实体与骨骼名称提取最多 32 条检索优先提示词。 */
export function extractModelNameHints(ctx: ModelMatchContext): string[] {
  return buildSignals(ctx).orderedHints.slice(0, 32)
}

/** 对搜索到的项目贴图按模型命名与实体映射进行相关性分级排序，并在输入查询时保持推荐置顶。 */
export function rankTextureCandidates(
  items: readonly AssetTextureSearchItem[],
  ctx: ModelMatchContext,
  userQuery: string
): RankedTextureCandidate[] {
  const sb = buildSignals(ctx)
  const queryTokens = userQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return items
    .filter((item) => matchesUserQuery(item, queryTokens))
    .map((item) => ({ item, ...scoreCandidate(item, sb) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      const aProj = a.item.packKind !== 'devpack' ? 1 : 0
      const bProj = b.item.packKind !== 'devpack' ? 1 : 0
      if (bProj !== aProj) return bProj - aProj
      return a.item.textureRef.localeCompare(b.item.textureRef)
    })
}

/** 从当前场景文档与关联上下文构造贴图匹配上下文。 */
export function buildModelMatchContext(
  doc: SceneDocument | null,
  modelFilePath: string | null | undefined,
  relatedAssets: readonly ModelContextRelatedAsset[]
): ModelMatchContext {
  const boneNames = Object.values(doc?.nodes ?? {})
    .filter((n) => n.kind === 'group' || n.kind === 'armature_bone')
    .map((n) => n.name)
  return {
    modelIdentifier: doc?.modelIdentifier ?? null,
    modelName: doc?.name ?? null,
    modelFilePath: modelFilePath ?? null,
    docTextures: doc?.textures ?? [],
    boneNames,
    relatedAssets
  }
}
