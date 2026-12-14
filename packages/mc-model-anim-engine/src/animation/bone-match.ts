/** 动画轨道骨骼匹配度、跨平台导出兼容性诊断与控制器短名自动映射纯算法。 */
import type {
  AnimationClip,
  AnimationController,
  BoneTrack,
  ControllerState,
  MolangVec3,
  SceneDiagnostic,
  SceneDocument,
  Vec3
} from '../ir'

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

/** 诊断激活剪辑轨道骨骼名与场景骨架节点的精确、大小写及缺失拼写建议情况。 */
export function diagnoseClipBoneMatch(
  doc: SceneDocument | null,
  clip: AnimationClip | null
): BoneMatchDiagnosticResult {
  const rig = collectRigBoneIndex(doc)
  const trackBones = collectUniqueTrackBones(clip)
  let exactCount = 0
  let caseMismatchCount = 0
  let missingCount = 0
  const missedTracks: MissedBoneTrackDiagnostic[] = []
  for (const trackBone of trackBones) {
    if (rig.exact.has(trackBone)) {
      exactCount += 1
      continue
    }
    const matchedLower = rig.lower.get(trackBone.toLowerCase())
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

const SPLIT_TORSO_BONES = new Set(['pelvis', 'waist', 'chest', 'spine'])
const VIRTUAL_BEND_LIMBS = new Set([
  'rightforearm',
  'leftforearm',
  'rightshin',
  'leftshin',
  'forearm_r',
  'forearm_l',
  'shin_r',
  'shin_l'
])
const ARM_BONES = new Set(['rightarm', 'leftarm', 'right_arm', 'left_arm'])

function readNumericVec(vec: MolangVec3 | undefined): Vec3 | null {
  if (!vec) return null
  const [x, y, z] = vec
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? [x, y, z] : null
}

function hasEulerJumpOver180(track: BoneTrack): boolean {
  if (track.channel !== 'rotation' || track.keyframes.length < 2) return false
  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time)
  let prev: Vec3 | null = null
  for (const kf of sorted) {
    const dp = kf.dataPoints[0]
    const pre = readNumericVec(dp?.pre)
    if (!pre) continue
    if (
      prev &&
      (Math.abs(pre[0] - prev[0]) > 180.001 ||
        Math.abs(pre[1] - prev[1]) > 180.001 ||
        Math.abs(pre[2] - prev[2]) > 180.001)
    ) {
      return true
    }
    prev = readNumericVec(dp?.post) ?? pre
  }
  return false
}

function hasNonZeroTrackData(track: BoneTrack): boolean {
  return track.keyframes.some((kf) => {
    const v = readNumericVec(kf.dataPoints[0]?.pre ?? kf.dataPoints[0]?.post)
    return v ? Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])) > 1e-4 : true
  })
}

function hasLossyBendAxis(track: BoneTrack): boolean {
  if (track.channel !== 'rotation') return track.keyframes.length > 0
  return track.keyframes.some((kf) => {
    const v = readNumericVec(kf.dataPoints[0]?.pre ?? kf.dataPoints[0]?.post)
    return v ? Math.abs(v[1]) > 1 || Math.abs(v[2]) > 1 : false
  })
}

function pushUniqueDiag(
  out: SceneDiagnostic[],
  warned: Set<string>,
  entry: readonly [string, SceneDiagnostic]
): void {
  const [key, diag] = entry
  if (warned.has(key)) return
  warned.add(key)
  out.push(diag)
}

function collectBedrock6Diagnostics(clip: AnimationClip, out: SceneDiagnostic[]): void {
  const warned = new Set<string>()
  for (const tr of clip.tracks) {
    const lower = tr.boneName.toLowerCase()
    if (SPLIT_TORSO_BONES.has(lower)) {
      pushUniqueDiag(out, warned, [
        `split:${lower}`,
        {
          severity: 'warning',
          code: 'bedrock_6_split_torso_unsupported',
          message: `原版 6 骨 Bedrock 不直接支持分段躯干骨骼 ${tr.boneName}，需先进行平级烘焙。`,
          path: tr.boneName
        }
      ])
    }
    if (VIRTUAL_BEND_LIMBS.has(lower) && hasNonZeroTrackData(tr)) {
      pushUniqueDiag(out, warned, [
        `bend:${lower}`,
        {
          severity: 'warning',
          code: 'bedrock_6_bend_flattened',
          message: `原版 6 骨 Bedrock 不支持虚拟弯折骨骼 ${tr.boneName}，导出时将被扁平化。`,
          path: tr.boneName
        }
      ])
    }
  }
}

