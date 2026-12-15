/** 姿态库快照捕获、姿态应用与左右对称镜像变换。 */
import type {
  AnimationClip,
  BoneChannel,
  BoneTrack,
  Keyframe,
  MolangScalar,
  MolangVec3,
  Vec3
} from '../ir'
import type { PoseBoneTransform, PoseLibraryEntry } from '../ir/rig'
import { invertMolang } from '../molang'
import { evaluateClipPose, type PoseEvaluateOptions } from './blend/evaluator'

export type { PoseBoneTransform, PoseLibraryEntry } from '../ir/rig'

const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export interface MirrorBoneRule {
  readonly leftPattern: string
  readonly rightPattern: string
  readonly mirrorAxes?: readonly ('x' | 'y' | 'z')[]
}

export const DEFAULT_MIRROR_RULES: readonly MirrorBoneRule[] = [
  { leftPattern: '_l', rightPattern: '_r' },
  { leftPattern: '.l', rightPattern: '.r' },
  { leftPattern: 'left', rightPattern: 'right' }
]

let keyframeSeq = 0

export function nextKeyframeId(prefix = 'kf'): string {
  keyframeSeq += 1
  return `${prefix}_${keyframeSeq}`
}

export function upsertTrackKeyframe(
  clip: AnimationClip,
  entry: { readonly boneName: string; readonly channel: BoneChannel; readonly keyframe: Keyframe }
): AnimationClip {
  const lower = entry.boneName.toLowerCase()
  const idx = clip.tracks.findIndex(
    (t) => t.boneName.toLowerCase() === lower && t.channel === entry.channel
  )
  const existing = idx >= 0 ? clip.tracks[idx] : undefined
  const baseFrames = existing ? [...existing.keyframes] : []
  const atIdx = baseFrames.findIndex((k) => Math.abs(k.time - entry.keyframe.time) <= 1e-5)
  if (atIdx >= 0) baseFrames[atIdx] = entry.keyframe
  else baseFrames.push(entry.keyframe)
  baseFrames.sort((a, b) => a.time - b.time)
  const nextTrack: BoneTrack = existing
    ? { ...existing, keyframes: baseFrames }
    : { boneName: entry.boneName, channel: entry.channel, keyframes: baseFrames }
  const nextTracks = [...clip.tracks]
  if (idx >= 0) nextTracks[idx] = nextTrack
  else nextTracks.push(nextTrack)
  return { ...clip, tracks: nextTracks }
}

function matchCaseTemplate(sample: string, replacement: string): string {
  if (sample === sample.toUpperCase() && sample !== sample.toLowerCase()) {
    return replacement.toUpperCase()
  }
  const first = sample.charAt(0)
  if (first === first.toUpperCase() && first !== first.toLowerCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1).toLowerCase()
  }
  return replacement.toLowerCase()
}

function findSepTokenPos(lowerName: string, lowerFrom: string): number {
  let idx = lowerName.indexOf(lowerFrom)
  while (idx >= 0) {
    const after = lowerName.charAt(idx + lowerFrom.length)
    if (after === '' || after === '_' || after === '.') return idx
    idx = lowerName.indexOf(lowerFrom, idx + 1)
  }
  return -1
}

function trySwapPattern(name: string, fromPat: string, toPat: string): string | null {
  const lowerName = name.toLowerCase()
  const lowerFrom = fromPat.toLowerCase()
  const isSepToken = lowerFrom.startsWith('_') || lowerFrom.startsWith('.')
  const pos = isSepToken ? findSepTokenPos(lowerName, lowerFrom) : lowerName.indexOf(lowerFrom)
  if (pos < 0) return null
  const matched = name.slice(pos, pos + lowerFrom.length)
  return name.slice(0, pos) + matchCaseTemplate(matched, toPat) + name.slice(pos + lowerFrom.length)
}

function resolveMirroredBone(
  boneName: string,
  rules: readonly MirrorBoneRule[]
): { readonly name: string; readonly rule: MirrorBoneRule | null } {
  for (const rule of rules) {
    const lr = trySwapPattern(boneName, rule.leftPattern, rule.rightPattern)
    if (lr !== null) return { name: lr, rule }
    const rl = trySwapPattern(boneName, rule.rightPattern, rule.leftPattern)
    if (rl !== null) return { name: rl, rule }
  }
  return { name: boneName, rule: null }
}

