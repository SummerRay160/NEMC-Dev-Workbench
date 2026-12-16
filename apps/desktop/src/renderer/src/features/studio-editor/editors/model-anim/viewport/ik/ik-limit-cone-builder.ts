/** 3D IK 关节限位锥线框构建与实时姿态同步器。 */
import { DEG_TO_RAD, type RigJointLimit } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'

const CONE_SEGMENTS = 24
const CONE_RIBS = 8
const clampNum = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

const LIMIT_Q_FIX = new THREE.Quaternion()
const LIMIT_Q_CUR = new THREE.Quaternion()
const LIMIT_EULER = new THREE.Euler()
const CONE_CHILD_BOX = new THREE.Box3()
const CONE_ACC_BOX = new THREE.Box3()
const CONE_FIX_QUAT = new THREE.Quaternion()
const CONE_MID_QUAT = new THREE.Quaternion()
const CONE_MID_EULER = new THREE.Euler()

export function isBoneNearLimit(obj: THREE.Object3D, limit: RigJointLimit): boolean {
  const fixRot = obj.userData.fixRotation as THREE.Euler | undefined
  // 用四元数相对差求欧拉局部增量，规避 ±180 度跨越与轴序耦合误判
  if (fixRot) LIMIT_Q_FIX.setFromEuler(fixRot)
  else LIMIT_Q_FIX.identity()
  LIMIT_Q_CUR.setFromEuler(obj.rotation)
  LIMIT_Q_FIX.invert().multiply(LIMIT_Q_CUR)
  LIMIT_EULER.setFromQuaternion(LIMIT_Q_FIX, obj.rotation.order)
  const dx = LIMIT_EULER.x / DEG_TO_RAD
  const dy = LIMIT_EULER.y / DEG_TO_RAD
  const dz = LIMIT_EULER.z / DEG_TO_RAD
  const tol = 1.0
  return (
    dx <= limit.min[0] + tol ||
    dx >= limit.max[0] - tol ||
    dy <= limit.min[1] + tol ||
    dy >= limit.max[1] - tol ||
    dz <= limit.min[2] + tol ||
    dz >= limit.max[2] - tol
  )
}

export function syncLimitConeTransform(
  lines: THREE.LineSegments,
  obj: THREE.Object3D,
  limit: RigJointLimit
): void {
  obj.updateWorldMatrix(true, false)
  obj.getWorldPosition(lines.position)
  if (obj.parent) obj.parent.getWorldQuaternion(lines.quaternion)
  else lines.quaternion.identity()
  const fixRot = obj.userData.fixRotation as THREE.Euler | undefined
  if (fixRot) {
    CONE_FIX_QUAT.setFromEuler(fixRot)
    lines.quaternion.multiply(CONE_FIX_QUAT)
  }
  const midX = (limit.min[0] + limit.max[0]) * 0.5 * DEG_TO_RAD
  const midZ = (limit.min[2] + limit.max[2]) * 0.5 * DEG_TO_RAD
  if (Math.abs(midX) > 1e-4 || Math.abs(midZ) > 1e-4) {
    CONE_MID_EULER.set(midX, 0, midZ, obj.rotation.order)
    CONE_MID_QUAT.setFromEuler(CONE_MID_EULER)
    lines.quaternion.multiply(CONE_MID_QUAT)
  }
}

function computeDirectMeshHeight(obj: THREE.Object3D): number {
  CONE_ACC_BOX.makeEmpty()
  for (const child of obj.children) {
    if (!(child instanceof THREE.Mesh) || child.userData?.isWireframe === true) continue
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox()
    if (!child.geometry.boundingBox || child.geometry.boundingBox.isEmpty()) continue
    child.updateMatrix()
    CONE_CHILD_BOX.copy(child.geometry.boundingBox).applyMatrix4(child.matrix)
    CONE_ACC_BOX.union(CONE_CHILD_BOX)
  }
  return CONE_ACC_BOX.isEmpty() ? 4 : Math.max(2, CONE_ACC_BOX.max.y - CONE_ACC_BOX.min.y)
}

export function buildLimitConeObject(ctx: {
  readonly obj: THREE.Object3D
  readonly limit: RigJointLimit
  readonly clamped: boolean
  readonly assets: {
    readonly coneClamped: THREE.LineBasicMaterial
    readonly coneIdle: THREE.LineBasicMaterial
  }
  readonly root?: THREE.Object3D
  readonly poseEpoch?: number
}): THREE.LineSegments {
  const coneLen = clampNum(computeDirectMeshHeight(ctx.obj) * 0.45, 1.2, 2.2)
  const rx = clampNum((ctx.limit.max[0] - ctx.limit.min[0]) * 0.5 * DEG_TO_RAD, 0.08, Math.PI * 0.7)
  const rz = clampNum((ctx.limit.max[2] - ctx.limit.min[2]) * 0.5 * DEG_TO_RAD, 0.08, Math.PI * 0.7)
  const [radX, radZ, yEnd] = [
    Math.sin(rz) * coneLen,
    Math.sin(rx) * coneLen,
    -Math.cos(Math.min(rx, rz) * 0.5) * coneLen
  ]
  const verts: number[] = []
  const ringPts: THREE.Vector3[] = []
  for (let i = 0; i < CONE_SEGMENTS; i++) {
    const a = (i / CONE_SEGMENTS) * Math.PI * 2
    ringPts.push(new THREE.Vector3(Math.cos(a) * radX, yEnd, Math.sin(a) * radZ))
  }
  for (let i = 0; i < CONE_SEGMENTS; i++) {
    const p0 = ringPts[i]
    const p1 = ringPts[(i + 1) % CONE_SEGMENTS]
    if (!p0 || !p1) continue
    verts.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z)
    if (i % (CONE_SEGMENTS / CONE_RIBS) === 0) verts.push(0, 0, 0, p0.x, p0.y, p0.z)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  const lines = new THREE.LineSegments(
    geo,
    ctx.clamped ? ctx.assets.coneClamped : ctx.assets.coneIdle
  )
  syncLimitConeTransform(lines, ctx.obj, ctx.limit)
  lines.renderOrder = 945
  return lines
}
