/** 预编译扁平骨骼层级与零堆分配 Float64Array 前向运动学求解工作区。 */
import type {
  BoneGroupNode,
  EulerOrder,
  LocatorNode,
  SceneDocument,
  SceneNodeId,
  Vec3
} from '../ir'
import { getFormatProfile } from '../profile'
import { quatFromEuler } from './quat-euler'

export interface FkBufferWorkspace {
  readonly boneCount: number
  readonly worldMats: Float64Array
  readonly worldPos: Float64Array
  readonly worldQuats: Float64Array
  readonly scratchMat: Float64Array
}

export interface FkLocalPoseBuffers {
  readonly localPos: Float64Array
  readonly localQuat: Float64Array
  readonly localScale: Float64Array
}

export interface FkCompiledHierarchy {
  readonly boneCount: number
  readonly nodeIds: readonly SceneNodeId[]
  readonly boneNames: readonly string[]
  readonly parentIndices: Int32Array
  readonly parentOrigins: Float64Array
  readonly baseLocalPos: Float64Array
  readonly baseLocalQuats: Float64Array
  readonly ignoreInheritedScale: Uint8Array
  readonly indexByNodeId: ReadonlyMap<SceneNodeId, number>
  readonly indexByNameLower: ReadonlyMap<string, number>
}

interface CompiledNodeEntry {
  readonly node: BoneGroupNode | LocatorNode
  readonly parentIndex: number
  readonly parentOrigin: Vec3
}

const n0 = (a: ArrayLike<number>, i: number): number => a[i] ?? 0

/** 创建预分配 Float64Array 前向运动学求解工作区。 */
export function createFkBufferWorkspace(boneCount: number): FkBufferWorkspace {
  const count = Math.max(0, Math.floor(boneCount))
  return {
    boneCount: count,
    worldMats: new Float64Array(count * 16),
    worldPos: new Float64Array(count * 3),
    worldQuats: new Float64Array(count * 4),
    scratchMat: new Float64Array(16)
  }
}

function collectCompiledEntries(doc: SceneDocument, includeLocators: boolean): CompiledNodeEntry[] {
  const entries: CompiledNodeEntry[] = []
  const visited = new Set<SceneNodeId>()
  const visit = (id: SceneNodeId, parentIndex: number, parentOrigin: Vec3): void => {
    if (visited.has(id)) return
    const node = doc.nodes[id]
    if (!node) return
    const isGroup = node.kind === 'group'
    if (!isGroup && (!includeLocators || node.kind !== 'locator')) return
    visited.add(id)
    const idx = entries.length
    entries.push({ node, parentIndex, parentOrigin })
    if (isGroup) for (const cid of node.children) visit(cid, idx, node.origin)
  }
  for (const rid of doc.rootNodes) visit(rid, -1, [0, 0, 0])
  return entries
}

/** 预编译拓扑有序的骨骼扁平层级结构，用于无堆分配迭代求解。 */
export function compileFkHierarchy(
  doc: SceneDocument,
  options: { readonly eulerOrder?: EulerOrder; readonly includeLocators?: boolean } = {}
): FkCompiledHierarchy {
  const order = options.eulerOrder ?? getFormatProfile(doc.formatId).eulerOrder
  const entries = collectCompiledEntries(doc, options.includeLocators ?? false)
  const boneCount = entries.length
  const nodeIds: SceneNodeId[] = []
  const boneNames: string[] = []
  const parentIndices = new Int32Array(boneCount)
  const parentOrigins = new Float64Array(boneCount * 3)
  const baseLocalPos = new Float64Array(boneCount * 3)
  const baseLocalQuats = new Float64Array(boneCount * 4)
  const ignoreInheritedScale = new Uint8Array(boneCount)
  const indexByNodeId = new Map<SceneNodeId, number>()
  const indexByNameLower = new Map<string, number>()
  for (let i = 0; i < boneCount; i++) {
    const entry = entries[i]
    if (!entry) continue
    const { node, parentIndex, parentOrigin } = entry
    nodeIds.push(node.id)
    boneNames.push(node.name)
    parentIndices[i] = parentIndex
    indexByNodeId.set(node.id, i)
    indexByNameLower.set(node.name.toLowerCase(), i)
    const p3 = i * 3
    const anchor = node.kind === 'group' ? node.origin : node.position
    for (let k = 0; k < 3; k++) {
      parentOrigins[p3 + k] = n0(parentOrigin, k)
      baseLocalPos[p3 + k] = n0(anchor, k) - n0(parentOrigin, k)
    }
    const q = quatFromEuler(node.rotation, order)
    for (let k = 0; k < 4; k++) baseLocalQuats[i * 4 + k] = n0(q, k)
    ignoreInheritedScale[i] = node.kind === 'locator' && node.ignoreInheritedScale ? 1 : 0
  }
  return {
    boneCount,
    nodeIds,
    boneNames,
    parentIndices,
    parentOrigins,
    baseLocalPos,
    baseLocalQuats,
    ignoreInheritedScale,
    indexByNodeId,
    indexByNameLower
  }
}