function resolveMirrorAxisMask(
  channel: BoneChannel,
  customAxes?: readonly ('x' | 'y' | 'z')[]
): readonly [boolean, boolean, boolean] {
  if (customAxes) {
    return [customAxes.includes('x'), customAxes.includes('y'), customAxes.includes('z')]
  }
  if (channel === 'position') return [true, false, false]
  if (channel === 'rotation') return [false, true, true]
  return [false, false, false]
}

function mirrorScalar(val: MolangScalar, negate: boolean): MolangScalar {
  if (!negate) return val
  return invertMolang(val)
}

function mirrorMolangVec3(vec: MolangVec3, mask: readonly [boolean, boolean, boolean]): MolangVec3 {
  return [
    mirrorScalar(vec[0], mask[0]),
    mirrorScalar(vec[1], mask[1]),
    mirrorScalar(vec[2], mask[2])
  ]
}

function mirrorVec3Num(vec: Vec3, mask: readonly [boolean, boolean, boolean]): Vec3 {
  return [
    mask[0] ? (vec[0] === 0 ? 0 : -vec[0]) : vec[0],
    mask[1] ? (vec[1] === 0 ? 0 : -vec[1]) : vec[1],
    mask[2] ? (vec[2] === 0 ? 0 : -vec[2]) : vec[2]
  ]
}

function poseToTransform(pose: {
  readonly position?: Vec3
  readonly rotationDeg?: Vec3
  readonly scale?: Vec3
}): PoseBoneTransform {
  return {
    ...(pose.position ? { position: pose.position } : {}),
    ...(pose.rotationDeg ? { rotation: pose.rotationDeg } : {}),
    ...(pose.scale ? { scale: pose.scale } : {})
  }
}

/** 从动画剪辑指定时刻抓取骨骼姿态快照生成 PoseLibraryEntry。 */
export function captureClipPoseSnapshot(
  clip: AnimationClip,
  timeSec: number,
  opts?: PoseEvaluateOptions & {
    readonly id?: string
    readonly name?: string
    readonly boneNames?: readonly string[]
  }
): PoseLibraryEntry {
  const poses = evaluateClipPose(clip, timeSec, opts)
  const filterSet = opts?.boneNames ? new Set(opts.boneNames.map((n) => n.toLowerCase())) : null
  const bones: Record<string, PoseBoneTransform> = {}
  for (const [boneName, pose] of poses.entries()) {
    if (FORBIDDEN_RECORD_KEYS.has(boneName)) continue
    if (filterSet && !filterSet.has(boneName.toLowerCase())) continue
    Object.defineProperty(bones, boneName, {
      value: poseToTransform(pose),
      enumerable: true,
      configurable: true,
      writable: true
    })
  }
  return {
    id: opts?.id ?? `pose_${Math.round(timeSec * 1000)}`,
    name: opts?.name ?? `${clip.name}@${timeSec.toFixed(2)}s`,
    bones
  }
}

function blendVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    Number((a[0] + (b[0] - a[0]) * t).toFixed(6)),
    Number((a[1] + (b[1] - a[1]) * t).toFixed(6)),
    Number((a[2] + (b[2] - a[2]) * t).toFixed(6))
  ]
}

function applyPoseChannel(
  clip: AnimationClip,
  spec: {
    readonly boneName: string
    readonly channel: BoneChannel
    readonly value: Vec3
    readonly baseValue: Vec3
    readonly timeSec: number
    readonly blend: number
  }
): AnimationClip {
  const finalVec =
    spec.blend >= 1 - 1e-6 ? spec.value : blendVec3(spec.baseValue, spec.value, spec.blend)
  return upsertTrackKeyframe(clip, {
    boneName: spec.boneName,
    channel: spec.channel,
    keyframe: {
      id: nextKeyframeId('kf_pose'),
      time: spec.timeSec,
      interpolation: 'linear',
      uniform: false,
      dataPoints: [{ pre: finalVec }]
    }
  })
}

