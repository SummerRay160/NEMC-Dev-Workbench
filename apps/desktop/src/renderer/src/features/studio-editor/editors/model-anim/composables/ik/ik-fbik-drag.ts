/** 全身逆运动学（FBIK）拖拽会话构建、骨盆下蹲约束与关键帧写入。 */
import {
  createFbikRigContext,
  createFbikWorkspace,
  solveFullBodyIk,
  type AnimationClip,
  type EulerOrder,
  type FbikEffector,
  type FbikRigContext,
  type FbikSolveOptions,
  type FbikWorkspace,
  type FkBoneTransform,
  type RigIkChain,
  type RigPhysicsMeta,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import {
  augmentDocWithDistalTips,
  collectClampedBones,
  fbikTipNameOf,
  needsVirtualDistalTip
} from './ik-fbik-limit-probe'
import type { EvaluatedBonePose } from '../viewport-eval/animation-pose-eval'
import {
  computeRelativeForwardLookTarget,
  isArmIkChain,
  resolveChainDistalEndPos,
  type IkSolvedUpdate
} from './ik-keyframe-ops'
import { buildDirectPoseConstraints } from './ik-fbik-direct'
import {
  collectTouchedRotationBones,
  commitPelvisPositionDelta,
  commitTouchedBoneRotations
} from './ik-fbik-drag-commit'

export interface FbikSessionState {
  readonly rigCtx: FbikRigContext
  readonly workspace: FbikWorkspace
  readonly warmLocalPos: Float64Array
  readonly warmLocalQuats: Float64Array
  hasWarmPose: boolean
}

export type GroundedLegTargets = ReadonlyMap<string, Vec3>

const GROUNDED_LEG_CHAIN_IDS = ['left_leg', 'right_leg'] as const
const DEFAULT_LEG_POLE: Vec3 = [0, 0, -1]
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))
const clampReachThreshold = (v?: number): number =>
  v === undefined ? 0.88 : Math.max(0.5, Math.min(0.95, v))

/** 预构建 FBIK 骨骼上下文与零堆分配工作区（额外预留骨盆手柄槽位）。 */
export function prepareFbikSession(opts: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly eulerOrder: EulerOrder
  readonly basePoses: ReadonlyMap<string, EvaluatedBonePose>
}): FbikSessionState {
  const fbikDoc = augmentDocWithDistalTips(opts.doc, opts.rigMeta)
  const rigCtx = createFbikRigContext(fbikDoc, opts.rigMeta, {
    eulerOrder: opts.eulerOrder,
    initialPoses: opts.basePoses
  })
  const workspace = createFbikWorkspace(
    rigCtx.hierarchy.boneCount,
    Math.max(1, opts.rigMeta.ikChains.length + 1)
  )
  return {
    rigCtx,
    workspace,
    warmLocalPos: new Float64Array(rigCtx.restLocalPos),
    warmLocalQuats: new Float64Array(rigCtx.restLocalQuats),
    hasWarmPose: false
  }
}

/** 采样拖拽起始时刻双腿远端接地目标，强制 Y >= 0。 */
export function snapshotGroundedLegTargets(
  doc: SceneDocument,
  rigMeta: RigPhysicsMeta,
  fkMap: ReadonlyMap<string, FkBoneTransform>
): GroundedLegTargets {
  const targets = new Map<string, Vec3>()
  for (const chainId of GROUNDED_LEG_CHAIN_IDS) {
    const legChain = rigMeta.ikChains.find((c) => c.id === chainId)
    if (!legChain) continue
    const pos = resolveChainDistalEndPos(doc, fkMap, legChain)
    if (pos) targets.set(legChain.id, [pos[0], Math.max(0, pos[1]), pos[2]])
  }
  return targets
}

function resolveFbikEffectorSpec(
  chain: RigIkChain,
  opts?: { readonly omitChainLength?: boolean }
): { readonly boneName: string; readonly chainLength?: number } {
  const boneName = needsVirtualDistalTip(chain) ? fbikTipNameOf(chain.id) : chain.effector
  if (opts?.omitChainLength) return { boneName }
  const len = needsVirtualDistalTip(chain)
    ? chain.bones.length
    : chain.bones.includes(chain.effector)
      ? Math.max(0, chain.bones.length - 1)
      : chain.bones.length
  return { boneName, chainLength: len }
}