/** 基于预编译层级创建默认局部姿态缓冲区（单位缩放）。 */
export function createFkLocalPoseBuffers(hierarchy: FkCompiledHierarchy): FkLocalPoseBuffers {
  const localScale = new Float64Array(hierarchy.boneCount * 3)
  localScale.fill(1)
  return {
    localPos: new Float64Array(hierarchy.baseLocalPos),
    localQuat: new Float64Array(hierarchy.baseLocalQuats),
    localScale
  }
}

function applyInvParentScaleToScratch(pIdx: number, out: FkBufferWorkspace): void {
  const wm = out.worldMats
  const pm16 = pIdx * 16
  const m0 = wm[pm16] as number
  const m1 = wm[pm16 + 1] as number
  const m2 = wm[pm16 + 2] as number
  const m4 = wm[pm16 + 4] as number
  const m5 = wm[pm16 + 5] as number
  const m6 = wm[pm16 + 6] as number
  const m8 = wm[pm16 + 8] as number
  const m9 = wm[pm16 + 9] as number
  const m10 = wm[pm16 + 10] as number
  let psx = Math.sqrt(m0 * m0 + m1 * m1 + m2 * m2)
  if (m0 * (m5 * m10 - m9 * m6) - m4 * (m1 * m10 - m9 * m2) + m8 * (m1 * m6 - m5 * m2) < 0) {
    psx = -psx
  }
  const psy = Math.sqrt(m4 * m4 + m5 * m5 + m6 * m6)
  const psz = Math.sqrt(m8 * m8 + m9 * m9 + m10 * m10)
  const invX = Math.abs(psx) > 1e-5 ? 1 / psx : 1
  const invY = Math.abs(psy) > 1e-5 ? 1 / psy : 1
  const invZ = Math.abs(psz) > 1e-5 ? 1 / psz : 1
  const sm = out.scratchMat
  for (let r = 0; r < 3; r++) {
    sm[r] = (sm[r] as number) * invX
    sm[4 + r] = (sm[4 + r] as number) * invY
    sm[8 + r] = (sm[8 + r] as number) * invZ
  }
}

function writeLocalMatrixToScratch(i: number, local: FkLocalPoseBuffers, dst: Float64Array): void {
  const p3 = i * 3
  const q4 = i * 4
  const sx = local.localScale[p3] as number
  const sy = local.localScale[p3 + 1] as number
  const sz = local.localScale[p3 + 2] as number
  const qx = local.localQuat[q4] as number
  const qy = local.localQuat[q4 + 1] as number
  const qz = local.localQuat[q4 + 2] as number
  const qw = local.localQuat[q4 + 3] as number
  const x2 = qx + qx,
    y2 = qy + qy,
    z2 = qz + qz,
    xx = qx * x2,
    xy = qx * y2,
    xz = qx * z2,
    yy = qy * y2,
    yz = qy * z2,
    zz = qz * z2,
    wx = qw * x2,
    wy = qw * y2,
    wz = qw * z2
  dst[0] = (1 - (yy + zz)) * sx
  dst[1] = (xy + wz) * sx
  dst[2] = (xz - wy) * sx
  dst[3] = 0
  dst[4] = (xy - wz) * sy
  dst[5] = (1 - (xx + zz)) * sy
  dst[6] = (yz + wx) * sy
  dst[7] = 0
  dst[8] = (xz + wy) * sz
  dst[9] = (yz - wx) * sz
  dst[10] = (1 - (xx + yy)) * sz
  dst[11] = 0
  dst[12] = local.localPos[p3] as number
  dst[13] = local.localPos[p3 + 1] as number
  dst[14] = local.localPos[p3 + 2] as number
  dst[15] = 1
}

