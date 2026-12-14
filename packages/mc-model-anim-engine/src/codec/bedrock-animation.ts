/** Bedrock .animation.json 双向无损编解码器，含坐标/Molang 取反、step 折叠与 Span 写回。 */
import {
  asObject,
  format,
  parseJsonc,
  readNumber,
  readString,
  type JsonObject
} from '@workbench/shared/jsonc'
import type {
  AnimationClip,
  AnimationLoopMode,
  BoneChannel,
  BoneTrack,
  EffectKeyframe,
  EffectTrack,
  InterpolationMode,
  Keyframe,
  KeyframeDataPoint,
  MolangScalar,
  MolangVec3,
  SceneDiagnostic,
  Vec3
} from '../ir'
import { invertMolang } from '../molang'
import { prepareBedrockAnimationClips } from './bedrock-anim-bake'
import { patchBedrockAnimationJsonc } from './bedrock-animation-span'
import { readVec3 } from './helpers'
import { cleanZero, deepClonePoint } from './keyframe-helpers'
import type { AnimationCodecDecodeResult, CodecEncodeOptions, CodecEncodeResult } from './types'

function readMolangScalar(val: unknown): MolangScalar {
  if (typeof val === 'number') return cleanZero(val)
  return typeof val === 'string' ? val : 0
}

function readMolangVec3(val: unknown): { readonly vec: MolangVec3; readonly uniform: boolean } {
  if (Array.isArray(val)) {
    return {
      vec: [readMolangScalar(val[0]), readMolangScalar(val[1]), readMolangScalar(val[2])],
      uniform: false
    }
  }
  const s = readMolangScalar(val)
  return { vec: [s, s, s], uniform: true }
}

function convertVec3Channel(vec: MolangVec3, channel: BoneChannel): MolangVec3 {
  if (channel === 'position') return [invertMolang(vec[0]), vec[1], vec[2]]
  if (channel === 'rotation') return [invertMolang(vec[0]), invertMolang(vec[1]), vec[2]]
  return vec
}

const vecEqual = (a: MolangVec3, b: MolangVec3): boolean =>
  a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

function convertBezierVec(vec: Vec3, channel: BoneChannel): Vec3 {
  if (channel === 'position') return [cleanZero(-vec[0]), cleanZero(vec[1]), cleanZero(vec[2])]
  if (channel === 'rotation') return [cleanZero(-vec[0]), cleanZero(-vec[1]), cleanZero(vec[2])]
  return vec
}

function parseLerpMode(raw: unknown): InterpolationMode {
  const lerp = readString(raw)
  if (lerp === 'catmullrom') return 'catmullrom'
  if (lerp === 'bezier') return 'bezier'
  if (lerp === 'step') return 'step'
  return 'linear'
}

function parseBezierHandles(obj: JsonObject, channel: BoneChannel): Partial<Keyframe> {
  return {
    ...(Array.isArray(obj['bezier_left_time'])
      ? { bezierLeftTime: readVec3(obj['bezier_left_time']) }
      : {}),
    ...(Array.isArray(obj['bezier_left_value'])
      ? { bezierLeftValue: convertBezierVec(readVec3(obj['bezier_left_value']), channel) }
      : {}),
    ...(Array.isArray(obj['bezier_right_time'])
      ? { bezierRightTime: readVec3(obj['bezier_right_time']) }
      : {}),
    ...(Array.isArray(obj['bezier_right_value'])
      ? { bezierRightValue: convertBezierVec(readVec3(obj['bezier_right_value']), channel) }
      : {})
  }
}

function parseSingleKeyframe(
  entry: { readonly timeStr: string; readonly rawVal: unknown },
  channel: BoneChannel,
  idx: number
): Keyframe {
  const numTime = Number(entry.timeStr)
  const time = Number.isFinite(numTime) ? numTime : 0
  const obj = asObject(entry.rawVal)
  if (!obj) {
    const { vec, uniform } = readMolangVec3(entry.rawVal)
    return {
      id: `kf-${channel}-${idx}`,
      time,
      interpolation: 'linear',
      uniform,
      dataPoints: [{ pre: convertVec3Channel(vec, channel) }]
    }
  }
  const hasPreOrVec = obj['pre'] !== undefined || obj['vector'] !== undefined
  const primaryRaw = obj['pre'] ?? obj['vector'] ?? obj['post']
  const preParsed = readMolangVec3(primaryRaw)
  const postRaw = hasPreOrVec ? obj['post'] : undefined
  const dataPoint: KeyframeDataPoint =
    postRaw !== undefined
      ? {
          pre: convertVec3Channel(preParsed.vec, channel),
          post: convertVec3Channel(readMolangVec3(postRaw).vec, channel)
        }
      : { pre: convertVec3Channel(preParsed.vec, channel) }
  return {
    id: `kf-${channel}-${idx}`,
    time,
    interpolation: parseLerpMode(obj['lerp_mode']),
    uniform: preParsed.uniform,
    dataPoints: [dataPoint],
    ...parseBezierHandles(obj, channel)
  }
}

