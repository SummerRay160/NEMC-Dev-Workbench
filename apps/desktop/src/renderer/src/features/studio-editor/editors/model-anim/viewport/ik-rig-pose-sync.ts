/** IK 叠层原地姿态同步：在播放与拖拽期间复用现有 Three.js 句柄与限位锥，避免 60fps 全量重建。 */
import type {
  RigIkChain,
  RigJointLimit,
  RigPhysicsMeta,
  SceneDocument,
  Vec3,
  Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { resolveChainPoleRefBoneName } from '../composables/ik-pole-space'
import type { AssembledSceneGraph } from '../rendering'
import {
  computePoleWorldPos,
  findBoneObjByName,
  findPelvisBoneName,
  isBoneNearLimit,
  resolveEffectorWorldPos,
  syncLimitConeTransform,
  type IkOverlayAssets,
  type IkRigHandleHit
} from './ik-rig-builders'
import {
  buildChestAimHandle,
  buildHeadAimHandle,
  buildPelvisWithAimHandle,
  findChestBoneName,
  findHeadBoneName,
  type TorsoHeadAssets
} from './ik-rig-torso-builders'

interface EffectorSyncBinding {
  readonly chain: RigIkChain
  readonly grp: THREE.Group
  readonly core: THREE.Mesh
  readonly ring: THREE.Mesh
  readonly pinRing: THREE.Mesh | null
}

interface PoleSyncBinding {
  readonly chain: RigIkChain
  readonly guide: THREE.Line
  readonly diamond: THREE.Mesh
}

export interface IkHandleSyncRegistry {
  readonly effectors: EffectorSyncBinding[]
  readonly poles: PoleSyncBinding[]
  pelvis: {
    readonly obj: THREE.Object3D
    readonly ring: THREE.Mesh
    readonly core: THREE.Mesh
    readonly cone: THREE.Mesh
  } | null
  chest: {
    readonly obj: THREE.Object3D
    readonly ring: THREE.Mesh
    readonly core: THREE.Mesh
    readonly knob: THREE.Mesh
    readonly guide: THREE.Line
    readonly localY: number
  } | null
  head: {
    readonly obj: THREE.Object3D
    readonly reticle: THREE.Mesh
    readonly dot: THREE.Mesh
    readonly guide: THREE.Line
    readonly eyeY: number
  } | null
  readonly limits: {
    readonly boneName: string
    readonly obj: THREE.Object3D
    readonly limit: RigJointLimit
    readonly lines: THREE.LineSegments
  }[]
}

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
const SCRATCH_V1 = new THREE.Vector3()
const SCRATCH_V2 = new THREE.Vector3()
const SCRATCH_Q_ROT_X_HALF = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  Math.PI * 0.5
)
const SCRATCH_Q_ROT_X_NEG_HALF = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  -Math.PI * 0.5
)

function updateHitPos(obj: THREE.Object3D, worldPos: Vec3, aimOffset?: Vec3): void {
  const hit = obj.userData?.ikHit as IkRigHandleHit | undefined
  if (!hit) return
  obj.userData.ikHit = aimOffset ? { ...hit, worldPos, aimOffset } : { ...hit, worldPos }
}

function updateGuideLinePoints(line: THREE.Line, a: Vec3, b: Vec3): void {
  const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
  if (!attr || attr.count < 2) return
  attr.setXYZ(0, a[0], a[1], a[2])
  attr.setXYZ(1, b[0], b[1], b[2])
  attr.needsUpdate = true
  line.computeLineDistances()
}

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

