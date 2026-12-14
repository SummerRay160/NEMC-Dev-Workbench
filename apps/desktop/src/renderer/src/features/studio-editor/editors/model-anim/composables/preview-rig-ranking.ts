/** 预览载体智能匹配排序、本地偏好持久化（LRU）与洁净室 64x64 玩家占位皮肤生成。 */
import {
  buildProceduralPlayerRigDocument,
  decodeBbmodel,
  decodeBedrockGeo,
  hasRenderableSceneNodes,
  type AnimationClip,
  type SceneDocument,
  type TextureResource
} from '@workbench/mc-model-anim-engine'
import type {
  PreviewRigCandidateSummary,
  VanillaPlayerAssetsResult
} from '../../../../../../../shared/dto/studio-editor'
import type { GpuTextureCache } from '../rendering'
import type { Vec3Tuple } from '../rendering/types'

export const PREVIEW_PREFS_STORAGE_KEY = 'nw.studioEditor.modelAnim.previewPrefs.v1'
export const PREVIEW_PREFS_MAX_ENTRIES = 100

type PersistedRigPref =
  | { readonly kind: 'project'; readonly relativePath: string }
  | { readonly kind: 'builtin'; readonly variant: 'steve' | 'alex' }

export interface PersistedRigAttachment {
  readonly relativePath: string
  readonly targetBone: string
  readonly offset: Vec3Tuple
  readonly rotationDeg: Vec3Tuple
  readonly scale: Vec3Tuple
  readonly visible: boolean
}

interface PersistedControllerContextPref {
  readonly entityRelativePath?: string | null
  readonly mountedAnimRelativePaths?: readonly string[]
  readonly shortNameBindings?: Readonly<Record<string, string>>
}

interface PersistedModelMountedAnimPref {
  readonly fileRelativePath: string
}

export interface ModelAnimPreviewPrefsEntry {
  readonly rig?: PersistedRigPref
  readonly attachments?: readonly PersistedRigAttachment[]
  readonly controllerContext?: PersistedControllerContextPref
  readonly modelMountedAnim?: PersistedModelMountedAnimPref
  readonly updatedAt?: number
}

export interface PreviewRigRankingContext {
  readonly activeClip: AnimationClip | null
  readonly activeFilePath: string | null
  readonly controllerNames?: readonly string[]
  readonly lastUsedRelativePath?: string | null
}

export interface RankedPreviewRigCandidate {
  readonly candidate: PreviewRigCandidateSummary
  readonly score: number
  readonly boneOverlapCount: number
  readonly totalTrackBones: number
  readonly lastUsed: boolean
}

const STOP_WORDS = new Set(
  'geometry,animation,animations,controller,controllers,entity,models,model,attachables,geo,json,bbmodel,behavior,resource'.split(
    ','
  )
)

export function normalizePrefRelativePath(raw: string): string {
  return raw
    .trim()
    .replaceAll('\\', '/')
    .replace(/^[./]+/, '')
}

function buildPreviewPrefsKey(projectId: string, relativePath: string): string {
  return `${projectId}::${normalizePrefRelativePath(relativePath)}`
}

