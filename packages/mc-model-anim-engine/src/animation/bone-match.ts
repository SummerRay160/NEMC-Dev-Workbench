/** 动画轨道骨骼匹配度诊断与控制器短名自动映射纯算法。 */
import type { AnimationClip, AnimationController, ControllerState, SceneDocument } from '../ir'

export interface MissedBoneTrackDiagnostic {
  readonly trackBone: string
  readonly kind: 'case_mismatch' | 'missing'
  readonly matchedRigBone: string | null
  readonly suggestedRigBone: string | null
}

export interface BoneMatchDiagnosticResult {
  readonly totalTrackBones: number
  readonly matchedCount: number
  readonly exactCount: number
  readonly caseMismatchCount: number
  readonly missingCount: number
  readonly rigBoneCount: number
  readonly missedTracks: readonly MissedBoneTrackDiagnostic[]
}

interface RigBoneIndex {
  readonly exact: ReadonlySet<string>
  readonly lower: ReadonlyMap<string, string>
  readonly list: readonly string[]
}

const SUGGESTION_MAX_NORM_DIST = 0.6

function collectRigBoneIndex(doc: SceneDocument | null): RigBoneIndex {
  const exact = new Set<string>()
  const lower = new Map<string, string>()
  const list: string[] = []
  if (!doc) return { exact, lower, list }
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group' && node.kind !== 'armature_bone') continue
    if (!node.name || exact.has(node.name)) continue
    exact.add(node.name)
    list.push(node.name)
    const keyLower = node.name.toLowerCase()
    if (!lower.has(keyLower)) lower.set(keyLower, node.name)
  }
  return { exact, lower, list }
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = new Uint16Array(n + 1)
  let curr = new Uint16Array(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    curr[0] = i
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
      const del = (prev[j] ?? 0) + 1
      const ins = (curr[j - 1] ?? 0) + 1
      const sub = (prev[j - 1] ?? 0) + cost
      curr[j] = Math.min(del, ins, sub)
    }
    const swap = prev
    prev = curr
    curr = swap
  }
  return prev[n] ?? m
}

function findSuggestedRigBone(trackBone: string, rigBones: readonly string[]): string | null {
  if (rigBones.length === 0) return null
  const needle = trackBone.toLowerCase()
  let bestBone: string | null = null
  let bestScore = SUGGESTION_MAX_NORM_DIST + 1e-9
  for (const candidate of rigBones) {
    const hay = candidate.toLowerCase()
    const maxLen = Math.max(needle.length, hay.length)
    if (maxLen === 0) continue
    const norm = levenshteinDistance(needle, hay) / maxLen
    if (norm < bestScore) {
      bestScore = norm
      bestBone = candidate
    }
  }
  return bestScore <= SUGGESTION_MAX_NORM_DIST ? bestBone : null
}

function collectUniqueTrackBones(clip: AnimationClip | null): readonly string[] {
  if (!clip) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const track of clip.tracks) {
    if (!track.boneName || seen.has(track.boneName)) continue
    seen.add(track.boneName)
    out.push(track.boneName)
  }
  return out
}

function matchVirtualLegacyBody(
  trackBone: string,
  legacyBodyName: string | undefined
): 'exact' | 'case_mismatch' | null {
  if (!legacyBodyName) return null
  if (trackBone === legacyBodyName) return 'exact'
  return trackBone.toLowerCase() === legacyBodyName.toLowerCase() ? 'case_mismatch' : null
}

/** 诊断激活剪辑轨道骨骼名与场景骨架节点的精确、大小写及缺失拼写建议情况。 */
export function diagnoseClipBoneMatch(
  doc: SceneDocument | null,
  clip: AnimationClip | null
): BoneMatchDiagnosticResult {
  const rig = collectRigBoneIndex(doc)
  const legacyBodyName = doc?.virtualTorsoMeta?.legacyBodyName
  const trackBones = collectUniqueTrackBones(clip)
  let exactCount = 0
  let caseMismatchCount = 0
  let missingCount = 0
  const missedTracks: MissedBoneTrackDiagnostic[] = []
  for (const trackBone of trackBones) {
    const legacyHit = matchVirtualLegacyBody(trackBone, legacyBodyName)
    if (rig.exact.has(trackBone) || legacyHit === 'exact') {
      exactCount += 1
      continue
    }
    const matchedLower =
      rig.lower.get(trackBone.toLowerCase()) ?? (legacyHit ? legacyBodyName : undefined)
    if (matchedLower !== undefined) {
      caseMismatchCount += 1
      missedTracks.push({
        trackBone,
        kind: 'case_mismatch',
        matchedRigBone: matchedLower,
        suggestedRigBone: matchedLower
      })
      continue
    }
    missingCount += 1
    missedTracks.push({
      trackBone,
      kind: 'missing',
      matchedRigBone: null,
      suggestedRigBone: findSuggestedRigBone(trackBone, rig.list)
    })
  }
  return {
    totalTrackBones: trackBones.length,
    matchedCount: exactCount + caseMismatchCount,
    exactCount,
    caseMismatchCount,
    missingCount,
    rigBoneCount: rig.list.length,
    missedTracks
  }
}

function collectStateAnimRefs(state: ControllerState, pushRef: (name: string) => void): void {
  for (const ref of state.animations) {
    if (typeof ref === 'string') pushRef(ref)
    else Object.keys(ref).forEach(pushRef)
  }
}

/** 提取控制器全部状态中引用的唯一动画短名列表。 */
export function extractControllerAnimRefs(
  controllers: readonly AnimationController[]
): readonly string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const pushRef = (name: string): void => {
    if (!name || seen.has(name)) return
    seen.add(name)
    out.push(name)
  }
  for (const ctrl of controllers) {
    for (const state of Object.values(ctrl.states)) {
      collectStateAnimRefs(state, pushRef)
    }
  }
  return out
}

function lastDotSegment(value: string): string {
  const dot = value.lastIndexOf('.')
  return dot >= 0 ? value.slice(dot + 1) : value
}

function resolveClipByRef(target: string, clips: readonly AnimationClip[]): AnimationClip | null {
  if (!target || clips.length === 0) return null
  const exact = clips.find((c) => c.name === target || c.id === target)
  if (exact) return exact
  const targetLower = target.toLowerCase()
  const lowerMatch = clips.find(
    (c) => c.name.toLowerCase() === targetLower || c.id.toLowerCase() === targetLower
  )
  if (lowerMatch) return lowerMatch
  const suffix = `.${targetLower}`
  const suffixMatch = clips.find((c) => c.name.toLowerCase().endsWith(suffix))
  if (suffixMatch) return suffixMatch
  const targetSeg = lastDotSegment(targetLower)
  if (!targetSeg) return null
  return clips.find((c) => lastDotSegment(c.name.toLowerCase()) === targetSeg) ?? null
}

/** 按实体动画映射表、精确名及后缀/末段名匹配规则自动绑定控制器短名至剪辑名称。 */
export function autoMatchControllerShortNames(opts: {
  readonly shortNames: readonly string[]
  readonly clips: readonly AnimationClip[]
  readonly entityAnimMap?: Readonly<Record<string, string>>
}): Readonly<Record<string, string>> {
  const bindings: Record<string, string> = {}
  for (const shortName of opts.shortNames) {
    if (!shortName) continue
    const mappedRef = opts.entityAnimMap?.[shortName]
    const viaEntity = mappedRef ? resolveClipByRef(mappedRef, opts.clips) : null
    const matched = viaEntity ?? resolveClipByRef(shortName, opts.clips)
    if (matched) bindings[shortName] = matched.name
  }
  return bindings
}