function syncPelvisInPlace(
  p: NonNullable<IkHandleSyncRegistry['pelvis']>,
  activeKey: string | null,
  assets: IkOverlayAssets
): void {
  p.obj.updateWorldMatrix(true, false)
  p.obj.getWorldPosition(SCRATCH_WP)
  p.obj.getWorldQuaternion(SCRATCH_WQ)
  const pelvisPos: Vec3 = [SCRATCH_WP.x, SCRATCH_WP.y, SCRATCH_WP.z]
  const matRing = activeKey === 'pelvis:__pelvis__' ? assets.pelvisActive : assets.pelvisIdle
  p.ring.position.copy(SCRATCH_WP)
  p.ring.quaternion.copy(SCRATCH_WQ).multiply(SCRATCH_Q_ROT_X_HALF)
  p.ring.material = matRing
  p.core.position.copy(SCRATCH_WP)
  p.core.material = matRing
  updateHitPos(p.ring, pelvisPos)
  updateHitPos(p.core, pelvisPos)
  SCRATCH_V1.set(0, 0, -5.4).applyQuaternion(SCRATCH_WQ).add(SCRATCH_WP)
  p.cone.position.copy(SCRATCH_V1)
  p.cone.quaternion.copy(SCRATCH_WQ).multiply(SCRATCH_Q_ROT_X_NEG_HALF)
  p.cone.material =
    activeKey === 'pelvis_aim:__pelvis_aim__' ? assets.pelvisActive : assets.pelvisIdle
  updateHitPos(p.cone, [SCRATCH_V1.x, SCRATCH_V1.y, SCRATCH_V1.z])
}

function syncChestInPlace(
  c: NonNullable<IkHandleSyncRegistry['chest']>,
  activeKey: string | null,
  assets: { readonly base: IkOverlayAssets; readonly extra: TorsoHeadAssets }
): void {
  c.obj.updateWorldMatrix(true, false)
  c.obj.getWorldPosition(SCRATCH_WP)
  c.obj.getWorldQuaternion(SCRATCH_WQ)
  SCRATCH_V1.set(0, c.localY, 0).applyQuaternion(SCRATCH_WQ).add(SCRATCH_WP)
  SCRATCH_V2.set(0, c.localY, -7.8).applyQuaternion(SCRATCH_WQ).add(SCRATCH_WP)
  const aimOffset: Vec3 = [
    SCRATCH_V1.x - SCRATCH_WP.x,
    SCRATCH_V1.y - SCRATCH_WP.y,
    SCRATCH_V1.z - SCRATCH_WP.z
  ]
  const anchorPos: Vec3 = [SCRATCH_V1.x, SCRATCH_V1.y, SCRATCH_V1.z]
  const aimPos: Vec3 = [SCRATCH_V2.x, SCRATCH_V2.y, SCRATCH_V2.z]
  const isAimActive = activeKey === 'chest_aim:__chest_aim__'
  const mat = isAimActive ? assets.extra.chestActive : assets.extra.chestIdle
  c.ring.position.copy(SCRATCH_V1)
  c.ring.quaternion.copy(SCRATCH_WQ).multiply(SCRATCH_Q_ROT_X_HALF)
  c.ring.material = mat
  c.core.position.copy(SCRATCH_V1)
  c.core.material =
    activeKey === 'chest_move:__chest_move__' ? assets.extra.chestActive : assets.extra.chestIdle
  c.knob.position.copy(SCRATCH_V2)
  c.knob.material = mat
  updateGuideLinePoints(c.guide, anchorPos, aimPos)
  c.guide.material = isAimActive ? assets.base.guideActive : assets.extra.chestGuideIdle
  updateHitPos(c.ring, anchorPos, aimOffset)
  updateHitPos(c.core, anchorPos, aimOffset)
  updateHitPos(c.knob, aimPos, aimOffset)
}

function syncHeadInPlace(
  h: NonNullable<IkHandleSyncRegistry['head']>,
  activeKey: string | null,
  extra: TorsoHeadAssets
): void {
  h.obj.updateWorldMatrix(true, false)
  h.obj.getWorldPosition(SCRATCH_WP)
  h.obj.getWorldQuaternion(SCRATCH_WQ)
  SCRATCH_V1.set(0, h.eyeY, 0).applyQuaternion(SCRATCH_WQ).add(SCRATCH_WP)
  SCRATCH_V2.set(0, h.eyeY, -11.5).applyQuaternion(SCRATCH_WQ).add(SCRATCH_WP)
  const aimOffset: Vec3 = [
    SCRATCH_V1.x - SCRATCH_WP.x,
    SCRATCH_V1.y - SCRATCH_WP.y,
    SCRATCH_V1.z - SCRATCH_WP.z
  ]
  const aimPos: Vec3 = [SCRATCH_V2.x, SCRATCH_V2.y, SCRATCH_V2.z]
  const mat = activeKey === 'head_aim:__head_aim__' ? extra.headActive : extra.headIdle
  h.reticle.position.copy(SCRATCH_V2)
  h.reticle.quaternion.copy(SCRATCH_WQ)
  h.reticle.material = mat
  h.dot.position.copy(SCRATCH_V2)
  h.dot.material = mat
  updateGuideLinePoints(h.guide, [SCRATCH_V1.x, SCRATCH_V1.y, SCRATCH_V1.z], aimPos)
  updateHitPos(h.reticle, aimPos, aimOffset)
  updateHitPos(h.dot, aimPos, aimOffset)
}

