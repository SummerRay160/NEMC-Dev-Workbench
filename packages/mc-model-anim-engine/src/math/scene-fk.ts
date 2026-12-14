/** 纯 TypeScript 场景前向运动学求解器，与渲染器节点变换及 Locator 规则严格一致。 */
import type {
  BoneGroupNode,
  EulerOrder,
  LocatorNode,
  Mat4Tuple,
  SceneDocument,
  SceneNodeId,
  Vec3,
  Vec4
} from '../ir'
import { getFormatProfile } from '../profile'
import { mat4FromQuat, quatFromEuler, quatMultiply, quatNormalize } from './quat-euler'
import { mat4Identity, mat4Multiply, vec3Add, vec3Sub } from './vec-mat'

export interface FkBonePoseInput {
  readonly position?: Vec3
  readonly rotationDeg?: Vec3
  readonly rotationQuat?: Vec4
  readonly scale?: Vec3
}

export interface FkBoneTransform {
  readonly nodeId: SceneNodeId
  readonly boneName: string
  readonly worldPos: Vec3
  readonly worldQuat: Vec4
  readonly worldMat: Mat4Tuple
  readonly parentWorldMat: Mat4Tuple
  readonly parentOrigin: Vec3
}

export interface SolveSceneFkOptions {
  readonly poses?: ReadonlyMap<string, FkBonePoseInput>
  readonly eulerOrder?: EulerOrder
  readonly includeLocators?: boolean
}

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

function resolveLocatorScale(m: Mat4Tuple, baseScale: Vec3): Vec3 {
  let sx = Math.hypot(m[0], m[1], m[2])
  const sy = Math.hypot(m[4], m[5], m[6])
  const sz = Math.hypot(m[8], m[9], m[10])
  const det =
    m[0] * (m[5] * m[10] - m[9] * m[6]) -
    m[4] * (m[1] * m[10] - m[9] * m[2]) +
    m[8] * (m[1] * m[6] - m[5] * m[2])
  if (det < 0) sx = -sx
  const inv = (v: number): number => (Math.abs(v) > 1e-5 ? 1 / v : 1)
  return [baseScale[0] * inv(sx), baseScale[1] * inv(sy), baseScale[2] * inv(sz)]
}

interface FkVisitState {
  readonly doc: SceneDocument
  readonly order: EulerOrder
  readonly includeLocators: boolean
  readonly poseByLower: Map<string, FkBonePoseInput> | null
  readonly out: Map<SceneNodeId, FkBoneTransform>
}

function resolveVisitTransform(
  node: BoneGroupNode | LocatorNode,
  pose: FkBonePoseInput | undefined,
  ctx: {
    readonly parentWorldMat: Mat4Tuple
    readonly parentOrigin: Vec3
    readonly order: EulerOrder
  }
) {
  const basePos = node.kind === 'group' ? node.origin : node.position
  const delta = vec3Sub(basePos, ctx.parentOrigin)
  const localPos = pose?.position ? vec3Add(delta, pose.position) : delta
  const localQuat = pose?.rotationQuat
    ? quatNormalize(quatMultiply(quatFromEuler(node.rotation, ctx.order), pose.rotationQuat))
    : quatFromEuler(
        pose?.rotationDeg ? vec3Add(node.rotation, pose.rotationDeg) : node.rotation,
        ctx.order
      )
  const rawScale: Vec3 = pose?.scale ?? [1, 1, 1]
  const effScale =
    node.kind === 'locator' && node.ignoreInheritedScale
      ? resolveLocatorScale(ctx.parentWorldMat, rawScale)
      : rawScale
  return { localPos, localQuat, effScale }
}

