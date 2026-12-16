/** 战斗姿态基准高度（stanceBasePose）自动计算、叠加合成、逆减与关键帧烘焙工具。 */
import { unwrapEulerTrack, type EvaluatedBonePose } from '../animation'
import { solveTwoBoneIk } from '../ik'
import type {
  AnimationClip,
  BoneTrack,
  EulerOrder,
  Keyframe,
  KeyframeDataPoint,
  MolangVec3,
  RigIkChain,
  RigPhysicsMeta,
  SceneDocument,
  Vec3,
  Vec4
} from '../ir'
import type { StanceBasePoseConfig, StancePoseBoneOffset } from '../ir/rig'
import {
  eulerFromQuat,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  radToDeg,
  solveSceneForwardKinematics,
  vec3Add,
  vec3Sub,
  type FkBoneTransform
} from '../math'
import { getFormatProfile } from '../profile'
import {
  estimateLegHeight,
  findBoneNameByRole,
  findGroupNode,
  resolveLegChainNodes,
  resolveLegEndPos
} from './meta/rig-bend-validate'

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0)
const clampVal = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
const round4 = (v: number): number => (Object.is(v, -0) ? 0 : Number(v.toFixed(4)))
const roundVec3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])]
const quatConj = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]

const shiftY = (p: Vec3, dy: number): Vec3 => [p[0], p[1] + dy, p[2]]

function runLegTwoBoneSolve(
  ctx: NonNullable<ReturnType<typeof resolveLegChainNodes>>,
  meta: RigPhysicsMeta,
  opts: {
    dropY: number
    poleVector: Vec3
    parentWorldQuat: Vec4
    order: EulerOrder
    targetY: number
  }
) {
  return solveTwoBoneIk({
    rootPos: shiftY(ctx.upperFk.worldPos, opts.dropY),
    midPos: shiftY(ctx.lowerFk.worldPos, opts.dropY),
    endPos: shiftY(ctx.endInfo.endPos, opts.dropY),
    targetPos: [ctx.endInfo.endPos[0], opts.targetY, ctx.endInfo.endPos[2]],
    poleVector: opts.poleVector,
    parentWorldQuat: opts.parentWorldQuat,
    upperCurrentWorldQuat: ctx.upperFk.worldQuat,
    lowerCurrentWorldQuat: ctx.lowerFk.worldQuat,
    upperLimit: meta.jointLimits[ctx.upperName],
    lowerLimit: meta.jointLimits[ctx.lowerName],
    eulerOrder: opts.order
  })
}

function solveStanceLegChain(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  opts: {
    chain: RigIkChain
    fk: ReadonlyMap<string, FkBoneTransform>
    dropY: number
    order: EulerOrder
    out: Record<string, StancePoseBoneOffset>
  }
): void {
  const ctx = resolveLegChainNodes(doc, opts.fk, opts.chain)
  if (!ctx) return
  const pFk = ctx.upperNode.parentId ? opts.fk.get(ctx.upperNode.parentId) : undefined
  const parentWorldQuat: Vec4 = pFk ? pFk.worldQuat : [0, 0, 0, 1]
  const poleVector = opts.chain.poleVector ?? ([0, 0, -1] as Vec3)
  const baseY = Math.max(0, ctx.endInfo.endPos[1])
  let res = runLegTwoBoneSolve(ctx, meta, {
    dropY: opts.dropY,
    poleVector,
    parentWorldQuat,
    order: opts.order,
    targetY: baseY
  })
  if (!ctx.endInfo.hasFootBone && ctx.endInfo.soleHalfZ > 1e-4) {
    const zAxis = quatRotateVec3(res.lowerWorldQuat, [0, 0, 1])
    res = runLegTwoBoneSolve(ctx, meta, {
      dropY: opts.dropY,
      poleVector,
      parentWorldQuat,
      order: opts.order,
      targetY: baseY + ctx.endInfo.soleHalfZ * Math.abs(zAxis[1])
    })
  }
  opts.out[ctx.upperName] = {
    rotation: roundVec3(vec3Sub(res.upperEulerDeg, ctx.upperNode.rotation))
  }
  opts.out[ctx.lowerName] = {
    rotation: roundVec3(vec3Sub(res.lowerEulerDeg, ctx.lowerNode.rotation))
  }
  const footNode = ctx.endInfo.hasFootBone ? findGroupNode(doc, opts.chain.effector) : null
  if (!footNode) return
  const footLocal = quatNormalize(quatMultiply(quatConj(res.lowerWorldQuat), parentWorldQuat))
  opts.out[footNode.name] = {
    rotation: roundVec3(vec3Sub(eulerFromQuat(footLocal, opts.order), footNode.rotation))
  }
}

