/** 次级弹簧骨骼链固定步长求解器（披风/发饰/挂件惯性、重力、风场、躯干防穿模与角度钳位烘焙）。 */
import { unwrapEulerPair } from '../animation'
import type { AnimationClip, EulerOrder, Mat4Tuple, SceneDocument, Vec3, Vec4 } from '../ir'
import type { RigSecondarySpringChain } from '../ir/rig'
import {
  degToRad,
  eulerFromQuat,
  mat4FromQuat,
  mat4Multiply,
  mat4TransformPoint,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  solveSceneForwardKinematics,
  vec3Add,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type FkBonePoseInput,
  type FkBoneTransform
} from '../math'
import { getFormatProfile } from '../profile'
import { DEFAULT_MC_GRAVITY_PX_S2 } from './ports'
import {
  collectTorsoColliderBoxes,
  resolveTorsoAntiClipping,
  type TorsoColliderBox
} from './spring-anti-clip'
import {
  buildCombinedPoses,
  clampDirectionCone,
  findPoseLower,
  initSpringStates,
  quatFromTwoVectors,
  resolveChainMeta,
  resolveRootParentFrame,
  type MutableSpringState,
  type SpringBoneMeta
} from './spring-pose-sampling'

export interface SecondarySpringBoneSample {
  readonly boneName: string
  readonly rotationDeg: Vec3
  readonly worldPos: Vec3
  readonly worldQuat: Vec4
}

export interface SecondarySpringFrameSample {
  readonly time: number
  readonly bones: readonly SecondarySpringBoneSample[]
}

export interface SecondarySpringSimOptions {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly chain: RigSecondarySpringChain
  readonly fps?: number
  readonly gravityPxS2?: number
  readonly preRollCycles?: number
  readonly basePoses?: ReadonlyMap<string, FkBonePoseInput>
  readonly eulerOrder?: EulerOrder
  readonly ignoreChainRotationTracks?: boolean
}

export interface SecondarySpringSimResult {
  readonly chainId: string
  readonly frames: readonly SecondarySpringFrameSample[]
}

const REF_BONE_LENGTH_PX = 6
const quatConj = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]
const computeSpringOmega = (s: number): number => Math.min(80, 4 + Math.max(0, s) * 26)

function integrateSpringSubsteps(opts: {
  readonly state: MutableSpringState
  readonly chain: RigSecondarySpringChain
  readonly pivotWorld: Vec3
  readonly restDir: Vec3
  readonly length: number
  readonly gravityPxS2: number
  readonly dt: number
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly torsoBoxes: readonly TorsoColliderBox[]
}): void {
  const { state, chain, pivotWorld, restDir, length, dt } = opts
  const targetTip = vec3Add(pivotWorld, vec3Scale(restDir, length))
  const omega = computeSpringOmega(chain.stiffness)
  const k = omega * omega
  const c = 2 * chain.damping * omega + chain.dragFactor
  const substeps = Math.max(4, Math.ceil((omega * dt) / 0.25))
  const subDt = dt / substeps
  const maxRad = degToRad(Math.max(0.1, chain.maxAngleDeg))
  const accScale = length / REF_BONE_LENGTH_PX
  const extAcc: Vec3 = [
    chain.windVec[0] * accScale,
    (opts.gravityPxS2 * chain.gravityScale + chain.windVec[1]) * accScale,
    chain.windVec[2] * accScale
  ]
  for (let s = 0; s < substeps; s++) {
    const fSpring = vec3Scale(vec3Sub(targetTip, state.tipPos), k)
    const fDamp = vec3Scale(state.tipVel, -c)
    state.tipVel = vec3Add(state.tipVel, vec3Scale(vec3Add(vec3Add(fSpring, fDamp), extAcc), subDt))
    const rawVec = vec3Sub(vec3Add(state.tipPos, vec3Scale(state.tipVel, subDt)), pivotWorld)
    const rawDir = vec3Length(rawVec) > 1e-6 ? vec3Normalize(rawVec) : restDir
    const cone = clampDirectionCone(restDir, rawDir, maxRad)
    const antiClip = resolveTorsoAntiClipping({
      boxes: opts.torsoBoxes,
      fkMap: opts.fkMap,
      pivotWorld,
      tipPos: vec3Add(pivotWorld, vec3Scale(cone.dir, length)),
      tipVel: state.tipVel,
      length
    })
    state.tipPos = antiClip.tipPos
    const finalDirVec = vec3Sub(state.tipPos, pivotWorld)
    const finalDir = vec3Length(finalDirVec) > 1e-6 ? vec3Normalize(finalDirVec) : cone.dir
    // 始终把末梢速度投影到球面切平面，防止重力径向分量跨步蓄积假速度
    const radial = vec3Dot(antiClip.tipVel, finalDir)
    const tangential = vec3Sub(antiClip.tipVel, vec3Scale(finalDir, radial))
    state.tipVel = cone.clamped ? vec3Scale(tangential, 0.5) : tangential
  }
}

