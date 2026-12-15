/** IK 句柄目标解析、极向量方向归一化与胸腰/骨盆/头部直接姿态约束构建。 */
import type {
  FbikLookAtConstraint,
  FbikPelvisRotateConstraint,
  FbikTorsoAimConstraint,
  FkBoneTransform,
  RigIkChain,
  RigPhysicsMeta,
  SceneDocument,
  Vec3,
  Vec4
} from '@workbench/mc-model-anim-engine'
import type { IkRigHandleHit } from '../../viewport'
import { findFkByBoneName, findGroupNodeByName, resolveChainDistalEndPos } from './ik-keyframe-ops'
import { transformWorldPoleToLocal } from './ik-pole-space'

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
