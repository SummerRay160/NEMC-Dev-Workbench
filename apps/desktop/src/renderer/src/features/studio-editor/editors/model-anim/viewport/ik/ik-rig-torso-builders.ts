/** 3D IK 叠层主动躯干（胸椎导向/扭转）、头部视线准星与骨盆前向扭胯手柄构造器。 */
import type { RigPhysicsMeta, Vec3 } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { AssembledSceneGraph } from '../../rendering'
import { findBoneObjByName, type IkOverlayAssets, type IkRigHandleHit } from './ik-rig-builders'

export interface TorsoHeadAssets {
  readonly chestRingGeo: THREE.TorusGeometry
  readonly aimKnobGeo: THREE.OctahedronGeometry
  readonly headRingGeo: THREE.TorusGeometry
  readonly pelvisConeGeo: THREE.ConeGeometry
  readonly chestIdle: THREE.MeshBasicMaterial
  readonly chestActive: THREE.MeshBasicMaterial
  readonly headIdle: THREE.MeshBasicMaterial
  readonly headActive: THREE.MeshBasicMaterial
  readonly chestGuideIdle: THREE.LineDashedMaterial
  readonly headGuideIdle: THREE.LineDashedMaterial
  readonly sharedGeos: Set<THREE.BufferGeometry>
  readonly sharedMats: Set<THREE.Material>
}

const makeMeshMat = (color: number, opacity = 0.92) =>
  new THREE.MeshBasicMaterial({
    color,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity
  })

const makeDashMat = (color: number) =>
  new THREE.LineDashedMaterial({
    color,
    dashSize: 0.45,
    gapSize: 0.3,
    transparent: true,
    opacity: 0.85,
    depthTest: true,
    depthWrite: false
  })

/** 创建躯干/头部/骨盆旋转手柄的共享几何与材质池。 */
export function createTorsoHeadOverlayAssets(): TorsoHeadAssets {
  const chestRingGeo = new THREE.TorusGeometry(4.4, 0.11, 8, 32)
  const aimKnobGeo = new THREE.OctahedronGeometry(0.62, 0)
  const headRingGeo = new THREE.TorusGeometry(0.72, 0.06, 8, 28)
  const pelvisConeGeo = new THREE.ConeGeometry(0.55, 1.3, 8)
  const chestIdle = makeMeshMat(0xf59e0b)
  const chestActive = makeMeshMat(0xfef08a, 1)
  const headIdle = makeMeshMat(0xa855f7)
  const headActive = makeMeshMat(0xfef08a, 1)
  const chestGuideIdle = makeDashMat(0xfbbf24)
  const headGuideIdle = makeDashMat(0xc084fc)
  return {
    chestRingGeo,
    aimKnobGeo,
    headRingGeo,
    pelvisConeGeo,
    chestIdle,
    chestActive,
    headIdle,
    headActive,
    chestGuideIdle,
    headGuideIdle,
    sharedGeos: new Set([chestRingGeo, aimKnobGeo, headRingGeo, pelvisConeGeo]),
    sharedMats: new Set([
      chestIdle,
      chestActive,
      headIdle,
      headActive,
      chestGuideIdle,
      headGuideIdle
    ])
  }
}

export function findChestBoneName(rigMeta: RigPhysicsMeta): string | null {
  for (const [name, role] of Object.entries(rigMeta.boneRoles)) {
    if (role === 'chest') return name
  }
  for (const [name, role] of Object.entries(rigMeta.boneRoles)) {
    if (role === 'spine') return name
  }
  return null
}

export function findHeadBoneName(rigMeta: RigPhysicsMeta): string | null {
  for (const [name, role] of Object.entries(rigMeta.boneRoles)) {
    if (role === 'head') return name
  }
  return null
}

function resolveBoneWorldPose(
  obj: THREE.Object3D,
  posOut: THREE.Vector3,
  quatOut: THREE.Quaternion
): void {
  obj.updateWorldMatrix(true, false)
  obj.getWorldPosition(posOut)
  obj.getWorldQuaternion(quatOut)
}

/** 沿骨骼直接子网格的局部包围盒计算锚点高度比例，兼容单段 body（锚点在颈部）与三段 chest。 */
function resolveDirectMeshLocalY(obj: THREE.Object3D, ratio: number, fallbackY: number): number {
  let minY = Infinity
  let maxY = -Infinity
  const tmpBox = new THREE.Box3()
  for (const child of obj.children) {
    if (!(child instanceof THREE.Mesh) || child.userData?.isWireframe === true) continue
    const geo = child.geometry
    if (!geo.boundingBox) geo.computeBoundingBox()
    if (!geo.boundingBox || geo.boundingBox.isEmpty()) continue
    child.updateMatrix()
    tmpBox.copy(geo.boundingBox).applyMatrix4(child.matrix)
    if (tmpBox.min.y < minY) minY = tmpBox.min.y
    if (tmpBox.max.y > maxY) maxY = tmpBox.max.y
  }
  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) return fallbackY
  return minY + (maxY - minY) * ratio
}

