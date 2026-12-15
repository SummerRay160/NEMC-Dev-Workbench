/** 动画向原版 6 骨 Bedrock、Java PAL 与 GeckoLib 4 导出时的兼容性诊断。 */
import type {
  AnimationClip,
  BoneTrack,
  MolangVec3,
  SceneDiagnostic,
  SceneDocument,
  Vec3
} from '../ir'
import { diagnoseClipBoneMatch } from './bone-match'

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

function collectRealDeclaredBoneNames(doc: SceneDocument): ReadonlySet<string> {
  const virtualTorso = doc.virtualTorsoMeta
    ? new Set([
        doc.virtualTorsoMeta.pelvisName.toLowerCase(),
        doc.virtualTorsoMeta.waistName.toLowerCase(),
        doc.virtualTorsoMeta.chestName.toLowerCase()
      ])
    : null
  const out = new Set<string>()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== 'group' || !node.export) continue
    const lower = node.name.toLowerCase()
    if (virtualTorso?.has(lower)) continue
    out.add(lower)
  }
  return out
}

function collectBedrockDiagnostics(
  clip: AnimationClip,
  doc: SceneDocument | undefined,
  out: SceneDiagnostic[]
): void {
  if (!doc) {
    collectBedrock6Diagnostics(clip, out)
    return
  }
  const realBones = collectRealDeclaredBoneNames(doc)
  const warned = new Set<string>()
  for (const tr of clip.tracks) {
    const lower = tr.boneName.toLowerCase()
    if (realBones.has(lower)) continue
    if (SPLIT_TORSO_BONES.has(lower)) {
      pushUniqueDiag(out, warned, [
        'split_torso',
        {
          severity: 'warning',
          code: 'bedrock_6_split_torso_unsupported',
          message: `模型未声明真实分段躯干骨骼 ${tr.boneName}，直接导出原版 6 骨 Bedrock 需先进行平级烘焙。`,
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
          message: `模型未声明真实弯折骨骼 ${tr.boneName}，该轨道属于编辑器虚拟弯折骨，导出至原版 6 骨时将被扁平化。`,
          path: tr.boneName
        }
      ])
    }
  }
}

function collectBedrock6Diagnostics(clip: AnimationClip, out: SceneDiagnostic[]): void {
  const warned = new Set<string>()
  for (const tr of clip.tracks) {
    const lower = tr.boneName.toLowerCase()
    if (SPLIT_TORSO_BONES.has(lower)) {
      pushUniqueDiag(out, warned, [
        'split_torso',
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
        'split_torso',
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
  if (legacyBodyLower) {
    const warnedLegacy = new Set<string>()
    for (const tr of clip.tracks) {
      if (tr.boneName.toLowerCase() !== legacyBodyLower || warnedLegacy.has(tr.boneName)) continue
      warnedLegacy.add(tr.boneName)
      out.push({
        severity: 'info',
        code: 'geckolib4_legacy_flat_clip_on_split_rig',
        message: `动作片段使用旧版躯干名 ${tr.boneName}，已在分段躯干骨架上按兼容模式补偿。`,
        path: tr.boneName
      })
    }
  }
  for (const missed of match.missedTracks) {
    if (missed.kind !== 'missing') continue
    out.push({
      severity: 'warning',
      code: 'geckolib4_missing_rig_bone',
      message: `轨道骨骼 ${missed.trackBone} 在目标 GeckoLib 4 骨架中不存在。`,
      path: missed.trackBone
    })
  }
}

/** 诊断动画片段向 Bedrock（按真实骨架或原版 6 骨）、Java PAL 或 GeckoLib 4 导出时的兼容性风险与欧拉角跳变。 */
export function diagnoseClipExportCompatibility(
  clip: AnimationClip,
  target: 'bedrock' | 'bedrock_6' | 'pal' | 'geckolib4',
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
  if (target === 'bedrock') collectBedrockDiagnostics(clip, doc, diagnostics)
  else if (target === 'bedrock_6') collectBedrock6Diagnostics(clip, diagnostics)
  else if (target === 'pal') collectPalDiagnostics(clip, diagnostics)
  else collectGeckoLibDiagnostics(clip, doc, diagnostics)
  return diagnostics
}