function appendPinnedChainEffectors(
  effectors: FbikEffector[],
  ctx: {
    readonly doc: SceneDocument
    readonly rigMeta: RigPhysicsMeta
    readonly fkMap: ReadonlyMap<string, FkBoneTransform>
    readonly pinnedChainIds: ReadonlySet<string>
    readonly excludeIds: ReadonlySet<string>
  }
): void {
  for (const pinId of ctx.pinnedChainIds) {
    if (ctx.excludeIds.has(pinId)) continue
    const pChain = ctx.rigMeta.ikChains.find((c) => c.id === pinId)
    const pPos = pChain ? resolveChainDistalEndPos(ctx.doc, ctx.fkMap, pChain) : null
    if (!pChain || !pPos) continue
    const pSpec = resolveFbikEffectorSpec(pChain)
    const isTwoBone = pChain.bones.length === 2
    effectors.push({
      boneName: pSpec.boneName,
      targetPos: pPos,
      weight: 0.9,
      ...(isTwoBone ? { solverMode: 'two_bone' as const } : {}),
      chainLength: isTwoBone ? pChain.bones.length : pSpec.chainLength,
      poleVector: pChain.poleVector
    })
  }
}

function collectPelvisEffectors(ctx: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly pelvisBoneName: string
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly targetWorldPos: Vec3
  readonly pinnedChainIds: ReadonlySet<string>
  readonly initialLegTargets?: GroundedLegTargets | null
}): FbikEffector[] {
  const effectors: FbikEffector[] = [
    {
      boneName: ctx.pelvisBoneName,
      targetPos: ctx.targetWorldPos,
      pinTranslation: true,
      chainLength: 0,
      weight: 1
    }
  ]
  const excludeIds = new Set<string>(GROUNDED_LEG_CHAIN_IDS)
  for (const chainId of GROUNDED_LEG_CHAIN_IDS) {
    const legChain = ctx.rigMeta.ikChains.find((c) => c.id === chainId)
    const footPos = ctx.initialLegTargets?.get(chainId)
    if (!legChain || !footPos) continue
    const spec = resolveFbikEffectorSpec(legChain)
    const isTwoBone = legChain.bones.length === 2
    effectors.push({
      boneName: spec.boneName,
      targetPos: footPos,
      solverMode: isTwoBone ? 'two_bone' : 'ccd',
      chainLength: isTwoBone ? legChain.bones.length : 1,
      poleVector: legChain.poleVector ?? DEFAULT_LEG_POLE,
      floorY: 0,
      ...(isTwoBone ? { pinRotation: true } : {}),
      weight: 1
    })
  }
  appendPinnedChainEffectors(effectors, { ...ctx, excludeIds })
  return effectors
}

function collectStandardEffectors(ctx: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly chain: RigIkChain
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly targetWorldPos: Vec3
  readonly poleVector: Vec3
  readonly pinnedChainIds: ReadonlySet<string>
  readonly torsoFollow?: boolean
  readonly torsoFollowStiffness?: number
  readonly reachThreshold?: number
}): FbikEffector[] {
  const followTorso = Boolean(ctx.torsoFollow && isArmIkChain(ctx.chain, ctx.rigMeta))
  const isTwoBone = ctx.chain.bones.length === 2
  const primary = resolveFbikEffectorSpec(ctx.chain, { omitChainLength: followTorso && !isTwoBone })
  const chainLen = isTwoBone ? ctx.chain.bones.length : primary.chainLength
  const effectors: FbikEffector[] = [
    {
      boneName: primary.boneName,
      targetPos: ctx.targetWorldPos,
      weight: 1,
      ...(isTwoBone ? { solverMode: 'two_bone' as const } : {}),
      poleVector: ctx.poleVector,
      ...(chainLen !== undefined ? { chainLength: chainLen } : {}),
      ...(followTorso
        ? {
            torsoFollow: true,
            torsoStiffness: clamp01(ctx.torsoFollowStiffness ?? 0.5),
            reachThreshold: clampReachThreshold(ctx.reachThreshold)
          }
        : {})
    }
  ]
  appendPinnedChainEffectors(effectors, { ...ctx, excludeIds: new Set([ctx.chain.id]) })
  return effectors
}

