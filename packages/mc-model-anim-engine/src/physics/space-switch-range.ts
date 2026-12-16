/** 骨骼变换空间区间烘焙辅助：支持区间采样、世界/父覆盖锁定、唯一关键帧编号与剪辑时长扩展。 */
import { unwrapEulerPair } from '../animation'
import type {
  AnimationClip,
  BoneChannel,
  BoneGroupNode,
  BoneTrack,
  EulerOrder,
  Keyframe,
  SceneDocument,
  Vec3,
  Vec4
} from '../ir'
import { solveSceneForwardKinematics, type FkBonePoseInput } from '../math'
import { getFormatProfile } from '../profile'

export type BoneTransformSpace =
  'local' | 'world' | { readonly kind: 'parent_override'; readonly parentBoneName: string }

export interface SpaceSwitchOptions {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly boneName: string
  readonly time: number
  readonly fromSpace: BoneTransformSpace
  readonly toSpace: BoneTransformSpace
  readonly basePoses?: ReadonlyMap<string, FkBonePoseInput>
  readonly eulerOrder?: EulerOrder
}

export interface SpaceSwitchResult {
  readonly position: Vec3
  readonly rotationDeg: Vec3
  readonly worldPos: Vec3
  readonly worldQuat: Vec4
}

export interface BakeSpaceRangeOptions {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly boneName: string
  readonly startTime: number
  readonly endTime: number
  readonly fromSpace: BoneTransformSpace
  readonly toSpace: BoneTransformSpace
  readonly fps?: number
  readonly referenceTime?: number
  readonly basePoses?: ReadonlyMap<string, FkBonePoseInput>
  readonly eulerOrder?: EulerOrder
}

export interface SpaceSwitchRangeDeps {
  readonly findBoneNode: (doc: SceneDocument, boneName: string) => BoneGroupNode | null
  readonly findFkByName: (
    fkMap: ReturnType<typeof solveSceneForwardKinematics>,
    boneName: string
  ) => ReturnType<ReturnType<typeof solveSceneForwardKinematics>['get']>
  readonly mergePoses: (opts: {
    readonly clip: AnimationClip
    readonly time: number
    readonly doc: SceneDocument
    readonly basePoses?: ReadonlyMap<string, FkBonePoseInput>
    readonly eulerOrder?: EulerOrder
  }) => Map<string, FkBonePoseInput>
  readonly convertWorldToTargetSpace: (ctx: {
    readonly doc: SceneDocument
    readonly fkMap: ReturnType<typeof solveSceneForwardKinematics>
    readonly boneNode: BoneGroupNode
    readonly boneFk: ReturnType<ReturnType<typeof solveSceneForwardKinematics>['get']>
    readonly worldPos: Vec3
    readonly worldQuat: readonly [number, number, number, number]
    readonly toSpace: BoneTransformSpace
    readonly order: EulerOrder
  }) => SpaceSwitchResult
  readonly switchBoneTransformSpace: (opts: SpaceSwitchOptions) => SpaceSwitchResult
}

const round4 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(4)))
let spaceKfSeq = 0

function buildSampleTimes(start: number, end: number, fps: number): number[] {
  const lo = Math.min(start, end)
  const hi = Math.max(start, end)
  if (Math.abs(hi - lo) <= 1e-6) return [lo]
  const step = 1 / Math.max(1, fps)
  const times: number[] = []
  const count = Math.max(1, Math.round((hi - lo) / step))
  for (let i = 0; i <= count; i++) {
    const t = i === count ? hi : Number((lo + i * step).toFixed(6))
    if (t <= hi + 1e-6) times.push(Math.min(hi, t))
  }
  return times
}

function replaceTrackRange(
  clip: AnimationClip,
  opts: {
    readonly boneName: string
    readonly channel: BoneChannel
    readonly startTime: number
    readonly endTime: number
    readonly inserted: readonly Keyframe[]
  }
): AnimationClip {
  const lower = opts.boneName.toLowerCase()
  const idx = clip.tracks.findIndex(
    (tr) => tr.boneName.toLowerCase() === lower && tr.channel === opts.channel
  )
  const existing = idx >= 0 ? clip.tracks[idx] : undefined
  const kept = (existing?.keyframes ?? []).filter(
    (k) => k.time < opts.startTime - 1e-6 || k.time > opts.endTime + 1e-6
  )
  const merged = [...kept, ...opts.inserted].sort((a, b) => a.time - b.time)
  const nextTrack: BoneTrack = {
    boneName: existing?.boneName ?? opts.boneName,
    channel: opts.channel,
    keyframes: merged
  }
  const tracks =
    idx >= 0
      ? clip.tracks.map((tr, i) => (i === idx ? nextTrack : tr))
      : [...clip.tracks, nextTrack]
  return { ...clip, tracks }
}