function solveSixBoneSquatStance(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  opts: {
    fk: ReadonlyMap<string, FkBoneTransform>
    squatDepth: number
    legHeight: number
    out: Record<string, StancePoseBoneOffset>
  }
): void {
  const dropY = round4(-opts.squatDepth * opts.legHeight * 0.25)
  for (const role of ['chest', 'head', 'arm_r', 'arm_l'] as const) {
    const bName = findBoneNameByRole(meta.boneRoles, role)
    if (bName) opts.out[bName] = { position: [0, dropY, 0] }
  }
  for (const [id, sign] of [
    ['right_leg', -1],
    ['left_leg', 1]
  ] as const) {
    const ch = meta.ikChains.find((c) => c.id === id)
    const legName = ch?.bones[0]
    if (!ch || !legName) continue
    const soleZ = resolveLegEndPos(doc, opts.fk, ch)?.soleHalfZ ?? 2
    let theta = Math.acos(clampVal((opts.legHeight + dropY) / opts.legHeight, 0.2, 1))
    for (let it = 0; it < 2; it++)
      theta = Math.acos(
        clampVal((opts.legHeight + dropY - soleZ * Math.sin(theta)) / opts.legHeight, 0.2, 1)
      )
    opts.out[legName] = {
      position: [0, dropY, 0],
      rotation: [round4(sign * radToDeg(theta)), 0, 0]
    }
  }
}

function applyArmBendOffsets(
  roles: Readonly<Record<string, string>>,
  armBend: number,
  out: Record<string, StancePoseBoneOffset>
): void {
  if (armBend <= 1e-6) return
  const addRot = (name: string | undefined, deg: number): void => {
    if (!name) return
    const prev = out[name]
    const rot = prev?.rotation
      ? vec3Add(prev.rotation, [deg * armBend, 0, 0])
      : ([deg * armBend, 0, 0] as Vec3)
    out[name] = { ...(prev?.position ? { position: prev.position } : {}), rotation: roundVec3(rot) }
  }
  const waist = findBoneNameByRole(roles, 'spine')
  const chest = findBoneNameByRole(roles, 'chest')
  if (waist && chest) {
    addRot(waist, 6)
    addRot(chest, 6)
  } else addRot(chest, 12)
  for (const [role, deg] of [
    ['arm_l', -25],
    ['arm_r', -25],
    ['forearm_l', 55],
    ['forearm_r', 55]
  ] as const)
    addRot(findBoneNameByRole(roles, role), deg)
}

/** 根据下蹲深度与战斗屈臂参数自动求解各骨骼战斗姿态偏移。 */
export function computeStancePoseFromDepth(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  opts: { readonly squatDepth: number; readonly armBend?: number; readonly eulerOrder?: EulerOrder }
): Readonly<Record<string, StancePoseBoneOffset>> {
  const squatDepth = clamp01(opts.squatDepth)
  const armBend = clamp01(opts.armBend ?? 0)
  if (squatDepth <= 1e-6 && armBend <= 1e-6) return {}
  const order = opts.eulerOrder ?? getFormatProfile(doc.formatId).eulerOrder
  const fk = solveSceneForwardKinematics(doc, { eulerOrder: order })
  const out: Record<string, StancePoseBoneOffset> = {}
  const pelvisName = findBoneNameByRole(meta.boneRoles, 'pelvis')
  const legHeight = estimateLegHeight(doc, fk, meta.ikChains)
  if (squatDepth > 1e-6 && pelvisName) {
    const dropY = round4(-squatDepth * legHeight * 0.38)
    out[pelvisName] = { position: [0, dropY, 0] }
    for (const ch of meta.ikChains)
      if ((ch.id === 'left_leg' || ch.id === 'right_leg') && ch.bones.length >= 2)
        solveStanceLegChain(doc, meta, { chain: ch, fk, dropY, order, out })
  } else if (squatDepth > 1e-6) {
    solveSixBoneSquatStance(doc, meta, { fk, squatDepth, legHeight, out })
  }
  applyArmBendOffsets(meta.boneRoles, armBend, out)
  return out
}

