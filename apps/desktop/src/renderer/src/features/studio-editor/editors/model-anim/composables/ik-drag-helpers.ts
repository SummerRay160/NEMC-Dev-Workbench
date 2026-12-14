/** IK 拖拽纯求解与关键帧写入辅助：支持双骨解析 IK、单骨 Aim-IK 与欧拉连续解缠。 */
import {
  eulerFromQuat,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  solveSceneForwardKinematics,
  solveSingleBoneAimIk,
  solveTwoBoneIk,
  subtractStanceFromBoneDelta,
  unwrapEulerPair,
  unwrapEulerTrack,
  vec3Sub,
  type AnimationClip,
  type BoneChannel,
  type BoneGroupNode,
  type CubeNode,
  type EulerOrder,
  type FkBoneTransform,
  type Keyframe,
  type ModelFormatProfile,
  type MolangVec3,
  type RigIkChain,
  type RigPhysicsMeta,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import { upsertKeyframeOnClip } from '../timeline/timeline-ops'
import type { EvaluatedBonePose } from './animation-pose-eval'
import {
  computeOrthogonalBendDir,
  findFkByBoneName,
  findGroupNodeByName,
  isArmIkChain,
  resolveChainPoleRefWorldQuat,
  transformLocalPoleToWorld
} from './ik-pole-space'

export { findFkByBoneName, findGroupNodeByName, isArmIkChain }

export interface IkSolvedUpdate {
  readonly nextClip: AnimationClip
  readonly clampedBones: ReadonlySet<string>
  readonly solvedBendDir?: Vec3
}

const round4 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(4)))
const roundVec3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])]
const quatConj = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]

function wrapDeg180(deg: number): number {
  const w = ((((deg + 180) % 360) + 360) % 360) - 180
  return w === -180 && deg > 0 ? 180 : w
}

export function computeBoneDistalOffsetY(doc: SceneDocument, node: BoneGroupNode): number {
  let minY = Infinity
  for (const cid of node.children) {
    const child = doc.nodes[cid] as CubeNode | undefined
    if (child?.kind === 'cube') minY = Math.min(minY, child.from[1], child.to[1])
  }
  return Number.isFinite(minY) && minY < node.origin[1] - 0.5 ? minY - node.origin[1] : -6
}

/** 计算链末端世界位置：若末端骨无独立子节点则沿子方块下界推算肢体远端。 */
export function resolveChainDistalEndPos(
  doc: SceneDocument,
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  chain: RigIkChain
): Vec3 | null {
  const effFk = findFkByBoneName(fkMap, chain.effector)
  const lastBone = chain.bones[chain.bones.length - 1]
  const lastFk = lastBone ? findFkByBoneName(fkMap, lastBone) : undefined
  if (!effFk || !lastFk) return null
  if (effFk.nodeId !== lastFk.nodeId) return effFk.worldPos
  const node = doc.nodes[lastFk.nodeId]
  if (node?.kind !== 'group') return effFk.worldPos
  const delta = quatRotateVec3(lastFk.worldQuat, [0, computeBoneDistalOffsetY(doc, node), 0])
  return [
    lastFk.worldPos[0] + delta[0],
    lastFk.worldPos[1] + delta[1],
    lastFk.worldPos[2] + delta[2]
  ]
}

function readNumericVec3(vec: MolangVec3 | undefined): Vec3 | null {
  if (!vec) return null
  const [x, y, z] = vec
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? [x, y, z] : null
}

function resolveNearestNumericRotation(kfs: readonly Keyframe[], t: number): Vec3 | null {
  for (const dir of [-1, 1] as const) {
    let bestDist = Infinity
    let bestVec: Vec3 | null = null
    for (const kf of kfs) {
      const vec = readNumericVec3(kf.dataPoints[0]?.pre)
      const dist = dir < 0 ? t - kf.time : kf.time - t
      if (vec && dist > 0.002 && dist < bestDist) {
        bestDist = dist
        bestVec = vec
      }
    }
    if (bestVec) return bestVec
  }
  return null
}

function buildUpsertedKeyframe(
  track: AnimationClip['tracks'][number] | undefined,
  tRounded: number,
  vec: MolangVec3
): Keyframe {
  const old = track?.keyframes.find((k) => Math.abs(k.time - tRounded) < 0.002)
  if (old) return { ...old, dataPoints: [{ ...(old.dataPoints[0] ?? {}), pre: vec }] }
  return {
    id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    time: tRounded,
    interpolation: 'linear',
    uniform: false,
    dataPoints: [{ pre: vec }]
  }
}