interface SpringStepInput {
  readonly meta: SpringBoneMeta
  readonly state: MutableSpringState
  readonly chain: RigSecondarySpringChain
  readonly parentMat: Mat4Tuple
  readonly parentQuat: Vec4
  readonly parentOrigin: Vec3
  readonly animPose: FkBonePoseInput | undefined
  readonly order: EulerOrder
  readonly gravityPxS2: number
  readonly dt: number
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly torsoBoxes: readonly TorsoColliderBox[]
}

function stepSingleSpringBone(opts: SpringStepInput) {
  const { meta, state, order } = opts
  const localPos = vec3Add(
    vec3Sub(meta.node.origin, opts.parentOrigin),
    opts.animPose?.position ?? [0, 0, 0]
  )
  const pivotWorld = mat4TransformPoint(opts.parentMat, localPos)
  const restLocalQuat = quatFromEuler(
    vec3Add(meta.node.rotation, opts.animPose?.rotationDeg ?? [0, 0, 0]),
    order
  )
  const restWorldQuat = quatNormalize(quatMultiply(opts.parentQuat, restLocalQuat))
  const restDir = vec3Normalize(quatRotateVec3(restWorldQuat, meta.localAxis))
  integrateSpringSubsteps({
    state,
    chain: opts.chain,
    pivotWorld,
    restDir,
    length: meta.length,
    gravityPxS2: opts.gravityPxS2,
    dt: opts.dt,
    fkMap: opts.fkMap,
    torsoBoxes: opts.torsoBoxes
  })
  const finalDir = vec3Normalize(vec3Sub(state.tipPos, pivotWorld))
  const simWorldQuat = quatNormalize(
    quatMultiply(quatFromTwoVectors(restDir, finalDir), restWorldQuat)
  )
  const simLocalQuat = quatNormalize(quatMultiply(quatConj(opts.parentQuat), simWorldQuat))
  const rawDeg = vec3Sub(eulerFromQuat(simLocalQuat, order), meta.node.rotation)
  const rotationDeg: Vec3 = state.prevDeg ? unwrapEulerPair(state.prevDeg, rawDeg, order) : rawDeg
  state.prevDeg = rotationDeg
  return {
    sample: {
      boneName: meta.node.name,
      rotationDeg,
      worldPos: pivotWorld,
      worldQuat: simWorldQuat
    },
    nextWorldMat: mat4Multiply(opts.parentMat, mat4FromQuat(simLocalQuat, localPos, [1, 1, 1])),
    nextWorldQuat: simWorldQuat,
    nextOrigin: meta.node.origin
  }
}

