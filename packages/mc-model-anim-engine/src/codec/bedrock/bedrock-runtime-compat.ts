/** Bedrock 1.8.0 运行时动画兼容归一化：重采样 bezier 为 linear、清理孤立 catmullrom。 */
import { evaluateClampedBezier } from '../../animation'
import type {
  AnimationClip,
  BoneChannel,
  BoneTrack,
  Keyframe,
  KeyframeDataPoint,
  MolangVec3,
  SceneDiagnostic,
  Vec3
} from '../../ir'
import { decimateSegmentRdp } from '../../unbake'

const ZERO_VEC3: Vec3 = [0, 0, 0]
const MAX_BEZIER_SAMPLES_PER_SEGMENT = 120
const MIN_BEZIER_STEP_SEC = 0.008
const BEZIER_SAMPLE_FPS = 60

export interface BedrockRuntimeCompatFlags {
  readonly hasBezier: boolean
  readonly hasIsolatedCatmullrom: boolean
}

export interface BedrockRuntimeNormalizeResult {
  readonly clips: readonly AnimationClip[]
  readonly diagnostics: readonly SceneDiagnostic[]
}

const round4 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(4)))
const roundVec3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])]

function readNumericVec3(vec: MolangVec3 | undefined): Vec3 | null {
  if (!vec) return null
  const [x, y, z] = vec
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? [x, y, z] : null
}

function isDiscontinuous(dp: KeyframeDataPoint | undefined): boolean {
  if (!dp?.post) return false
  return dp.pre[0] !== dp.post[0] || dp.pre[1] !== dp.post[1] || dp.pre[2] !== dp.post[2]
}

function hasBezierHandles(kf: Keyframe): boolean {
  return Boolean(
    kf.bezierLeftTime || kf.bezierLeftValue || kf.bezierRightTime || kf.bezierRightValue
  )
}

function stripBezierProps(kf: Keyframe): Keyframe {
  const {
    bezierLeftTime: _lt,
    bezierLeftValue: _lv,
    bezierRightTime: _rt,
    bezierRightValue: _rv,
    ...rest
  } = kf
  return rest.interpolation === 'bezier' ? { ...rest, interpolation: 'linear' } : rest
}

function channelBezierTolerance(channel: BoneChannel): number {
  if (channel === 'rotation') return 0.25
  if (channel === 'scale') return 0.005
  return 0.02
}

function sampleBezierSegmentPoints(
  prev: Keyframe,
  next: Keyframe,
  endpoints: { readonly p0: Vec3; readonly p1: Vec3; readonly span: number }
): { readonly times: number[]; readonly points: Vec3[] } {
  const { p0, p1, span } = endpoints
  const defT = span / 3
  const h1 = prev.bezierRightValue ?? ZERO_VEC3
  const h2 = next.bezierLeftValue ?? ZERO_VEC3
  const t1 = prev.bezierRightTime ?? [defT, defT, defT]
  const t2 = next.bezierLeftTime ?? [-defT, -defT, -defT]
  const breakDisc = isDiscontinuous(prev.dataPoints[0]) || isDiscontinuous(next.dataPoints[0])
  const opts = breakDisc ? { breakDiscontinuity: true } : undefined
  const maxStepsByMinStep = Math.max(2, Math.floor(span / MIN_BEZIER_STEP_SEC))
  const steps = Math.min(
    MAX_BEZIER_SAMPLES_PER_SEGMENT,
    maxStepsByMinStep,
    Math.max(2, Math.ceil(span * BEZIER_SAMPLE_FPS))
  )
  const times: number[] = []
  const points: Vec3[] = []
  for (let s = 0; s <= steps; s++) {
    const alpha = s / steps
    times.push(prev.time + span * alpha)
    const evalAx = (ax: 0 | 1 | 2): number =>
      evaluateClampedBezier(
        {
          dt: span,
          v0: p0[ax],
          v1: p1[ax],
          rightTime: t1[ax],
          rightValue: h1[ax],
          leftTime: t2[ax],
          leftValue: h2[ax]
        },
        alpha,
        opts
      )
    points.push([evalAx(0), evalAx(1), evalAx(2)])
  }
  return { times, points }
}

