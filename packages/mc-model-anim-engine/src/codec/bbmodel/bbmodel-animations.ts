/** .bbmodel 动画轨道、事件轨（sound/particle/timeline）与 Bezier 句柄编解码。 */
import {
  asObject,
  readNumber,
  readObjects,
  readString,
  type JsonObject
} from '@workbench/shared/jsonc'
import type {
  AnimationClip,
  BoneChannel,
  BoneTrack,
  EffectChannel,
  EffectKeyframe,
  EffectTrack,
  Keyframe,
  KeyframeDataPoint,
  MolangScalar,
  MolangVec3,
  Vec3
} from '../../ir'
import { invertMolang } from '../../molang'
import { cleanZero, parseBoneChannel, parseInterpolationMode, readVec3 } from '../codec-coords'

function readDpScalar(v: unknown): MolangScalar {
  if (typeof v === 'number') return v
  if (typeof v === 'string') {
    const n = Number(v)
    return v.trim() !== '' && Number.isFinite(n) ? n : v
  }
  return 0
}

function convertBbVec3(vec: MolangVec3, channel: BoneChannel, legacyInvert: boolean): MolangVec3 {
  if (!legacyInvert) return vec
  if (channel === 'position') return [invertMolang(vec[0]), vec[1], vec[2]]
  if (channel === 'rotation') return [invertMolang(vec[0]), invertMolang(vec[1]), vec[2]]
  return vec
}

function convertBezierValue(vec: Vec3, channel: BoneChannel, legacyInvert: boolean): Vec3 {
  if (!legacyInvert) return vec
  if (channel === 'position') return [cleanZero(-vec[0]), vec[1], vec[2]]
  if (channel === 'rotation') return [cleanZero(-vec[0]), cleanZero(-vec[1]), vec[2]]
  return vec
}

function parseBbDataPoints(
  kfRaw: JsonObject,
  channel: BoneChannel,
  legacyInvert: boolean
): KeyframeDataPoint[] {
  const rawDps = readObjects(kfRaw['data_points'])
  const dp0 = rawDps[0]
  if (!dp0) return []
  const toVec = (dp: JsonObject): MolangVec3 =>
    convertBbVec3(
      [readDpScalar(dp['x']), readDpScalar(dp['y']), readDpScalar(dp['z'])],
      channel,
      legacyInvert
    )
  return rawDps[1] ? [{ pre: toVec(dp0), post: toVec(rawDps[1]) }] : [{ pre: toVec(dp0) }]
}

function decodeBbBezierFields(
  kfRaw: JsonObject,
  channel: BoneChannel,
  legacyInvert: boolean
): Partial<Keyframe> {
  return {
    ...(Array.isArray(kfRaw['bezier_left_time'])
      ? { bezierLeftTime: readVec3(kfRaw['bezier_left_time']) }
      : {}),
    ...(Array.isArray(kfRaw['bezier_left_value'])
      ? {
          bezierLeftValue: convertBezierValue(
            readVec3(kfRaw['bezier_left_value']),
            channel,
            legacyInvert
          )
        }
      : {}),
    ...(Array.isArray(kfRaw['bezier_right_time'])
      ? { bezierRightTime: readVec3(kfRaw['bezier_right_time']) }
      : {}),
    ...(Array.isArray(kfRaw['bezier_right_value'])
      ? {
          bezierRightValue: convertBezierValue(
            readVec3(kfRaw['bezier_right_value']),
            channel,
            legacyInvert
          )
        }
      : {})
  }
}

function decodeBbKeyframe(
  kfRaw: JsonObject,
  ctx: { readonly channel: BoneChannel; readonly index: number; readonly legacyInvert: boolean }
): Keyframe {
  const { channel, index, legacyInvert } = ctx
  return {
    id: readString(kfRaw['uuid'], `kf-${index}`),
    time: readNumber(kfRaw['time']) ?? 0,
    interpolation: parseInterpolationMode(kfRaw['interpolation']),
    uniform: kfRaw['uniform'] === true,
    dataPoints: parseBbDataPoints(kfRaw, channel, legacyInvert),
    ...decodeBbBezierFields(kfRaw, channel, legacyInvert)
  }
}

function parseEffectChannel(val: unknown): EffectChannel | null {
  return val === 'sound' || val === 'particle' || val === 'timeline' ? val : null
}

function decodeBbEffectDataPoint(
  dp: JsonObject,
  ctx: { readonly ch: EffectChannel; readonly id: string; readonly time: number }
): EffectKeyframe {
  const effect =
    ctx.ch === 'timeline'
      ? readString(dp['script'], readString(dp['effect']))
      : readString(dp['effect'])
  const script =
    ctx.ch !== 'timeline' ? readString(dp['script'], readString(dp['pre_effect_script'])) : ''
  const locator = readString(dp['locator'])
  return {
    id: ctx.id,
    time: ctx.time,
    effect,
    ...(locator ? { locator } : {}),
    ...(script ? { preEffectScript: script } : {})
  }
}

function decodeBbEffectAnimator(
  animObj: JsonObject,
  grouped: Map<EffectChannel, EffectKeyframe[]>
): void {
  for (const kfRaw of readObjects(animObj['keyframes'])) {
    const ch = parseEffectChannel(readString(kfRaw['channel']))
    if (!ch) continue
    const time = readNumber(kfRaw['time']) ?? 0
    const baseId = readString(kfRaw['uuid'], `fx-${ch}-${grouped.get(ch)?.length ?? 0}`)
    const dps = readObjects(kfRaw['data_points'])
    const list = grouped.get(ch) ?? []
    dps.forEach((dp, i) => {
      const id = dps.length > 1 ? `${baseId}-${i}` : baseId
      list.push(decodeBbEffectDataPoint(dp, { ch, id, time }))
    })
    grouped.set(ch, list)
  }
}

