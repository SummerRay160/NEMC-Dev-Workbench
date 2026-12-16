/** 骨骼绑定侧车来源键解析、弯曲切换选区映射、音频轨道规范化与默认导出路径纯辅助。 */
import type {
  AnimationClip,
  ClipAudioBinding,
  DeformationMode,
  RigSidecarDocument,
  SceneDocument,
  SingleSegmentBendConfig,
  StanceBasePoseConfig,
  StancePoseBoneOffset,
  TorsoSplitMode,
  Vec3
} from '@workbench/mc-model-anim-engine'
import { sha256Hex } from '@workbench/shared'
import type { RigSidecarSourceKey } from '../../../../../../../../shared/dto/studio-editor'

export type PreviewRigSourceLike =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'project'
      readonly relativePath: string
      readonly assetKind: 'model' | 'bbmodel' | 'entity' | 'attachable'
    }
  | { readonly kind: 'builtin'; readonly variant: 'steve' | 'alex' }
  | { readonly kind: 'external' }

export const DEFAULT_BEND_CONFIG: SingleSegmentBendConfig = {
  enabled: false,
  deformationMode: 'flexible_dqs',
  splitRatio: 0.5,
  seamOverlap: 0.25,
  adaptiveSeamOverlap: true,
  dqsRingCount: 7,
  coreInflateDelta: -0.012,
  outerInflateDelta: -0.015,
  includeJointHelpers: false,
  splitTorso: false,
  torsoSplitMode: 'three_seg',
  torsoSplitRatio: 0.5
}

export const DEFAULT_STANCE_BASE_POSE: StanceBasePoseConfig = {
  enabled: false,
  squatDepth: 0,
  armBend: 0,
  boneOffsets: {}
}

function normalizePosixRel(raw: string): string {
  return raw
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')
}

export function resolveRigSidecarSourceKey(opts: {
  readonly canEditModel: boolean
  readonly activeRelativePath: string | null
  readonly resolvedModelRelativePath: string | null
  readonly rigSource: PreviewRigSourceLike
  readonly externalModelText: string | null
}): RigSidecarSourceKey | null {
  if (opts.canEditModel && opts.activeRelativePath) {
    const rel = normalizePosixRel(opts.activeRelativePath)
    return rel ? { kind: 'project', relativePath: rel } : null
  }
  const src = opts.rigSource
  if (src.kind === 'project') {
    const rawRel =
      src.assetKind === 'entity' || src.assetKind === 'attachable'
        ? (opts.resolvedModelRelativePath ?? src.relativePath)
        : src.relativePath
    const rel = normalizePosixRel(rawRel)
    return rel ? { kind: 'project', relativePath: rel } : null
  }
  if (src.kind === 'builtin') return { kind: 'builtin', variant: src.variant }
  if (src.kind === 'external' && opts.externalModelText) {
    return { kind: 'external', contentHash: sha256Hex(opts.externalModelText) }
  }
  return null
}

function formatRigModelKey(key: RigSidecarSourceKey): string {
  if (key.kind === 'project') return `project:${key.relativePath}`
  if (key.kind === 'builtin') return `builtin:${key.variant}`
  return `external:${key.contentHash}`
}

export function serializeRigSourceKey(key: RigSidecarSourceKey | null): string {
  return key ? formatRigModelKey(key) : ''
}

const VIRTUAL_TORSO_NODE_IDS = new Set(['bone:pelvis', 'bone:waist', 'bone:chest'])

function resolveLegacyBodyNodeId(
  prevDoc: SceneDocument | null,
  nextDoc: SceneDocument
): string | null {
  const legacyName = prevDoc?.virtualTorsoMeta?.legacyBodyName
  if (legacyName) {
    const lower = legacyName.toLowerCase()
    const match = Object.values(nextDoc.nodes).find(
      (n) => n.kind === 'group' && n.name.toLowerCase() === lower
    )
    if (match) return match.id
  }
  return nextDoc.nodes['bone:body'] ? 'bone:body' : null
}

function isLegacyBodyNodeSplit(
  prevDoc: SceneDocument | null,
  nextDoc: SceneDocument,
  id: string
): boolean {
  const prevNode = prevDoc?.nodes[id]
  if (prevNode?.kind !== 'group' || !nextDoc.nodes['bone:chest']) return false
  return nextDoc.virtualTorsoMeta?.legacyBodyName.toLowerCase() === prevNode.name.toLowerCase()
}

function walkParentFallback(
  prevDoc: SceneDocument | null,
  nextDoc: SceneDocument,
  startId: string
): string | null {
  let cur = prevDoc?.nodes[startId]?.parentId ?? null
  while (cur) {
    if (nextDoc.nodes[cur]) return cur
    if (VIRTUAL_TORSO_NODE_IDS.has(cur)) return resolveLegacyBodyNodeId(prevDoc, nextDoc)
    cur = prevDoc?.nodes[cur]?.parentId ?? null
  }
  return null
}

