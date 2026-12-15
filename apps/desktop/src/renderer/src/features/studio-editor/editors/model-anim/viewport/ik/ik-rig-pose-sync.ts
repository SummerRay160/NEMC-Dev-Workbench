/** IK 叠层原地姿态同步：在播放与拖拽期间复用现有 Three.js 句柄与限位锥，避免 60fps 全量重建。 */
import type {
  RigIkChain,
  RigPhysicsMeta,
  SceneDocument,
  Vec3,
  Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { resolveChainPoleRefBoneName } from '../../composables/ik/ik-pole-space'
import type { AssembledSceneGraph } from '../../rendering'
import {
  computePoleWorldPos,
  findBoneObjByName,
  isBoneNearLimit,
  resolveEffectorWorldPos,
  syncLimitConeTransform,
  type IkOverlayAssets
} from './ik-rig-builders'
import type { TorsoHeadAssets } from './ik-rig-torso-builders'
import {
  populateCoreIkHandles,
  syncChestInPlace,
  syncHeadInPlace,
  syncPelvisInPlace,
  updateGuideLinePoints,
  updateHitPos,
  type EffectorSyncBinding,
  type IkHandleSyncRegistry,
  type PoleSyncBinding
} from './ik-rig-torso-sync'

export { populateCoreIkHandles, type IkHandleSyncRegistry }

export function createIkHandleSyncRegistry(): IkHandleSyncRegistry {
  return { effectors: [], poles: [], pelvis: null, chest: null, head: null, limits: [] }
}

export function resetIkHandleSyncRegistry(reg: IkHandleSyncRegistry): void {
  reg.effectors.length = 0
  reg.poles.length = 0
  reg.pelvis = null
  reg.chest = null
  reg.head = null
  reg.limits.length = 0
}

const SCRATCH_WP = new THREE.Vector3()
const SCRATCH_WQ = new THREE.Quaternion()

function resolveRefWorldQuat(opts: {
  readonly doc: SceneDocument | null
  readonly rigMeta: RigPhysicsMeta
  readonly graph: AssembledSceneGraph
  readonly chain: RigIkChain
}): Vec4 | undefined {
  const refName = resolveChainPoleRefBoneName(opts.doc, opts.rigMeta, opts.chain)
  const refObj = refName ? findBoneObjByName(opts.graph, refName) : null
  if (!refObj) return undefined
  refObj.updateWorldMatrix(true, false)
  refObj.getWorldQuaternion(SCRATCH_WQ)
  return [SCRATCH_WQ.x, SCRATCH_WQ.y, SCRATCH_WQ.z, SCRATCH_WQ.w]
}

function syncEffectorBinding(
  eff: EffectorSyncBinding,
  effPos: Vec3,
  opts: {
    readonly isActive: boolean
    readonly isPinned: boolean
    readonly assets: IkOverlayAssets
  }
): void {
  const { isActive, isPinned, assets } = opts
  eff.grp.position.set(effPos[0], effPos[1], effPos[2])
  eff.core.material = isActive
    ? assets.effCoreActive
    : isPinned
      ? assets.effCorePin
      : assets.effCoreIdle
  const ringMat = isActive
    ? assets.effRingActive
    : isPinned
      ? assets.effRingPin
      : assets.effRingIdle
  eff.ring.material = ringMat
  if (eff.pinRing) eff.pinRing.material = ringMat
  updateHitPos(eff.core, effPos)
  updateHitPos(eff.ring, effPos)
}

function syncPoleBinding(
  pole: PoleSyncBinding,
  resolved: { readonly midPos: Vec3; readonly chainLen: number },
  ctx: {
    readonly doc: SceneDocument | null
    readonly rigMeta: RigPhysicsMeta
    readonly graph: AssembledSceneGraph
    readonly activeKey: string | null
    readonly assets: IkOverlayAssets
  }
): void {
  const polePos = computePoleWorldPos({
    chain: pole.chain,
    midPos: resolved.midPos,
    chainLen: resolved.chainLen,
    refWorldQuat: resolveRefWorldQuat({
      doc: ctx.doc,
      rigMeta: ctx.rigMeta,
      graph: ctx.graph,
      chain: pole.chain
    })
  })
  const pActive = ctx.activeKey === `pole:${pole.chain.id}`
  updateGuideLinePoints(pole.guide, resolved.midPos, polePos)
  pole.guide.material = pActive ? ctx.assets.guideActive : ctx.assets.guideIdle
  pole.diamond.position.set(polePos[0], polePos[1], polePos[2])
  pole.diamond.material = pActive ? ctx.assets.poleActive : ctx.assets.poleIdle
  updateHitPos(pole.diamond, polePos)
}

function syncLimitConesInPlace(ctx: {
  readonly reg: IkHandleSyncRegistry
  readonly clampedBones: ReadonlySet<string> | undefined
  readonly assets: IkOverlayAssets
}): void {
  for (const item of ctx.reg.limits) {
    const clamped =
      (ctx.clampedBones?.has(item.boneName) ?? false) || isBoneNearLimit(item.obj, item.limit)
    item.lines.material = clamped ? ctx.assets.coneClamped : ctx.assets.coneIdle
    syncLimitConeTransform(item.lines, item.obj, item.limit)
  }
}

export function syncIkOverlayPosesInPlace(ctx: {
  readonly reg: IkHandleSyncRegistry
  readonly doc: SceneDocument | null
  readonly rigMeta: RigPhysicsMeta
  readonly graph: AssembledSceneGraph
  readonly activeKey: string | null
  readonly pinnedIds: ReadonlySet<string> | undefined
  readonly clampedBones: ReadonlySet<string> | undefined
  readonly showPoles: boolean
  readonly showLimits: boolean
  readonly assets: IkOverlayAssets
  readonly extraAssets: TorsoHeadAssets
}): void {
  for (let i = 0; i < ctx.reg.effectors.length; i++) {
    const eff = ctx.reg.effectors[i]
    if (!eff) continue
    const resolved = resolveEffectorWorldPos(ctx.graph, eff.chain, SCRATCH_WP)
    if (!resolved) continue
    syncEffectorBinding(eff, resolved.effPos, {
      isActive: ctx.activeKey === `effector:${eff.chain.id}`,
      isPinned: ctx.pinnedIds?.has(eff.chain.id) ?? false,
      assets: ctx.assets
    })
    const pole = ctx.reg.poles[i]
    if (ctx.showPoles && pole) syncPoleBinding(pole, resolved, ctx)
  }
  if (ctx.reg.pelvis) syncPelvisInPlace(ctx.reg.pelvis, ctx.activeKey, ctx.assets)
  if (ctx.reg.chest) {
    syncChestInPlace(ctx.reg.chest, ctx.activeKey, { base: ctx.assets, extra: ctx.extraAssets })
  }
  if (ctx.reg.head) syncHeadInPlace(ctx.reg.head, ctx.activeKey, ctx.extraAssets)
  if (ctx.showLimits) syncLimitConesInPlace(ctx)
}
