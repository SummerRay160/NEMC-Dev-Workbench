/** 模型骨骼 OBB 提取、物理模拟烘焙与可撤销关键帧写回辅助函数。 */
import {
  convertWorldSamplesToLocalDelta,
  DEFAULT_PX_PER_METER,
  eulerFromQuat,
  findBoneNode,
  getFormatProfile,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  unbakeSamplesToBoneTracks,
  unwrapEulerPair,
  vec3Add,
  vec3Sub,
  type AnimationClip,
  type BoneTrack,
  type EulerOrder,
  type ModelFormatProfile,
  type PhysicsObbBodySpec,
  type PhysicsSimulationRequest,
  type PhysicsStepSample,
  type PhysicsWorldConfig,
  type PhysicsWorldPort,
  type SceneDocument,
  type StanceBasePoseConfig,
  type UnbakeTracksResult,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import { buildPhysicsObbSpecFromBone, computeBoneObbBounds } from './physics-obb-spec'

export { buildPhysicsObbSpecFromBone, computeBoneObbBounds }

export interface PhysicsBakeMetadata {
  readonly boneName: string
  readonly gravity: Vec3
  readonly groundY: number
  readonly initialLinearVel: Vec3
  readonly initialAngularVel: Vec3
  readonly restitution: number
  readonly friction: number
  readonly linearDamping: number
  readonly angularDamping: number
  readonly posTolerance: number
  readonly rotToleranceDeg: number
  readonly keyframeCount: number
}

export interface PhysicsBoneBakeResult {
  readonly samples: readonly PhysicsStepSample[]
  readonly unbaked: UnbakeTracksResult
  readonly updatedClip: AnimationClip
  readonly metadata: PhysicsBakeMetadata
}

function mergeChannelFromLaunch(
  existing: BoneTrack | undefined,
  incoming: BoneTrack,
  launchTimeSec: number
): BoneTrack {
  if (launchTimeSec <= 1e-4 || !existing) return incoming
  const kept = existing.keyframes.filter((kf) => kf.time < launchTimeSec - 1e-4)
  const normalized = incoming.keyframes.map((kf, idx) =>
    idx === 0 && kf.time < launchTimeSec - 1e-4
      ? { ...kf, time: Number(launchTimeSec.toFixed(4)) }
      : kf
  )
  return {
    boneName: existing.boneName,
    channel: incoming.channel,
    keyframes: [...kept, ...normalized].sort((a, b) => a.time - b.time)
  }
}

/** 将抽稀后的位置/旋转轨道按 launchTimeSec 不可变合并回动画剪辑（保留起抛前关键帧），支持单步撤销提交。 */
export function applyBakedTracksToClip(opts: {
  readonly clip: AnimationClip
  readonly posTrack: BoneTrack
  readonly rotTrack: BoneTrack
  readonly launchTimeSec?: number
  readonly forceEulerRot?: boolean
}): AnimationClip {
  const launch = Math.max(0, opts.launchTimeSec ?? 0)
  const targetLower = opts.posTrack.boneName.toLowerCase()
  const existingPos = opts.clip.tracks.find(
    (tr) => tr.boneName.toLowerCase() === targetLower && tr.channel === 'position'
  )
  const existingRot = opts.clip.tracks.find(
    (tr) => tr.boneName.toLowerCase() === targetLower && tr.channel === 'rotation'
  )
  const nextPos = mergeChannelFromLaunch(existingPos, opts.posTrack, launch)
  const mergedRot = mergeChannelFromLaunch(existingRot, opts.rotTrack, launch)
  const nextRot =
    opts.forceEulerRot === true ? { ...mergedRot, quaternionInterpolation: false } : mergedRot
  const kept = opts.clip.tracks.filter(
    (tr) =>
      !(
        tr.boneName.toLowerCase() === targetLower &&
        (tr.channel === 'position' || tr.channel === 'rotation')
      )
  )
  const nextTracks = [...kept, nextPos, nextRot]
  const lastPosTime = nextPos.keyframes[nextPos.keyframes.length - 1]?.time ?? 0
  const lastRotTime = nextRot.keyframes[nextRot.keyframes.length - 1]?.time ?? 0
  return {
    ...opts.clip,
    length: Math.max(opts.clip.length, lastPosTime, lastRotTime),
    tracks: nextTracks
  }
}

function resolveStaticCompensation(opts: {
  readonly doc: SceneDocument
  readonly boneName: string
  readonly eulerOrder: EulerOrder
  readonly useQuatFk: boolean
}): {
  readonly staticRot: Vec3
  readonly staticQuat: readonly [number, number, number, number] | null
} {
  if (opts.useQuatFk) return { staticRot: [0, 0, 0], staticQuat: null }
  const bone = findBoneNode(opts.doc, opts.boneName)
  const staticRot: Vec3 = bone?.rotation ?? [0, 0, 0]
  const hasStatic = Math.abs(staticRot[0]) + Math.abs(staticRot[1]) + Math.abs(staticRot[2]) > 1e-6
  return {
    staticRot,
    staticQuat: hasStatic ? quatFromEuler(staticRot, opts.eulerOrder) : null
  }
}

function unwrapLocalSampleStep(opts: {
  readonly prevTotalEuler: Vec3
  readonly staticRot: Vec3
  readonly staticQuat: NonNullable<ReturnType<typeof resolveStaticCompensation>['staticQuat']>
  readonly deltaQuat: ReturnType<typeof quatFromEuler>
  readonly eulerOrder: EulerOrder
}): { readonly totalEuler: Vec3; readonly animEuler: Vec3 } {
  const rawTotal = eulerFromQuat(
    quatNormalize(quatMultiply(opts.staticQuat, opts.deltaQuat)),
    opts.eulerOrder
  )
  const totalEuler = unwrapEulerPair(opts.prevTotalEuler, rawTotal, opts.eulerOrder)
  return { totalEuler, animEuler: vec3Sub(totalEuler, opts.staticRot) }
}

interface ToLocalStepSamplesOpts {
  readonly samples: readonly PhysicsStepSample[]
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly boneName: string
  readonly eulerOrder: EulerOrder
  readonly launchTimeSec: number
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly useQuatFk: boolean
}

function toLocalStepSamples(opts: ToLocalStepSamplesOpts): {
  readonly localSamples: readonly PhysicsStepSample[]
  readonly usedEulerComp: boolean
  readonly precomputedEulers?: readonly Vec3[]
} {
  const deltas = convertWorldSamplesToLocalDelta({
    doc: opts.doc,
    boneName: opts.boneName,
    samples: opts.samples.map((s) => ({
      time: s.time,
      position: s.position,
      rotationQuat: s.quaternion
    })),
    baseClip: opts.clip,
    stanceBasePose: opts.stanceBasePose,
    eulerOrder: opts.eulerOrder,
    launchTimeSec: opts.launchTimeSec
  })
  const { staticRot, staticQuat } = resolveStaticCompensation(opts)
  let prevTotalEuler: Vec3 = vec3Add(staticRot, deltas[0]?.rotationDeltaDeg ?? [0, 0, 0])
  const animEulers: Vec3[] = []
  const localSamples = opts.samples.map((s, idx) => {
    const d = deltas[idx]
    if (!d) {
      animEulers.push(vec3Sub(prevTotalEuler, staticRot))
      return s
    }
    const deltaQuat = quatFromEuler(d.rotationDeltaDeg, opts.eulerOrder)
    if (!staticQuat) {
      return { ...s, time: d.time, position: d.positionDelta, quaternion: deltaQuat }
    }
    const step = unwrapLocalSampleStep({
      prevTotalEuler,
      staticRot,
      staticQuat,
      deltaQuat,
      eulerOrder: opts.eulerOrder
    })
    prevTotalEuler = step.totalEuler
    animEulers.push(step.animEuler)
    return {
      ...s,
      time: d.time,
      position: d.positionDelta,
      quaternion: quatFromEuler(step.animEuler, opts.eulerOrder)
    }
  })
  return {
    localSamples,
    usedEulerComp: staticQuat !== null,
    precomputedEulers: staticQuat !== null ? animEulers : undefined
  }
}

function buildPhysicsBakeMetadata(opts: {
  readonly boneName: string
  readonly world: PhysicsWorldConfig
  readonly body: PhysicsObbBodySpec
  readonly posTolerance: number
  readonly rotToleranceDeg: number
  readonly keyframeCount: number
}): PhysicsBakeMetadata {
  return {
    boneName: opts.boneName,
    gravity: opts.world.gravity,
    groundY: opts.world.groundY,
    initialLinearVel: opts.body.initialLinearVel,
    initialAngularVel: opts.body.initialAngularVel,
    restitution: opts.body.restitution,
    friction: opts.body.friction,
    linearDamping: opts.body.linearDamping,
    angularDamping: opts.body.angularDamping,
    posTolerance: opts.posTolerance,
    rotToleranceDeg: opts.rotToleranceDeg,
    keyframeCount: opts.keyframeCount
  }
}

function unbakeAndCommitPhysicsTracks(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly boneName: string
  readonly world: PhysicsWorldConfig
  readonly body: PhysicsObbBodySpec
  readonly samples: readonly PhysicsStepSample[]
  readonly localSamples: readonly PhysicsStepSample[]
  readonly precomputedEulers?: readonly Vec3[]
  readonly eulerOrder: EulerOrder
  readonly launchTimeSec: number
  readonly usedEulerComp: boolean
  readonly posTolerance: number
  readonly rotToleranceDeg: number
  readonly fps?: number
}): PhysicsBoneBakeResult {
  const unbaked = unbakeSamplesToBoneTracks({
    samples: opts.localSamples,
    precomputedEulers: opts.precomputedEulers,
    boneName: opts.boneName,
    eulerOrder: opts.eulerOrder,
    posTolerance: opts.posTolerance,
    rotToleranceDeg: opts.rotToleranceDeg,
    fps: opts.fps,
    fitCurves: true
  })
  const updatedClip = applyBakedTracksToClip({
    clip: opts.clip,
    posTrack: unbaked.posTrack,
    rotTrack: unbaked.rotTrack,
    launchTimeSec: opts.launchTimeSec,
    forceEulerRot: opts.usedEulerComp
  })
  const metadata = buildPhysicsBakeMetadata({
    boneName: opts.boneName,
    world: opts.world,
    body: opts.body,
    posTolerance: opts.posTolerance,
    rotToleranceDeg: opts.rotToleranceDeg,
    keyframeCount: unbaked.keyframeCount
  })
  return { samples: opts.samples, unbaked, updatedClip, metadata }
}

