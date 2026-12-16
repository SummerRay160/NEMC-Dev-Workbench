/** 3D IK 叠层几何与材质池构造器：末端球环、极向量菱形线及关节限位锥线框。 */
import {
  quatNormalize,
  quatRotateVec3,
  type RigIkChain,
  type RigPhysicsMeta,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { AssembledSceneGraph } from '../../rendering'
export {
  buildLimitConeObject,
  isBoneNearLimit,
  syncLimitConeTransform
} from './ik-limit-cone-builder'

export interface IkRigHandleHit {
  readonly kind:
    'effector' | 'pole' | 'pelvis' | 'pelvis_aim' | 'chest_aim' | 'chest_move' | 'head_aim'
  readonly chainId: string
  readonly effectorBone: string
  readonly worldPos: Vec3
  readonly twistMode?: boolean
  readonly aimOffset?: Vec3
}

export interface IkOverlayAssets {
  readonly sphereGeo: THREE.SphereGeometry
  readonly ringGeo: THREE.TorusGeometry
  readonly pinRingGeo: THREE.TorusGeometry
  readonly poleGeo: THREE.OctahedronGeometry
  readonly pelvisGeo: THREE.TorusGeometry
  readonly effCoreIdle: THREE.MeshBasicMaterial
  readonly effRingIdle: THREE.MeshBasicMaterial
  readonly effCoreActive: THREE.MeshBasicMaterial
  readonly effRingActive: THREE.MeshBasicMaterial
  readonly effCorePin: THREE.MeshBasicMaterial
  readonly effRingPin: THREE.MeshBasicMaterial
  readonly poleIdle: THREE.MeshBasicMaterial
  readonly poleActive: THREE.MeshBasicMaterial
  readonly pelvisIdle: THREE.MeshBasicMaterial
  readonly pelvisActive: THREE.MeshBasicMaterial
  readonly guideIdle: THREE.LineDashedMaterial
  readonly guideActive: THREE.LineDashedMaterial
  readonly coneIdle: THREE.LineBasicMaterial
  readonly coneClamped: THREE.LineBasicMaterial
  readonly sharedGeos: Set<THREE.BufferGeometry>
  readonly sharedMats: Set<THREE.Material>
}

const clampNum = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

const makeMeshMat = (color: number, depthTest: boolean) =>
  new THREE.MeshBasicMaterial({ color, depthTest, depthWrite: false, transparent: true })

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

const makeConeMat = (color: number, opacity: number) =>
  new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: true,
    depthWrite: false
  })

function createOverlayMaterials() {
  return {
    effCoreIdle: makeMeshMat(0x0d9488, false),
    effRingIdle: makeMeshMat(0x2dd4bf, false),
    effCoreActive: makeMeshMat(0xd97706, false),
    effRingActive: makeMeshMat(0xfbbf24, false),
    effCorePin: makeMeshMat(0xc026d3, false),
    effRingPin: makeMeshMat(0xe879f9, false),
    poleIdle: makeMeshMat(0xdb2777, false),
    poleActive: makeMeshMat(0xfbbf24, false),
    pelvisIdle: makeMeshMat(0x0ea5e9, false),
    pelvisActive: makeMeshMat(0xfbbf24, false),
    guideIdle: makeDashMat(0xf472b6),
    guideActive: makeDashMat(0xfde047),
    coneIdle: makeConeMat(0xd97706, 0.42),
    coneClamped: makeConeMat(0xdc2626, 0.72)
  }
}