function buildChannelPairs(
  tf: PoseBoneTransform,
  base: { readonly position?: Vec3; readonly rotationDeg?: Vec3; readonly scale?: Vec3 } | undefined
): readonly (readonly [BoneChannel, Vec3 | undefined, Vec3])[] {
  return [
    ['position', tf.position, base?.position ?? [0, 0, 0]],
    ['rotation', tf.rotation, base?.rotationDeg ?? [0, 0, 0]],
    ['scale', tf.scale, base?.scale ?? [1, 1, 1]]
  ]
}

function applyBoneTransformEntry(
  clip: AnimationClip,
  spec: {
    readonly rawName: string
    readonly tf: PoseBoneTransform
    readonly mirror: boolean
    readonly rules: readonly MirrorBoneRule[]
    readonly timeSec: number
    readonly blend: number
    readonly basePoses: ReadonlyMap<
      string,
      ReturnType<typeof evaluateClipPose> extends Map<string, infer V> ? V : never
    > | null
  }
): AnimationClip {
  const mirrored = spec.mirror
    ? resolveMirroredBone(spec.rawName, spec.rules)
    : { name: spec.rawName, rule: null }
  const targetName = mirrored.name
  const channels = buildChannelPairs(spec.tf, spec.basePoses?.get(targetName))
  let nextClip = clip
  for (const [channel, rawVal, baseValue] of channels) {
    if (!rawVal) continue
    const value = spec.mirror
      ? mirrorVec3Num(rawVal, resolveMirrorAxisMask(channel, mirrored.rule?.mirrorAxes))
      : rawVal
    nextClip = applyPoseChannel(nextClip, {
      boneName: targetName,
      channel,
      value,
      baseValue,
      timeSec: spec.timeSec,
      blend: spec.blend
    })
  }
  return nextClip
}

/** 将姿态库条目写入剪辑指定时刻（支持混合权重与左右骨骼镜像应用）。 */
export function applyPoseLibraryEntry(
  clip: AnimationClip,
  entry: PoseLibraryEntry,
  opts: {
    readonly timeSec: number
    readonly mirror?: boolean
    readonly mirrorRules?: readonly MirrorBoneRule[]
    readonly blend?: number
  }
): AnimationClip {
  const blend = Math.max(0, Math.min(1, opts.blend ?? 1))
  const rules = opts.mirrorRules ?? DEFAULT_MIRROR_RULES
  const basePoses = blend < 1 ? evaluateClipPose(clip, opts.timeSec) : null
  let nextClip = clip
  for (const [rawName, tf] of Object.entries(entry.bones)) {
    if (FORBIDDEN_RECORD_KEYS.has(rawName)) continue
    nextClip = applyBoneTransformEntry(nextClip, {
      rawName,
      tf,
      mirror: opts.mirror === true,
      rules,
      timeSec: opts.timeSec,
      blend,
      basePoses
    })
  }
  return nextClip
}

/** 对整条剪辑执行左右骨骼名交换与对称轴向镜像。 */
export function mirrorClipPose(
  clip: AnimationClip,
  rules: readonly MirrorBoneRule[] = DEFAULT_MIRROR_RULES
): AnimationClip {
  const tracks: BoneTrack[] = clip.tracks.map((tr) => {
    const mirrored = resolveMirroredBone(tr.boneName, rules)
    const mask = resolveMirrorAxisMask(tr.channel, mirrored.rule?.mirrorAxes)
    const keyframes: Keyframe[] = tr.keyframes.map((kf) => ({
      ...kf,
      dataPoints: kf.dataPoints.map((dp) => ({
        pre: mirrorMolangVec3(dp.pre, mask),
        ...(dp.post ? { post: mirrorMolangVec3(dp.post, mask) } : {})
      })),
      ...(kf.bezierLeftValue ? { bezierLeftValue: mirrorVec3Num(kf.bezierLeftValue, mask) } : {}),
      ...(kf.bezierRightValue ? { bezierRightValue: mirrorVec3Num(kf.bezierRightValue, mask) } : {})
    }))
    return { ...tr, boneName: mirrored.name, keyframes }
  })
  return { ...clip, tracks }
}
