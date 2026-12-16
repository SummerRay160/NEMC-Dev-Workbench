/** Bedrock .animation.json 编码器，含可选 6 骨烘焙、事件分组数组与 JSONC Span 写回。 */
import { format } from '@workbench/shared/jsonc'
import type {
  AnimationClip,
  BoneChannel,
  BoneTrack,
  EffectKeyframe,
  EffectTrack,
  Keyframe,
  MolangVec3,
  SceneDiagnostic
} from '../../ir'
import { bakeHierarchicalClipToFlatSixBone } from '../java/flat-rig-bake'
import type { CodecEncodeOptions, CodecEncodeResult } from '../types'
import { convertBedrockBezierVec, convertBedrockVec3Channel } from './bedrock-animation'
import { patchBedrockAnimationJsonc } from './bedrock-animation-span'
import { normalizeClipsForBedrockRuntime } from './bedrock-runtime-compat'

const encodeVecValue = (vec: MolangVec3, uniform: boolean): unknown =>
  uniform && vec[0] === vec[1] && vec[1] === vec[2] ? vec[0] : [vec[0], vec[1], vec[2]]

const formatTimeKey = (t: number): string => String(Number(t.toFixed(4)))

function prepareBedrockAnimationClips(
  clips: readonly AnimationClip[],
  options: CodecEncodeOptions
): { readonly clips: readonly AnimationClip[]; readonly diagnostics: readonly SceneDiagnostic[] } {
  let workingClips = clips
  const diagnostics: SceneDiagnostic[] = []
  if (options.bedrockFlatTarget && options.sourceDoc && options.bakeHierarchyToFlat !== false) {
    const bakedClips: AnimationClip[] = []
    for (const clip of workingClips) {
      const baked = bakeHierarchicalClipToFlatSixBone(clip, options.sourceDoc, {
        target: 'bedrock_6',
        isolateFirstPersonArms: options.isolateFirstPersonArms ?? false,
        stanceBasePose: options.stanceBasePose
      })
      bakedClips.push(baked.clip)
      diagnostics.push(...baked.diagnostics)
    }
    workingClips = bakedClips
  }
  if (options.bedrockRuntimeCompat) {
    const compat = normalizeClipsForBedrockRuntime(workingClips)
    workingClips = compat.clips
    diagnostics.push(...compat.diagnostics)
  }
  return { clips: workingClips, diagnostics }
}

function buildBezierExtra(kf: Keyframe, channel: BoneChannel): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (kf.interpolation === 'catmullrom' || kf.interpolation === 'bezier') {
    out['lerp_mode'] = kf.interpolation
  }
  if (kf.bezierLeftTime) out['bezier_left_time'] = [...kf.bezierLeftTime]
  if (kf.bezierLeftValue)
    out['bezier_left_value'] = [...convertBedrockBezierVec(kf.bezierLeftValue, channel)]
  if (kf.bezierRightTime) out['bezier_right_time'] = [...kf.bezierRightTime]
  if (kf.bezierRightValue) {
    out['bezier_right_value'] = [...convertBedrockBezierVec(kf.bezierRightValue, channel)]
  }
  return out
}

function encodeSingleKeyframeEntry(
  kf: Keyframe,
  prev: Keyframe | undefined,
  channel: BoneChannel
): unknown {
  const dp = kf.dataPoints[0]
  if (!dp) return [0, 0, 0]
  const postVec = convertBedrockVec3Channel(dp.post ?? dp.pre, channel)
  const preVec = convertBedrockVec3Channel(dp.pre, channel)
  const extra = buildBezierExtra(kf, channel)
  const prevDp = prev?.dataPoints[0]
  if (prev && prev.interpolation === 'step' && prevDp) {
    return {
      pre: encodeVecValue(
        convertBedrockVec3Channel(prevDp.post ?? prevDp.pre, channel),
        prev.uniform
      ),
      post: encodeVecValue(postVec, kf.uniform),
      ...extra
    }
  }
  if (dp.post) {
    return {
      pre: encodeVecValue(preVec, kf.uniform),
      post: encodeVecValue(postVec, kf.uniform),
      ...extra
    }
  }
  const vecVal = encodeVecValue(preVec, kf.uniform)
  return Object.keys(extra).length > 0 ? { post: vecVal, ...extra } : vecVal
}

function isSimpleOriginKeyframe(kf: Keyframe | undefined): boolean {
  const dp = kf?.dataPoints[0]
  return Boolean(
    kf &&
    dp &&
    kf.time === 0 &&
    kf.interpolation === 'linear' &&
    !dp.post &&
    !kf.bezierLeftTime &&
    !kf.bezierLeftValue &&
    !kf.bezierRightTime &&
    !kf.bezierRightValue
  )
}