function foldStepKeyframes(rawFrames: Keyframe[]): Keyframe[] {
  const sorted = [...rawFrames].sort((a, b) => a.time - b.time)
  const out: Keyframe[] = sorted.map((k) => ({
    ...k,
    dataPoints: k.dataPoints.map(deepClonePoint)
  }))
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1]
    const curr = out[i]
    const prevDp = prev?.dataPoints[0]
    const currDp = curr?.dataPoints[0]
    if (!prev || !curr || !prevDp || !currDp || !currDp.post) continue
    const prevOut = prevDp.post ?? prevDp.pre
    if (vecEqual(currDp.pre, prevOut) && !vecEqual(currDp.pre, currDp.post)) {
      out[i - 1] = { ...prev, interpolation: 'step' }
      out[i] = { ...curr, dataPoints: [{ pre: currDp.post }] }
    }
  }
  return out
}

function decodeChannelKeyframes(rawChannel: unknown, channel: BoneChannel): Keyframe[] {
  if (rawChannel === undefined) return []
  const obj = asObject(rawChannel)
  if (!obj || Array.isArray(rawChannel) || 'post' in obj || 'pre' in obj || 'vector' in obj) {
    return [parseSingleKeyframe({ timeStr: '0', rawVal: rawChannel }, channel, 0)]
  }
  const frames = Object.entries(obj).map(([timeStr, rawVal], idx) =>
    parseSingleKeyframe({ timeStr, rawVal }, channel, idx)
  )
  return foldStepKeyframes(frames)
}

function decodeEffectTrack(
  rawObj: JsonObject | null,
  channel: EffectTrack['channel']
): EffectTrack | null {
  if (!rawObj) return null
  const keyframes: EffectKeyframe[] = []
  for (const [tStr, val] of Object.entries(rawObj)) {
    const t = Number(tStr)
    const time = Number.isFinite(t) ? t : 0
    if (typeof val === 'string' || Array.isArray(val)) {
      keyframes.push({
        id: `fx-${channel}-${keyframes.length}`,
        time,
        effect: Array.isArray(val) ? val.map((v) => String(v)).join('; ') : val
      })
      continue
    }
    const entry = asObject(val)
    if (!entry) continue
    keyframes.push({
      id: `fx-${channel}-${keyframes.length}`,
      time,
      effect: readString(entry['effect']),
      ...(typeof entry['locator'] === 'string' ? { locator: entry['locator'] } : {}),
      ...(typeof entry['pre_effect_script'] === 'string'
        ? { preEffectScript: entry['pre_effect_script'] }
        : {})
    })
  }
  keyframes.sort((a, b) => a.time - b.time)
  return { channel, keyframes }
}

function decodeClipTracks(bonesObj: JsonObject): BoneTrack[] {
  const tracks: BoneTrack[] = []
  for (const [boneName, boneRaw] of Object.entries(bonesObj)) {
    const boneObj = asObject(boneRaw)
    if (!boneObj) continue
    for (const channel of ['position', 'rotation', 'scale'] as const) {
      if (boneObj[channel] !== undefined) {
        tracks.push({
          boneName,
          channel,
          keyframes: decodeChannelKeyframes(boneObj[channel], channel)
        })
      }
    }
  }
  return tracks
}

function decodeClipEffects(raw: JsonObject): EffectTrack[] {
  const pairs: readonly (readonly [string, EffectTrack['channel']])[] = [
    ['sound_effects', 'sound'],
    ['particle_effects', 'particle'],
    ['timeline', 'timeline']
  ]
  return pairs
    .map(([key, ch]) => decodeEffectTrack(asObject(raw[key]), ch))
    .filter((t): t is EffectTrack => t !== null)
}

