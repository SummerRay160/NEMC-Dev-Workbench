/** 3D IK 骨盆、胸腔与头部核心句柄的原地姿态同步与装配。 */
import type {
  RigIkChain,
  RigJointLimit,
  RigPhysicsMeta,
  Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { AssembledSceneGraph } from '../../rendering'
import {
  findBoneObjByName,
  findPelvisBoneName,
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

export interface EffectorSyncBinding {
  readonly chain: RigIkChain
  readonly grp: THREE.Group
  readonly core: THREE.Mesh
  readonly ring: THREE.Mesh
  readonly pinRing: THREE.Mesh | null
}

export interface PoleSyncBinding {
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

export function updateHitPos(obj: THREE.Object3D, worldPos: Vec3, aimOffset?: Vec3): void {
  const hit = obj.userData?.ikHit as IkRigHandleHit | undefined
  if (!hit) return
  obj.userData.ikHit = aimOffset ? { ...hit, worldPos, aimOffset } : { ...hit, worldPos }
}

export function updateGuideLinePoints(line: THREE.Line, a: Vec3, b: Vec3): void {
  const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
  if (!attr || attr.count < 2) return
  attr.setXYZ(0, a[0], a[1], a[2])
  attr.setXYZ(1, b[0], b[1], b[2])
  attr.needsUpdate = true
  line.geometry.computeBoundingSphere()
  line.computeLineDistances()
}

export function syncPelvisInPlace(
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

export function syncChestInPlace(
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

export function syncHeadInPlace(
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
