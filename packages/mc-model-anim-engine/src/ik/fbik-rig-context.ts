/** FBIK 预编译骨骼上下文与零分配 TypedArray 工作区构造（含静态休止 FK 缓存）。 */
import type { RigBoneRole, RigPhysicsMeta, SceneDocument, Vec3 } from '../ir'
import {
  compileFkHierarchy,
  createFkBufferWorkspace,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  solveSceneFkIntoBuffers,
  type FkBonePoseInput,
  type FkBufferWorkspace
} from '../math'
import { getFormatProfile } from '../profile'
import { registerRigContextRoleTags } from './fbik-torso-follow'
import type { CreateFbikRigContextOptions, FbikRigContext, FbikWorkspace } from './fbik-types'
import { initSpineWorkspaceBuffer } from './fbik-spine-pass'
import { resolveBoneSoleHalfDepth } from './ik-pole-math'
import { createBufferLimitSpec, type BufferJointLimitSpec } from './joint-limits'

const DEFAULT_TWIST: Vec3 = [0, -1, 0]
const CENTRAL_SPINE_ROLES = new Set<RigBoneRole>(['root', 'pelvis', 'spine', 'chest', 'head'])
const SOLE_ROLE_PAT = /^(?:thigh|shin|foot)_[lr]$/
const REST_FK_SYM = Symbol('fbikRestFk')
type CtxRestFk = FbikRigContext & { [REST_FK_SYM]?: FkBufferWorkspace }

export function getCachedRestFk(ctx: FbikRigContext): FkBufferWorkspace | undefined {
  return (ctx as CtxRestFk)[REST_FK_SYM]
}

function applyPoseEntry(idx: number, pose: FkBonePoseInput, ctx: FbikRigContext): boolean {
  const p3 = idx * 3
  const q4 = idx * 4
  const { restLocalPos: lp, restLocalQuats: lq, baseLocalEulers: be } = ctx
  if (pose.position)
    for (let k = 0; k < 3; k++) lp[p3 + k] = (lp[p3 + k] as number) + (pose.position[k] as number)
  if (pose.rotationQuat)
    lq.set(
      quatNormalize(
        quatMultiply(
          [lq[q4] as number, lq[q4 + 1] as number, lq[q4 + 2] as number, lq[q4 + 3] as number],
          pose.rotationQuat
        )
      ),
      q4
    )
  else if (pose.rotationDeg) {
    const [dx, dy, dz] = pose.rotationDeg
    const e: Vec3 = [
      (be[p3] as number) + dx,
      (be[p3 + 1] as number) + dy,
      (be[p3 + 2] as number) + dz
    ]
    lq.set(quatFromEuler(e, ctx.eulerOrder), q4)
  }
  if (pose.scale) ctx.restLocalScale.set(pose.scale, p3)
  return Boolean(pose.scale)
}

function computeBoneTwistAxes(meta: RigPhysicsMeta, ctx: FbikRigContext): Vec3[] {
  const { boneCount: count, baseLocalPos: b, parentIndices, boneNames } = ctx.hierarchy
  const axes = new Array<Vec3>(count).fill(DEFAULT_TWIST)
  for (let i = 0; i < count; i++)
    if (CENTRAL_SPINE_ROLES.has(meta.boneRoles[boneNames[i] as string] as RigBoneRole))
      axes[i] = [0, 1, 0]
  for (let c = 0; c < count; c++) {
    const p = parentIndices[c] as number
    const c3 = c * 3
    if (p < 0 || axes[p] !== DEFAULT_TWIST) continue
    const len = Math.sqrt(
      (b[c3] as number) ** 2 + (b[c3 + 1] as number) ** 2 + (b[c3 + 2] as number) ** 2
    )
    if (len > 1e-6)
      axes[p] = [(b[c3] as number) / len, (b[c3 + 1] as number) / len, (b[c3 + 2] as number) / len]
  }
  return axes
}

function populateRigMeta(doc: SceneDocument, meta: RigPhysicsMeta, ctx: FbikRigContext): void {
  const { boneCount: count, boneNames, nodeIds } = ctx.hierarchy
  const axes = computeBoneTwistAxes(meta, ctx)
  const specs = ctx.limitSpecs as (BufferJointLimitSpec | null)[]
  for (let i = 0; i < count; i++) {
    const name = boneNames[i] as string
    const nodeId = nodeIds[i] as string
    ;(ctx.indexByName as Map<string, number>).set(name, i)
    const node = doc.nodes[nodeId]
    if (node && (node.kind === 'group' || node.kind === 'locator'))
      ctx.baseLocalEulers.set(node.rotation, i * 3)
    if (SOLE_ROLE_PAT.test(meta.boneRoles[name] ?? '') || /shin|foot|leg/i.test(name))
      ctx.soleHalfDepths[i] = resolveBoneSoleHalfDepth(doc, nodeId)
    const lim = meta.jointLimits[name]
    if (!lim) continue
    ctx.stiffness[i] = Math.max(0, Math.min(1, lim.stiffness ?? 0.35))
    specs[i] = createBufferLimitSpec(axes[i] as Vec3, lim, ctx.eulerOrder)
  }
}

