/** 动画效率编辑算子：区间衰减编辑、中间帧偏置、叠加层烘焙与姿态/时间操作重导出。 */
import type {
  AnimationClip,
  BoneChannel,
  BoneTrack,
  EulerOrder,
  InterpolationMode,
  Keyframe,
  MolangScalar,
  MolangVec3,
  Vec3
} from '../ir'
import { stackAnimations } from './blend/blender'
import { nextKeyframeId, upsertTrackKeyframe } from './pose-ops'

export {
  applyPoseLibraryEntry,
  captureClipPoseSnapshot,
  DEFAULT_MIRROR_RULES,
  mirrorClipPose
} from './pose-ops'
export type { MirrorBoneRule, PoseBoneTransform, PoseLibraryEntry } from './pose-ops'

export {
  copyKeyframesSelection,
  pasteKeyframesSelection,
  scaleKeyframesTime,
  shiftKeyframesTime,
  snapTimeToFps
} from './time-ops'
export type { FpsSnapTarget, KeyframeClipboardItem } from './time-ops'

export type IntervalDecayMode = 'cosine' | 'gaussian'

export interface IntervalEditOptions {
  readonly boneNames?: readonly string[]
  readonly channel?: BoneChannel
  readonly centerTime: number
  readonly startTime: number
  readonly endTime: number
  readonly delta: Vec3
  readonly decayMode: IntervalDecayMode
  readonly sigma?: number
}

export interface TweenBiasOptions {
  readonly boneName: string
  readonly channel: BoneChannel
  readonly time: number
  readonly bias: number
  readonly interpolation?: InterpolationMode
}

function computeIntervalWeight(time: number, opts: IntervalEditOptions): number {
  if (time < opts.startTime - 1e-7 || time > opts.endTime + 1e-7) return 0
  if (Math.abs(time - opts.centerTime) <= 1e-7) return 1
  const radius =
    time < opts.centerTime ? opts.centerTime - opts.startTime : opts.endTime - opts.centerTime
  if (radius <= 1e-8) return 0
  const d = Math.min(1, Math.abs(time - opts.centerTime) / radius)
  if (opts.decayMode === 'cosine') return 0.5 * (1 + Math.cos(Math.PI * d))
  if (opts.sigma && opts.sigma > 0) {
    const ratio = (time - opts.centerTime) / opts.sigma
    return Math.exp(-0.5 * ratio * ratio)
  }
  return Math.exp(-4.5 * d * d)
}

function offsetMolangScalar(val: MolangScalar, delta: number): MolangScalar {
  if (Math.abs(delta) <= 1e-8) return val
  if (typeof val === 'number') return Number((val + delta).toFixed(6))
  const sign = delta >= 0 ? '+' : '-'
  return `(${val}) ${sign} ${Number(Math.abs(delta).toFixed(6))}`
}

function offsetMolangVec3(vec: MolangVec3, delta: Vec3, weight: number): MolangVec3 {
  return [
    offsetMolangScalar(vec[0], delta[0] * weight),
    offsetMolangScalar(vec[1], delta[1] * weight),
    offsetMolangScalar(vec[2], delta[2] * weight)
  ]
}

/** 按余弦或高斯衰减权重对时间区间内的关键帧叠加增量偏移。 */
export function applyIntervalEdit(clip: AnimationClip, opts: IntervalEditOptions): AnimationClip {
  const boneFilter = opts.boneNames ? new Set(opts.boneNames.map((n) => n.toLowerCase())) : null
  const tracks = clip.tracks.map((tr) => {
    if (opts.channel && tr.channel !== opts.channel) return tr
    if (boneFilter && !boneFilter.has(tr.boneName.toLowerCase())) return tr
    let changed = false
    const keyframes = tr.keyframes.map((kf) => {
      const weight = computeIntervalWeight(kf.time, opts)
      if (weight <= 1e-7) return kf
      changed = true
      return {
        ...kf,
        dataPoints: kf.dataPoints.map((dp) => ({
          pre: offsetMolangVec3(dp.pre, opts.delta, weight),
          ...(dp.post ? { post: offsetMolangVec3(dp.post, opts.delta, weight) } : {})
        }))
      }
    })
    return changed ? { ...tr, keyframes } : tr
  })
  return { ...clip, tracks }
}

