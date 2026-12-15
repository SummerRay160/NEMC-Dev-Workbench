/** 纯 TypeScript 姿态运动学诊断：计算双脚离地高度、质心投影与支撑裕度以及关节限位越界。 */
import { evaluateClipPose, type EvaluatedBonePose } from '../animation'
import type {
  AnimationClip,
  BoneGroupNode,
  CubeNode,
  EulerOrder,
  Mat4Tuple,
  MeshNode,
  RigBoneRole,
  RigJointLimit,
  RigPhysicsMeta,
  SceneDocument,
  StanceBasePoseConfig,
  Vec2,
  Vec3,
  Vec4
} from '../ir'
import {
  eulerFromQuat,
  mat4FromQuat,
  mat4TransformPoint,
  quatFromEuler,
  solveSceneForwardKinematics,
  vec3Add,
  vec3Sub,
  type FkBoneTransform
} from '../math'
import { getFormatProfile, type ModelFormatProfile } from '../profile'
import { inferRigPhysicsMeta } from './auto-rig'
import { composePoseWithStance } from './stance-pose'
import { computeConvexHull2D, signedSupportMargin2D } from './support-polygon'

export interface PoseJointLimitViolation {
  readonly boneName: string
  readonly axis: 'x' | 'y' | 'z'
  readonly angleDeg: number
  readonly minDeg: number
  readonly maxDeg: number
  readonly excessDeg: number
}

export interface PoseComDiagnostics {
  readonly comWorldPos: Vec3
  readonly comGroundProjection: Vec3
  readonly supportPolygonXZ: readonly Vec2[]
  readonly supportMarginPx: number
  readonly balanced: boolean
}

export interface PoseKinematicsDiagnostics {
  readonly timeSec: number
  readonly groundY: number
  readonly lowestVertexY: number
  readonly footMinY: number | null
  readonly footLeftMinY: number | null
  readonly footRightMinY: number | null
  readonly footLeftHeightPx: number | null
  readonly footRightHeightPx: number | null
  readonly comWorldPos: Vec3
  readonly supportMarginPx: number
  readonly comDiagnostics: PoseComDiagnostics
  readonly jointLimitViolations: readonly PoseJointLimitViolation[]
}

export interface PoseKinematicsDiagnosticInput {
  readonly doc: SceneDocument
  readonly clip?: AnimationClip | null
  readonly timeSec?: number
  readonly rigMeta?: RigPhysicsMeta | null
  readonly stanceBasePose?: StanceBasePoseConfig | null
  readonly poses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly profile?: ModelFormatProfile
  readonly eulerOrder?: EulerOrder
  readonly groundY?: number
}

const AXES: readonly ('x' | 'y' | 'z')[] = ['x', 'y', 'z']
const EPS = 1e-4
const ID_QUAT: Vec4 = [0, 0, 0, 1]
const round3 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(3)))
const wrapDeg180 = (deg: number): number => {
  const w = ((((deg + 180) % 360) + 360) % 360) - 180
  return w === -180 && deg > 0 ? 180 : w
}

function buildEffectivePoses(
  input: PoseKinematicsDiagnosticInput,
  order: EulerOrder
): Map<string, EvaluatedBonePose> {
  const poses = input.poses
    ? new Map(input.poses)
    : input.clip
      ? evaluateClipPose(input.clip, input.timeSec ?? 0, {
          doc: input.doc,
          profile: input.profile,
          eulerOrder: order
        })
      : new Map<string, EvaluatedBonePose>()
  if (input.stanceBasePose?.enabled) {
    composePoseWithStance(poses, input.stanceBasePose, { doc: input.doc, eulerOrder: order })
  }
  return poses
}

type BoneMatCtx = {
  readonly bone: BoneGroupNode
  readonly worldMat: Mat4Tuple
  readonly order: EulerOrder
}
type GeomCtx = {
  readonly order: EulerOrder
  readonly meta: RigPhysicsMeta
  readonly leftFeet: ReadonlySet<string>
  readonly rightFeet: ReadonlySet<string>
  readonly acc: KinematicsAccum
}

function computeCubeWorldMetrics(cube: CubeNode, ctx: BoneMatCtx) {
  const inf = cube.inflate + (ctx.bone.inflate ?? 0)
  const c0 = (cube.from[0] + cube.to[0]) * 0.5 - cube.origin[0]
  const c1 = (cube.from[1] + cube.to[1]) * 0.5 - cube.origin[1]
  const c2 = (cube.from[2] + cube.to[2]) * 0.5 - cube.origin[2]
  const h0 = ((cube.to[0] - cube.from[0]) * 0.5 + inf) * cube.stretch[0]
  const h1 = ((cube.to[1] - cube.from[1]) * 0.5 + inf) * cube.stretch[1]
  const h2 = ((cube.to[2] - cube.from[2]) * 0.5 + inf) * cube.stretch[2]
  const hasRot = cube.rotation[0] !== 0 || cube.rotation[1] !== 0 || cube.rotation[2] !== 0
  const localMat = mat4FromQuat(
    hasRot ? quatFromEuler(cube.rotation, ctx.order) : ID_QUAT,
    vec3Sub(cube.origin, ctx.bone.origin)
  )
  const corners: Vec3[] = []
  for (const xi of [c0 - h0, c0 + h0])
    for (const yi of [c1 - h1, c1 + h1])
      for (const zi of [c2 - h2, c2 + h2])
        corners.push(mat4TransformPoint(ctx.worldMat, mat4TransformPoint(localMat, [xi, yi, zi])))
  const volume =
    Math.max(0.05, Math.abs(h0 * 2)) *
    Math.max(0.05, Math.abs(h1 * 2)) *
    Math.max(0.05, Math.abs(h2 * 2))
  return {
    corners,
    center: mat4TransformPoint(ctx.worldMat, mat4TransformPoint(localMat, [c0, c1, c2])),
    volume
  }
}