function decodeBbAnimatorTracks(animObj: JsonObject, legacyInvert: boolean): BoneTrack[] {
  const boneName = readString(animObj['name'])
  const rotationGlobal = animObj['rotation_global'] === true
  const quaternionInterpolation = animObj['quaternion_interpolation'] === true
  const grouped = new Map<BoneChannel, Keyframe[]>()
  for (const kfRaw of readObjects(animObj['keyframes'])) {
    const ch = parseBoneChannel(readString(kfRaw['channel']))
    if (!ch) continue
    const list = grouped.get(ch) ?? []
    list.push(decodeBbKeyframe(kfRaw, { channel: ch, index: list.length, legacyInvert }))
    grouped.set(ch, list)
  }
  return [...grouped.entries()].map(([channel, keyframes]) => ({
    boneName,
    channel,
    ...(rotationGlobal ? { rotationGlobal: true } : {}),
    ...(quaternionInterpolation ? { quaternionInterpolation: true } : {}),
    keyframes
  }))
}

export function decodeBbAnimations(raw: unknown, legacyInvert: boolean): AnimationClip[] {
  return readObjects(raw).map((a, idx) => {
    const animators = asObject(a['animators']) ?? {}
    const tracks: BoneTrack[] = []
    const fxGrouped = new Map<EffectChannel, EffectKeyframe[]>()
    for (const val of Object.values(animators)) {
      const obj = asObject(val)
      if (!obj) continue
      if (readString(obj['type']) === 'effect') {
        decodeBbEffectAnimator(obj, fxGrouped)
      } else {
        tracks.push(...decodeBbAnimatorTracks(obj, legacyInvert))
      }
    }
    const effects: EffectTrack[] = [...fxGrouped.entries()].map(([channel, keyframes]) => ({
      channel,
      keyframes: [...keyframes].sort((x, y) => x.time - y.time)
    }))
    return {
      id: readString(a['uuid'], `anim-${idx}`),
      name: readString(a['name'], `animation_${idx}`),
      loop: a['loop'] === 'loop' ? 'loop' : a['loop'] === 'hold' ? 'hold_on_last_frame' : 'once',
      override: a['override'] === true,
      length: readNumber(a['length']) ?? 0,
      snapping: readNumber(a['snapping']) ?? 24,
      tracks,
      effects
    }
  })
}

function serializeBbKeyframe(kf: Keyframe, channel: BoneChannel): Record<string, unknown> {
  return {
    uuid: kf.id,
    channel,
    time: kf.time,
    interpolation: kf.interpolation,
    uniform: kf.uniform,
    data_points: kf.dataPoints.flatMap((dp) =>
      dp.post
        ? [
            { x: dp.pre[0], y: dp.pre[1], z: dp.pre[2] },
            { x: dp.post[0], y: dp.post[1], z: dp.post[2] }
          ]
        : [{ x: dp.pre[0], y: dp.pre[1], z: dp.pre[2] }]
    ),
    ...(kf.bezierLeftTime ? { bezier_left_time: [...kf.bezierLeftTime] } : {}),
    ...(kf.bezierLeftValue ? { bezier_left_value: [...kf.bezierLeftValue] } : {}),
    ...(kf.bezierRightTime ? { bezier_right_time: [...kf.bezierRightTime] } : {}),
    ...(kf.bezierRightValue ? { bezier_right_value: [...kf.bezierRightValue] } : {})
  }
}

function serializeBbEffectsAnimator(
  effects: readonly EffectTrack[]
): Record<string, unknown> | null {
  const keyframes: Record<string, unknown>[] = []
  for (const track of effects) {
    for (const kf of track.keyframes) {
      const dp =
        track.channel === 'timeline'
          ? { script: kf.effect }
          : {
              effect: kf.effect,
              ...(kf.locator ? { locator: kf.locator } : {}),
              ...(kf.preEffectScript ? { script: kf.preEffectScript } : {})
            }
      keyframes.push({
        uuid: kf.id,
        channel: track.channel,
        time: kf.time,
        data_points: [dp]
      })
    }
  }
  if (keyframes.length === 0) return null
  return { name: 'Effects', type: 'effect', keyframes }
}

export function serializeBbAnimation(a: AnimationClip): Record<string, unknown> {
  const animators: Record<string, unknown> = {}
  const byBone = new Map<
    string,
    {
      rotationGlobal: boolean
      quaternionInterpolation: boolean
      keyframes: Record<string, unknown>[]
    }
  >()
  for (const tr of a.tracks) {
    let entry = byBone.get(tr.boneName)
    if (!entry) {
      entry = { rotationGlobal: false, quaternionInterpolation: false, keyframes: [] }
      byBone.set(tr.boneName, entry)
    }
    if (tr.rotationGlobal) entry.rotationGlobal = true
    if (tr.quaternionInterpolation) entry.quaternionInterpolation = true
    for (const kf of tr.keyframes) entry.keyframes.push(serializeBbKeyframe(kf, tr.channel))
  }
  let idx = 0
  for (const [boneName, entry] of byBone.entries()) {
    animators[`anim-${idx++}`] = {
      name: boneName,
      type: 'bone',
      ...(entry.rotationGlobal ? { rotation_global: true } : {}),
      ...(entry.quaternionInterpolation ? { quaternion_interpolation: true } : {}),
      keyframes: entry.keyframes
    }
  }
  const fxAnimator = serializeBbEffectsAnimator(a.effects)
  if (fxAnimator) animators['effects'] = fxAnimator
  return {
    uuid: a.id,
    name: a.name,
    loop: a.loop === 'hold_on_last_frame' ? 'hold' : a.loop,
    override: a.override,
    length: a.length,
    snapping: a.snapping,
    animators
  }
}