function collectPalDiagnostics(clip: AnimationClip, out: SceneDiagnostic[]): void {
  const warned = new Set<string>()
  for (const tr of clip.tracks) {
    const lower = tr.boneName.toLowerCase()
    if (SPLIT_TORSO_BONES.has(lower)) {
      pushUniqueDiag(out, warned, [
        `split:${lower}`,
        {
          severity: 'warning',
          code: 'pal_unbaked_split_torso',
          message: `PAL 导出需先将分段躯干骨骼 ${tr.boneName} 烘焙至平级 body 轨道。`,
          path: tr.boneName
        }
      ])
    }
    if (VIRTUAL_BEND_LIMBS.has(lower) && hasLossyBendAxis(tr)) {
      pushUniqueDiag(out, warned, [
        `bend:${lower}`,
        {
          severity: 'warning',
          code: 'pal_bend_lossy_axes',
          message: `PAL bend 仅保留 X 轴角度，${tr.boneName} 的其余轴向或位移/缩放将被忽略。`,
          path: tr.boneName
        }
      ])
    }
    if (ARM_BONES.has(lower) && tr.channel === 'position' && hasNonZeroTrackData(tr)) {
      pushUniqueDiag(out, warned, [
        'arm_pos',
        {
          severity: 'warning',
          code: 'pal_first_person_arm_offset_risk',
          message: '手臂轨道含非零位移，未启用第一人称手臂隔离时可能造成 PAL 视角偏移。',
          path: tr.boneName
        }
      ])
    }
  }
}

function collectGeckoLibDiagnostics(
  clip: AnimationClip,
  doc: SceneDocument | undefined,
  out: SceneDiagnostic[]
): void {
  if (!doc) return
  const match = diagnoseClipBoneMatch(doc, clip)
  const legacyBodyLower = doc.virtualTorsoMeta?.legacyBodyName.toLowerCase()
  for (const missed of match.missedTracks) {
    if (missed.kind !== 'missing') continue
    if (legacyBodyLower && missed.trackBone.toLowerCase() === legacyBodyLower) {
      out.push({
        severity: 'info',
        code: 'geckolib4_legacy_flat_clip_on_split_rig',
        message: `动作片段使用旧版躯干名 ${missed.trackBone}，已在分段躯干骨架上按兼容模式补偿。`,
        path: missed.trackBone
      })
      continue
    }
    out.push({
      severity: 'warning',
      code: 'geckolib4_missing_rig_bone',
      message: `轨道骨骼 ${missed.trackBone} 在目标 GeckoLib 4 骨架中不存在。`,
      path: missed.trackBone
    })
  }
}

/** 诊断动画片段向原版 6 骨 Bedrock、Java PAL 或 GeckoLib 4 导出时的兼容性风险与欧拉角跳变。 */
export function diagnoseClipExportCompatibility(
  clip: AnimationClip,
  target: 'bedrock_6' | 'pal' | 'geckolib4',
  doc?: SceneDocument
): readonly SceneDiagnostic[] {
  const diagnostics: SceneDiagnostic[] = []
  const jumpWarned = new Set<string>()
  for (const tr of clip.tracks) {
    if (!jumpWarned.has(tr.boneName) && hasEulerJumpOver180(tr)) {
      jumpWarned.add(tr.boneName)
      diagnostics.push({
        severity: 'warning',
        code: 'anim_euler_jump_over_180',
        message: `骨骼 ${tr.boneName} 存在大于 180° 的欧拉角跳变，建议先执行欧拉连续解缠滤波。`,
        path: tr.boneName
      })
    }
  }
  if (target === 'bedrock_6') collectBedrock6Diagnostics(clip, diagnostics)
  else if (target === 'pal') collectPalDiagnostics(clip, diagnostics)
  else collectGeckoLibDiagnostics(clip, doc, diagnostics)
  return diagnostics
}