function resolveFootSide(
  meta: RigPhysicsMeta,
  roles: readonly RigBoneRole[],
  chainId: string
): ReadonlySet<string> {
  for (const role of roles) {
    const names = Object.entries(meta.boneRoles)
      .filter(([, r]) => r === role)
      .map(([n]) => n.toLowerCase())
    if (names.length > 0) return new Set(names)
  }
  const eff = meta.ikChains.find((c) => c.id === chainId)?.effector
  return eff ? new Set([eff.toLowerCase()]) : new Set()
}

interface KinematicsAccum {
  lowestVertexY: number
  footLeftMinY: number
  footRightMinY: number
  totalMass: number
  massMoment: [number, number, number]
  readonly footPointsXZ: Vec2[]
}

function sampleBoneChildren(doc: SceneDocument, ctx: BoneMatCtx) {
  const corners: Vec3[] = []
  let volume = 0
  let sumCenter: Vec3 = [0, 0, 0]
  for (const cid of ctx.bone.children) {
    const child = doc.nodes[cid]
    if (!child || !child.visible) continue
    if (child.kind === 'cube') {
      const m = computeCubeWorldMetrics(child, ctx)
      corners.push(...m.corners)
      volume += m.volume
      sumCenter = vec3Add(sumCenter, [
        m.center[0] * m.volume,
        m.center[1] * m.volume,
        m.center[2] * m.volume
      ])
    } else if (child.kind === 'mesh') {
      const mNode = child as MeshNode
      const meshMat = mat4FromQuat(
        mNode.rotation.some((v) => v !== 0) ? quatFromEuler(mNode.rotation, ctx.order) : ID_QUAT,
        vec3Sub(mNode.origin, ctx.bone.origin)
      )
      for (const v of Object.values(mNode.vertices))
        corners.push(
          mat4TransformPoint(ctx.worldMat, mat4TransformPoint(meshMat, vec3Sub(v, mNode.origin)))
        )
    }
  }
  return { corners, volume, sumCenter }
}

function recordFootSample(
  acc: KinematicsAccum,
  corners: readonly Vec3[],
  flags: { readonly isLeft: boolean; readonly isRight: boolean }
): void {
  for (const pt of corners) {
    acc.lowestVertexY = Math.min(acc.lowestVertexY, pt[1])
    if (flags.isLeft) acc.footLeftMinY = Math.min(acc.footLeftMinY, pt[1])
    if (flags.isRight) acc.footRightMinY = Math.min(acc.footRightMinY, pt[1])
    if (flags.isLeft || flags.isRight) acc.footPointsXZ.push([pt[0], pt[2]])
  }
}

function accumulateBoneGeometry(doc: SceneDocument, fk: FkBoneTransform, ctx: GeomCtx): void {
  const bone = doc.nodes[fk.nodeId]
  if (!bone || bone.kind !== 'group' || !bone.visible) return
  const lower = bone.name.toLowerCase()
  const { corners, volume, sumCenter } = sampleBoneChildren(doc, {
    bone,
    worldMat: fk.worldMat,
    order: ctx.order
  })
  recordFootSample(ctx.acc, corners, {
    isLeft: ctx.leftFeet.has(lower),
    isRight: ctx.rightFeet.has(lower)
  })
  const override = ctx.meta.massOverrides[bone.name]
  const mass = override?.mass ?? volume * (override?.density ?? 1)
  if (mass <= 0) return
  const c: Vec3 =
    volume > 0 ? [sumCenter[0] / volume, sumCenter[1] / volume, sumCenter[2] / volume] : fk.worldPos
  ctx.acc.totalMass += mass
  ctx.acc.massMoment[0] += c[0] * mass
  ctx.acc.massMoment[1] += c[1] * mass
  ctx.acc.massMoment[2] += c[2] * mass
}