const findTrack = (clip: AnimationClip, bone: string, ch: BoneChannel) =>
  clip.tracks.find((tr) => tr.boneName.toLowerCase() === bone.toLowerCase() && tr.channel === ch)

function unwrapTrackOnClip(
  clip: AnimationClip,
  boneName: string,
  order: EulerOrder
): AnimationClip {
  const lower = boneName.toLowerCase()
  let changed = false
  const tracks = clip.tracks.map((tr) => {
    if (tr.boneName.toLowerCase() !== lower || tr.channel !== 'rotation' || tr.keyframes.length < 2)
      return tr
    changed = true
    return unwrapEulerTrack(tr, { order })
  })
  return changed ? { ...clip, tracks } : clip
}

/** 写入骨骼位移关键帧（按时间对齐已有关键帧或创建线性关键帧）。 */
export function upsertBonePositionKeyframe(
  clip: AnimationClip,
  boneName: string,
  payload: { readonly timeSec: number; readonly pos: Vec3 }
): AnimationClip {
  const track = findTrack(clip, boneName, 'position')
  return upsertKeyframeOnClip(clip, {
    boneName: track?.boneName ?? boneName,
    channel: 'position',
    keyframe: buildUpsertedKeyframe(
      track,
      Number(payload.timeSec.toFixed(3)),
      roundVec3(payload.pos)
    )
  })
}

/** 写入骨骼旋转关键帧并在相邻帧及整条轨道上执行欧拉角连续解缠；支持拖拽连续参考角防中途翻圈。 */
export function upsertBoneRotationKeyframe(
  clip: AnimationClip,
  boneName: string,
  payload: {
    readonly timeSec: number
    readonly deg: Vec3
    readonly order?: EulerOrder
    readonly lastDragEulers?: Map<string, Vec3>
  }
): AnimationClip {
  const order: EulerOrder = payload.order ?? 'ZYX'
  const tRounded = Number(payload.timeSec.toFixed(3))
  const track = findTrack(clip, boneName, 'rotation')
  const key = boneName.toLowerCase()
  const refEuler =
    payload.lastDragEulers?.get(key) ??
    (track ? resolveNearestNumericRotation(track.keyframes, tRounded) : null)
  const resolvedDeg: Vec3 = refEuler
    ? unwrapEulerPair(refEuler, payload.deg, order)
    : [wrapDeg180(payload.deg[0]), wrapDeg180(payload.deg[1]), wrapDeg180(payload.deg[2])]
  payload.lastDragEulers?.set(key, resolvedDeg)
  const nextClip = upsertKeyframeOnClip(clip, {
    boneName: track?.boneName ?? boneName,
    channel: 'rotation',
    keyframe: buildUpsertedKeyframe(track, tRounded, roundVec3(resolvedDeg))
  })
  return unwrapTrackOnClip(nextClip, track?.boneName ?? boneName, order)
}

function hasStanceRotOffset(boneName: string, stance?: StanceBasePoseConfig): boolean {
  if (!stance?.enabled) return false
  const lower = boneName.toLowerCase()
  return Boolean(
    (
      stance.boneOffsets[boneName] ??
      Object.entries(stance.boneOffsets).find(([k]) => k.toLowerCase() === lower)?.[1]
    )?.rotation
  )
}

/** 按骨骼名大小写不敏感查找叠加层增量姿态。 */
export function findLayerBonePose(
  poses: ReadonlyMap<string, EvaluatedBonePose> | undefined,
  boneName: string
): EvaluatedBonePose | undefined {
  if (!poses || poses.size === 0) return undefined
  const exact = poses.get(boneName)
  if (exact) return exact
  const lower = boneName.toLowerCase()
  for (const [k, v] of poses.entries()) if (k.toLowerCase() === lower) return v
  return undefined
}