function resolveLocalYOffset(grp: THREE.Group, childIndex: number, obj: THREE.Object3D): number {
  const child = grp.children[childIndex] as THREE.Mesh | undefined
  const hit = child?.userData?.ikHit as IkRigHandleHit | undefined
  if (!hit?.aimOffset) return 0
  obj.updateWorldMatrix(true, false)
  const q = new THREE.Quaternion()
  obj.getWorldQuaternion(q)
  return new THREE.Vector3(...hit.aimOffset).applyQuaternion(q.invert()).y
}

function populatePelvisHandle(ctx: {
  readonly rigMeta: RigPhysicsMeta
  readonly graph: AssembledSceneGraph
  readonly activeKey: string | null
  readonly effectorsGroup: THREE.Group
  readonly assets: IkOverlayAssets
  readonly extraAssets: TorsoHeadAssets
  readonly interactive: THREE.Mesh[]
  readonly reg: IkHandleSyncRegistry
}): void {
  const pelvisName = findPelvisBoneName(ctx.rigMeta)
  const pelvisObj = pelvisName ? findBoneObjByName(ctx.graph, pelvisName) : null
  if (!pelvisObj) return
  const grp = buildPelvisWithAimHandle({
    obj: pelvisObj,
    activeKey: ctx.activeKey,
    baseAssets: ctx.assets,
    extraAssets: ctx.extraAssets,
    interactive: ctx.interactive
  })
  ctx.effectorsGroup.add(grp)
  ctx.reg.pelvis = {
    obj: pelvisObj,
    ring: grp.children[0] as THREE.Mesh,
    core: grp.children[1] as THREE.Mesh,
    cone: grp.children[2] as THREE.Mesh
  }
}

export function populateCoreIkHandles(ctx: {
  readonly rigMeta: RigPhysicsMeta
  readonly graph: AssembledSceneGraph
  readonly activeKey: string | null
  readonly effectorsGroup: THREE.Group
  readonly assets: IkOverlayAssets
  readonly extraAssets: TorsoHeadAssets
  readonly interactive: THREE.Mesh[]
  readonly reg: IkHandleSyncRegistry
}): void {
  populatePelvisHandle(ctx)
  const torsoInput = {
    rigMeta: ctx.rigMeta,
    graph: ctx.graph,
    activeKey: ctx.activeKey,
    baseAssets: ctx.assets,
    extraAssets: ctx.extraAssets,
    interactive: ctx.interactive
  }
  const chestGrp = buildChestAimHandle(torsoInput)
  const chestName = findChestBoneName(ctx.rigMeta)
  const chestObj = chestName ? findBoneObjByName(ctx.graph, chestName) : null
  if (chestGrp && chestObj) {
    ctx.effectorsGroup.add(chestGrp)
    ctx.reg.chest = {
      obj: chestObj,
      ring: chestGrp.children[0] as THREE.Mesh,
      core: chestGrp.children[1] as THREE.Mesh,
      guide: chestGrp.children[2] as THREE.Line,
      knob: chestGrp.children[3] as THREE.Mesh,
      localY: resolveLocalYOffset(chestGrp, 1, chestObj)
    }
  }
  const headGrp = buildHeadAimHandle(torsoInput)
  const headName = findHeadBoneName(ctx.rigMeta)
  const headObj = headName ? findBoneObjByName(ctx.graph, headName) : null
  if (headGrp && headObj) {
    ctx.effectorsGroup.add(headGrp)
    ctx.reg.head = {
      obj: headObj,
      guide: headGrp.children[0] as THREE.Line,
      reticle: headGrp.children[1] as THREE.Mesh,
      dot: headGrp.children[2] as THREE.Mesh,
      eyeY: resolveLocalYOffset(headGrp, 1, headObj)
    }
  }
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
