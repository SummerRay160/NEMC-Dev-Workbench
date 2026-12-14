/** 时间轴姿态采样插帧辅助：评估当前复合姿态并剥离战斗站姿与叠加层基准。 */
import {
  eulerFromQuat,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  solveSceneForwardKinematics,
  subtractStanceFromBoneDelta,
  vec3Sub,
  type AnimationBlendLayer,
  type AnimationClip,
  type BoneChannel,
  type EulerOrder,
  type Keyframe,
  type ModelFormatProfile,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import {
  evaluateComposedAnimPoses,
  type EvaluatedBonePose
} from '../composables/animation-pose-eval'

interface SamplePoseKeyframeOptions {
  readonly doc?: SceneDocument | null
  readonly clip: AnimationClip | null
  readonly currentTime: number
  readonly boneName: string
  readonly channel: BoneChannel
  readonly vars?: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile | null
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly basePoses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly additiveBase?: EvaluatedBonePose
}

const round4 = (n: number): number => Number(n.toFixed(4))
const roundVec3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])]

function findPoseForBone(
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  boneName: string
): EvaluatedBonePose | undefined {
  const direct = poses.get(boneName)
  if (direct) return direct
  const lower = boneName.toLowerCase()
  for (const [k, v] of poses.entries()) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}

function extractRawChannelVec(
  pose: EvaluatedBonePose | undefined,
  channel: BoneChannel,
  order: EulerOrder
): Vec3 {
  if (channel === 'position') return pose?.position ?? [0, 0, 0]
  if (channel === 'scale') return pose?.scale ?? [1, 1, 1]
  if (pose?.rotationDeg) return pose.rotationDeg
  return pose?.rotationQuat ? eulerFromQuat(pose.rotationQuat, order) : [0, 0, 0]
}

function findStanceEntry(boneName: string, stance: StanceBasePoseConfig) {
  const lower = boneName.toLowerCase()
  return (
    stance.boneOffsets[boneName] ??
    Object.entries(stance.boneOffsets).find(([k]) => k.toLowerCase() === lower)?.[1]
  )
}

function stripStanceForChannel(opts: {
  readonly boneName: string
  readonly channel: BoneChannel
  readonly vec: Vec3
  readonly order: EulerOrder
  readonly stanceBasePose?: StanceBasePoseConfig
}): Vec3 {
  const stance = opts.stanceBasePose
  if (!stance?.enabled || opts.channel === 'scale') return opts.vec
  const entry = findStanceEntry(opts.boneName, stance)
  if (opts.channel === 'position' && entry?.position) {
    return (
      subtractStanceFromBoneDelta(opts.boneName, { position: opts.vec }, stance).position ??
      opts.vec
    )
  }
  if (opts.channel === 'rotation' && entry?.rotation) {
    const sub = subtractStanceFromBoneDelta(
      opts.boneName,
      { rotationQuat: quatFromEuler(opts.vec, opts.order), eulerOrder: opts.order },
      stance
    )
    return sub.rotationDeg ?? opts.vec
  }
  return opts.vec
}

function stripAdditiveForChannel(opts: {
  readonly channel: BoneChannel
  readonly vec: Vec3
  readonly order: EulerOrder
  readonly addPose?: EvaluatedBonePose
}): Vec3 {
  const { addPose } = opts
  if (!addPose) return opts.vec
  if (opts.channel === 'position') {
    return addPose.position ? vec3Sub(opts.vec, addPose.position) : opts.vec
  }
  if (opts.channel === 'scale') {
    return addPose.scale
      ? [
          Math.max(0.01, opts.vec[0] / Math.max(1e-4, addPose.scale[0])),
          Math.max(0.01, opts.vec[1] / Math.max(1e-4, addPose.scale[1])),
          Math.max(0.01, opts.vec[2] / Math.max(1e-4, addPose.scale[2]))
        ]
      : opts.vec
  }
  const qAdd =
    addPose.rotationQuat ??
    (addPose.rotationDeg ? quatFromEuler(addPose.rotationDeg, opts.order) : null)
  if (!qAdd) return opts.vec
  const qConj: Vec4 = [-qAdd[0], -qAdd[1], -qAdd[2], qAdd[3]]
  return eulerFromQuat(
    quatNormalize(quatMultiply(quatFromEuler(opts.vec, opts.order), qConj)),
    opts.order
  )
}

function resolveAddPose(opts: SamplePoseKeyframeOptions): EvaluatedBonePose | undefined {
  if (opts.additiveBase) return opts.additiveBase
  const addLayers = opts.layers?.filter((l) => l.additive)
  if (!addLayers?.length) return undefined
  const poses = evaluateComposedAnimPoses({
    clip: null,
    timeSec: opts.currentTime,
    vars: opts.vars ?? {},
    doc: opts.doc ?? undefined,
    profile: opts.profile ?? undefined,
    layers: addLayers
  })
  return findPoseForBone(poses, opts.boneName)
}