function visitFkNode(
  id: SceneNodeId,
  parentState: {
    readonly parentWorldMat: Mat4Tuple
    readonly parentWorldQuat: Vec4
    readonly parentOrigin: Vec3
  },
  state: FkVisitState
): void {
  const node = state.doc.nodes[id]
  if (!node || (node.kind !== 'group' && (!state.includeLocators || node.kind !== 'locator')))
    return
  const pose = state.poseByLower?.get(node.name.toLowerCase())
  const { localPos, localQuat, effScale } = resolveVisitTransform(node, pose, {
    parentWorldMat: parentState.parentWorldMat,
    parentOrigin: parentState.parentOrigin,
    order: state.order
  })
  const worldMat = mat4Multiply(
    parentState.parentWorldMat,
    mat4FromQuat(localQuat, localPos, effScale)
  )
  const worldQuat = quatNormalize(quatMultiply(parentState.parentWorldQuat, localQuat))
  state.out.set(node.id, {
    nodeId: node.id,
    boneName: node.name,
    worldPos: [worldMat[12], worldMat[13], worldMat[14]],
    worldQuat,
    worldMat,
    parentWorldMat: parentState.parentWorldMat,
    parentOrigin: parentState.parentOrigin
  })
  if (node.kind !== 'group') return
  for (const cid of node.children) {
    visitFkNode(
      cid,
      { parentWorldMat: worldMat, parentWorldQuat: worldQuat, parentOrigin: node.origin },
      state
    )
  }
}

/** 求解场景树在指定姿态下的所有骨骼（及可选定位点）世界变换。 */
export function solveSceneForwardKinematics(
  doc: SceneDocument,
  options: SolveSceneFkOptions = {}
): Map<SceneNodeId, FkBoneTransform> {
  const order = options.eulerOrder ?? getFormatProfile(doc.formatId).eulerOrder
  let poseByLower: Map<string, FkBonePoseInput> | null = null
  if (options.poses && options.poses.size > 0) {
    poseByLower = new Map()
    for (const [k, v] of options.poses.entries()) poseByLower.set(k.toLowerCase(), v)
  }
  const out = new Map<SceneNodeId, FkBoneTransform>()
  const state: FkVisitState = {
    doc,
    order,
    includeLocators: options.includeLocators ?? false,
    poseByLower,
    out
  }
  const identityMat = mat4Identity()
  const identityQuat: Vec4 = [0, 0, 0, 1]
  for (const rid of doc.rootNodes) {
    visitFkNode(
      rid,
      { parentWorldMat: identityMat, parentWorldQuat: identityQuat, parentOrigin: [0, 0, 0] },
      state
    )
  }
  return out
}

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
  const visit = (id: SceneNodeId, parentIndex: number, parentOrigin: Vec3): void => {
    const node = doc.nodes[id]
    if (!node) return
    const isGroup = node.kind === 'group'
    if (!isGroup && (!includeLocators || node.kind !== 'locator')) return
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
  options: Pick<SolveSceneFkOptions, 'eulerOrder' | 'includeLocators'> = {}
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
  const x2 = qx + qx
  const y2 = qy + qy
  const z2 = qz + qz
  const xx = qx * x2
  const xy = qx * y2
  const xz = qx * z2
  const yy = qy * y2
  const yz = qy * z2
  const zz = qz * z2
  const wx = qw * x2
  const wy = qw * y2
  const wz = qw * z2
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
    const b0 = lm[c] as number
    const b1 = lm[c + 1] as number
    const b2 = lm[c + 2] as number
    const b3 = lm[c + 3] as number
    for (let row = 0; row < 4; row++) {
      wm[m16 + c + row] =
        (wm[pm16 + row] as number) * b0 +
        (wm[pm16 + 4 + row] as number) * b1 +
        (wm[pm16 + 8 + row] as number) * b2 +
        (wm[pm16 + 12 + row] as number) * b3
    }
  }
  const q4 = i * 4
  const pq4 = pIdx * 4
  const wq = out.worldQuats
  const qx = wq[q4] as number
  const qy = wq[q4 + 1] as number
  const qz = wq[q4 + 2] as number
  const qw = wq[q4 + 3] as number
  const pqx = wq[pq4] as number
  const pqy = wq[pq4 + 1] as number
  const pqz = wq[pq4 + 2] as number
  const pqw = wq[pq4 + 3] as number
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
    wq[q4] = 0
    wq[q4 + 1] = 0
    wq[q4 + 2] = 0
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
