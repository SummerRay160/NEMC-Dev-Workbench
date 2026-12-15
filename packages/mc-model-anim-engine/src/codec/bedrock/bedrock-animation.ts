/** Bedrock .animation.json 解码器，含坐标/Molang 取反、step 折叠与多事件数组解码。 */
import {
  asObject,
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
} from '../../ir'
import { invertMolang } from '../../molang'
import { cleanZero, deepClonePoint, readVec3 } from '../codec-coords'
import type { AnimationCodecDecodeResult } from '../types'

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

export function convertBedrockVec3Channel(vec: MolangVec3, channel: BoneChannel): MolangVec3 {
  if (channel === 'position') return [invertMolang(vec[0]), vec[1], vec[2]]
  if (channel === 'rotation') return [invertMolang(vec[0]), invertMolang(vec[1]), vec[2]]
  return vec
}

const vecEqual = (a: MolangVec3, b: MolangVec3): boolean =>
  a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

export function convertBedrockBezierVec(vec: Vec3, channel: BoneChannel): Vec3 {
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
      ? {
          bezierLeftValue: convertBedrockBezierVec(readVec3(obj['bezier_left_value']), channel)
        }
      : {}),
    ...(Array.isArray(obj['bezier_right_time'])
      ? { bezierRightTime: readVec3(obj['bezier_right_time']) }
      : {}),
    ...(Array.isArray(obj['bezier_right_value'])
      ? {
          bezierRightValue: convertBedrockBezierVec(readVec3(obj['bezier_right_value']), channel)
        }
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
      dataPoints: [{ pre: convertBedrockVec3Channel(vec, channel) }]
    }
  }
  const hasPreOrVec = obj['pre'] !== undefined || obj['vector'] !== undefined
  const primaryRaw = obj['pre'] ?? obj['vector'] ?? obj['post']
  const preParsed = readMolangVec3(primaryRaw)
  const postRaw = hasPreOrVec ? obj['post'] : undefined
  const dataPoint: KeyframeDataPoint =
    postRaw !== undefined
      ? {
          pre: convertBedrockVec3Channel(preParsed.vec, channel),
          post: convertBedrockVec3Channel(readMolangVec3(postRaw).vec, channel)
        }
      : { pre: convertBedrockVec3Channel(preParsed.vec, channel) }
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

function pushEffectEntry(
  keyframes: EffectKeyframe[],
  meta: { readonly channel: EffectTrack['channel']; readonly time: number },
  val: unknown
): void {
  if (typeof val === 'string') {
    keyframes.push({ id: `fx-${meta.channel}-${keyframes.length}`, time: meta.time, effect: val })
    return
  }
  const entry = asObject(val)
  if (!entry) return
  keyframes.push({
    id: `fx-${meta.channel}-${keyframes.length}`,
    time: meta.time,
    effect: readString(entry['effect']),
    ...(typeof entry['locator'] === 'string' ? { locator: entry['locator'] } : {}),
    ...(typeof entry['pre_effect_script'] === 'string'
      ? { preEffectScript: entry['pre_effect_script'] }
      : {})
  })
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
    if (Array.isArray(val)) {
      for (const item of val) pushEffectEntry(keyframes, { channel, time }, item)
      continue
    }
    pushEffectEntry(keyframes, { channel, time }, val)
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

const KNOWN_CLIP_KEYS = new Set([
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

function optStringField(val: unknown): string | undefined {
  return typeof val === 'string' || typeof val === 'number' ? String(val) : undefined
}

function collectClipExtraFields(raw: JsonObject): Readonly<Record<string, unknown>> | undefined {
  const extras: Record<string, unknown> = {}
  let hasExtra = false
  for (const [key, value] of Object.entries(raw)) {
    if (KNOWN_CLIP_KEYS.has(key) || value === undefined) continue
    extras[key] = JSON.parse(JSON.stringify(value)) as unknown
    hasExtra = true
  }
  return hasExtra ? extras : undefined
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
    const animTimeUpdate = optStringField(raw['anim_time_update'])
    const blendWeight = optStringField(raw['blend_weight'])
    const startDelay = optStringField(raw['start_delay'])
    const loopDelay = optStringField(raw['loop_delay'])
    const extraFields = collectClipExtraFields(raw)
    animations.push({
      id: name,
      name,
      loop: decodeLoopMode(raw['loop']),
      override: raw['override_previous_animation'] === true,
      length: readNumber(raw['animation_length']) ?? 0,
      snapping: 24,
      ...(animTimeUpdate !== undefined ? { animTimeUpdate } : {}),
      ...(blendWeight !== undefined ? { blendWeight } : {}),
      ...(startDelay !== undefined ? { startDelay } : {}),
      ...(loopDelay !== undefined ? { loopDelay } : {}),
      ...(extraFields ? { extraFields } : {}),
      tracks: decodeClipTracks(asObject(raw['bones']) ?? {}),
      effects: decodeClipEffects(raw)
    })
  }
  return { animations, diagnostics }
}