function buildInteriorBezierKeyframes(
  bounds: { readonly prev: Keyframe; readonly next: Keyframe },
  sampled: { readonly times: readonly number[]; readonly points: readonly Vec3[] },
  keep: ReadonlySet<number>
): Keyframe[] {
  const interior: Keyframe[] = []
  const lastIdx = sampled.times.length - 1
  let lastKeptTime = bounds.prev.time
  for (const idx of [...keep].sort((a, b) => a - b)) {
    if (idx === 0 || idx === lastIdx) continue
    const t = round4(sampled.times[idx] ?? bounds.prev.time)
    const pt = sampled.points[idx]
    if (
      !pt ||
      t - lastKeptTime < MIN_BEZIER_STEP_SEC - 1e-6 ||
      bounds.next.time - t < MIN_BEZIER_STEP_SEC - 1e-6
    ) {
      continue
    }
    lastKeptTime = t
    interior.push({
      id: `${bounds.prev.id}_bz_${idx}`,
      time: t,
      interpolation: 'linear',
      uniform: false,
      dataPoints: [{ pre: roundVec3(pt) }]
    })
  }
  return interior
}

function resampleBezierInterior(
  prev: Keyframe,
  next: Keyframe,
  channel: BoneChannel
): { readonly interior: readonly Keyframe[]; readonly molangFallback: boolean } {
  const span = next.time - prev.time
  if (span <= MIN_BEZIER_STEP_SEC * 1.5) return { interior: [], molangFallback: false }
  const p0 = readNumericVec3(prev.dataPoints[0]?.post ?? prev.dataPoints[0]?.pre)
  const p1 = readNumericVec3(next.dataPoints[0]?.pre)
  if (!p0 || !p1) return { interior: [], molangFallback: true }
  const sampled = sampleBezierSegmentPoints(prev, next, { p0, p1, span })
  const keep = new Set<number>([0, sampled.times.length - 1])
  decimateSegmentRdp({
    times: sampled.times,
    points: sampled.points,
    lo: 0,
    hi: sampled.times.length - 1,
    tol: channelBezierTolerance(channel),
    keep
  })
  return {
    interior: buildInteriorBezierKeyframes({ prev, next }, sampled, keep),
    molangFallback: false
  }
}

function isNonZeroKeyframe(kf: Keyframe): boolean {
  const dp = kf.dataPoints[0]
  const pre = readNumericVec3(dp?.pre)
  const post = dp?.post ? readNumericVec3(dp.post) : null
  const hasVal = (v: Vec3 | null): boolean =>
    v ? Math.abs(v[0]) > 1e-6 || Math.abs(v[1]) > 1e-6 || Math.abs(v[2]) > 1e-6 : true
  return hasVal(pre) || (dp?.post ? hasVal(post) : false)
}

function hasNonNumericPoint(kf: Keyframe): boolean {
  const dp = kf.dataPoints[0]
  if (!dp) return false
  if (readNumericVec3(dp.pre) === null) return true
  return dp.post !== undefined && readNumericVec3(dp.post) === null
}

function shouldDowngradeTrailingCatmull(
  kf: Keyframe,
  isLast: boolean,
  clip: AnimationClip
): boolean {
  if (!isLast || kf.interpolation !== 'catmullrom' || !isNonZeroKeyframe(kf)) return false
  if (clip.loop === 'hold_on_last_frame') return true
  return clip.length > 0 && kf.time + 0.01 < clip.length
}

function normalizeCatmullromKeyframes(
  sorted: readonly Keyframe[],
  clip: AnimationClip
): { readonly keyframes: readonly Keyframe[]; readonly downgraded: boolean } {
  let downgraded = false
  const step1 = sorted.map((kf, idx) => {
    if (kf.interpolation !== 'catmullrom') return kf
    if (
      hasNonNumericPoint(kf) ||
      shouldDowngradeTrailingCatmull(kf, idx === sorted.length - 1, clip)
    ) {
      downgraded = true
      return { ...kf, interpolation: 'linear' as const }
    }
    return kf
  })
  const step2 = step1.map((kf, idx) => {
    if (!isIsolatedCatmullromAt(step1, idx)) return kf
    downgraded = true
    return { ...kf, interpolation: 'linear' as const }
  })
  return { keyframes: step2, downgraded }
}

function isIsolatedCatmullromAt(sorted: readonly Keyframe[], idx: number): boolean {
  const kf = sorted[idx]
  if (!kf || kf.interpolation !== 'catmullrom') return false
  const prevSmooth = sorted[idx - 1]?.interpolation === 'catmullrom'
  const nextSmooth = sorted[idx + 1]?.interpolation === 'catmullrom'
  return !prevSmooth && !nextSmooth
}