function stepChainFrame(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly chain: RigSecondarySpringChain
  readonly metas: readonly SpringBoneMeta[]
  readonly states: readonly MutableSpringState[]
  readonly torsoBoxes: readonly TorsoColliderBox[]
  readonly t: number
  readonly dt: number
  readonly gravityPxS2: number
  readonly order: EulerOrder
  readonly basePoses?: ReadonlyMap<string, FkBonePoseInput>
}): SecondarySpringFrameSample {
  const poses = buildCombinedPoses(opts)
  const fkMap = solveSceneForwardKinematics(opts.doc, { poses, eulerOrder: opts.order })
  const rootFrame = resolveRootParentFrame(opts.doc, fkMap, {
    firstNode: opts.metas[0]?.node,
    fallbackName: opts.chain.rootBoneName
  })
  let [parentMat, parentQuat, parentOrigin] = [rootFrame.mat, rootFrame.quat, rootFrame.origin]
  const bones: SecondarySpringBoneSample[] = []
  for (let i = 0; i < opts.metas.length; i++) {
    const [meta, state] = [opts.metas[i], opts.states[i]]
    if (!meta || !state) continue
    const step = stepSingleSpringBone({
      meta,
      state,
      chain: opts.chain,
      parentMat,
      parentQuat,
      parentOrigin,
      animPose: findPoseLower(poses, meta.node.name),
      order: opts.order,
      gravityPxS2: opts.gravityPxS2,
      dt: opts.dt,
      fkMap,
      torsoBoxes: opts.torsoBoxes
    })
    bones.push(step.sample)
    parentMat = step.nextWorldMat
    parentQuat = step.nextWorldQuat
    parentOrigin = step.nextOrigin
  }
  return { time: opts.t, bones }
}

function stripChainRotationTracks(
  clip: AnimationClip,
  chain: RigSecondarySpringChain
): AnimationClip {
  const namesLower = new Set(chain.boneNames.map((n) => n.toLowerCase()))
  const tracks = clip.tracks.filter(
    (tr) => !(tr.channel === 'rotation' && namesLower.has(tr.boneName.toLowerCase()))
  )
  return tracks.length === clip.tracks.length ? clip : { ...clip, tracks }
}

function runSpringSimLoop(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly chain: RigSecondarySpringChain
  readonly metas: readonly SpringBoneMeta[]
  readonly states: readonly MutableSpringState[]
  readonly order: EulerOrder
  readonly gravityPxS2: number
  readonly basePoses?: ReadonlyMap<string, FkBonePoseInput>
  readonly fps: number
  readonly preRoll: number
}): SecondarySpringFrameSample[] {
  const dt = 1 / opts.fps
  const duration = Math.max(dt, opts.clip.length)
  const stepCount = Math.max(1, Math.round(duration * opts.fps))
  const baseStep = {
    ...opts,
    torsoBoxes: collectTorsoColliderBoxes(opts.doc, opts.chain),
    dt
  }
  for (let p = 0; p < opts.preRoll; p++) {
    for (let i = 0; i < stepCount; i++)
      stepChainFrame({ ...baseStep, t: (i * duration) / stepCount })
  }
  for (const st of opts.states) st.prevDeg = null
  const frames: SecondarySpringFrameSample[] = []
  for (let i = 0; i <= stepCount; i++) {
    const t = i === stepCount ? duration : Number(((i * duration) / stepCount).toFixed(6))
    frames.push(stepChainFrame({ ...baseStep, t }))
  }
  return frames
}

/** 运行确定性固定步长次级弹簧链物理模拟，输出逐帧骨骼局部旋转与世界位姿。 */
export function simulateSecondarySpringChain(
  opts: SecondarySpringSimOptions
): SecondarySpringSimResult {
  const order = opts.eulerOrder ?? getFormatProfile(opts.doc.formatId).eulerOrder
  const metas = resolveChainMeta(opts.doc, opts.chain)
  if (metas.length === 0) return { chainId: opts.chain.id, frames: [] }
  const clip =
    opts.ignoreChainRotationTracks === false
      ? opts.clip
      : stripChainRotationTracks(opts.clip, opts.chain)
  const fps = Math.max(10, opts.fps ?? 60)
  const initPoses = buildCombinedPoses({
    clip,
    t: 0,
    doc: opts.doc,
    basePoses: opts.basePoses,
    order
  })
  const states = initSpringStates(
    metas,
    solveSceneForwardKinematics(opts.doc, { poses: initPoses, eulerOrder: order })
  )
  return {
    chainId: opts.chain.id,
    frames: runSpringSimLoop({
      doc: opts.doc,
      clip,
      chain: opts.chain,
      metas,
      states,
      order,
      gravityPxS2: opts.gravityPxS2 ?? DEFAULT_MC_GRAVITY_PX_S2,
      basePoses: opts.basePoses,
      fps,
      preRoll: opts.preRollCycles ?? (clip.loop === 'loop' ? 1 : 0)
    })
  }
}