function convertWorldAtTime(
  opts: BakeSpaceRangeOptions,
  deps: SpaceSwitchRangeDeps,
  ctx: {
    readonly boneNode: BoneGroupNode
    readonly lockedWorld: SpaceSwitchResult
    readonly t: number
    readonly order: EulerOrder
  }
): SpaceSwitchResult {
  const poses = deps.mergePoses({
    clip: opts.clip,
    time: ctx.t,
    doc: opts.doc,
    basePoses: opts.basePoses,
    eulerOrder: ctx.order
  })
  const fkMap = solveSceneForwardKinematics(opts.doc, { poses, eulerOrder: ctx.order })
  return deps.convertWorldToTargetSpace({
    doc: opts.doc,
    fkMap,
    boneNode: ctx.boneNode,
    boneFk: deps.findFkByName(fkMap, ctx.boneNode.name),
    worldPos: ctx.lockedWorld.worldPos,
    worldQuat: ctx.lockedWorld.worldQuat,
    toSpace: opts.toSpace,
    order: ctx.order
  })
}

function pushSampleKeyframePair(
  out: { readonly posKfs: Keyframe[]; readonly rotKfs: Keyframe[] },
  sample: { readonly t: number; readonly position: Vec3; readonly rotDeg: Vec3 }
): void {
  const seq = ++spaceKfSeq
  const tMs = Math.round(sample.t * 1000)
  out.posKfs.push({
    id: `kf_sp_pos_${tMs}_${seq}`,
    time: sample.t,
    interpolation: 'linear',
    uniform: false,
    dataPoints: [
      {
        pre: [round4(sample.position[0]), round4(sample.position[1]), round4(sample.position[2])]
      }
    ]
  })
  out.rotKfs.push({
    id: `kf_sp_rot_${tMs}_${seq}`,
    time: sample.t,
    interpolation: 'linear',
    uniform: false,
    dataPoints: [
      { pre: [round4(sample.rotDeg[0]), round4(sample.rotDeg[1]), round4(sample.rotDeg[2])] }
    ]
  })
}

function sampleRangeKeyframes(ctx: {
  readonly opts: BakeSpaceRangeOptions
  readonly deps: SpaceSwitchRangeDeps
  readonly boneNode: BoneGroupNode
  readonly times: readonly number[]
  readonly order: EulerOrder
}): { readonly posKfs: Keyframe[]; readonly rotKfs: Keyframe[] } {
  const { opts, deps, boneNode, times, order } = ctx
  const lockedWorld =
    opts.referenceTime !== undefined
      ? deps.switchBoneTransformSpace({
          doc: opts.doc,
          clip: opts.clip,
          boneName: boneNode.name,
          time: opts.referenceTime,
          fromSpace: opts.fromSpace,
          toSpace: 'world',
          basePoses: opts.basePoses,
          eulerOrder: order
        })
      : null
  const out = { posKfs: [] as Keyframe[], rotKfs: [] as Keyframe[] }
  let prevRot: Vec3 | null = null
  for (const t of times) {
    const res = lockedWorld
      ? convertWorldAtTime(opts, deps, { boneNode, lockedWorld, t, order })
      : deps.switchBoneTransformSpace({
          doc: opts.doc,
          clip: opts.clip,
          boneName: boneNode.name,
          time: t,
          fromSpace: opts.fromSpace,
          toSpace: opts.toSpace,
          basePoses: opts.basePoses,
          eulerOrder: order
        })
    const rotDeg: Vec3 = prevRot
      ? unwrapEulerPair(prevRot, res.rotationDeg, order)
      : res.rotationDeg
    prevRot = rotDeg
    pushSampleKeyframePair(out, { t, position: res.position, rotDeg })
  }
  return out
}

/** 在时间区间内烘焙空间切换轨迹，保持世界空间锁定或父空间跟随并解缠欧拉角。 */
export function runBakeBoneTransformSpaceRange(
  opts: BakeSpaceRangeOptions,
  deps: SpaceSwitchRangeDeps
): AnimationClip {
  const boneNode = deps.findBoneNode(opts.doc, opts.boneName)
  if (!boneNode) return opts.clip
  const order = opts.eulerOrder ?? getFormatProfile(opts.doc.formatId).eulerOrder
  const lo = Math.min(opts.startTime, opts.endTime)
  const hi = Math.max(opts.startTime, opts.endTime)
  const times = buildSampleTimes(lo, hi, opts.fps ?? Math.max(24, opts.clip.snapping || 30))
  const { posKfs, rotKfs } = sampleRangeKeyframes({ opts, deps, boneNode, times, order })
  const withPos = replaceTrackRange(opts.clip, {
    boneName: boneNode.name,
    channel: 'position',
    startTime: lo,
    endTime: hi,
    inserted: posKfs
  })
  const withRot = replaceTrackRange(withPos, {
    boneName: boneNode.name,
    channel: 'rotation',
    startTime: lo,
    endTime: hi,
    inserted: rotKfs
  })
  return { ...withRot, length: Math.max(opts.clip.length, hi) }
}