function stepChildBoneBuffers(i: number, pIdx: number, out: FkBufferWorkspace): void {
  const wm = out.worldMats
  const lm = out.scratchMat
  const pm16 = pIdx * 16
  const m16 = i * 16
  for (let col = 0; col < 4; col++) {
    const c = col * 4
    const b0 = lm[c] as number,
      b1 = lm[c + 1] as number,
      b2 = lm[c + 2] as number,
      b3 = lm[c + 3] as number
    for (let row = 0; row < 4; row++) {
      wm[m16 + c + row] =
        (wm[pm16 + row] as number) * b0 +
        (wm[pm16 + 4 + row] as number) * b1 +
        (wm[pm16 + 8 + row] as number) * b2 +
        (wm[pm16 + 12 + row] as number) * b3
    }
  }
  const q4 = i * 4,
    pq4 = pIdx * 4,
    wq = out.worldQuats
  const qx = wq[q4] as number,
    qy = wq[q4 + 1] as number,
    qz = wq[q4 + 2] as number,
    qw = wq[q4 + 3] as number
  const pqx = wq[pq4] as number,
    pqy = wq[pq4 + 1] as number,
    pqz = wq[pq4 + 2] as number,
    pqw = wq[pq4 + 3] as number
  const rqx = pqw * qx + pqx * qw + pqy * qz - pqz * qy
  const rqy = pqw * qy - pqx * qz + pqy * qw + pqz * qx
  const rqz = pqw * qz + pqx * qy - pqy * qx + pqz * qw
  const rqw = pqw * qw - pqx * qx - pqy * qy - pqz * qz
  const qLen = Math.sqrt(rqx * rqx + rqy * rqy + rqz * rqz + rqw * rqw)
  if (qLen > 1e-12) {
    const inv = 1 / qLen
    wq[q4] = rqx * inv
    wq[q4 + 1] = rqy * inv
    wq[q4 + 2] = rqz * inv
    wq[q4 + 3] = rqw * inv
  } else {
    wq[q4] = wq[q4 + 1] = wq[q4 + 2] = 0
    wq[q4 + 3] = 1
  }
}

/** 零堆分配批量前向运动学求解，将结果写入预分配缓冲区。 */
export function solveSceneFkIntoBuffers(
  hierarchy: FkCompiledHierarchy,
  local: FkLocalPoseBuffers,
  out: FkBufferWorkspace
): void {
  const count = Math.min(hierarchy.boneCount, out.boneCount)
  for (let i = 0; i < count; i++) {
    const pIdx = hierarchy.parentIndices[i] as number
    const m16 = i * 16
    writeLocalMatrixToScratch(i, local, out.scratchMat)
    const q4 = i * 4
    out.worldQuats[q4] = local.localQuat[q4] as number
    out.worldQuats[q4 + 1] = local.localQuat[q4 + 1] as number
    out.worldQuats[q4 + 2] = local.localQuat[q4 + 2] as number
    out.worldQuats[q4 + 3] = local.localQuat[q4 + 3] as number
    if (pIdx < 0) {
      for (let k = 0; k < 16; k++) out.worldMats[m16 + k] = out.scratchMat[k] as number
    } else {
      if (hierarchy.ignoreInheritedScale[i] === 1) applyInvParentScaleToScratch(pIdx, out)
      stepChildBoneBuffers(i, pIdx, out)
    }
    const p3 = i * 3
    out.worldPos[p3] = out.worldMats[m16 + 12] as number
    out.worldPos[p3 + 1] = out.worldMats[m16 + 13] as number
    out.worldPos[p3 + 2] = out.worldMats[m16 + 14] as number
  }
}