function makeGuideLine(
  from: THREE.Vector3,
  to: THREE.Vector3,
  mat: THREE.LineDashedMaterial
): THREE.Line {
  const geo = new THREE.BufferGeometry().setFromPoints([from.clone(), to.clone()])
  const line = new THREE.Line(geo, mat)
  line.computeLineDistances()
  line.renderOrder = 945
  return line
}

/** 构造骨盆环 + 局部前向扭胯锥柄（环旋转跟随骨盆实时朝向）。 */
export function buildPelvisWithAimHandle(ctx: {
  readonly obj: THREE.Object3D
  readonly activeKey: string | null
  readonly baseAssets: IkOverlayAssets
  readonly extraAssets: TorsoHeadAssets
  readonly interactive: THREE.Mesh[]
}): THREE.Group {
  const [wp, wq] = [new THREE.Vector3(), new THREE.Quaternion()]
  resolveBoneWorldPose(ctx.obj, wp, wq)
  const grp = new THREE.Group()
  const pelvisPos: Vec3 = [wp.x, wp.y, wp.z]
  const matRing =
    ctx.activeKey === 'pelvis:__pelvis__' ? ctx.baseAssets.pelvisActive : ctx.baseAssets.pelvisIdle
  const hitMove: IkRigHandleHit = {
    kind: 'pelvis',
    chainId: '__pelvis__',
    effectorBone: ctx.obj.name,
    worldPos: pelvisPos
  }
  const ring = new THREE.Mesh(ctx.baseAssets.pelvisGeo, matRing)
  ring.position.copy(wp)
  ring.quaternion
    .copy(wq)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI * 0.5))
  ring.renderOrder = 950
  ring.userData = { ikHit: hitMove }
  const core = new THREE.Mesh(ctx.baseAssets.sphereGeo, matRing)
  core.position.copy(wp)
  core.renderOrder = 950
  core.userData = { ikHit: hitMove }

  const aimLocal = new THREE.Vector3(0, 0, -5.4).applyQuaternion(wq).add(wp)
  const aimPos: Vec3 = [aimLocal.x, aimLocal.y, aimLocal.z]
  const matAim =
    ctx.activeKey === 'pelvis_aim:__pelvis_aim__'
      ? ctx.baseAssets.pelvisActive
      : ctx.baseAssets.pelvisIdle
  const hitAim: IkRigHandleHit = {
    kind: 'pelvis_aim',
    chainId: '__pelvis_aim__',
    effectorBone: ctx.obj.name,
    worldPos: aimPos
  }
  const cone = new THREE.Mesh(ctx.extraAssets.pelvisConeGeo, matAim)
  cone.position.copy(aimLocal)
  cone.quaternion
    .copy(wq)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI * 0.5))
  cone.renderOrder = 952
  cone.userData = { ikHit: hitAim }

  grp.add(ring, core, cone)
  ctx.interactive.push(ring, core, cone)
  return grp
}

function buildChestCoreMesh(opts: {
  readonly geo: THREE.SphereGeometry
  readonly mat: THREE.MeshBasicMaterial
  readonly anchor: THREE.Vector3
  readonly boneName: string
  readonly aimOffset: Vec3
}): THREE.Mesh {
  const core = new THREE.Mesh(opts.geo, opts.mat)
  core.position.copy(opts.anchor)
  core.renderOrder = 950
  const hit: IkRigHandleHit = {
    kind: 'chest_move',
    chainId: '__chest_move__',
    effectorBone: opts.boneName,
    worldPos: [opts.anchor.x, opts.anchor.y, opts.anchor.z],
    aimOffset: opts.aimOffset
  }
  core.userData = { ikHit: hit }
  return core
}