/** 从求解后的局部旋转扣除静态基准、战斗基准姿态与增量叠加层旋转，保留未经截断的原始增量欧拉角。 */
export function resolveBoneAnimRotationDelta(opts: {
  readonly boneName: string
  readonly totalEuler?: Vec3
  readonly totalQuat: Vec4
  readonly baseEuler: Vec3
  readonly order: EulerOrder
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
}): Vec3 {
  const hasStance = hasStanceRotOffset(opts.boneName, opts.stanceBasePose)
  const lp = findLayerBonePose(opts.layerBasePoses, opts.boneName)
  const layerQuat =
    lp?.rotationQuat ?? (lp?.rotationDeg ? quatFromEuler(lp.rotationDeg, opts.order) : null)
  if (!hasStance && !layerQuat) {
    if (opts.totalEuler) return vec3Sub(opts.totalEuler, opts.baseEuler)
    throw new Error('totalEuler or stanceBasePose offset required')
  }
  const deltaQuat = quatNormalize(
    quatMultiply(quatConj(quatFromEuler(opts.baseEuler, opts.order)), opts.totalQuat)
  )
  const afterStance = hasStance
    ? subtractStanceFromBoneDelta(
        opts.boneName,
        { rotationQuat: deltaQuat, eulerOrder: opts.order },
        opts.stanceBasePose
      ).rotationDeg
    : undefined
  if (!layerQuat) return afterStance ?? eulerFromQuat(deltaQuat, opts.order)
  const stackQuat = afterStance ? quatFromEuler(afterStance, opts.order) : deltaQuat
  return eulerFromQuat(quatNormalize(quatMultiply(stackQuat, quatConj(layerQuat))), opts.order)
}

function findRoleFk(
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  roles: Readonly<Record<string, string>> | undefined,
  pair: readonly [string, string]
): FkBoneTransform | undefined {
  const b = roles ? Object.entries(roles).find(([, r]) => r === pair[0])?.[0] : undefined
  return (b ? findFkByBoneName(fkMap, b) : undefined) ?? findFkByBoneName(fkMap, pair[1])
}

/** 基于骨盆或根骨骼当前朝向计算头部前方 32px 相对注视目标，避免使用固定世界坐标。 */
export function computeRelativeForwardLookTarget(
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  doc: SceneDocument,
  rigMeta?: RigPhysicsMeta
): Vec3 | null {
  const roles = rigMeta?.boneRoles ?? doc.rigMeta?.boneRoles
  const headFk = findRoleFk(fkMap, roles, ['head', 'head'])
  if (!headFk) return null
  const ref =
    findRoleFk(fkMap, roles, ['pelvis', 'pelvis']) ?? findRoleFk(fkMap, roles, ['root', 'root'])
  const fwd = quatRotateVec3(ref?.worldQuat ?? [0, 0, 0, 1], [0, 0, -32])
  return [headFk.worldPos[0] + fwd[0], headFk.worldPos[1] + fwd[1], headFk.worldPos[2] + fwd[2]]
}

interface LimbSolveBaseCtx {
  readonly rigMeta: RigPhysicsMeta
  readonly upperName: string
  readonly upperNode: BoneGroupNode
  readonly upperFk: FkBoneTransform
  readonly parentFk: FkBoneTransform | undefined
  readonly endPos: Vec3
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly targetWorldPos: Vec3
  readonly order: EulerOrder
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly lastDragEulers?: Map<string, Vec3>
}

function solveSingleBoneFallback(ctx: LimbSolveBaseCtx): IkSolvedUpdate {
  const solved = solveSingleBoneAimIk({
    rootPos: ctx.upperFk.worldPos,
    endPos: ctx.endPos,
    targetPos: ctx.targetWorldPos,
    parentWorldQuat: ctx.parentFk?.worldQuat,
    currentWorldQuat: ctx.upperFk.worldQuat,
    baseLocalQuat: quatFromEuler(ctx.upperNode.rotation, ctx.order),
    limit: ctx.rigMeta.jointLimits[ctx.upperName],
    eulerOrder: ctx.order
  })
  const deg = resolveBoneAnimRotationDelta({
    ...ctx,
    boneName: ctx.upperName,
    totalEuler: solved.eulerDeg,
    totalQuat: quatFromEuler(solved.eulerDeg, ctx.order),
    baseEuler: ctx.upperNode.rotation
  })
  return {
    nextClip: upsertBoneRotationKeyframe(ctx.clip, ctx.upperName, { ...ctx, deg }),
    clampedBones: new Set<string>(solved.clamped ? [ctx.upperName] : [])
  }
}

