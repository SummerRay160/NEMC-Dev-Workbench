/** .bbmodel 动画轨道、关键帧数据点折叠与 Bezier 句柄编解码辅助函数。 */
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
  InterpolationMode,
  Keyframe,
  KeyframeDataPoint,
  MolangScalar,
  MolangVec3,
  Vec3
} from '../ir'
import { invertMolang } from '../molang'
import { cleanZero, readVec3 } from './helpers'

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
  const interp = readString(kfRaw['interpolation'], 'linear') as InterpolationMode
  return {
    id: readString(kfRaw['uuid'], `kf-${index}`),
    time: readNumber(kfRaw['time']) ?? 0,
    interpolation: interp || 'linear',
    uniform: kfRaw['uniform'] === true,
    dataPoints: parseBbDataPoints(kfRaw, channel, legacyInvert),
    ...decodeBbBezierFields(kfRaw, channel, legacyInvert)
  }
}

function decodeBbAnimatorTracks(animObj: JsonObject, legacyInvert: boolean): BoneTrack[] {
  const boneName = readString(animObj['name'])
  const rotationGlobal = animObj['rotation_global'] === true
  const quaternionInterpolation = animObj['quaternion_interpolation'] === true
  const grouped = new Map<BoneChannel, Keyframe[]>()
  for (const kfRaw of readObjects(animObj['keyframes'])) {
    const ch = readString(kfRaw['channel']) as BoneChannel
    if (ch !== 'position' && ch !== 'rotation' && ch !== 'scale') continue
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
    const tracks = Object.values(animators).flatMap((val) => {
      const obj = asObject(val)
      return obj ? decodeBbAnimatorTracks(obj, legacyInvert) : []
    })
    return {
      id: readString(a['uuid'], `anim-${idx}`),
      name: readString(a['name'], `animation_${idx}`),
      loop: a['loop'] === 'loop' ? 'loop' : a['loop'] === 'hold' ? 'hold_on_last_frame' : 'once',
      override: a['override'] === true,
      length: readNumber(a['length']) ?? 0,
      snapping: readNumber(a['snapping']) ?? 24,
      tracks,
      effects: []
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

export function serializeBbAnimation(a: AnimationClip): Record<string, unknown> {
  return {
    uuid: a.id,
    name: a.name,
    loop: a.loop === 'hold_on_last_frame' ? 'hold' : a.loop,
    override: a.override,
    length: a.length,
    snapping: a.snapping,
    animators: Object.fromEntries(
      a.tracks.map((tr, i) => [
        `anim-${i}`,
        {
          name: tr.boneName,
          type: 'bone',
          ...(tr.rotationGlobal ? { rotation_global: true } : {}),
          ...(tr.quaternionInterpolation ? { quaternion_interpolation: true } : {}),
          keyframes: tr.keyframes.map((kf) => serializeBbKeyframe(kf, tr.channel))
        }
      ])
    )
  }
}