export function createIkOverlayAssets(): IkOverlayAssets {
  const sphereGeo = new THREE.SphereGeometry(0.34, 12, 10)
  const ringGeo = new THREE.TorusGeometry(0.56, 0.045, 8, 28)
  const pinRingGeo = new THREE.TorusGeometry(0.68, 0.035, 8, 28)
  const poleGeo = new THREE.OctahedronGeometry(0.58, 0)
  const pelvisGeo = new THREE.TorusGeometry(4.6, 0.14, 8, 32)
  const mats = createOverlayMaterials()
  return {
    sphereGeo,
    ringGeo,
    pinRingGeo,
    poleGeo,
    pelvisGeo,
    ...mats,
    sharedGeos: new Set([sphereGeo, ringGeo, pinRingGeo, poleGeo, pelvisGeo]),
    sharedMats: new Set<THREE.Material>(Object.values(mats))
  }
}

export function findPelvisBoneName(rigMeta: RigPhysicsMeta): string | null {
  for (const [name, role] of Object.entries(rigMeta.boneRoles)) {
    if (role === 'pelvis') return name
  }
  return null
}

export function findBoneObjByName(
  graph: AssembledSceneGraph,
  boneName: string
): THREE.Object3D | null {
  const lower = boneName.toLowerCase()
  for (const obj of graph.nodeObjects.values()) {
    if (obj.userData?.nodeKind === 'group' && obj.name.toLowerCase() === lower) return obj
  }
  return null
}

function getBoneWorldPos(obj: THREE.Object3D, out: THREE.Vector3): Vec3 {
  obj.updateWorldMatrix(true, false)
  obj.getWorldPosition(out)
  return [out.x, out.y, out.z]
}

function resolveLocalDistalOffsetY(effObj: THREE.Object3D): number {
  let minY = Infinity
  for (const child of effObj.children) {
    if (!(child instanceof THREE.Mesh)) continue
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox()
    const bb = child.geometry.boundingBox
    if (bb) minY = Math.min(minY, bb.min.y + child.position.y, bb.max.y + child.position.y)
  }
  return Number.isFinite(minY) && minY < -0.5 ? minY : -6
}

export function resolveEffectorWorldPos(
  graph: AssembledSceneGraph,
  chain: RigIkChain,
  scratch: THREE.Vector3
): { readonly effPos: Vec3; readonly midPos: Vec3; readonly chainLen: number } | null {
  const effObj = findBoneObjByName(graph, chain.effector)
  const upperObj = chain.bones[0] ? findBoneObjByName(graph, chain.bones[0]) : null
  if (!effObj || !upperObj) return null
  const rootPos = getBoneWorldPos(upperObj, scratch)
  const midObj =
    chain.bones.length >= 2 && chain.bones[1] ? findBoneObjByName(graph, chain.bones[1]) : null
  const midPos = midObj ? getBoneWorldPos(midObj, scratch) : rootPos
  const rawEff = getBoneWorldPos(effObj, scratch)
  let effPos: Vec3 = rawEff
  if (effObj === upperObj || effObj === midObj) {
    const dy = resolveLocalDistalOffsetY(effObj)
    scratch.set(0, dy, 0).applyMatrix4(effObj.matrixWorld)
    effPos = [scratch.x, scratch.y, scratch.z]
  }
  const chainLen = Math.max(
    4,
    Math.hypot(effPos[0] - rootPos[0], effPos[1] - rootPos[1], effPos[2] - rootPos[2])
  )
  const finalMid: Vec3 = midObj
    ? midPos
    : [
        (rootPos[0] + effPos[0]) * 0.5,
        (rootPos[1] + effPos[1]) * 0.5,
        (rootPos[2] + effPos[2]) * 0.5
      ]
  return { effPos, midPos: finalMid, chainLen }
}