function readPrefsStore(): Record<string, ModelAnimPreviewPrefsEntry> {
  try {
    const raw = globalThis.localStorage?.getItem(PREVIEW_PREFS_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, ModelAnimPreviewPrefsEntry>
  } catch {
    return {}
  }
}

function sanitizeRigPref(rig: PersistedRigPref | undefined): PersistedRigPref | undefined {
  if (!rig) return undefined
  if (rig.kind === 'builtin')
    return { kind: 'builtin', variant: rig.variant === 'alex' ? 'alex' : 'steve' }
  return rig.kind === 'project' && rig.relativePath.trim()
    ? { kind: 'project', relativePath: normalizePrefRelativePath(rig.relativePath) }
    : undefined
}

function sanitizeAttachmentsPref(
  list: readonly PersistedRigAttachment[] | undefined
): readonly PersistedRigAttachment[] | undefined {
  if (!list) return undefined
  return list
    .filter((item) => item.relativePath.trim().length > 0 && item.targetBone.trim().length > 0)
    .map((item) => ({
      ...item,
      relativePath: normalizePrefRelativePath(item.relativePath)
    }))
}

function trimPrefsLru(
  store: Record<string, ModelAnimPreviewPrefsEntry>
): Record<string, ModelAnimPreviewPrefsEntry> {
  const entries = Object.entries(store).sort(
    (a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0)
  )
  return Object.fromEntries(entries.slice(0, PREVIEW_PREFS_MAX_ENTRIES))
}

/** 读取指定项目与相对路径的本地预览偏好（不污染源资产）。 */
export function readPreviewPrefsEntry(
  projectId: string | null,
  relativePath: string | null
): ModelAnimPreviewPrefsEntry | null {
  if (!projectId || !relativePath) return null
  const store = readPrefsStore()
  return store[buildPreviewPrefsKey(projectId, relativePath)] ?? null
}

/** 写入并按 LRU 上限裁剪本地预览偏好；自动剥离外部只读模型路径。 */
export function writePreviewPrefsEntry(
  projectId: string | null,
  relativePath: string | null,
  patch: Partial<ModelAnimPreviewPrefsEntry>
): void {
  if (!projectId || !relativePath) return
  const key = buildPreviewPrefsKey(projectId, relativePath)
  const store = readPrefsStore()
  const prev = store[key] ?? {}
  const nextRig = 'rig' in patch ? sanitizeRigPref(patch.rig) : prev.rig
  const nextAtts =
    'attachments' in patch ? sanitizeAttachmentsPref(patch.attachments) : prev.attachments
  const nextEntry: ModelAnimPreviewPrefsEntry = {
    ...prev,
    ...patch,
    ...(nextRig ? { rig: nextRig } : {}),
    ...(nextAtts ? { attachments: nextAtts } : {}),
    updatedAt: Date.now()
  }
  if (!nextRig) delete (nextEntry as { rig?: PersistedRigPref }).rig
  store[key] = nextEntry
  try {
    globalThis.localStorage?.setItem(PREVIEW_PREFS_STORAGE_KEY, JSON.stringify(trimPrefsLru(store)))
  } catch {
    // 忽略存储配额或无宿主环境异常
  }
}

function stripModelStem(raw: string): string {
  const clean = raw.trim().toLowerCase().replaceAll('\\', '/')
  const base = clean.split('/').at(-1) ?? clean
  return base.replace(
    /\.(geo\.json|animation\.json|animation_controllers\.json|entity\.json|bbmodel|json)$/i,
    ''
  )
}

function tokenizeName(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok))
}

function buildGeometryBoneIndex(
  candidates: readonly PreviewRigCandidateSummary[]
): Map<string, ReadonlySet<string>> {
  const byGeoId = new Map<string, ReadonlySet<string>>()
  for (const cand of candidates) {
    if (cand.assetKind !== 'model' && cand.assetKind !== 'bbmodel') continue
    const idLower = cand.identifier.trim().toLowerCase()
    if (!idLower) continue
    const bones = new Set(cand.boneNames.map((b) => b.trim().toLowerCase()).filter(Boolean))
    byGeoId.set(idLower, bones)
  }
  return byGeoId
}

function resolveCandidateBones(
  cand: PreviewRigCandidateSummary,
  geoIndex: ReadonlyMap<string, ReadonlySet<string>>
): Set<string> {
  const bones = new Set(cand.boneNames.map((b) => b.trim().toLowerCase()).filter(Boolean))
  if (cand.assetKind === 'entity' || cand.assetKind === 'attachable') {
    for (const geoId of cand.linkedGeometryIds) {
      for (const b of geoIndex.get(geoId.trim().toLowerCase()) ?? []) bones.add(b)
    }
  }
  return bones
}

function matchStemAffinity(
  candStem: string,
  candIdTail: string,
  queryStems: readonly string[]
): number {
  for (const qStem of queryStems) {
    if (qStem.length < 2) continue
    if (candStem === qStem || candIdTail === qStem) return 250
    if (candStem.includes(qStem) || qStem.includes(candStem)) return 180
  }
  return 0
}

function computeNameSimilarity(
  cand: PreviewRigCandidateSummary,
  queryStems: readonly string[],
  queryTokens: ReadonlySet<string>
): number {
  const candStem = stripModelStem(cand.relativePath || cand.name)
  const candIdTail = cand.identifier.toLowerCase().split(/[.:/]/).at(-1) ?? ''
  const stemScore = matchStemAffinity(candStem, candIdTail, queryStems)
  if (stemScore > 0 || queryTokens.size === 0) return stemScore
  const candTokens = new Set(tokenizeName(`${candStem} ${cand.name} ${cand.identifier}`))
  const matched = [...queryTokens].filter((tok) => candTokens.has(tok)).length
  return Math.min(250, Math.round((matched / queryTokens.size) * 200))
}

