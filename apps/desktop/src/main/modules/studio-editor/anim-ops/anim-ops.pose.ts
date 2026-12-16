/** 语义化 FBIK 姿态编排、效应器构建、局部增量剥离与关节限位钳位。 */
import {
  augmentDocWithDistalTips,
  clampEulerWithLimit,
  composePoseWithStance,
  createFbikRigContext,
  createFbikWorkspace,
  eulerFromQuat,
  evaluateClipPose,
  getFormatProfile,
  isVirtualDistalTipName,
  mat4Identity,
  mat4Invert,
  mat4TransformPoint,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  solveFullBodyIk,
  solveSceneForwardKinematics,
  subtractStanceFromBoneDelta,
  vec3Sub,
  type AnimationClip,
  type EulerOrder,
  type EvaluatedBonePose,
  type FbikRigContext,
  type FbikSolveResult,
  type RigPhysicsMeta,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import type { AnimPoseIkInput } from '../../../../shared/dto/studio-editor'
import {
  applyGroundFeetShift,
  buildFbikEffectors,
  buildSolveOptions,
  findBoneByRoleOrName,
  findGroundShiftBone
} from './anim-ops.ik'
import { collectResetBones, commitSolvedPoses, mirrorSolvedPoses } from './anim-ops.inspect'

export interface SolvePoseIkOutput {
  readonly clip: AnimationClip
  readonly solvedBones: readonly string[]
  readonly clampingWarnings: readonly string[]
  readonly pelvisDeltaY: number
}

const quatConj = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]

const readQuat = (buf: Float64Array, q4: number): Vec4 => [
  buf[q4] ?? 0,
  buf[q4 + 1] ?? 0,
  buf[q4 + 2] ?? 0,
  buf[q4 + 3] ?? 1
]

const readVec3Buf = (buf: Float64Array, p3: number): Vec3 => [
  buf[p3] ?? 0,
  buf[p3 + 1] ?? 0,
  buf[p3 + 2] ?? 0
]

function findJointLimit(meta: RigPhysicsMeta, boneName: string) {
  const exact = meta.jointLimits[boneName]
  if (exact) return exact
  const lower = boneName.toLowerCase()
  return Object.entries(meta.jointLimits).find(([k]) => k.toLowerCase() === lower)?.[1]
}

function resolveSolvedBoneQuat(opts: {
  readonly index: number
  readonly fbikCtx: FbikRigContext
  readonly preQuats: Float64Array
  readonly solved: FbikSolveResult
  readonly headRotationDeg?: readonly [number, number, number]
  readonly order: EulerOrder
}): { readonly baseQuat: Vec4; readonly solvedQuat: Vec4; readonly rotChanged: boolean } {
  const { index, fbikCtx, preQuats, solved, order } = opts
  const baseQuat = readQuat(fbikCtx.hierarchy.baseLocalQuats, index * 4)
  const isHeadOverride = Boolean(opts.headRotationDeg && index === fbikCtx.headBoneIndex)
  const solvedQuat =
    isHeadOverride && opts.headRotationDeg
      ? quatNormalize(quatMultiply(baseQuat, quatFromEuler([...opts.headRotationDeg], order)))
      : readQuat(solved.localQuats, index * 4)
  const pq = readQuat(preQuats, index * 4)
  const qDot = Math.abs(
    solvedQuat[0] * pq[0] + solvedQuat[1] * pq[1] + solvedQuat[2] * pq[2] + solvedQuat[3] * pq[3]
  )
  return { baseQuat, solvedQuat, rotChanged: isHeadOverride || 1 - Math.min(1, qDot) > 1e-6 }
}

function clampSolvedEuler(opts: {
  readonly boneName: string
  readonly baseQuat: Vec4
  readonly solvedQuat: Vec4
  readonly rigMeta: RigPhysicsMeta
  readonly order: EulerOrder
}): { readonly relQuat: Vec4; readonly relRot: Vec3; readonly warning: string | null } {
  const { boneName, baseQuat, solvedQuat, rigMeta, order } = opts
  const relQuat = quatNormalize(quatMultiply(quatConj(baseQuat), solvedQuat))
  const relRot = eulerFromQuat(relQuat, order)
  const limit = findJointLimit(rigMeta, boneName)
  if (!limit) return { relQuat, relRot, warning: null }
  const clamped = clampEulerWithLimit(relRot, limit)
  if (!clamped.some((v, ax) => Math.abs(v - (relRot[ax] ?? 0)) > 1e-2)) {
    return { relQuat, relRot, warning: null }
  }
  return {
    relQuat: quatFromEuler(clamped, order),
    relRot: clamped,
    warning: `${boneName} 触发关节限位钳位`
  }
}