export function buildEffectorHandle(ctx: {
  readonly chain: RigIkChain
  readonly pos: Vec3
  readonly isActive: boolean
  readonly isPinned: boolean
  readonly assets: IkOverlayAssets
  readonly interactive: THREE.Mesh[]
}): THREE.Group {
  const grp = new THREE.Group()
  grp.position.set(ctx.pos[0], ctx.pos[1], ctx.pos[2])
  const coreMat = ctx.isActive
    ? ctx.assets.effCoreActive
    : ctx.isPinned
      ? ctx.assets.effCorePin
      : ctx.assets.effCoreIdle
  const ringMat = ctx.isActive
    ? ctx.assets.effRingActive
    : ctx.isPinned
      ? ctx.assets.effRingPin
      : ctx.assets.effRingIdle
  const hit: IkRigHandleHit = {
    kind: 'effector',
    chainId: ctx.chain.id,
    effectorBone: ctx.chain.effector,
    worldPos: ctx.pos
  }
  const core = new THREE.Mesh(ctx.assets.sphereGeo, coreMat)
  core.renderOrder = 950
  core.userData = { ikHit: hit }
  const ring = new THREE.Mesh(ctx.assets.ringGeo, ringMat)
  ring.rotation.x = Math.PI * 0.5
  ring.renderOrder = 950
  ring.userData = { ikHit: hit }
  grp.add(core, ring)
  ctx.interactive.push(core, ring)
  if (ctx.isPinned) {
    const pinRing = new THREE.Mesh(ctx.assets.pinRingGeo, ringMat)
    pinRing.rotation.set(Math.PI * 0.25, Math.PI * 0.25, 0)
    pinRing.renderOrder = 950
    grp.add(pinRing)
  }
  return grp
}

export function computePoleWorldPos(ctx: {
  readonly chain: RigIkChain
  readonly midPos: Vec3
  readonly chainLen: number
  readonly refWorldQuat?: Vec4
}): Vec3 {
  const rawPole = ctx.chain.poleVector ?? [0, 0, 1]
  const worldPole = ctx.refWorldQuat
    ? quatRotateVec3(quatNormalize(ctx.refWorldQuat), rawPole)
    : rawPole
  const pLen = Math.hypot(worldPole[0], worldPole[1], worldPole[2]) || 1
  const dist = clampNum(ctx.chainLen * 0.65, 5, 11)
  return [
    ctx.midPos[0] + (worldPole[0] / pLen) * dist,
    ctx.midPos[1] + (worldPole[1] / pLen) * dist,
    ctx.midPos[2] + (worldPole[2] / pLen) * dist
  ]
}

export function buildPoleHandle(ctx: {
  readonly chain: RigIkChain
  readonly midPos: Vec3
  readonly chainLen: number
  readonly refWorldQuat?: Vec4
  readonly isActive: boolean
  readonly assets: IkOverlayAssets
  readonly interactive: THREE.Mesh[]
}): THREE.Group {
  const grp = new THREE.Group()
  const polePos = computePoleWorldPos(ctx)
  const guideGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(...ctx.midPos),
    new THREE.Vector3(...polePos)
  ])
  const guide = new THREE.Line(
    guideGeo,
    ctx.isActive ? ctx.assets.guideActive : ctx.assets.guideIdle
  )
  guide.computeLineDistances()
  guide.renderOrder = 945
  const diamond = new THREE.Mesh(
    ctx.assets.poleGeo,
    ctx.isActive ? ctx.assets.poleActive : ctx.assets.poleIdle
  )
  diamond.position.set(polePos[0], polePos[1], polePos[2])
  diamond.renderOrder = 950
  diamond.userData = {
    ikHit: {
      kind: 'pole',
      chainId: ctx.chain.id,
      effectorBone: ctx.chain.effector,
      worldPos: polePos
    } satisfies IkRigHandleHit
  }
  grp.add(guide, diamond)
  ctx.interactive.push(diamond)
  return grp
}

export function disposeIkGroupChildren(grp: THREE.Group, assets: IkOverlayAssets): void {
  while (grp.children.length > 0) {
    const child = grp.children[0]
    if (!child) break
    grp.remove(child)
    child.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.LineSegments))
        return
      if (!assets.sharedGeos.has(o.geometry)) o.geometry.dispose()
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      for (const m of mats) if (!assets.sharedMats.has(m)) m.dispose()
    })
  }
}