function isTrackRotationGlobal(
  clip: AnimationClip | null,
  boneName: string,
  channel: BoneChannel
): boolean {
  if (!clip || channel !== 'rotation') return false
  const lower = boneName.toLowerCase()
  return (
    clip.tracks.find((tr) => tr.channel === 'rotation' && tr.boneName.toLowerCase() === lower)
      ?.rotationGlobal === true
  )
}

function buildLocalStrippedPosesForGlobal(opts: {
  readonly poses: ReadonlyMap<string, EvaluatedBonePose>
  readonly boneName: string
  readonly order: EulerOrder
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly addPose?: EvaluatedBonePose
}): Map<string, EvaluatedBonePose> {
  const targetLower = opts.boneName.toLowerCase()
  const out = new Map<string, EvaluatedBonePose>()
  for (const [name, pose] of opts.poses.entries()) {
    let nextPose: EvaluatedBonePose = opts.stanceBasePose?.enabled
      ? subtractStanceFromBoneDelta(name, pose, opts.stanceBasePose)
      : pose
    if (name.toLowerCase() === targetLower && opts.addPose) {
      const vec = extractRawChannelVec(nextPose, 'rotation', opts.order)
      const strippedDeg = stripAdditiveForChannel({
        channel: 'rotation',
        vec,
        order: opts.order,
        addPose: opts.addPose
      })
      nextPose = {
        ...nextPose,
        rotationDeg: strippedDeg,
        rotationQuat: quatFromEuler(strippedDeg, opts.order)
      }
    }
    out.set(name, nextPose)
  }
  return out
}

function resolveGlobalWorldEuler(opts: {
  readonly doc: SceneDocument
  readonly boneName: string
  readonly order: EulerOrder
  readonly poses: ReadonlyMap<string, EvaluatedBonePose>
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly addPose?: EvaluatedBonePose
}): Vec3 | null {
  const cleanPoses = buildLocalStrippedPosesForGlobal({
    poses: opts.poses,
    boneName: opts.boneName,
    order: opts.order,
    stanceBasePose: opts.stanceBasePose,
    addPose: opts.addPose
  })
  const fkMap = solveSceneForwardKinematics(opts.doc, {
    poses: cleanPoses,
    eulerOrder: opts.order
  })
  const lower = opts.boneName.toLowerCase()
  for (const tf of fkMap.values()) {
    if (tf.boneName.toLowerCase() === lower) return eulerFromQuat(tf.worldQuat, opts.order)
  }
  return null
}

/** 采样当前时刻求值姿态并剥离战斗站姿与叠加层基准，避免插帧归零跳变。 */
export function samplePoseKeyframeValue(opts: SamplePoseKeyframeOptions): Vec3 {
  const order: EulerOrder = opts.profile?.eulerOrder ?? 'ZYX'
  const poses =
    opts.basePoses ??
    evaluateComposedAnimPoses({
      clip: opts.clip,
      timeSec: opts.currentTime,
      vars: opts.vars ?? {},
      doc: opts.doc ?? undefined,
      profile: opts.profile ?? undefined,
      layers: opts.layers,
      stanceBasePose: opts.stanceBasePose
    })
  const addPose = resolveAddPose(opts)
  if (opts.doc && isTrackRotationGlobal(opts.clip, opts.boneName, opts.channel)) {
    const worldEuler = resolveGlobalWorldEuler({
      doc: opts.doc,
      boneName: opts.boneName,
      order,
      poses,
      stanceBasePose: opts.stanceBasePose,
      addPose
    })
    if (worldEuler) return roundVec3(worldEuler)
  }
  const bonePose = findPoseForBone(poses, opts.boneName)
  const raw = extractRawChannelVec(bonePose, opts.channel, order)
  const afterStance = stripStanceForChannel({
    boneName: opts.boneName,
    channel: opts.channel,
    vec: raw,
    order,
    stanceBasePose: opts.stanceBasePose
  })
  return roundVec3(
    stripAdditiveForChannel({
      channel: opts.channel,
      vec: afterStance,
      order,
      addPose
    })
  )
}

/** 基于当前求值姿态生成不归零的关键帧对象。 */
export function makePoseSampledKeyframe(opts: SamplePoseKeyframeOptions): Keyframe {
  const vec = samplePoseKeyframeValue(opts)
  return {
    id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    time: Number(Math.max(0, opts.currentTime).toFixed(3)),
    interpolation: 'linear',
    uniform: false,
    dataPoints: [{ pre: [vec[0], vec[1], vec[2]] }]
  }
}