function extractSolvedBoneEntry(opts: {
  readonly index: number
  readonly boneName: string
  readonly fbikCtx: FbikRigContext
  readonly prePos: Float64Array
  readonly preQuats: Float64Array
  readonly solved: FbikSolveResult
  readonly rigMeta: RigPhysicsMeta
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly headRotationDeg?: readonly [number, number, number]
  readonly order: EulerOrder
}): {
  readonly pose: EvaluatedBonePose | null
  readonly warning: string | null
  readonly posChanged: boolean
  readonly rotChanged: boolean
} {
  const { index, boneName, fbikCtx, prePos, solved, order } = opts
  const sp = readVec3Buf(solved.localPos, index * 3)
  const pp = readVec3Buf(prePos, index * 3)
  const bp = readVec3Buf(fbikCtx.hierarchy.baseLocalPos, index * 3)
  const posChanged =
    Math.max(Math.abs(sp[0] - pp[0]), Math.abs(sp[1] - pp[1]), Math.abs(sp[2] - pp[2])) > 1e-4
  const { baseQuat, solvedQuat, rotChanged } = resolveSolvedBoneQuat(opts)
  if (!posChanged && !rotChanged) {
    return { pose: null, warning: null, posChanged: false, rotChanged: false }
  }
  const posDeltaFromBind: Vec3 = [sp[0] - bp[0], sp[1] - bp[1], sp[2] - bp[2]]
  const clamped = clampSolvedEuler({
    boneName,
    baseQuat,
    solvedQuat,
    rigMeta: opts.rigMeta,
    order
  })
  const stripped = subtractStanceFromBoneDelta(
    boneName,
    { position: posDeltaFromBind, rotationQuat: clamped.relQuat, eulerOrder: order },
    opts.stanceBasePose
  )
  const finalRot = stripped.rotationDeg ?? clamped.relRot
  return {
    warning: clamped.warning,
    posChanged,
    rotChanged,
    pose: {
      ...(posChanged ? { position: stripped.position ?? posDeltaFromBind } : {}),
      ...(rotChanged ? { rotationDeg: finalRot, rotationQuat: quatFromEuler(finalRot, order) } : {})
    }
  }
}

function applyPelvisWorldTarget(opts: {
  readonly doc: SceneDocument
  readonly fbikCtx: FbikRigContext
  readonly composedPoses: ReadonlyMap<string, EvaluatedBonePose>
  readonly idx: number
  readonly targetWorld: readonly [number, number, number]
  readonly order: EulerOrder
}): void {
  const { doc, fbikCtx, idx, targetWorld } = opts
  const fk = solveSceneForwardKinematics(doc, { poses: opts.composedPoses, eulerOrder: opts.order })
  const nodeId = fbikCtx.hierarchy.nodeIds[idx]
  const node = nodeId ? doc.nodes[nodeId] : undefined
  const pFk = nodeId ? fk.get(nodeId) : undefined
  if (!node || node.kind !== 'group' || !pFk) return
  const invParent = mat4Invert(pFk.parentWorldMat) ?? mat4Identity()
  const anchor = mat4TransformPoint(invParent, [...targetWorld])
  const desiredOffset = vec3Sub(anchor, vec3Sub(node.origin, pFk.parentOrigin))
  const p3 = idx * 3
  for (let k = 0; k < 3; k++) {
    fbikCtx.restLocalPos[p3 + k] =
      (fbikCtx.hierarchy.baseLocalPos[p3 + k] ?? 0) + (desiredOffset[k] ?? 0)
  }
}

