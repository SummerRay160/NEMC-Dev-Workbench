/** FBIK 拖拽骨骼受影响集合收集与关键帧提交辅助（含骨盆拖拽下钉住手臂脊柱联动收录）。 */
import {
  eulerFromQuat,
  subtractStanceFromBoneDelta,
  vec3Sub,
  type AnimationClip,
  type FbikRigContext,
  type RigIkChain,
  type RigPhysicsMeta,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import type { EvaluatedBonePose } from '../viewport-eval/animation-pose-eval'
import {
  findGroupNodeByName,
  findLayerBonePose,
  isArmIkChain,
  resolveBoneAnimRotationDelta,
  upsertBonePositionKeyframe,
  upsertBoneRotationKeyframe
} from './ik-keyframe-ops'

type Doc = SceneDocument
type Meta = RigPhysicsMeta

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