/** 将启用的战斗基准姿态转换为动画混合器可用的基础姿态表。 */
export function stanceConfigToBasePoseMap(
  config: StanceBasePoseConfig | undefined,
  eulerOrder: EulerOrder = 'ZYX'
): Map<string, EvaluatedBonePose> | undefined {
  if (!config || !config.enabled) return undefined
  const out = new Map<string, EvaluatedBonePose>()
  for (const [name, off] of Object.entries(config.boneOffsets)) {
    if (!off.position && !off.rotation) continue
    out.set(name, {
      ...(off.position ? { position: off.position } : {}),
      ...(off.rotation
        ? { rotationDeg: off.rotation, rotationQuat: quatFromEuler(off.rotation, eulerOrder) }
        : {})
    })
  }
  return out.size > 0 ? out : undefined
}

function composeRotWithStance(
  anim: EvaluatedBonePose | undefined,
  stanceRot: Vec3 | undefined,
  order: EulerOrder
): { rotationDeg?: Vec3; rotationQuat?: Vec4 } {
  if (!stanceRot) return { rotationDeg: anim?.rotationDeg, rotationQuat: anim?.rotationQuat }
  const qStance = quatFromEuler(stanceRot, order)
  const qAnim =
    anim?.rotationQuat ?? (anim?.rotationDeg ? quatFromEuler(anim.rotationDeg, order) : null)
  if (!qAnim) return { rotationDeg: stanceRot, rotationQuat: qStance }
  const rotationQuat = quatNormalize(quatMultiply(qStance, qAnim))
  return { rotationDeg: eulerFromQuat(rotationQuat, order), rotationQuat }
}

function composeSingleEntryWithStance(
  anim: EvaluatedBonePose | undefined,
  off: StancePoseBoneOffset,
  order: EulerOrder
): EvaluatedBonePose {
  const pos =
    off.position && anim?.position
      ? vec3Add(off.position, anim.position)
      : (anim?.position ?? off.position)
  const rot = composeRotWithStance(anim, off.rotation, order)
  const out: { position?: Vec3; rotationDeg?: Vec3; rotationQuat?: Vec4; scale?: Vec3 } = {}
  if (pos) out.position = pos
  if (rot.rotationDeg) {
    out.rotationDeg = rot.rotationDeg
    out.rotationQuat = rot.rotationQuat
  }
  if (anim?.scale) out.scale = anim.scale
  return out
}

/** 在动画求值结果底层合成战斗基准姿态（在任何动画层权重之前作为基底生效）。 */
export function composePoseWithStance(
  poses: Map<string, EvaluatedBonePose>,
  stance: StanceBasePoseConfig | undefined,
  opts?: { readonly doc?: SceneDocument; readonly eulerOrder?: EulerOrder }
): void {
  if (!stance || !stance.enabled) return
  const order =
    opts?.eulerOrder ?? (opts?.doc ? getFormatProfile(opts.doc.formatId).eulerOrder : 'ZYX')
  const lowerToKey = new Map<string, string>()
  for (const key of poses.keys()) lowerToKey.set(key.toLowerCase(), key)
  for (const [boneName, off] of Object.entries(stance.boneOffsets)) {
    if (!off.position && !off.rotation) continue
    const key = lowerToKey.get(boneName.toLowerCase()) ?? boneName
    poses.set(key, composeSingleEntryWithStance(poses.get(key), off, order))
  }
}

function findStanceOffset(
  boneName: string,
  stance: StanceBasePoseConfig | undefined
): StancePoseBoneOffset | undefined {
  if (!stance || !stance.enabled) return undefined
  const exact = stance.boneOffsets[boneName]
  if (exact) return exact
  const lower = boneName.toLowerCase()
  return Object.entries(stance.boneOffsets).find(([k]) => k.toLowerCase() === lower)?.[1]
}