function resolveFallbackNodeId(
  prevDoc: SceneDocument | null,
  nextDoc: SceneDocument,
  id: string
): string | null {
  if (nextDoc.nodes[id]) return id
  if (id.endsWith('__bend_lower')) {
    const origId = id.slice(0, -'__bend_lower'.length)
    if (nextDoc.nodes[origId]) return origId
  }
  if (VIRTUAL_TORSO_NODE_IDS.has(id)) return resolveLegacyBodyNodeId(prevDoc, nextDoc)
  if (isLegacyBodyNodeSplit(prevDoc, nextDoc, id)) return 'bone:chest'
  return walkParentFallback(prevDoc, nextDoc, id)
}

export function remapSelectedNodeIdsOnDocChange(
  prevDoc: SceneDocument | null,
  nextDoc: SceneDocument | null,
  selectedIds: readonly string[]
): readonly string[] {
  if (!nextDoc) return []
  if (selectedIds.length === 0) return selectedIds
  const out: string[] = []
  const seen = new Set<string>()
  for (const id of selectedIds) {
    const resolved = resolveFallbackNodeId(prevDoc, nextDoc, id)
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved)
      out.push(resolved)
    }
  }
  return out
}

export function resolveDefaultBendGeoTargetPath(
  sourceKey: RigSidecarSourceKey | null,
  doc: SceneDocument
): string {
  if (sourceKey?.kind === 'project') {
    const rel = sourceKey.relativePath
    if (rel.toLowerCase().endsWith('.geo.json'))
      return `${rel.slice(0, -'.geo.json'.length)}.bend.geo.json`
    if (rel.toLowerCase().endsWith('.bbmodel'))
      return `${rel.slice(0, -'.bbmodel'.length)}.bend.geo.json`
  }
  const slug = (doc.name || 'model')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return `models/entity/${slug || 'model'}.bend.geo.json`
}

const FORBIDDEN_STANCE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback

const clampNum = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

function sanitizeVec3(raw: unknown): Vec3 | undefined {
  if (!Array.isArray(raw) || raw.length !== 3) return undefined
  const [x, y, z] = raw
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return undefined
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return undefined
  return [x, y, z]
}

/** 解析生效的形变模式：未显式配置时，旧版已启用弯折回退为刚性近似，其余默认柔性 DQS。 */
export function resolveEffectiveDeformationMode(cfg?: SingleSegmentBendConfig): DeformationMode {
  if (cfg?.deformationMode === 'flexible_dqs' || cfg?.deformationMode === 'rigid_approx') {
    return cfg.deformationMode
  }
  return cfg?.enabled ? 'rigid_approx' : 'flexible_dqs'
}

/** 解析生效的躯干拆分模式：未显式配置且已启用躯干拆分时兼容保持两段，其余默认三段。 */
export function resolveEffectiveTorsoSplitMode(cfg?: SingleSegmentBendConfig): TorsoSplitMode {
  if (cfg?.torsoSplitMode === 'two_seg_legacy' || cfg?.torsoSplitMode === 'three_seg') {
    return cfg.torsoSplitMode
  }
  return cfg?.enabled && cfg?.splitTorso ? 'two_seg_legacy' : 'three_seg'
}

/** 规范化 DQS 截面环数（仅允许 6、7、8，默认 7）。 */
export function sanitizeDqsRingCount(raw?: number): 6 | 7 | 8 {
  return raw === 6 || raw === 7 || raw === 8 ? raw : 7
}

export function sanitizeBendConfig(cfg?: SingleSegmentBendConfig): SingleSegmentBendConfig {
  const enabled = Boolean(cfg?.enabled)
  const adaptive =
    cfg?.adaptiveSeamOverlap !== undefined ? Boolean(cfg.adaptiveSeamOverlap) : !enabled
  return {
    enabled,
    deformationMode: resolveEffectiveDeformationMode(cfg),
    splitRatio: clampNum(finiteOr(cfg?.splitRatio, 0.5), 0.35, 0.65),
    seamOverlap: clampNum(finiteOr(cfg?.seamOverlap, 0.25), 0, 3.0),
    adaptiveSeamOverlap: adaptive,
    dqsRingCount: sanitizeDqsRingCount(cfg?.dqsRingCount),
    coreInflateDelta: finiteOr(cfg?.coreInflateDelta, -0.012),
    outerInflateDelta: finiteOr(cfg?.outerInflateDelta, -0.015),
    includeJointHelpers: Boolean(cfg?.includeJointHelpers),
    splitTorso: Boolean(cfg?.splitTorso),
    torsoSplitMode: resolveEffectiveTorsoSplitMode(cfg),
    torsoSplitRatio: clampNum(finiteOr(cfg?.torsoSplitRatio, 0.5), 0.3, 0.7)
  }
}