function applyPelvisTargets(opts: {
  readonly doc: SceneDocument
  readonly fbikCtx: FbikRigContext
  readonly composedPoses: ReadonlyMap<string, EvaluatedBonePose>
  readonly pelvisName: string | null
  readonly pelvis?: AnimPoseIkInput['pelvis']
  readonly order: EulerOrder
}): void {
  const { pelvisName, pelvis, fbikCtx } = opts
  const idx = pelvisName ? fbikCtx.indexByName.get(pelvisName) : undefined
  if (idx === undefined || !pelvis) return
  if (pelvis.targetWorld) {
    applyPelvisWorldTarget({ ...opts, idx, targetWorld: pelvis.targetWorld })
  }
  if (!pelvis.positionOffset) return
  const p3 = idx * 3
  for (let k = 0; k < 3; k++) {
    fbikCtx.restLocalPos[p3 + k] =
      (fbikCtx.restLocalPos[p3 + k] ?? 0) + (pelvis.positionOffset[k] ?? 0)
  }
}

function collectSolvedPoseEntries(opts: {
  readonly fbikCtx: FbikRigContext
  readonly prePos: Float64Array
  readonly preQuats: Float64Array
  readonly solved: FbikSolveResult
  readonly rigMeta: RigPhysicsMeta
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly headRotationDeg?: readonly [number, number, number]
  readonly order: EulerOrder
  readonly nextPoses: Map<string, EvaluatedBonePose>
  readonly solvedBones: Set<string>
  readonly changedChannels: Map<string, { position?: boolean; rotation?: boolean }>
}): string[] {
  const warnings: string[] = []
  for (let i = 0; i < opts.fbikCtx.hierarchy.boneNames.length; i++) {
    const boneName = opts.fbikCtx.hierarchy.boneNames[i]
    if (!boneName || isVirtualDistalTipName(boneName)) continue
    const ext = extractSolvedBoneEntry({ ...opts, index: i, boneName })
    if (ext.warning) warnings.push(ext.warning)
    if (ext.pose) {
      opts.solvedBones.add(boneName)
      const prev = opts.nextPoses.get(boneName)
      opts.nextPoses.set(boneName, { ...prev, ...ext.pose })
      const ch = opts.changedChannels.get(boneName) ?? {}
      if (ext.posChanged) ch.position = true
      if (ext.rotChanged) ch.rotation = true
      opts.changedChannels.set(boneName, ch)
    }
  }
  return warnings
}

function prepareIkRigState(opts: {
  readonly doc: SceneDocument
  readonly fbikDoc: SceneDocument
  readonly clip: AnimationClip
  readonly rigMeta: RigPhysicsMeta
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly input: AnimPoseIkInput
  readonly order: EulerOrder
  readonly timeSec: number
}) {
  const clipPoses = evaluateClipPose(opts.clip, opts.timeSec, {
    doc: opts.doc,
    eulerOrder: opts.order
  })
  const resetSet = opts.input.resetLocal
    ? collectResetBones(opts.doc, opts.rigMeta, opts.input.resetLocal)
    : new Set<string>()
  for (const bName of resetSet) {
    clipPoses.set(bName, {
      position: [0, 0, 0],
      rotationDeg: [0, 0, 0],
      rotationQuat: [0, 0, 0, 1]
    })
  }
  const composedPoses = new Map<string, EvaluatedBonePose>(clipPoses)
  composePoseWithStance(composedPoses, opts.stanceBasePose, {
    doc: opts.doc,
    eulerOrder: opts.order
  })
  const fbikCtx = createFbikRigContext(opts.fbikDoc, opts.rigMeta, {
    eulerOrder: opts.order,
    initialPoses: composedPoses
  })
  return { clipPoses, resetSet, composedPoses, fbikCtx }
}