/** 构造胸口主动导向与扭转手柄（琥珀胸环 + 居中琥珀牵引球 + 前向导向菱形柄）。 */
export function buildChestAimHandle(ctx: {
  readonly graph: AssembledSceneGraph
  readonly rigMeta: RigPhysicsMeta
  readonly activeKey: string | null
  readonly baseAssets: IkOverlayAssets
  readonly extraAssets: TorsoHeadAssets
  readonly interactive: THREE.Mesh[]
}): THREE.Group | null {
  const chestName = findChestBoneName(ctx.rigMeta)
  const obj = chestName ? findBoneObjByName(ctx.graph, chestName) : null
  if (!obj) return null
  const [wp, wq] = [new THREE.Vector3(), new THREE.Quaternion()]
  resolveBoneWorldPose(obj, wp, wq)
  const fallbackY = obj.name.toLowerCase().includes('body') ? -5 : 2.2
  const localY = resolveDirectMeshLocalY(obj, 0.58, fallbackY)
  const anchor = new THREE.Vector3(0, localY, 0).applyQuaternion(wq).add(wp)
  const aimPt = new THREE.Vector3(0, localY, -7.8).applyQuaternion(wq).add(wp)
  const aimOffset: Vec3 = [anchor.x - wp.x, anchor.y - wp.y, anchor.z - wp.z]
  const anchorPos: Vec3 = [anchor.x, anchor.y, anchor.z]
  const isActive = ctx.activeKey === 'chest_aim:__chest_aim__'
  const mat = isActive ? ctx.extraAssets.chestActive : ctx.extraAssets.chestIdle
  const hit: IkRigHandleHit = {
    kind: 'chest_aim',
    chainId: '__chest_aim__',
    effectorBone: obj.name,
    worldPos: [aimPt.x, aimPt.y, aimPt.z],
    aimOffset
  }
  const ring = new THREE.Mesh(ctx.extraAssets.chestRingGeo, mat)
  ring.position.copy(anchor)
  ring.quaternion
    .copy(wq)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI * 0.5))
  ring.renderOrder = 948
  ring.userData = { ikHit: { ...hit, worldPos: anchorPos, twistMode: true } }
  const core = buildChestCoreMesh({
    geo: ctx.baseAssets.sphereGeo,
    mat:
      ctx.activeKey === 'chest_move:__chest_move__'
        ? ctx.extraAssets.chestActive
        : ctx.extraAssets.chestIdle,
    anchor,
    boneName: obj.name,
    aimOffset
  })
  const knob = new THREE.Mesh(ctx.extraAssets.aimKnobGeo, mat)
  knob.position.copy(aimPt)
  knob.renderOrder = 952
  knob.userData = { ikHit: hit }
  const guide = makeGuideLine(
    anchor,
    aimPt,
    isActive ? ctx.baseAssets.guideActive : ctx.extraAssets.chestGuideIdle
  )
  const grp = new THREE.Group()
  grp.add(ring, core, guide, knob)
  ctx.interactive.push(core, knob, ring)
  return grp
}

/** 构造头部视线目标准星（眼平前向紫环 + 虚线视线）。 */
export function buildHeadAimHandle(ctx: {
  readonly graph: AssembledSceneGraph
  readonly rigMeta: RigPhysicsMeta
  readonly activeKey: string | null
  readonly baseAssets: IkOverlayAssets
  readonly extraAssets: TorsoHeadAssets
  readonly interactive: THREE.Mesh[]
}): THREE.Group | null {
  const headName = findHeadBoneName(ctx.rigMeta)
  const obj = headName ? findBoneObjByName(ctx.graph, headName) : null
  if (!obj) return null
  const [wp, wq] = [new THREE.Vector3(), new THREE.Quaternion()]
  resolveBoneWorldPose(obj, wp, wq)
  const eyeY = resolveDirectMeshLocalY(obj, 0.5, 4)
  const eyePt = new THREE.Vector3(0, eyeY, 0).applyQuaternion(wq).add(wp)
  const aimPt = new THREE.Vector3(0, eyeY, -11.5).applyQuaternion(wq).add(wp)
  const aimPos: Vec3 = [aimPt.x, aimPt.y, aimPt.z]
  const isActive = ctx.activeKey === 'head_aim:__head_aim__'
  const mat = isActive ? ctx.extraAssets.headActive : ctx.extraAssets.headIdle
  const hit: IkRigHandleHit = {
    kind: 'head_aim',
    chainId: '__head_aim__',
    effectorBone: obj.name,
    worldPos: aimPos,
    aimOffset: [eyePt.x - wp.x, eyePt.y - wp.y, eyePt.z - wp.z]
  }
  const reticle = new THREE.Mesh(ctx.extraAssets.headRingGeo, mat)
  reticle.position.copy(aimPt)
  reticle.quaternion.copy(wq)
  reticle.renderOrder = 952
  reticle.userData = { ikHit: hit }
  const dot = new THREE.Mesh(ctx.baseAssets.sphereGeo, mat)
  dot.position.copy(aimPt)
  dot.scale.setScalar(0.65)
  dot.renderOrder = 952
  dot.userData = { ikHit: hit }
  const guide = makeGuideLine(
    eyePt,
    aimPt,
    isActive ? ctx.baseAssets.guideActive : ctx.extraAssets.headGuideIdle
  )
  const grp = new THREE.Group()
  grp.add(guide, reticle, dot)
  ctx.interactive.push(reticle, dot)
  return grp
}
