/** 预览载体智能匹配排序与本地偏好持久化（LRU）。 */
import type { AnimationClip } from '@workbench/mc-model-anim-engine'
import type { PreviewRigCandidateSummary } from '../../../../../../../../shared/dto/studio-editor'
import type { Vec3Tuple } from '../../rendering/types'
import {
  buildProceduralPlayerSkinRgba,
  countSceneBones,
  countSceneCubes,
  resolveBuiltinPlayerGeoDoc
} from './preview-rig-skins'

export {
  buildProceduralPlayerSkinRgba,
  countSceneBones,
  countSceneCubes,
  resolveBuiltinPlayerGeoDoc
}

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

export function findProjectFilePathByRel(
  files: readonly { readonly filePath: string; readonly relativePath: string }[],
  rel: string
): string | undefined {
  const norm = normalizePrefRelativePath(rel)
  return files.find((f) => normalizePrefRelativePath(f.relativePath) === norm)?.filePath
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