function matchesEntityAnimationLink(
  cand: PreviewRigCandidateSummary,
  targets: readonly string[]
): boolean {
  if (cand.assetKind !== 'entity' && cand.assetKind !== 'attachable') return false
  if (targets.length === 0 || cand.linkedAnimationIds.length === 0) return false
  const targetLower = targets.map((t) => t.trim().toLowerCase()).filter(Boolean)
  return cand.linkedAnimationIds.some((animId) => {
    const idLower = animId.trim().toLowerCase()
    const tail = idLower.split('.').at(-1) ?? idLower
    return targetLower.some(
      (t) => t === idLower || t.endsWith(`.${idLower}`) || t.endsWith(`.${tail}`) || t === tail
    )
  })
}

/** 按骨骼名重合率、文件名相似度与实体直接引用对项目预览载体候选列表智能排序。 */
export function rankPreviewRigCandidates(
  candidates: readonly PreviewRigCandidateSummary[],
  ctx: PreviewRigRankingContext
): readonly RankedPreviewRigCandidate[] {
  const trackBones = new Set(
    (ctx.activeClip?.tracks ?? []).map((tr) => tr.boneName.trim().toLowerCase()).filter(Boolean)
  )
  const geoIndex = buildGeometryBoneIndex(candidates)
  const fileStem = ctx.activeFilePath ? stripModelStem(ctx.activeFilePath) : ''
  const clipStem = ctx.activeClip ? stripModelStem(ctx.activeClip.name) : ''
  const queryStems = [fileStem, clipStem].filter(Boolean)
  const queryTokens = new Set(
    tokenizeName(
      `${fileStem} ${ctx.activeClip?.name ?? ''} ${(ctx.controllerNames ?? []).join(' ')}`
    )
  )
  const animTargets = [
    ...(ctx.activeClip ? [ctx.activeClip.name, ctx.activeClip.id] : []),
    ...(ctx.controllerNames ?? [])
  ]
  const lastUsedNorm = ctx.lastUsedRelativePath
    ? normalizePrefRelativePath(ctx.lastUsedRelativePath)
    : null

  return candidates
    .map((candidate) => {
      const bones = resolveCandidateBones(candidate, geoIndex)
      const boneOverlapCount = [...trackBones].filter((tb) => bones.has(tb)).length
      const boneScore =
        trackBones.size > 0 ? Math.round((boneOverlapCount / trackBones.size) * 700) : 0
      const nameScore = computeNameSimilarity(candidate, queryStems, queryTokens)
      const entityBonus = matchesEntityAnimationLink(candidate, animTargets) ? 150 : 0
      const lastUsed = Boolean(
        lastUsedNorm && normalizePrefRelativePath(candidate.relativePath) === lastUsedNorm
      )
      return {
        candidate,
        score: boneScore + nameScore + entityBonus,
        boneOverlapCount,
        totalTrackBones: trackBones.size,
        lastUsed
      }
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      if (b.lastUsed !== a.lastUsed) return (b.lastUsed ? 1 : 0) - (a.lastUsed ? 1 : 0)
      return a.candidate.relativePath.localeCompare(b.candidate.relativePath)
    })
}

function fillSkinRect(
  rgba: Uint8Array,
  rect: readonly [number, number, number, number],
  color: readonly [number, number, number, number]
): void {
  const [x0, y0, w, h] = rect
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const shade = ((x + y) & 1) === 0 ? 0 : -8
      const idx = (y * 64 + x) * 4
      rgba[idx] = Math.max(0, Math.min(255, color[0] + shade))
      rgba[idx + 1] = Math.max(0, Math.min(255, color[1] + shade))
      rgba[idx + 2] = Math.max(0, Math.min(255, color[2] + shade))
      rgba[idx + 3] = color[3]
    }
  }
}