/** 驱动 PhysicsWorldPort 运行模拟、抽稀拟合轨迹并生成可写回时间轴的动画剪辑与参数快照。 */
export async function simulateAndBakeBonePhysics(opts: {
  readonly port: PhysicsWorldPort
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly boneName: string
  readonly world: PhysicsWorldConfig
  readonly body: PhysicsObbBodySpec
  readonly maxDurationSec: number
  readonly launchTimeSec?: number
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly profile?: ModelFormatProfile
  readonly dt?: number
  readonly posTolerance?: number
  readonly rotToleranceDeg?: number
  readonly fps?: number
}): Promise<PhysicsBoneBakeResult> {
  const launchTimeSec = Math.max(0, opts.launchTimeSec ?? 0)
  const req: PhysicsSimulationRequest = {
    world: { pxPerMeter: DEFAULT_PX_PER_METER, ...opts.world },
    body: opts.body,
    maxDurationSec: opts.maxDurationSec,
    dt: opts.dt ?? 1 / 60
  }
  const samples = await opts.port.simulateObbBody(req)
  const effectiveProfile = opts.profile ?? getFormatProfile(opts.doc.formatId)
  const eulerOrder = effectiveProfile.eulerOrder
  const useQuatFk = Boolean(
    opts.stanceBasePose?.enabled || effectiveProfile.quaternionInterpolation
  )
  const { localSamples, usedEulerComp, precomputedEulers } = toLocalStepSamples({
    samples,
    doc: opts.doc,
    clip: opts.clip,
    boneName: opts.boneName,
    eulerOrder,
    launchTimeSec,
    stanceBasePose: opts.stanceBasePose,
    useQuatFk
  })
  return unbakeAndCommitPhysicsTracks({
    doc: opts.doc,
    clip: opts.clip,
    boneName: opts.boneName,
    world: req.world,
    body: opts.body,
    samples,
    localSamples,
    precomputedEulers,
    eulerOrder,
    launchTimeSec,
    usedEulerComp,
    posTolerance: opts.posTolerance ?? 0.2,
    rotToleranceDeg: opts.rotToleranceDeg ?? 1.0,
    fps: opts.fps
  })
}
