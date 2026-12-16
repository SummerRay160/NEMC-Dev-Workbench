/** 按需 CPU DQS 几何同步：仅在点选、框选或限位锥重建且姿态代次变化时重算局部顶点与包围盒。 */
import { evaluateDqsSkinningCpu, type Mat4Tuple } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import type { DqsMeshEntry } from '../rendering/nodes'

const IDENTITY_MAT4: Mat4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

function ensureCpuPickGeometry(entry: DqsMeshEntry): THREE.BufferGeometry {
  if (entry.cpuPickGeo) return entry.cpuPickGeo
  const pickGeo = new THREE.BufferGeometry()
  pickGeo.setAttribute('position', new THREE.BufferAttribute(entry.cpuScratchPos, 3))
  pickGeo.setAttribute('normal', new THREE.BufferAttribute(entry.cpuScratchNorm, 3))
  const idx = entry.mesh.geometry.getIndex()
  if (idx) pickGeo.setIndex(idx)
  pickGeo.userData.triToFaceDir = entry.mesh.geometry.userData?.triToFaceDir
  entry.cpuPickGeo = pickGeo
  entry.mesh.userData.dqsCpuPickGeo = pickGeo
  return pickGeo
}

/** 若 DQS 网格缓存姿态代次过期，则同步评估独立 CPU 拾取几何（不改写 GPU 绑定态顶点缓冲）。 */
function syncDqsMeshCpuGeometry(
  entry: DqsMeshEntry,
  poseEpoch: number,
  invScratch = new THREE.Matrix4()
): boolean {
  if (
    entry.cpuPickGeo &&
    entry.lastSyncedPoseEpoch === poseEpoch &&
    entry.mesh.userData.lastSyncedPoseEpoch === poseEpoch
  ) {
    return false
  }
  const root = entry.mesh.parent ?? entry.mesh
  root.updateMatrixWorld(true)
  invScratch.copy(entry.mesh.matrixWorld).invert()
  for (let i = 0; i < entry.boneObjs.length; i++) {
    entry.boneMatricesScratch[i] = entry.boneObjs[i]?.matrixWorld.elements ?? IDENTITY_MAT4
  }
  evaluateDqsSkinningCpu(
    entry.skinnedData,
    {
      boneWorldMatrices: entry.boneMatricesScratch,
      meshParentWorldMatrixInv: invScratch.elements
    },
    { positions: entry.cpuScratchPos, normals: entry.cpuScratchNorm }
  )
  const pickGeo = ensureCpuPickGeometry(entry)
  pickGeo.computeBoundingBox()
  pickGeo.computeBoundingSphere()
  entry.lastSyncedPoseEpoch = poseEpoch
  entry.mesh.userData.lastSyncedPoseEpoch = poseEpoch
  return true
}

/** 懒同步根容器下所有 DQS 网格的 CPU 拾取几何，返回实际重算的网格数量。 */
export function syncRootDqsCpuForEpoch(root: THREE.Object3D, poseEpoch?: number): number {
  const entries = root.userData?.dqsEntries as readonly DqsMeshEntry[] | undefined
  if (!entries || entries.length === 0) return 0
  const targetEpoch =
    poseEpoch ??
    (typeof root.userData?.currentPoseEpoch === 'number' ? root.userData.currentPoseEpoch : 0)
  const invScratch = new THREE.Matrix4()
  let synced = 0
  for (const entry of entries) {
    if (syncDqsMeshCpuGeometry(entry, targetEpoch, invScratch)) synced += 1
  }
  return synced
}

function resolveHiddenDqsTarget(obj: THREE.Object3D): {
  readonly entry: DqsMeshEntry
  readonly fallbackEpoch: number
} | null {
  if (obj.userData?.dqsHiddenRigid !== true) return null
  const rep = obj.userData?.dqsReplacementMesh as THREE.Mesh | undefined
  const entry = rep?.userData?.dqsEntry as DqsMeshEntry | undefined
  if (!rep || !entry) return null
  const rawEpoch = rep.parent?.userData?.currentPoseEpoch
  return { entry, fallbackEpoch: typeof rawEpoch === 'number' ? rawEpoch : 0 }
}

/** 懒同步节点映射表中关联 DQS 替身网格的 CPU 包围盒，供矩形框选使用。 */
export function syncNodeMapDqsCpuForEpoch(
  nodeObjects: ReadonlyMap<string, THREE.Object3D>,
  poseEpoch?: number
): number {
  const invScratch = new THREE.Matrix4()
  let synced = 0
  for (const obj of nodeObjects.values()) {
    const target = resolveHiddenDqsTarget(obj)
    if (!target) continue
    if (syncDqsMeshCpuGeometry(target.entry, poseEpoch ?? target.fallbackEpoch, invScratch)) {
      synced += 1
    }
  }
  return synced
}