function sanitizeStanceOffsets(rawOffsets: unknown): Record<string, StancePoseBoneOffset> {
  const boneOffsets: Record<string, StancePoseBoneOffset> = {}
  if (!rawOffsets || typeof rawOffsets !== 'object') return boneOffsets
  for (const [k, v] of Object.entries(rawOffsets as Record<string, StancePoseBoneOffset>)) {
    if (!k || FORBIDDEN_STANCE_KEYS.has(k) || !v || typeof v !== 'object') continue
    const position = sanitizeVec3(v.position)
    const rotation = sanitizeVec3(v.rotation)
    if (!position && !rotation) continue
    Object.defineProperty(boneOffsets, k, {
      value: { ...(position ? { position } : {}), ...(rotation ? { rotation } : {}) },
      enumerable: true,
      configurable: true,
      writable: true
    })
  }
  return boneOffsets
}

export function sanitizeStanceBasePose(raw?: StanceBasePoseConfig): StanceBasePoseConfig {
  if (!raw) return { ...DEFAULT_STANCE_BASE_POSE, boneOffsets: {} }
  return {
    enabled: Boolean(raw.enabled),
    squatDepth: clampNum(finiteOr(raw.squatDepth, 0), 0, 1),
    armBend: clampNum(finiteOr(raw.armBend, 0), 0, 1),
    boneOffsets: sanitizeStanceOffsets(raw.boneOffsets)
  }
}

function hasModifiedStancePose(stance?: StanceBasePoseConfig): boolean {
  if (!stance) return false
  return (
    stance.enabled ||
    stance.squatDepth > 0 ||
    (stance.armBend ?? 0) > 0 ||
    Object.keys(stance.boneOffsets).length > 0
  )
}

export function resolveAudioClipStorageKey(
  clipKey: string,
  clips?: readonly AnimationClip[]
): string {
  if (!clips?.length || !clipKey) return clipKey
  const matched = clips.find((c) => c.name === clipKey || c.id === clipKey)
  return matched ? matched.name || matched.id : clipKey
}

export function sanitizeAudioTrackMap(
  raw?: Readonly<Record<string, ClipAudioBinding>>,
  clips?: readonly AnimationClip[]
): Record<string, ClipAudioBinding> {
  const out: Record<string, ClipAudioBinding> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [rawKey, v] of Object.entries(raw)) {
    const key = resolveAudioClipStorageKey(rawKey, clips)
    if (!key || FORBIDDEN_STANCE_KEYS.has(key) || !v || typeof v !== 'object') continue
    const fp = typeof v.filePath === 'string' ? v.filePath.trim() : ''
    if (!fp) continue
    const binding: ClipAudioBinding = {
      filePath: fp,
      offsetSec: clampNum(finiteOr(v.offsetSec, 0), -3600, 3600),
      volume: clampNum(finiteOr(v.volume, 1), 0, 2),
      muted: Boolean(v.muted)
    }
    Object.defineProperty(out, key, {
      value: binding,
      enumerable: true,
      configurable: true,
      writable: true
    })
  }
  return out
}

export function lookupClipAudioBinding(
  map: Readonly<Record<string, ClipAudioBinding>>,
  clip: AnimationClip | null
): ClipAudioBinding | null {
  if (!clip) return null
  const primary = clip.name || clip.id
  if (primary && Object.hasOwn(map, primary)) return map[primary] ?? null
  if (clip.id && Object.hasOwn(map, clip.id)) return map[clip.id] ?? null
  return null
}

export function buildSidecarPayload(opts: {
  readonly sourceKey: RigSidecarSourceKey
  readonly rigMeta: RigSidecarDocument['rigMeta']
  readonly bendConfig: SingleSegmentBendConfig
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly combatFramesByClip: RigSidecarDocument['combatFramesByClip']
  readonly audioTrackByClip?: RigSidecarDocument['audioTrackByClip']
}): RigSidecarDocument {
  const audio = opts.audioTrackByClip ? sanitizeAudioTrackMap(opts.audioTrackByClip) : undefined
  return {
    version: 1,
    sourceKind: opts.sourceKey.kind,
    modelKey: formatRigModelKey(opts.sourceKey),
    rigMeta: opts.rigMeta,
    bendConfig: opts.bendConfig,
    ...(hasModifiedStancePose(opts.stanceBasePose) ? { stanceBasePose: opts.stanceBasePose } : {}),
    ...(opts.combatFramesByClip && Object.keys(opts.combatFramesByClip).length > 0
      ? { combatFramesByClip: opts.combatFramesByClip }
      : {}),
    ...(audio && Object.keys(audio).length > 0 ? { audioTrackByClip: audio } : {})
  }
}