function decodeLoopMode(raw: unknown): AnimationLoopMode {
  if (raw === true) return 'loop'
  return raw === 'hold_on_last_frame' ? 'hold_on_last_frame' : 'once'
}

function optStringField(val: unknown): string | undefined {
  return typeof val === 'string' || typeof val === 'number' ? String(val) : undefined
}

/** 解析 Bedrock .animation.json，输出版本中立 AnimationClip 列表。 */
export function decodeBedrockAnimation(text: string): AnimationCodecDecodeResult {
  const diagnostics: SceneDiagnostic[] = []
  const root = asObject(parseJsonc(text))
  const animsObj = root ? asObject(root['animations']) : null
  if (!animsObj) {
    diagnostics.push({ severity: 'error', code: 'anim_invalid_json', message: '无法解析动画 JSON' })
    return { animations: [], diagnostics }
  }
  const animations: AnimationClip[] = []
  for (const [name, rawVal] of Object.entries(animsObj)) {
    const raw = asObject(rawVal)
    if (!raw) continue
    const animTimeUpdate =
      typeof raw['anim_time_update'] === 'string' ? raw['anim_time_update'] : undefined
    const blendWeight = optStringField(raw['blend_weight'])
    const startDelay = optStringField(raw['start_delay'])
    const loopDelay = optStringField(raw['loop_delay'])
    animations.push({
      id: name,
      name,
      loop: decodeLoopMode(raw['loop']),
      override: raw['override_previous_animation'] === true,
      length: readNumber(raw['animation_length']) ?? 0,
      snapping: 24,
      ...(animTimeUpdate ? { animTimeUpdate } : {}),
      ...(blendWeight ? { blendWeight } : {}),
      ...(startDelay ? { startDelay } : {}),
      ...(loopDelay ? { loopDelay } : {}),
      tracks: decodeClipTracks(asObject(raw['bones']) ?? {}),
      effects: decodeClipEffects(raw)
    })
  }
  return { animations, diagnostics }
}

const encodeVecValue = (vec: MolangVec3, uniform: boolean): unknown =>
  uniform && vec[0] === vec[1] && vec[1] === vec[2] ? vec[0] : [vec[0], vec[1], vec[2]]

const formatTimeKey = (t: number): string => String(Number(t.toFixed(4)))

function buildBezierExtra(kf: Keyframe, channel: BoneChannel): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (kf.interpolation === 'catmullrom' || kf.interpolation === 'bezier') {
    out['lerp_mode'] = kf.interpolation
  }
  if (kf.bezierLeftTime) out['bezier_left_time'] = [...kf.bezierLeftTime]
  if (kf.bezierLeftValue)
    out['bezier_left_value'] = [...convertBezierVec(kf.bezierLeftValue, channel)]
  if (kf.bezierRightTime) out['bezier_right_time'] = [...kf.bezierRightTime]
  if (kf.bezierRightValue) {
    out['bezier_right_value'] = [...convertBezierVec(kf.bezierRightValue, channel)]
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
  const postVec = convertVec3Channel(dp.post ?? dp.pre, channel)
  const preVec = convertVec3Channel(dp.pre, channel)
  const extra = buildBezierExtra(kf, channel)
  const prevDp = prev?.dataPoints[0]
  if (prev && prev.interpolation === 'step' && prevDp) {
    return {
      pre: encodeVecValue(convertVec3Channel(prevDp.post ?? prevDp.pre, channel), prev.uniform),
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
    return encodeVecValue(convertVec3Channel(firstDp.pre, track.channel), first.uniform)
  }
  const map: Record<string, unknown> = {}
  for (let i = 0; i < sorted.length; i++) {
    const kf = sorted[i]
    if (!kf) continue
    map[formatTimeKey(kf.time)] = encodeSingleKeyframeEntry(kf, sorted[i - 1], track.channel)
  }
  return map
}

function encodeEffectTrack(track: EffectTrack): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const kf of track.keyframes) {
    const key = formatTimeKey(kf.time)
    if (track.channel === 'timeline') {
      out[key] = kf.effect
      continue
    }
    out[key] = {
      effect: kf.effect,
      ...(kf.locator ? { locator: kf.locator } : {}),
      ...(kf.preEffectScript ? { pre_effect_script: kf.preEffectScript } : {})
    }
  }
  return out
}

function serializeClipHeader(clip: AnimationClip): Record<string, unknown> {
  const out: Record<string, unknown> = {}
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