const DIRECT_KINDS = new Set(['pelvis_aim', 'pelvis_twist', 'chest_aim', 'chest_move', 'head_aim'])

interface SolveFbikUpdateInput {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly chain: RigIkChain | null
  readonly handleKind?: string
  readonly twistMode?: boolean
  readonly shiftKey?: boolean
  readonly altKey?: boolean
  readonly aimOffset?: Vec3
  readonly chestFollowWeight?: number
  readonly initialEndPos?: Vec3
  readonly initialPelvisPos?: Vec3 | null
  readonly pelvisBoneName?: string | null
  readonly initialLegTargets?: GroundedLegTargets | null
  readonly clip: AnimationClip
  readonly timeSec: number
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly targetWorldPos: Vec3
  readonly poleVector: Vec3
  readonly pinnedChainIds: ReadonlySet<string>
  readonly torsoFollow?: boolean
  readonly torsoFollowStiffness?: number
  readonly reachThreshold?: number
  readonly headLookAt?: boolean
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly layerBasePoses?: ReadonlyMap<string, EvaluatedBonePose>
  readonly lastDragEulers?: Map<string, Vec3>
  readonly fbik: FbikSessionState
}

function collectPinnedOnlyEffectors(ctx: SolveFbikUpdateInput): FbikEffector[] {
  const effectors: FbikEffector[] = []
  appendPinnedChainEffectors(effectors, { ...ctx, excludeIds: new Set() })
  return effectors
}

function resolvePlanEffectors(
  ctx: SolveFbikUpdateInput,
  opts: {
    readonly effectiveKind: string
    readonly isDirectPose: boolean
    readonly chestFollowWeight: number
  }
): FbikEffector[] {
  if (opts.effectiveKind === 'head_aim') {
    return opts.chestFollowWeight <= 1e-4 ? [] : collectPinnedOnlyEffectors(ctx)
  }
  if (opts.effectiveKind === 'chest_aim' || opts.effectiveKind === 'chest_move')
    return collectPinnedOnlyEffectors(ctx)
  if (ctx.pelvisBoneName) {
    const targetWorldPos =
      opts.isDirectPose && ctx.initialPelvisPos ? ctx.initialPelvisPos : ctx.targetWorldPos
    return collectPelvisEffectors({ ...ctx, pelvisBoneName: ctx.pelvisBoneName, targetWorldPos })
  }
  return ctx.chain ? collectStandardEffectors({ ...ctx, chain: ctx.chain }) : []
}

function buildFbikSolvePlan(ctx: SolveFbikUpdateInput) {
  const effectiveKind =
    ctx.handleKind === 'pelvis' && ctx.shiftKey ? 'pelvis_twist' : (ctx.handleKind ?? '')
  const isDirectPose = DIRECT_KINDS.has(effectiveKind)
  const direct = isDirectPose
    ? buildDirectPoseConstraints({
        handleKind: effectiveKind,
        twistMode: ctx.twistMode,
        shiftKey: ctx.shiftKey,
        aimOffset: ctx.aimOffset,
        chestFollowWeight: ctx.chestFollowWeight,
        initialEndPos: ctx.initialEndPos ?? ctx.targetWorldPos,
        targetWorldPos: ctx.targetWorldPos
      })
    : { useWarmStart: true }
  const chestFollowWeight = direct.lookAt?.chestFollowWeight ?? 0
  const effectors = resolvePlanEffectors(ctx, { effectiveKind, isDirectPose, chestFollowWeight })
  const autoLook =
    !direct.lookAt && ctx.headLookAt
      ? computeRelativeForwardLookTarget(ctx.fkMap, ctx.doc, ctx.rigMeta)
      : null
  const lookAt =
    direct.lookAt ??
    (autoLook ? { targetPos: autoLook, forwardAxis: [0, 0, -1] as Vec3, weight: 0.85 } : undefined)
  return { effectiveKind, isDirectPose, direct, effectors, lookAt, chestFollowWeight }
}