/** 生成洁净室程序化 64x64 RGBA 玩家占位皮肤，无任何外部素材依赖。 */
export function buildProceduralPlayerSkinRgba(variant: 'steve' | 'alex' = 'steve'): Uint8Array {
  const rgba = new Uint8Array(64 * 64 * 4)
  const isAlex = variant === 'alex'
  type Quad = readonly [number, number, number, number]
  const skin: Quad = isAlex ? [226, 178, 146, 255] : [198, 150, 118, 255]
  const hair: Quad = isAlex ? [180, 96, 48, 255] : [68, 46, 30, 255]
  const shirt: Quad = isAlex ? [98, 166, 86, 255] : [54, 158, 174, 255]
  const pants: Quad = isAlex ? [84, 72, 62, 255] : [58, 70, 148, 255]
  const parts: readonly (readonly [Quad, Quad])[] = [
    [[0, 0, 32, 16], skin],
    [[8, 0, 8, 8], hair],
    [[8, 8, 8, 2], hair],
    [[16, 16, 24, 16], shirt],
    [[40, 16, 16, 16], shirt],
    [[40, 24, 16, 8], skin],
    [[32, 48, 16, 16], shirt],
    [[32, 56, 16, 8], skin],
    [[0, 16, 16, 16], pants],
    [[16, 48, 16, 16], pants]
  ]
  for (const [rect, col] of parts) fillSkinRect(rgba, rect, col)
  return rgba
}

const countNodes = (doc: SceneDocument | null, k1: string, k2: string): number =>
  doc ? Object.values(doc.nodes).filter((n) => n.kind === k1 || n.kind === k2).length : 0

export const countSceneBones = (doc: SceneDocument | null): number =>
  countNodes(doc, 'group', 'armature_bone')

export const countSceneCubes = (doc: SceneDocument | null): number =>
  countNodes(doc, 'cube', 'mesh')

function ensureVanillaSkinResource(doc: SceneDocument, variant: 'steve' | 'alex'): SceneDocument {
  if (doc.textures.some((t) => t.id === 'vanilla_player_skin')) return doc
  const entry: TextureResource = {
    id: 'vanilla_player_skin',
    name: `${variant}.png`,
    path: 'vanilla_player_skin',
    relativePath: 'vanilla_player_skin',
    width: 64,
    height: 64,
    uvWidth: 64,
    uvHeight: 64,
    wrapMode: 'clamp',
    renderSides: 'front',
    frameCount: 1,
    frameTime: 1
  }
  return { ...doc, textures: [entry, ...doc.textures] }
}

export function decodePreviewModelByKind(
  kind: 'model' | 'bbmodel',
  text: string
): SceneDocument | null {
  const decoded = kind === 'bbmodel' ? decodeBbmodel(text) : decodeBedrockGeo(text)
  return hasRenderableSceneNodes(decoded.document) ? decoded.document : null
}

export function resolveBuiltinPlayerGeoDoc(
  res: VanillaPlayerAssetsResult | undefined,
  variant: 'steve' | 'alex'
): { readonly doc: SceneDocument; readonly usedVanillaGeo: boolean } {
  const geoId = variant === 'alex' ? 'geometry.humanoid.customSlim' : 'geometry.humanoid.custom'
  if (res?.available && res.geometryText) {
    const candidate = decodeBedrockGeo(res.geometryText, { geometryIdentifier: geoId }).document
    if (countSceneBones(candidate) >= 6 && countSceneCubes(candidate) > 0) {
      return { doc: ensureVanillaSkinResource(candidate, variant), usedVanillaGeo: true }
    }
  }
  return {
    doc: ensureVanillaSkinResource(buildProceduralPlayerRigDocument(variant), variant),
    usedVanillaGeo: false
  }
}

export function findProjectFilePathByRel(
  files: readonly { readonly filePath: string; readonly relativePath: string }[],
  rel: string
): string | undefined {
  const norm = normalizePrefRelativePath(rel)
  return files.find((f) => normalizePrefRelativePath(f.relativePath) === norm)?.filePath
}

export function createProceduralPlayerSkinTexture(
  cache: GpuTextureCache,
  projectId: string | null,
  variant: 'steve' | 'alex'
) {
  const rgba = buildProceduralPlayerSkinRgba(variant)
  const tex = cache.setFromRgba({
    key: `procedural_player_skin:${variant}`,
    projectId: projectId ?? 'default',
    rgba,
    width: 64,
    height: 64,
    wrapMode: 'clamp'
  })
  return { tex, pixelData: { width: 64, height: 64, rgba } as const }
}

export function mergeUniqueAnimationClips(
  groups: readonly (readonly AnimationClip[])[]
): readonly AnimationClip[] {
  const out: AnimationClip[] = []
  const seen = new Set<string>()
  for (const clip of groups.flat()) {
    if (seen.has(clip.name)) continue
    seen.add(clip.name)
    out.push(clip)
  }
  return out
}