/** 预编译 FBIK 骨骼上下文（含扁平层级、刚度、Swing-Twist 限位、扭转轴与脚底深度缓冲）。 */
export function createFbikRigContext(
  doc: SceneDocument,
  rigMeta: RigPhysicsMeta,
  options: CreateFbikRigContextOptions = {}
): FbikRigContext {
  const order = options.eulerOrder ?? getFormatProfile(doc.formatId).eulerOrder,
    hierarchy = compileFkHierarchy(doc, { eulerOrder: order }),
    count = hierarchy.boneCount,
    ctx: FbikRigContext = {
      hierarchy,
      indexByName: new Map<string, number>(),
      eulerOrder: order,
      stiffness: new Float64Array(count).fill(0.35),
      limitSpecs: new Array<BufferJointLimitSpec | null>(count).fill(null),
      baseLocalEulers: new Float64Array(count * 3),
      restLocalPos: new Float64Array(hierarchy.baseLocalPos),
      restLocalQuats: new Float64Array(hierarchy.baseLocalQuats),
      restLocalScale: new Float64Array(count * 3).fill(1),
      hasCustomScale: false,
      headBoneIndex: hierarchy.boneNames.findIndex((n) => rigMeta.boneRoles[n] === 'head'),
      pelvisBoneIndex: hierarchy.boneNames.findIndex((n) => rigMeta.boneRoles[n] === 'pelvis'),
      soleHalfDepths: new Float64Array(count)
    }
  populateRigMeta(doc, rigMeta, ctx)
  registerRigContextRoleTags(ctx, rigMeta)
  for (const [name, pose] of options.initialPoses?.entries() ?? []) {
    const idx = hierarchy.indexByNameLower.get(name.toLowerCase())
    if (idx !== undefined && applyPoseEntry(idx, pose, ctx))
      (ctx as { hasCustomScale: boolean }).hasCustomScale = true
  }
  const restFk = createFkBufferWorkspace(count)
  solveSceneFkIntoBuffers(
    hierarchy,
    { localPos: ctx.restLocalPos, localQuat: ctx.restLocalQuats, localScale: ctx.restLocalScale },
    restFk
  )
  ;(ctx as CtxRestFk)[REST_FK_SYM] = restFk
  return ctx
}

/** 创建预分配 Float64Array / Int32Array FBIK 工作区，稳态求解零堆分配。 */
export function createFbikWorkspace(boneCount: number, effectorCount: number): FbikWorkspace {
  const bones = Math.max(0, Math.floor(boneCount)),
    effs = Math.max(0, Math.floor(effectorCount)),
    fk = createFkBufferWorkspace(bones),
    localPos = new Float64Array(bones * 3),
    localQuat = new Float64Array(bones * 4),
    effectorResiduals = new Float64Array(effs),
    stepScratch = new Float64Array(52)
  const ws: FbikWorkspace = {
    boneCount: bones,
    effectorCount: effs,
    fkWorkspace: fk,
    localPose: { localPos, localQuat, localScale: new Float64Array(bones * 3).fill(1) },
    dirtyFlags: new Uint8Array(bones),
    limitScratch: stepScratch.subarray(32),
    stepScratch,
    legScratch: new Float64Array(48),
    effectorBoneIndices: new Int32Array(effs),
    chainIndices: new Int32Array(effs * Math.max(1, bones)),
    chainLengths: new Int32Array(effs),
    effectiveTargets: new Float64Array(effs * 3),
    effectorShoulderIndices: new Int32Array(effs).fill(-1),
    effectorMaxReach: new Float64Array(effs),
    effectorResiduals,
    result: {
      converged: false,
      iterations: 0,
      maxResidual: 0,
      meanResidual: 0,
      localPos,
      localQuats: localQuat,
      worldPos: fk.worldPos,
      worldQuats: fk.worldQuats,
      effectorResiduals
    }
  }
  initSpineWorkspaceBuffer(ws)
  return ws
}