function buildChestPullOption(ctx: SolveFbikUpdateInput): FbikSolveOptions['chestPull'] {
  const off = ctx.aimOffset
  const p = ctx.targetWorldPos
  const targetWorldPos: Vec3 = off ? [p[0] - off[0], p[1] - off[1], p[2] - off[2]] : p
  return {
    targetWorldPos,
    lockPelvisAndLegs: Boolean(ctx.altKey),
    leftHandPinned: ctx.pinnedChainIds.has('left_arm'),
    rightHandPinned: ctx.pinnedChainIds.has('right_arm'),
    leftFootPinned: ctx.pinnedChainIds.has('left_leg'),
    rightFootPinned: ctx.pinnedChainIds.has('right_leg'),
    initialLeftFootWorldPos: ctx.initialLegTargets?.get('left_leg'),
    initialRightFootWorldPos: ctx.initialLegTargets?.get('right_leg')
  }
}

function buildFbikSolveOptions(
  ctx: SolveFbikUpdateInput,
  plan: ReturnType<typeof buildFbikSolvePlan>
): { readonly isPelvisMode: boolean; readonly solveOpts: FbikSolveOptions } {
  const isChestMove = plan.effectiveKind === 'chest_move'
  const isPelvisMode =
    Boolean(ctx.pelvisBoneName) &&
    plan.effectiveKind !== 'chest_aim' &&
    plan.effectiveKind !== 'head_aim'
  const useWarm = plan.direct.useWarmStart && !isChestMove && ctx.fbik.hasWarmPose
  const withFloor = isPelvisMode && (!isChestMove || !ctx.altKey)
  const solveOpts: FbikSolveOptions = {
    workspace: ctx.fbik.workspace,
    maxIterations: 32,
    tolerance: 1e-3,
    ...(useWarm
      ? { initialLocalPos: ctx.fbik.warmLocalPos, initialLocalQuats: ctx.fbik.warmLocalQuats }
      : {}),
    ...(withFloor ? { groundY: 0 } : {}),
    ...plan.direct,
    ...(plan.lookAt ? { lookAt: plan.lookAt } : {}),
    ...(isChestMove ? { chestPull: buildChestPullOption(ctx) } : {})
  }
  return { isPelvisMode, solveOpts }
}

/** 执行 FBIK 求解并将涉及骨骼位移/旋转写入动画关键帧（含 Warm-Start、基准姿态扣除与连续欧拉解缠）。 */
export function solveFbikUpdate(ctx: SolveFbikUpdateInput): IkSolvedUpdate {
  const plan = buildFbikSolvePlan(ctx)
  if (plan.effectors.length === 0 && !plan.isDirectPose)
    return { nextClip: ctx.clip, clampedBones: new Set<string>() }
  const { isPelvisMode, solveOpts } = buildFbikSolveOptions(ctx, plan)
  const res = solveFullBodyIk(ctx.fbik.rigCtx, plan.effectors, solveOpts)
  ctx.fbik.warmLocalPos.set(res.localPos)
  ctx.fbik.warmLocalQuats.set(res.localQuats)
  ctx.fbik.hasWarmPose = true
  const canCommitPelvis =
    isPelvisMode && (!plan.isDirectPose || (plan.effectiveKind === 'chest_move' && !ctx.altKey))
  const clipWithPelvis =
    canCommitPelvis && ctx.pelvisBoneName
      ? commitPelvisPositionDelta({
          ...ctx,
          handleKind: plan.effectiveKind,
          pelvisBoneName: ctx.pelvisBoneName,
          rigCtx: ctx.fbik.rigCtx,
          localPos: res.localPos
        })
      : ctx.clip
  const touched = collectTouchedRotationBones({
    ...ctx,
    handleKind: plan.effectiveKind,
    chestFollowWeight: plan.chestFollowWeight,
    rigCtx: ctx.fbik.rigCtx,
    localQuats: res.localQuats
  })
  return {
    nextClip: commitTouchedBoneRotations({
      ...ctx,
      clip: clipWithPelvis,
      rigCtx: ctx.fbik.rigCtx,
      localQuats: res.localQuats,
      touched,
      lastDragEulers: ctx.lastDragEulers
    }),
    clampedBones: collectClampedBones({
      rigMeta: ctx.rigMeta,
      rigCtx: ctx.fbik.rigCtx,
      localQuats: res.localQuats,
      touched,
      maxResidual: res.maxResidual
    })
  }
}