/** 从 IK/Gizmo 求解出的总局部偏移中扣除战斗基准姿态偏移，防止关键帧提交时双重叠加。 */
export function subtractStanceFromBoneDelta(
  boneName: string,
  solvedDelta: {
    readonly position?: Vec3
    readonly rotationQuat?: Vec4
    readonly eulerOrder?: EulerOrder
  },
  stance: StanceBasePoseConfig | undefined
): { readonly position?: Vec3; readonly rotationDeg?: Vec3 } {
  const order = solvedDelta.eulerOrder ?? 'ZYX'
  const off = findStanceOffset(boneName, stance)
  const sp = solvedDelta.position
  const position = sp ? (off?.position ? vec3Sub(sp, off.position) : sp) : undefined
  if (!solvedDelta.rotationQuat) return position !== undefined ? { position } : {}
  const qSt = off?.rotation ? quatConj(quatFromEuler(off.rotation, order)) : null
  const qAnim = qSt
    ? quatNormalize(quatMultiply(qSt, solvedDelta.rotationQuat))
    : solvedDelta.rotationQuat
  return {
    ...(position !== undefined ? { position } : {}),
    rotationDeg: eulerFromQuat(qAnim, order)
  }
}

function composeVecWithStance(
  oldVec: MolangVec3 | undefined,
  value: Vec3,
  opts: { readonly channel: 'position' | 'rotation'; readonly order: EulerOrder }
): Vec3 {
  if (!oldVec || !oldVec.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) {
    return roundVec3(value)
  }
  if (opts.channel === 'position') return roundVec3(vec3Add(value, oldVec as Vec3))
  const q = quatMultiply(
    quatFromEuler(value, opts.order),
    quatFromEuler(oldVec as Vec3, opts.order)
  )
  return roundVec3(eulerFromQuat(quatNormalize(q), opts.order))
}

function offsetStanceDataPoint(
  dp: KeyframeDataPoint,
  value: Vec3,
  opts: { readonly channel: 'position' | 'rotation'; readonly order: EulerOrder }
): KeyframeDataPoint {
  const pre = composeVecWithStance(dp.pre, value, opts)
  const post = dp.post !== undefined ? composeVecWithStance(dp.post, value, opts) : undefined
  return { ...dp, pre, ...(post !== undefined ? { post } : {}) }
}

function upsertStanceKey(
  tracks: BoneTrack[],
  entry: readonly [string, 'position' | 'rotation', Vec3],
  cfg: readonly [number, EulerOrder]
): void {
  const [boneName, channel, value] = entry
  const [timeSec, order] = cfg
  const lower = boneName.toLowerCase()
  const idx = tracks.findIndex((t) => t.boneName.toLowerCase() === lower && t.channel === channel)
  const oldTr = idx >= 0 ? tracks[idx] : undefined
  const kfs: Keyframe[] =
    oldTr && oldTr.keyframes.length > 0
      ? oldTr.keyframes.map((kf) => ({
          ...kf,
          dataPoints: kf.dataPoints.map((dp) =>
            offsetStanceDataPoint(dp, value, { channel, order })
          )
        }))
      : [
          {
            id: `kf_stance_${boneName}_${channel}_${Math.round(timeSec * 1000)}`,
            time: timeSec,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: roundVec3(value) }]
          }
        ]
  const rawTrack: BoneTrack = oldTr
    ? { ...oldTr, keyframes: kfs }
    : { boneName, channel, keyframes: kfs }
  const finalTrack = channel === 'rotation' ? unwrapEulerTrack(rawTrack, { order }) : rawTrack
  if (idx >= 0) tracks[idx] = finalTrack
  else tracks.push(finalTrack)
}

/** 将战斗基准姿态烘焙为动画片段关键帧，保留既有轨道并在旋转轨上执行欧拉解缠。 */
export function bakeStancePoseToClip(
  clip: AnimationClip,
  stance: StanceBasePoseConfig,
  opts?: { readonly timeSec?: number; readonly eulerOrder?: EulerOrder }
): AnimationClip {
  const timeSec = Number((opts?.timeSec ?? 0).toFixed(3))
  const order = opts?.eulerOrder ?? 'ZYX'
  const tracks = [...clip.tracks]
  for (const [boneName, off] of Object.entries(stance.boneOffsets)) {
    if (off.position)
      upsertStanceKey(tracks, [boneName, 'position', off.position], [timeSec, order])
    if (off.rotation)
      upsertStanceKey(tracks, [boneName, 'rotation', off.rotation], [timeSec, order])
  }
  return { ...clip, tracks }
}