function isBezierSegmentPair(cur: Keyframe, next: Keyframe | undefined): boolean {
  if (!next || cur.interpolation === 'step' || cur.interpolation === 'catmullrom') return false
  return cur.interpolation === 'bezier' || next.interpolation === 'bezier'
}

function bakeTrackBezierKeyframes(sorted: readonly Keyframe[], channel: BoneChannel) {
  const baked: Keyframe[] = []
  let bakedBezier = false
  let molangFallback = false
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]
    if (!cur) continue
    const next = sorted[i + 1]
    if (cur.interpolation === 'bezier' || hasBezierHandles(cur)) bakedBezier = true
    baked.push(stripBezierProps(cur))
    if (next && isBezierSegmentPair(cur, next)) {
      const res = resampleBezierInterior(cur, next, channel)
      if (res.molangFallback) molangFallback = true
      baked.push(...res.interior)
    }
  }
  return { baked, bakedBezier, molangFallback }
}

function appendTrackCompatDiagnostics(
  meta: {
    readonly clipName: string
    readonly track: BoneTrack
    readonly bakedBezier: boolean
    readonly molangFallback: boolean
    readonly catmullDowngraded: boolean
  },
  diagnostics: SceneDiagnostic[]
): void {
  const { clipName, track, bakedBezier, molangFallback, catmullDowngraded } = meta
  if (bakedBezier) {
    diagnostics.push({
      severity: 'info',
      code: molangFallback ? 'bedrock_bezier_molang_linearized' : 'bedrock_bezier_baked_to_linear',
      message: molangFallback
        ? `剪辑 ${clipName} 骨骼 ${track.boneName}.${track.channel} 含 Molang 贝塞尔帧，已降级为标准 linear 关键帧。`
        : `剪辑 ${clipName} 骨骼 ${track.boneName}.${track.channel} 的 bezier 曲线已按误差阈值重采样为 Bedrock 1.8.0 标准 linear 关键帧。`,
      path: track.boneName
    })
  }
  if (catmullDowngraded) {
    diagnostics.push({
      severity: 'info',
      code: 'bedrock_isolated_catmullrom_linearized',
      message: `剪辑 ${clipName} 骨骼 ${track.boneName}.${track.channel} 的不合规 catmullrom 已降级为 linear 以符合 Bedrock 1.8.0 / Blockbench 规范。`,
      path: track.boneName
    })
  }
}

function normalizeTrackForBedrockRuntime(
  track: BoneTrack,
  clip: AnimationClip,
  diagnostics: SceneDiagnostic[]
): BoneTrack {
  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time)
  if (sorted.length === 0) return track
  const { baked, bakedBezier, molangFallback } = bakeTrackBezierKeyframes(sorted, track.channel)
  const catmull = normalizeCatmullromKeyframes(baked, clip)
  appendTrackCompatDiagnostics(
    {
      clipName: clip.name,
      track,
      bakedBezier,
      molangFallback,
      catmullDowngraded: catmull.downgraded
    },
    diagnostics
  )
  return { ...track, keyframes: catmull.keyframes }
}

const trackHasBezier = (sorted: readonly Keyframe[]): boolean =>
  sorted.some((kf) => kf.interpolation === 'bezier' || hasBezierHandles(kf))

/** 检测剪辑列表中是否存在需在 Bedrock 1.8.0 落盘时归一化的 bezier 或不合规 catmullrom。 */
export function inspectBedrockRuntimeCompat(
  clips: readonly AnimationClip[]
): BedrockRuntimeCompatFlags {
  let hasBezier = false
  let hasIsolatedCatmullrom = false
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const sorted = [...track.keyframes].sort((a, b) => a.time - b.time)
      if (trackHasBezier(sorted)) hasBezier = true
      if (normalizeCatmullromKeyframes(sorted, clip).downgraded) hasIsolatedCatmullrom = true
    }
  }
  return { hasBezier, hasIsolatedCatmullrom }
}

/** 将动画剪辑列表归一化为网易基岩版 1.8.0 严格兼容格式（仅 linear / 连续 catmullrom / 标准 step）。 */
export function normalizeClipsForBedrockRuntime(
  clips: readonly AnimationClip[]
): BedrockRuntimeNormalizeResult {
  const diagnostics: SceneDiagnostic[] = []
  const normalized = clips.map((clip) => ({
    ...clip,
    tracks: clip.tracks.map((track) => normalizeTrackForBedrockRuntime(track, clip, diagnostics))
  }))
  return { clips: normalized, diagnostics }
}