function checkBoneAxes(
  boneName: string,
  deg: Vec3,
  ctx: { readonly limit: RigJointLimit; readonly out: PoseJointLimitViolation[] }
): void {
  for (let i = 0; i < 3; i++) {
    const axis = AXES[i]
    if (!axis) continue
    const raw = deg[i] ?? 0
    const minDeg = ctx.limit.min[i] ?? -180
    const maxDeg = ctx.limit.max[i] ?? 180
    if (raw >= minDeg - EPS && raw <= maxDeg + EPS) continue
    const wrapped = wrapDeg180(raw)
    if (wrapped >= minDeg - EPS && wrapped <= maxDeg + EPS) continue
    ctx.out.push({
      boneName,
      axis,
      angleDeg: round3(wrapped),
      minDeg,
      maxDeg,
      excessDeg: round3(wrapped < minDeg ? minDeg - wrapped : wrapped - maxDeg)
    })
  }
}

function checkJointLimits(
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  limits: Readonly<Record<string, RigJointLimit>>,
  order: EulerOrder
): PoseJointLimitViolation[] {
  const lowerMap = new Map([...poses.entries()].map(([k, v]) => [k.toLowerCase(), v]))
  const out: PoseJointLimitViolation[] = []
  for (const [boneName, limit] of Object.entries(limits)) {
    const pose = poses.get(boneName) ?? lowerMap.get(boneName.toLowerCase())
    const deg =
      pose?.rotationDeg ?? (pose?.rotationQuat ? eulerFromQuat(pose.rotationQuat, order) : null)
    if (deg) checkBoneAxes(boneName, deg, { limit, out })
  }
  return out
}

function finalizeDiagnostics(
  acc: KinematicsAccum,
  ctx: {
    readonly timeSec: number
    readonly groundY: number
    readonly jointLimitViolations: readonly PoseJointLimitViolation[]
  }
): PoseKinematicsDiagnostics {
  const footLeftMinY = Number.isFinite(acc.footLeftMinY) ? round3(acc.footLeftMinY) : null
  const footRightMinY = Number.isFinite(acc.footRightMinY) ? round3(acc.footRightMinY) : null
  const footMinY =
    footLeftMinY !== null && footRightMinY !== null
      ? Math.min(footLeftMinY, footRightMinY)
      : (footLeftMinY ?? footRightMinY)
  const comWorldPos: Vec3 =
    acc.totalMass > 0
      ? [
          round3(acc.massMoment[0] / acc.totalMass),
          round3(acc.massMoment[1] / acc.totalMass),
          round3(acc.massMoment[2] / acc.totalMass)
        ]
      : [0, 0, 0]
  const hull = computeConvexHull2D(acc.footPointsXZ).map(([x, z]) => [round3(x), round3(z)] as Vec2)
  const supportMarginPx = round3(signedSupportMargin2D([comWorldPos[0], comWorldPos[2]], hull))
  const comDiagnostics: PoseComDiagnostics = {
    comWorldPos,
    comGroundProjection: [comWorldPos[0], round3(ctx.groundY), comWorldPos[2]],
    supportPolygonXZ: hull,
    supportMarginPx,
    balanced: hull.length >= 3 ? supportMarginPx >= -0.5 : Math.abs(supportMarginPx) <= 2
  }
  return {
    timeSec: round3(ctx.timeSec),
    groundY: round3(ctx.groundY),
    lowestVertexY: Number.isFinite(acc.lowestVertexY) ? round3(acc.lowestVertexY) : 0,
    footMinY,
    footLeftMinY,
    footRightMinY,
    footLeftHeightPx: footLeftMinY !== null ? round3(footLeftMinY - ctx.groundY) : null,
    footRightHeightPx: footRightMinY !== null ? round3(footRightMinY - ctx.groundY) : null,
    comWorldPos,
    supportMarginPx,
    comDiagnostics,
    jointLimitViolations: ctx.jointLimitViolations
  }
}

/** 诊断指定姿态的几何离地高度、足部支撑多边形重心投影裕度与关节限位越界。 */
export function diagnosePoseKinematics(
  input: PoseKinematicsDiagnosticInput
): PoseKinematicsDiagnostics {
  const order =
    input.eulerOrder ?? input.profile?.eulerOrder ?? getFormatProfile(input.doc.formatId).eulerOrder
  const poses = buildEffectivePoses(input, order)
  const fk = solveSceneForwardKinematics(input.doc, { poses, eulerOrder: order })
  const meta = input.rigMeta ?? inferRigPhysicsMeta(input.doc, input.profile)
  const leftFeet = resolveFootSide(meta, ['foot_l', 'shin_l', 'thigh_l'], 'left_leg')
  const rightFeet = resolveFootSide(meta, ['foot_r', 'shin_r', 'thigh_r'], 'right_leg')
  const acc: KinematicsAccum = {
    lowestVertexY: Infinity,
    footLeftMinY: Infinity,
    footRightMinY: Infinity,
    totalMass: 0,
    massMoment: [0, 0, 0],
    footPointsXZ: []
  }
  for (const fkEntry of fk.values())
    accumulateBoneGeometry(input.doc, fkEntry, { order, meta, leftFeet, rightFeet, acc })
  return finalizeDiagnostics(acc, {
    timeSec: input.timeSec ?? 0,
    groundY: input.groundY ?? 0,
    jointLimitViolations: checkJointLimits(poses, meta.jointLimits, order)
  })
}