function finalizeSolvedPoseOutput(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly rigMeta: RigPhysicsMeta
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly input: AnimPoseIkInput
  readonly pelvisName: string | null
  readonly order: EulerOrder
  readonly timeSec: number
  readonly nextPoses: Map<string, EvaluatedBonePose>
  readonly solvedBones: Set<string>
  readonly changedChannels: Map<string, { position?: boolean; rotation?: boolean }>
  readonly clampingWarnings: readonly string[]
}): SolvePoseIkOutput {
  const groundBoneName = opts.input.groundFeet
    ? findGroundShiftBone(opts.doc, opts.rigMeta, opts.pelvisName)
    : null
  const pelvisDeltaY = opts.input.groundFeet
    ? applyGroundFeetShift({ ...opts, groundBoneName, poses: opts.nextPoses })
    : 0
  if (pelvisDeltaY !== 0 && groundBoneName) {
    opts.solvedBones.add(groundBoneName)
    opts.changedChannels.set(groundBoneName, {
      ...opts.changedChannels.get(groundBoneName),
      position: true
    })
  }
  if (opts.input.mirror) mirrorSolvedPoses(opts.nextPoses, opts.input.mirror, opts.order)
  const nextClip = commitSolvedPoses(opts.clip, opts.nextPoses, {
    commitAll: Boolean(opts.input.mirror),
    solvedBones: opts.solvedBones,
    changedChannels: opts.input.mirror ? undefined : opts.changedChannels,
    timeSec: opts.timeSec,
    interpolation: opts.input.interpolation ?? 'linear'
  })
  return {
    clip: nextClip,
    solvedBones: [...opts.solvedBones],
    clampingWarnings: opts.clampingWarnings,
    pelvisDeltaY
  }
}

function resolveAndApplyPelvisTargets(opts: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly pelvis?: AnimPoseIkInput['pelvis']
  readonly fbikCtx: FbikRigContext
  readonly composedPoses: ReadonlyMap<string, EvaluatedBonePose>
  readonly order: EulerOrder
}): string | null {
  const pelvisName = findBoneByRoleOrName({
    doc: opts.doc,
    meta: opts.rigMeta,
    roles: ['pelvis'],
    fallbackNames: ['body', 'root']
  })
  applyPelvisTargets({
    doc: opts.doc,
    fbikCtx: opts.fbikCtx,
    composedPoses: opts.composedPoses,
    pelvisName,
    pelvis: opts.pelvis,
    order: opts.order
  })
  return pelvisName
}

/** 结合 FBIK、局部复位、双脚接地与左右镜像求解并写入关键帧。 */
export function solvePoseIkAndCommit(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly rigMeta: RigPhysicsMeta
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly input: AnimPoseIkInput
}): SolvePoseIkOutput {
  const order = getFormatProfile(opts.doc.formatId).eulerOrder
  const timeSec = opts.input.timeSec ?? 0
  const fbikDoc = augmentDocWithDistalTips(opts.doc, opts.rigMeta)
  const { clipPoses, resetSet, composedPoses, fbikCtx } = prepareIkRigState({
    ...opts,
    fbikDoc,
    order,
    timeSec
  })
  const prePos = new Float64Array(fbikCtx.restLocalPos)
  const preQuats = new Float64Array(fbikCtx.restLocalQuats)
  const pelvisName = resolveAndApplyPelvisTargets({
    doc: opts.doc,
    rigMeta: opts.rigMeta,
    pelvis: opts.input.pelvis,
    fbikCtx,
    composedPoses,
    order
  })
  const effectors = buildFbikEffectors(fbikDoc, opts.rigMeta, {
    limbs: opts.input.limbs,
    lockTorso: opts.input.lockTorso
  })
  const ws = createFbikWorkspace(fbikCtx.hierarchy.boneCount, Math.max(1, effectors.length))
  const solved = solveFullBodyIk(fbikCtx, effectors, buildSolveOptions(opts.input, ws, fbikCtx))
  const nextPoses = new Map<string, EvaluatedBonePose>(clipPoses)
  const solvedBones = new Set<string>(resetSet)
  const changedChannels = new Map<string, { position?: boolean; rotation?: boolean }>()
  for (const bName of resetSet) changedChannels.set(bName, { position: true, rotation: true })
  const clampingWarnings = collectSolvedPoseEntries({
    fbikCtx,
    prePos,
    preQuats,
    solved,
    rigMeta: opts.rigMeta,
    stanceBasePose: opts.stanceBasePose,
    headRotationDeg: opts.input.head?.rotationDeg,
    order,
    nextPoses,
    solvedBones,
    changedChannels
  })
  return finalizeSolvedPoseOutput({
    ...opts,
    pelvisName,
    order,
    timeSec,
    nextPoses,
    solvedBones,
    changedChannels,
    clampingWarnings
  })
}