function solveTwoBoneBranch(
  ctx: LimbSolveBaseCtx & {
    readonly doc: SceneDocument
    readonly lowerName: string
    readonly poleVector: Vec3
    readonly prevBendDir?: Vec3
    readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  }
): IkSolvedUpdate | null {
  const lowerNode = findGroupNodeByName(ctx.doc, ctx.lowerName)
  const lowerFk = findFkByBoneName(ctx.fkMap, ctx.lowerName)
  if (!lowerNode || !lowerFk) return null
  const solved = solveTwoBoneIk({
    rootPos: ctx.upperFk.worldPos,
    midPos: lowerFk.worldPos,
    endPos: ctx.endPos,
    targetPos: ctx.targetWorldPos,
    poleVector: ctx.poleVector,
    prevBendDir: ctx.prevBendDir,
    parentWorldQuat: ctx.parentFk?.worldQuat,
    upperCurrentWorldQuat: ctx.upperFk.worldQuat,
    lowerCurrentWorldQuat: lowerFk.worldQuat,
    upperBaseLocalQuat: quatFromEuler(ctx.upperNode.rotation, ctx.order),
    lowerBaseLocalQuat: quatFromEuler(lowerNode.rotation, ctx.order),
    upperLimit: ctx.rigMeta.jointLimits[ctx.upperName],
    lowerLimit: ctx.rigMeta.jointLimits[ctx.lowerName],
    eulerOrder: ctx.order
  })
  const writeRot = (clip: AnimationClip, entry: readonly [string, Vec3, Vec3]) =>
    upsertBoneRotationKeyframe(clip, entry[0], {
      ...ctx,
      deg: resolveBoneAnimRotationDelta({
        ...ctx,
        boneName: entry[0],
        totalEuler: entry[2],
        totalQuat: quatFromEuler(entry[2], ctx.order),
        baseEuler: entry[1]
      })
    })
  const c1 = writeRot(ctx.clip, [ctx.upperName, ctx.upperNode.rotation, solved.upperEulerDeg])
  return {
    nextClip: writeRot(c1, [ctx.lowerName, lowerNode.rotation, solved.lowerEulerDeg]),
    clampedBones: new Set<string>(solved.clamped ? [ctx.upperName, ctx.lowerName] : []),
    solvedBendDir: computeOrthogonalBendDir(
      ctx.upperFk.worldPos,
      solved.solvedMidPos,
      ctx.targetWorldPos
    )
  }
}

export function solveTwoOrAimIkUpdate(ctx: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly chain: RigIkChain
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly targetWorldPos: Vec3
  readonly poleVector: Vec3
  readonly prevBendDir?: Vec3
  readonly order: EulerOrder
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly lastDragEulers?: Map<string, Vec3>
}): IkSolvedUpdate | null {
  const upperName = ctx.chain.bones[0]
  const upperNode = upperName ? findGroupNodeByName(ctx.doc, upperName) : null
  const upperFk = upperName ? findFkByBoneName(ctx.fkMap, upperName) : undefined
  const endPos = resolveChainDistalEndPos(ctx.doc, ctx.fkMap, ctx.chain)
  if (!upperName || !upperNode || !upperFk || !endPos) return null
  const parentFk = upperNode.parentId ? ctx.fkMap.get(upperNode.parentId) : undefined
  const lowerName = ctx.chain.bones[1]
  if (ctx.chain.bones.length < 2 || !lowerName) {
    return solveSingleBoneFallback({ ...ctx, upperName, upperNode, upperFk, parentFk, endPos })
  }
  const refWorldQuat = resolveChainPoleRefWorldQuat({
    doc: ctx.doc,
    rigMeta: ctx.rigMeta,
    fkMap: ctx.fkMap,
    chain: ctx.chain
  })
  return solveTwoBoneBranch({
    ...ctx,
    poleVector: transformLocalPoleToWorld(ctx.poleVector, refWorldQuat),
    upperName,
    lowerName,
    upperNode,
    upperFk,
    parentFk,
    endPos
  })
}

export function buildBaseFkState(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly profile?: ModelFormatProfile
  readonly basePoses: ReadonlyMap<string, EvaluatedBonePose>
}) {
  const eulerOrder = opts.profile?.eulerOrder ?? 'ZYX'
  const fkMap = solveSceneForwardKinematics(opts.doc, { poses: opts.basePoses, eulerOrder })
  return { eulerOrder, fkMap }
}
