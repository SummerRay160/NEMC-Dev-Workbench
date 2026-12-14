/** FBIK 拖拽骨骼受影响集合收集与关键帧提交辅助（含骨盆拖拽下钉住手臂脊柱联动收录）。 */
import {
  eulerFromQuat,
  subtractStanceFromBoneDelta,
  vec3Sub,
  type AnimationClip,
  type FbikLookAtConstraint,
  type FbikPelvisRotateConstraint,
  type FbikRigContext,
  type FbikTorsoAimConstraint,
  type FkBoneTransform,
  type RigIkChain,
  type RigPhysicsMeta,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import type { EvaluatedBonePose } from './animation-pose-eval'
import {
  findGroupNodeByName,
  findFkByBoneName,
  findLayerBonePose,
  isArmIkChain,
  resolveBoneAnimRotationDelta,
  resolveChainDistalEndPos,
  upsertBonePositionKeyframe,
  upsertBoneRotationKeyframe
} from './ik-drag-helpers'
import { transformWorldPoleToLocal } from './ik-pole-space'
import type { IkRigHandleHit } from '../viewport'

type Doc = SceneDocument
type Meta = RigPhysicsMeta
export const DIRECT_POSE_KINDS = new Set<IkRigHandleHit['kind']>([
  'pelvis',
  'pelvis_aim',
  'chest_aim',
  'chest_move',
  'head_aim'
])

function findPelvisRoleNode(doc: SceneDocument, rigMeta: RigPhysicsMeta) {
  const rolePelvis = Object.entries(rigMeta.boneRoles).find(([, r]) => r === 'pelvis')?.[0]
  return rolePelvis ? findGroupNodeByName(doc, rolePelvis) : null
}

export function resolveIkDragTarget(
  doc: SceneDocument,
  rigMeta: RigPhysicsMeta,
  hit: IkRigHandleHit
): { readonly chain: RigIkChain | null; readonly pelvisBoneName: string | null } | null {
  if (!DIRECT_POSE_KINDS.has(hit.kind)) {
    const chain = rigMeta.ikChains.find((c) => c.id === hit.chainId) ?? null
    return chain ? { chain, pelvisBoneName: null } : null
  }
  const targetNode = findGroupNodeByName(doc, hit.effectorBone)
  if (hit.kind === 'pelvis' || hit.kind === 'pelvis_aim') {
    const node = targetNode ?? findPelvisRoleNode(doc, rigMeta)
    return node ? { chain: null, pelvisBoneName: node.name } : null
  }
  if (!targetNode) return null
  const pelvisBoneName =
    hit.kind === 'chest_move' ? (findPelvisRoleNode(doc, rigMeta)?.name ?? null) : null
  return { chain: null, pelvisBoneName }
}

export function resolveIkDragAnchors(
  doc: SceneDocument,
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  pair: readonly [RigIkChain | null, Vec3]
): { readonly initialEndPos: Vec3; readonly midWorldPos: Vec3 } {
  const [chain, hitPos] = pair
  if (!chain) return { initialEndPos: hitPos, midWorldPos: hitPos }
  const initialEndPos = resolveChainDistalEndPos(doc, fkMap, chain) ?? hitPos
  const lowerFk = chain.bones[1] ? findFkByBoneName(fkMap, chain.bones[1]) : undefined
  const upperFk = chain.bones[0] ? findFkByBoneName(fkMap, chain.bones[0]) : undefined
  const u = upperFk?.worldPos
  const midWorldPos: Vec3 = lowerFk
    ? lowerFk.worldPos
    : u
      ? [
          (u[0] + initialEndPos[0]) * 0.5,
          (u[1] + initialEndPos[1]) * 0.5,
          (u[2] + initialEndPos[2]) * 0.5
        ]
      : initialEndPos
  return { initialEndPos, midWorldPos }
}

export function normalizeIkPoleDirection(
  targetWorldPos: Vec3,
  midPos: Vec3,
  fallbackOrOpts: Vec3 | { readonly fallback: Vec3; readonly refWorldQuat?: Vec4 }
): Vec3 {
  const isOpts = 'fallback' in fallbackOrOpts
  const fallback: Vec3 = isOpts ? fallbackOrOpts.fallback : fallbackOrOpts
  const refWorldQuat: Vec4 | undefined = isOpts ? fallbackOrOpts.refWorldQuat : undefined
  const dx = targetWorldPos[0] - midPos[0]
  const dy = targetWorldPos[1] - midPos[1]
  const dz = targetWorldPos[2] - midPos[2]
  const len = Math.hypot(dx, dy, dz)
  if (len <= 1e-4) return fallback
  const localDir = transformWorldPoleToLocal([dx / len, dy / len, dz / len], refWorldQuat)
  const r4 = (v: number): number => Number(v.toFixed(4)) || 0
  return [r4(localDir[0]), r4(localDir[1]), r4(localDir[2])]
}

const GROUNDED_LEG_CHAIN_IDS = ['left_leg', 'right_leg'] as const
const TORSO_STOP_ROLES = new Set(['pelvis', 'root'])

function appendTorsoAncestorBones(
  touched: Set<string>,
  opts: {
    readonly doc: SceneDocument
    readonly rigMeta: RigPhysicsMeta
    readonly chain: RigIkChain
  }
): void {
  const startNode = opts.chain.bones[0] ? findGroupNodeByName(opts.doc, opts.chain.bones[0]) : null
  let curId = startNode?.parentId ?? null
  while (curId) {
    const node = opts.doc.nodes[curId]
    if (!node || node.kind !== 'group') break
    const role = opts.rigMeta.boneRoles[node.name]
    if ((role && TORSO_STOP_ROLES.has(role)) || TORSO_STOP_ROLES.has(node.name.toLowerCase())) break
    touched.add(node.name)
    curId = node.parentId
  }
}

function didBoneQuatMove(
  rigCtx: FbikRigContext,
  localQuats: Float64Array,
  boneName: string
): boolean {
  const idx = rigCtx.hierarchy.indexByNameLower.get(boneName.toLowerCase())
  if (idx === undefined) return false
  const i4 = idx * 4
  let dot = 0
  for (let k = 0; k < 4; k++)
    dot += (localQuats[i4 + k] ?? 0) * (rigCtx.restLocalQuats[i4 + k] ?? (k === 3 ? 1 : 0))
  return 2 * Math.acos(Math.min(1, Math.abs(dot))) > 1e-4
}

type LegMoveFilter = { readonly rigCtx?: FbikRigContext; readonly localQuats?: Float64Array }

function shouldAddLegBone(bone: string, filter?: LegMoveFilter): boolean {
  return (
    !filter?.rigCtx || !filter.localQuats || didBoneQuatMove(filter.rigCtx, filter.localQuats, bone)
  )
}

function appendGroundedLegBones(touched: Set<string>, rigMeta: Meta, filter?: LegMoveFilter): void {
  for (const id of GROUNDED_LEG_CHAIN_IDS) {
    const ch = rigMeta.ikChains.find((c) => c.id === id)
    if (!ch) continue
    for (const b of ch.bones) if (shouldAddLegBone(b, filter)) touched.add(b)
    if (!ch.bones.includes(ch.effector) && shouldAddLegBone(ch.effector, filter))
      touched.add(ch.effector)
  }
}

function appendHeadLookAtBone(touched: Set<string>, doc: Doc, rigMeta: Meta): void {
  const headName = Object.entries(rigMeta.boneRoles).find(([, r]) => r === 'head')?.[0] ?? 'head'
  if (findGroupNodeByName(doc, headName)) touched.add(headName)
}

function appendPinnedChainBones(
  touched: Set<string>,
  rigMeta: Meta,
  pins: ReadonlySet<string>
): void {
  for (const pinId of pins) {
    const chain = rigMeta.ikChains.find((c) => c.id === pinId)
    if (chain) for (const b of chain.bones) touched.add(b)
  }
}

function appendDirectSpineBones(touched: Set<string>, doc: Doc, rigMeta: Meta): void {
  for (const [name, role] of Object.entries(rigMeta.boneRoles))
    if ((role === 'spine' || role === 'chest') && findGroupNodeByName(doc, name)) touched.add(name)
}

const clampRange = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

export interface DirectPoseConstraintPlan {
  readonly torsoAim?: FbikTorsoAimConstraint
  readonly pelvisRotate?: FbikPelvisRotateConstraint
  readonly lookAt?: FbikLookAtConstraint
  readonly useWarmStart: boolean
}

function buildChestOrPelvisConstraint(
  handleKind: string,
  opts: {
    readonly twistMode?: boolean
    readonly shiftKey?: boolean
    readonly dx: number
    readonly dy: number
    readonly targetWorldPos: Vec3
  }
): DirectPoseConstraintPlan | null {
  if (handleKind === 'chest_aim') {
    if (opts.twistMode || opts.shiftKey) {
      return {
        torsoAim: {
          deltaEulerDeg: [0, clampRange(opts.dx * 7, -65, 65), clampRange(-opts.dy * 4.5, -36, 36)],
          weight: 1
        },
        useWarmStart: false
      }
    }
    return { torsoAim: { targetPos: opts.targetWorldPos, weight: 1 }, useWarmStart: true }
  }
  if (handleKind !== 'pelvis_aim' && handleKind !== 'pelvis_twist') return null
  if (handleKind === 'pelvis_twist' || opts.shiftKey) {
    return {
      pelvisRotate: {
        deltaEulerDeg: [clampRange(-opts.dy * 5, -30, 30), clampRange(opts.dx * 7, -45, 45), 0],
        weight: 1
      },
      useWarmStart: false
    }
  }
  return { pelvisRotate: { targetPos: opts.targetWorldPos, weight: 1 }, useWarmStart: true }
}

const shiftByAimOffset = (p: Vec3, off?: Vec3): Vec3 =>
  off ? [p[0] - off[0], p[1] - off[1], p[2] - off[2]] : p

/** 构造胸口导向/扭转、骨盆扭胯与头部视线的主动姿态约束方案。 */
export function buildDirectPoseConstraints(ctx: {
  readonly handleKind: string
  readonly twistMode?: boolean
  readonly shiftKey?: boolean
  readonly aimOffset?: Vec3
  readonly chestFollowWeight?: number
  readonly initialEndPos: Vec3
  readonly targetWorldPos: Vec3
}): DirectPoseConstraintPlan {
  const dx = ctx.targetWorldPos[0] - ctx.initialEndPos[0]
  const dy = ctx.targetWorldPos[1] - ctx.initialEndPos[1]
  const aimTarget = shiftByAimOffset(ctx.targetWorldPos, ctx.aimOffset)
  const torsoOrPelvis = buildChestOrPelvisConstraint(ctx.handleKind, {
    twistMode: ctx.twistMode,
    shiftKey: ctx.shiftKey,
    dx,
    dy,
    targetWorldPos: aimTarget
  })
  if (torsoOrPelvis) return torsoOrPelvis
  if (ctx.handleKind !== 'head_aim') return { useWarmStart: true }
  if (ctx.shiftKey) {
    const baseAim = shiftByAimOffset(ctx.initialEndPos, ctx.aimOffset)
    return {
      lookAt: {
        targetPos: [baseAim[0], baseAim[1] + dy * 0.5, baseAim[2]],
        forwardAxis: [0, 0, -1],
        rollDeg: clampRange(dx * 5.5, -35, 35),
        weight: 1,
        chestFollowWeight: 0
      },
      useWarmStart: false
    }
  }
  return {
    lookAt: {
      targetPos: aimTarget,
      forwardAxis: [0, 0, -1],
      weight: 1,
      chestFollowWeight: ctx.chestFollowWeight ?? 0
    },
    useWarmStart: true
  }
}

export interface TouchedCollectOpts {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly chain: RigIkChain | null
  readonly handleKind?: string
  readonly pelvisBoneName?: string | null
  readonly pinnedChainIds: ReadonlySet<string>
  readonly torsoFollow?: boolean
  readonly headLookAt?: boolean
  readonly chestFollowWeight?: number
  readonly altKey?: boolean
  readonly rigCtx?: FbikRigContext
  readonly localQuats?: Float64Array
}

function appendDirectHandleBones(touched: Set<string>, opts: TouchedCollectOpts): void {
  const kind = opts.handleKind
  if ((kind === 'pelvis_aim' || kind === 'pelvis_twist') && opts.pelvisBoneName)
    touched.add(opts.pelvisBoneName)
  if (kind === 'chest_aim' || kind === 'chest_move')
    appendDirectSpineBones(touched, opts.doc, opts.rigMeta)
  if (kind === 'head_aim') {
    appendHeadLookAtBone(touched, opts.doc, opts.rigMeta)
    if ((opts.chestFollowWeight ?? 0) > 1e-4)
      appendDirectSpineBones(touched, opts.doc, opts.rigMeta)
  }
}

function appendOptionalChainCouplings(
  touched: Set<string>,
  opts: TouchedCollectOpts,
  isPelvisDrag: boolean
): void {
  if (opts.torsoFollow && opts.chain && isArmIkChain(opts.chain, opts.rigMeta))
    appendTorsoAncestorBones(touched, { doc: opts.doc, rigMeta: opts.rigMeta, chain: opts.chain })
  if (isPelvisDrag)
    for (const pinId of opts.pinnedChainIds) {
      const ch = opts.rigMeta.ikChains.find((c) => c.id === pinId)
      if (ch && isArmIkChain(ch, opts.rigMeta))
        appendTorsoAncestorBones(touched, { doc: opts.doc, rigMeta: opts.rigMeta, chain: ch })
    }
  if (opts.headLookAt) appendHeadLookAtBone(touched, opts.doc, opts.rigMeta)
  appendPinnedChainBones(touched, opts.rigMeta, opts.pinnedChainIds)
}

/** 收集本次 FBIK 拖拽需要写入旋转关键帧的骨骼集合（按句柄严格隔离，零跨区污染）。 */
export function collectTouchedRotationBones(opts: TouchedCollectOpts): Set<string> {
  if (opts.handleKind === 'head_aim' && (opts.chestFollowWeight ?? 0) <= 1e-4) {
    const touched = new Set<string>()
    appendHeadLookAtBone(touched, opts.doc, opts.rigMeta)
    return touched
  }
  const touched = new Set<string>(opts.chain?.bones ?? [])
  const isChestMove = opts.handleKind === 'chest_move'
  const isPelvisDrag =
    Boolean(opts.pelvisBoneName) &&
    opts.handleKind !== 'chest_aim' &&
    opts.handleKind !== 'head_aim' &&
    !isChestMove
  if (isPelvisDrag) appendGroundedLegBones(touched, opts.rigMeta)
  else if (isChestMove && !opts.altKey)
    appendGroundedLegBones(touched, opts.rigMeta, {
      rigCtx: opts.rigCtx,
      localQuats: opts.localQuats
    })
  appendDirectHandleBones(touched, opts)
  appendOptionalChainCouplings(touched, opts, isPelvisDrag)
  return touched
}

/** 提交骨盆位移动画关键帧（自动扣除基准姿态与叠加层偏移）。 */
export function commitPelvisPositionDelta(opts: {
  readonly clip: AnimationClip
  readonly pelvisBoneName: string
  readonly handleKind?: string
  readonly timeSec: number
  readonly rigCtx: FbikRigContext
  readonly localPos: Float64Array
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
}): AnimationClip {
  const h = opts.rigCtx.hierarchy
  const idx = h.indexByNameLower.get(opts.pelvisBoneName.toLowerCase())
  if (idx === undefined) return opts.clip
  const p3 = idx * 3
  const [lp, bp, rp] = [opts.localPos, h.baseLocalPos, opts.rigCtx.restLocalPos]
  const dragDelta: Vec3 = [
    (lp[p3] as number) - (rp[p3] as number),
    (lp[p3 + 1] as number) - (rp[p3 + 1] as number),
    (lp[p3 + 2] as number) - (rp[p3 + 2] as number)
  ]
  if (opts.handleKind === 'chest_move' && Math.hypot(...dragDelta) <= 1e-4) return opts.clip
  const rawDelta: Vec3 = [
    (lp[p3] as number) - (bp[p3] as number),
    (lp[p3 + 1] as number) - (bp[p3 + 1] as number),
    (lp[p3 + 2] as number) - (bp[p3 + 2] as number)
  ]
  const afterStance = opts.stanceBasePose?.enabled
    ? (subtractStanceFromBoneDelta(opts.pelvisBoneName, { position: rawDelta }, opts.stanceBasePose)
        .position ?? rawDelta)
    : rawDelta
  const layerPos = findLayerBonePose(opts.layerBasePoses, opts.pelvisBoneName)?.position
  const pos = layerPos ? vec3Sub(afterStance, layerPos) : afterStance
  return upsertBonePositionKeyframe(opts.clip, opts.pelvisBoneName, {
    timeSec: opts.timeSec,
    pos
  })
}

/** 提交全部受影响骨骼的局部欧拉旋转关键帧。 */
export function commitTouchedBoneRotations(opts: {
  readonly doc: SceneDocument
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly rigCtx: FbikRigContext
  readonly localQuats: Float64Array
  readonly touched: ReadonlySet<string>
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly lastDragEulers?: Map<string, Vec3>
}): AnimationClip {
  let nextClip = opts.clip
  const { hierarchy: h, eulerOrder: order } = opts.rigCtx
  const q = opts.localQuats
  for (const bName of opts.touched) {
    const idx = h.indexByNameLower.get(bName.toLowerCase())
    if (idx === undefined) continue
    const i4 = idx * 4
    const lq: Vec4 = [q[i4] ?? 0, q[i4 + 1] ?? 0, q[i4 + 2] ?? 0, q[i4 + 3] ?? 1]
    const baseEuler = findGroupNodeByName(opts.doc, bName)?.rotation ?? ([0, 0, 0] as const)
    const deg = resolveBoneAnimRotationDelta({
      boneName: bName,
      totalEuler: eulerFromQuat(lq, order),
      totalQuat: lq,
      baseEuler,
      order,
      stanceBasePose: opts.stanceBasePose,
      layerBasePoses: opts.layerBasePoses
    })
    nextClip = upsertBoneRotationKeyframe(nextClip, bName, {
      timeSec: opts.timeSec,
      deg,
      order,
      lastDragEulers: opts.lastDragEulers
    })
  }
  return nextClip
}