function readNumericPoint(vec: MolangVec3 | undefined, fallback: Vec3): Vec3 {
  if (!vec) return fallback
  const toN = (v: MolangScalar, fb: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fb
  return [toN(vec[0], fallback[0]), toN(vec[1], fallback[1]), toN(vec[2], fallback[2])]
}

function findSurroundingKeyframes(
  keyframes: readonly Keyframe[],
  time: number
): { readonly prev: Keyframe; readonly next: Keyframe } | null {
  const sorted = [...keyframes].sort((a, b) => a.time - b.time)
  let prev = sorted[0]
  let next = sorted[sorted.length - 1]
  for (const kf of sorted) {
    if (kf.time <= time + 1e-6) prev = kf
    if (kf.time >= time - 1e-6) {
      next = kf
      break
    }
  }
  return prev && next ? { prev, next } : null
}

/** 按 [-1, 1] 偏置系数在前后关键帧间生成中间分解关键帧（Tween Machine）。 */
export function applyTweenBias(clip: AnimationClip, opts: TweenBiasOptions): AnimationClip {
  const lower = opts.boneName.toLowerCase()
  const track = clip.tracks.find(
    (tr) => tr.boneName.toLowerCase() === lower && tr.channel === opts.channel
  )
  if (!track || track.keyframes.length === 0) return clip
  const pair = findSurroundingKeyframes(track.keyframes, opts.time)
  if (!pair) return clip
  const fb: Vec3 = opts.channel === 'scale' ? [1, 1, 1] : [0, 0, 0]
  const p0 = readNumericPoint(pair.prev.dataPoints[0]?.post ?? pair.prev.dataPoints[0]?.pre, fb)
  const p1 = readNumericPoint(pair.next.dataPoints[0]?.pre, fb)
  const alpha = (Math.max(-1, Math.min(1, opts.bias)) + 1) * 0.5
  const vec: Vec3 = [
    Number((p0[0] + (p1[0] - p0[0]) * alpha).toFixed(6)),
    Number((p0[1] + (p1[1] - p0[1]) * alpha).toFixed(6)),
    Number((p0[2] + (p1[2] - p0[2]) * alpha).toFixed(6))
  ]
  return upsertTrackKeyframe(clip, {
    boneName: track.boneName,
    channel: opts.channel,
    keyframe: {
      id: nextKeyframeId('kf_tween'),
      time: opts.time,
      interpolation: opts.interpolation ?? 'linear',
      uniform: false,
      dataPoints: [{ pre: vec }]
    }
  })
}

function collectSampleTimes(
  baseClip: AnimationClip,
  additiveClip: AnimationClip,
  sampleFps?: number
): number[] {
  const times: number[] = []
  const pushUnique = (t: number): void => {
    const rounded = Number(t.toFixed(6))
    if (!times.some((existing) => Math.abs(existing - rounded) <= 1e-6)) times.push(rounded)
  }
  for (const clip of [baseClip, additiveClip]) {
    for (const tr of clip.tracks) {
      for (const kf of tr.keyframes) pushUnique(kf.time)
    }
  }
  const maxLen = Math.max(baseClip.length, additiveClip.length, ...times, 0)
  if (sampleFps && sampleFps > 0 && maxLen > 0) {
    const step = 1 / sampleFps
    const count = Math.ceil(maxLen / step)
    for (let i = 0; i <= count; i++) pushUnique(Math.min(maxLen, i * step))
  }
  times.sort((a, b) => a - b)
  return times
}

function collectChannelPairs(
  baseClip: AnimationClip,
  additiveClip: AnimationClip
): readonly { readonly boneName: string; readonly channel: BoneChannel }[] {
  const seen = new Set<string>()
  const pairs: { readonly boneName: string; readonly channel: BoneChannel }[] = []
  for (const clip of [baseClip, additiveClip]) {
    for (const tr of clip.tracks) {
      const key = `${tr.boneName.toLowerCase()}::${tr.channel}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push({ boneName: tr.boneName, channel: tr.channel })
    }
  }
  return pairs
}

function extractChannelVec(
  pose:
    { readonly position?: Vec3; readonly rotationDeg?: Vec3; readonly scale?: Vec3 } | undefined,
  channel: BoneChannel
): Vec3 | undefined {
  if (!pose) return undefined
  if (channel === 'position') return pose.position
  if (channel === 'rotation') return pose.rotationDeg
  return pose.scale
}

/** 将基础剪辑与增量叠加层在所有关键时间（及可选采样网格）烘焙为单一扁平剪辑。 */
export function bakeAdditiveLayer(
  baseClip: AnimationClip,
  additiveClip: AnimationClip,
  opts?: { readonly weight?: number; readonly sampleFps?: number; readonly eulerOrder?: EulerOrder }
): AnimationClip {
  const times = collectSampleTimes(baseClip, additiveClip, opts?.sampleFps)
  const pairs = collectChannelPairs(baseClip, additiveClip)
  const weight = opts?.weight ?? 1
  const buckets = new Map<string, Keyframe[]>()
  for (const pair of pairs) buckets.set(`${pair.boneName}::${pair.channel}`, [])

  const scratch = new Map()
  for (const time of times) {
    const poses = stackAnimations(
      [
        { clip: baseClip, timeSec: time },
        { clip: additiveClip, timeSec: time, additive: true, weight }
      ],
      { eulerOrder: opts?.eulerOrder, outPoses: scratch }
    )
    for (const pair of pairs) {
      const vec = extractChannelVec(poses.get(pair.boneName), pair.channel)
      if (!vec) continue
      buckets.get(`${pair.boneName}::${pair.channel}`)?.push({
        id: nextKeyframeId('kf_bake'),
        time,
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: vec }]
      })
    }
  }

  const tracks: BoneTrack[] = pairs
    .map((pair) => ({
      boneName: pair.boneName,
      channel: pair.channel,
      keyframes: buckets.get(`${pair.boneName}::${pair.channel}`) ?? []
    }))
    .filter((tr) => tr.keyframes.length > 0)
  return {
    ...baseClip,
    length: Math.max(baseClip.length, additiveClip.length, times[times.length - 1] ?? 0),
    tracks
  }
}