function encodeTrackChannel(track: BoneTrack): unknown {
  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time)
  if (sorted.length === 0) return {}
  const first = sorted[0]
  const firstDp = first?.dataPoints[0]
  if (sorted.length === 1 && isSimpleOriginKeyframe(first) && first && firstDp) {
    return encodeVecValue(convertBedrockVec3Channel(firstDp.pre, track.channel), first.uniform)
  }
  const map: Record<string, unknown> = {}
  for (let i = 0; i < sorted.length; i++) {
    const kf = sorted[i]
    if (!kf) continue
    map[formatTimeKey(kf.time)] = encodeSingleKeyframeEntry(kf, sorted[i - 1], track.channel)
  }
  return map
}

function encodeEffectItem(kf: EffectKeyframe, channel: EffectTrack['channel']): unknown {
  if (channel === 'timeline') return kf.effect
  return {
    effect: kf.effect,
    ...(kf.locator ? { locator: kf.locator } : {}),
    ...(kf.preEffectScript ? { pre_effect_script: kf.preEffectScript } : {})
  }
}

function encodeEffectTrack(track: EffectTrack): Record<string, unknown> {
  const grouped = new Map<string, unknown[]>()
  for (const kf of track.keyframes) {
    const key = formatTimeKey(kf.time)
    const list = grouped.get(key) ?? []
    list.push(encodeEffectItem(kf, track.channel))
    grouped.set(key, list)
  }
  const out: Record<string, unknown> = {}
  for (const [key, list] of grouped.entries()) {
    out[key] = list.length === 1 ? list[0] : list
  }
  return out
}

const MANAGED_CLIP_HEADER_KEYS = new Set([
  'loop',
  'override_previous_animation',
  'animation_length',
  'anim_time_update',
  'blend_weight',
  'start_delay',
  'loop_delay',
  'bones',
  'sound_effects',
  'particle_effects',
  'timeline'
])

function copyClipExtraFields(
  extraFields: Readonly<Record<string, unknown>> | undefined,
  out: Record<string, unknown>
): void {
  if (!extraFields) return
  for (const [key, value] of Object.entries(extraFields)) {
    if (!MANAGED_CLIP_HEADER_KEYS.has(key) && value !== undefined) out[key] = value
  }
}

function serializeClipHeader(clip: AnimationClip): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  copyClipExtraFields(clip.extraFields, out)
  if (clip.loop === 'loop') out['loop'] = true
  else if (clip.loop === 'hold_on_last_frame') out['loop'] = 'hold_on_last_frame'
  if (clip.override) out['override_previous_animation'] = true
  if (clip.length > 0) out['animation_length'] = clip.length
  if (clip.animTimeUpdate) out['anim_time_update'] = clip.animTimeUpdate
  if (clip.blendWeight) out['blend_weight'] = clip.blendWeight
  if (clip.startDelay) out['start_delay'] = clip.startDelay
  if (clip.loopDelay) out['loop_delay'] = clip.loopDelay
  return out
}

function serializeClip(clip: AnimationClip): Record<string, unknown> {
  const out = serializeClipHeader(clip)
  const bones: Record<string, Record<string, unknown>> = {}
  for (const track of clip.tracks) {
    const entry = bones[track.boneName] ?? {}
    entry[track.channel] = encodeTrackChannel(track)
    bones[track.boneName] = entry
  }
  if (Object.keys(bones).length > 0) out['bones'] = bones
  const fxKeys: Readonly<Record<EffectTrack['channel'], string>> = {
    sound: 'sound_effects',
    particle: 'particle_effects',
    timeline: 'timeline'
  }
  for (const fx of clip.effects) {
    if (fx.keyframes.length > 0) out[fxKeys[fx.channel]] = encodeEffectTrack(fx)
  }
  return out
}

/** 导出 Bedrock .animation.json，支持通过 JSONC Span 保留其他动画与注释。 */
export function encodeBedrockAnimation(
  clips: readonly AnimationClip[],
  options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const prepared = prepareBedrockAnimationClips(clips, options)
  const animMap: Record<string, Record<string, unknown>> = {}
  for (const clip of prepared.clips) animMap[clip.name] = serializeClip(clip)
  if (options.preserveJsonc !== false && options.rawText) {
    const patched = patchBedrockAnimationJsonc(options.rawText, animMap)
    if (patched !== null) return { text: patched, diagnostics: prepared.diagnostics }
  }
  return {
    text: `${format({ format_version: options.formatVersion ?? '1.8.0', animations: animMap }, '')}\n`,
    diagnostics: prepared.diagnostics
  }
}
