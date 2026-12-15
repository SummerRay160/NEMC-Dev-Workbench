/** 纯 TypeScript 双四元数（DQS）蒙皮求值、反足符号对齐与零模长刚性回退实现。 */
import type { CubeFaceDir, Vec3 } from '../ir'
import type { CubeFaceGroup } from './cube-geometry'
import {
  dualQuatFromQuatTranslation,
  dualQuatIdentity,
  IDENTITY_MAT4,
  mat4ToDualQuat,
  mulMat4Buffers,
  n0,
  n1,
  NORM_EPSILON,
  resolveParentInvMatrix,
  type DualQuat
} from './dqs-math'

export { dualQuatFromQuatTranslation, dualQuatIdentity, mat4ToDualQuat, type DualQuat }

export interface DqsRigBindingSpec {
  readonly boneNames: readonly string[]
  readonly bonePivotYs: readonly number[]
  readonly ringCount: 6 | 7 | 8
  readonly isOuterLayer?: boolean
  readonly coreRangeY?: readonly [number, number]
}

export interface DqsVertexWeightSample {
  readonly indices: readonly [number, number, number, number]
  readonly weights: readonly [number, number, number, number]
}

export interface DqsSkinPlan {
  readonly spec: DqsRigBindingSpec
  readonly bindWorldMatricesInv: readonly Float32Array[]
  readonly evaluateWeights: (worldPos: Vec3) => DqsVertexWeightSample
}

export interface SkinnedVoxelMeshData {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly uvs: Float32Array
  readonly indices: Uint16Array | Uint32Array
  readonly highlight: Uint8Array
  readonly groups: readonly CubeFaceGroup[]
  readonly triToFaceDir: readonly CubeFaceDir[]
  readonly skinIndices: Uint16Array
  readonly skinWeights: Float32Array
  readonly boneNames: readonly string[]
  readonly bindWorldMatricesInv: readonly Float32Array[]
}

export interface DqsSkinningInput {
  readonly boneDualQuats?: readonly DualQuat[]
  readonly boneRelMatrices?: readonly ArrayLike<number>[]
  readonly boneWorldMatrices?: readonly ArrayLike<number>[]
  readonly meshParentWorldMatrixInv?: ArrayLike<number>
  readonly meshParentWorldMatrix?: ArrayLike<number>
}

export interface DqsCpuOutputTarget {
  readonly positions?: Float32Array
  readonly normals?: Float32Array
}

export interface DqsCpuEvalResult {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly fellBackRigidCount: number
}

const DQS_SINGULAR_EPS = 1e-6
const NORMAL_DEGEN_EPS = 1e-8
const SCRATCH_MAT_A = new Float64Array(16)
const SCRATCH_MAT_B = new Float64Array(16)
const SCRATCH_OUT_DQ = new Float64Array(8)
let scratchBoneDqBuf = new Float64Array(64)

function acquireBoneDqBuf(boneCount: number): Float64Array {
  const needed = Math.max(1, boneCount) * 8
  if (scratchBoneDqBuf.length < needed) scratchBoneDqBuf = new Float64Array(needed)
  return scratchBoneDqBuf
}

function writeDualQuatAt(buf: Float64Array, boneIdx: number, dq: DualQuat): void {
  const off = boneIdx * 8
  for (let k = 0; k < 4; k++) {
    buf[off + k] = dq.real[k] ?? 0
    buf[off + 4 + k] = dq.dual[k] ?? 0
  }
}

function resolveRelativeBoneDualQuatAt(
  mesh: SkinnedVoxelMeshData,
  input: DqsSkinningInput,
  ctx: { readonly index: number; readonly parentInv: ArrayLike<number> }
): DualQuat {
  const { index, parentInv } = ctx
  if (input.boneDualQuats) return input.boneDualQuats[index] ?? dualQuatIdentity()
  if (input.boneRelMatrices) {
    const m = input.boneRelMatrices[index]
    return m ? mat4ToDualQuat(m) : dualQuatIdentity()
  }
  const worldM = input.boneWorldMatrices?.[index] ?? IDENTITY_MAT4
  const bindInv = mesh.bindWorldMatricesInv[index] ?? IDENTITY_MAT4
  mulMat4Buffers(worldM, bindInv, SCRATCH_MAT_A)
  mulMat4Buffers(parentInv, SCRATCH_MAT_A, SCRATCH_MAT_B)
  return mat4ToDualQuat(SCRATCH_MAT_B)
}

/** 根据绑定数据与输入姿态矩阵/对偶四元数计算每骨相对网格父级的对偶四元数列表。 */
export function buildRelativeBoneDualQuats(
  mesh: SkinnedVoxelMeshData,
  input: DqsSkinningInput
): readonly DualQuat[] {
  const count = mesh.boneNames.length
  const parentInv =
    input.boneDualQuats || input.boneRelMatrices
      ? IDENTITY_MAT4
      : resolveParentInvMatrix(input.meshParentWorldMatrixInv, input.meshParentWorldMatrix)
  const out: DualQuat[] = []
  for (let i = 0; i < count; i++) {
    out.push(resolveRelativeBoneDualQuatAt(mesh, input, { index: i, parentInv }))
  }
  return out
}

function fillRelativeBoneDualQuatBuf(
  mesh: SkinnedVoxelMeshData,
  input: DqsSkinningInput
): Float64Array {
  const count = mesh.boneNames.length
  const buf = acquireBoneDqBuf(count)
  const parentInv =
    input.boneDualQuats || input.boneRelMatrices
      ? IDENTITY_MAT4
      : resolveParentInvMatrix(input.meshParentWorldMatrixInv, input.meshParentWorldMatrix)
  for (let i = 0; i < count; i++) {
    writeDualQuatAt(buf, i, resolveRelativeBoneDualQuatAt(mesh, input, { index: i, parentInv }))
  }
  return buf
}

function resolveRigidFallback(dqBuf: Float64Array, b0Off: number, outDq: Float64Array): boolean {
  const [qx, qy, qz, qw] = [
    n0(dqBuf, b0Off),
    n0(dqBuf, b0Off + 1),
    n0(dqBuf, b0Off + 2),
    n1(dqBuf, b0Off + 3)
  ]
  const len0 = Math.hypot(qx, qy, qz, qw)
  if (!(len0 > NORM_EPSILON)) {
    outDq.fill(0)
    outDq[3] = 1
    return true
  }
  const inv0 = 1 / len0
  for (let k = 0; k < 8; k++) {
    outDq[k] = (k === 3 ? n1(dqBuf, b0Off + k) : n0(dqBuf, b0Off + k)) * inv0
  }
  return true
}

function blendVertexDualQuat(
  dqBuf: Float64Array,
  ctx: {
    readonly skinIndices: Uint16Array
    readonly skinWeights: Float32Array
    readonly v4: number
    readonly outDq: Float64Array
  }
): boolean {
  const { skinIndices, skinWeights, v4, outDq } = ctx
  const b0Off = n0(skinIndices, v4) * 8
  const [r0x, r0y, r0z, r0w] = [
    n0(dqBuf, b0Off),
    n0(dqBuf, b0Off + 1),
    n0(dqBuf, b0Off + 2),
    n1(dqBuf, b0Off + 3)
  ]
  const w0 = n0(skinWeights, v4)
  let [srx, sry, srz, srw] = [w0 * r0x, w0 * r0y, w0 * r0z, w0 * r0w]
  let [sdx, sdy, sdz, sdw] = [
    w0 * n0(dqBuf, b0Off + 4),
    w0 * n0(dqBuf, b0Off + 5),
    w0 * n0(dqBuf, b0Off + 6),
    w0 * n0(dqBuf, b0Off + 7)
  ]
  for (let k = 1; k < 4; k++) {
    const wk = n0(skinWeights, v4 + k)
    if (!(wk > 0)) continue
    const bkOff = n0(skinIndices, v4 + k) * 8
    const [rkx, rky, rkz, rkw] = [
      n0(dqBuf, bkOff),
      n0(dqBuf, bkOff + 1),
      n0(dqBuf, bkOff + 2),
      n1(dqBuf, bkOff + 3)
    ]
    const sign = r0x * rkx + r0y * rky + r0z * rkz + r0w * rkw < 0 ? -wk : wk
    srx += sign * rkx
    sry += sign * rky
    srz += sign * rkz
    srw += sign * rkw
    sdx += sign * n0(dqBuf, bkOff + 4)
    sdy += sign * n0(dqBuf, bkOff + 5)
    sdz += sign * n0(dqBuf, bkOff + 6)
    sdw += sign * n0(dqBuf, bkOff + 7)
  }
  const len = Math.hypot(srx, sry, srz, srw)
  if (!(len > DQS_SINGULAR_EPS)) return resolveRigidFallback(dqBuf, b0Off, outDq)
  const inv = 1 / len
  outDq[0] = srx * inv
  outDq[1] = sry * inv
  outDq[2] = srz * inv
  outDq[3] = srw * inv
  outDq[4] = sdx * inv
  outDq[5] = sdy * inv
  outDq[6] = sdz * inv
  outDq[7] = sdw * inv
  return false
}

function applyDualQuatToVertex(
  dq: Float64Array,
  ctx: {
    readonly srcPos: Float32Array
    readonly srcNorm: Float32Array
    readonly v3: number
    readonly outPos: Float32Array
    readonly outNorm: Float32Array
  }
): void {
  const { srcPos, srcNorm, v3, outPos, outNorm } = ctx
  const [vrx, vry, vrz, wr] = [n0(dq, 0), n0(dq, 1), n0(dq, 2), n1(dq, 3)]
  const [vdx, vdy, vdz, wd] = [n0(dq, 4), n0(dq, 5), n0(dq, 6), n0(dq, 7)]
  const [px, py, pz] = [n0(srcPos, v3), n0(srcPos, v3 + 1), n0(srcPos, v3 + 2)]
  const cx1 = vry * pz - vrz * py + wr * px
  const cy1 = vrz * px - vrx * pz + wr * py
  const cz1 = vrx * py - vry * px + wr * pz
  const tx = wr * vdx - wd * vrx + (vry * vdz - vrz * vdy)
  const ty = wr * vdy - wd * vry + (vrz * vdx - vrx * vdz)
  const tz = wr * vdz - wd * vrz + (vrx * vdy - vry * vdx)
  outPos[v3] = px + 2 * (vry * cz1 - vrz * cy1 + tx)
  outPos[v3 + 1] = py + 2 * (vrz * cx1 - vrx * cz1 + ty)
  outPos[v3 + 2] = pz + 2 * (vrx * cy1 - vry * cx1 + tz)

  const [nx, ny, nz] = [n0(srcNorm, v3), n0(srcNorm, v3 + 1), n0(srcNorm, v3 + 2)]
  const ncx = vry * nz - vrz * ny + wr * nx
  const ncy = vrz * nx - vrx * nz + wr * ny
  const ncz = vrx * ny - vry * nx + wr * nz
  const rnx = nx + 2 * (vry * ncz - vrz * ncy)
  const rny = ny + 2 * (vrz * ncx - vrx * ncz)
  const rnz = nz + 2 * (vrx * ncy - vry * ncx)
  const nLen = Math.hypot(rnx, rny, rnz)
  if (nLen > NORMAL_DEGEN_EPS) {
    const invN = 1 / nLen
    outNorm[v3] = rnx * invN
    outNorm[v3 + 1] = rny * invN
    outNorm[v3 + 2] = rnz * invN
  } else {
    outNorm[v3] = nx
    outNorm[v3 + 1] = ny
    outNorm[v3 + 2] = nz
  }
}

const FOUR_SLOT_INDICES = new Uint16Array([0, 1, 2, 3])
const FOUR_SLOT_WEIGHTS = new Float32Array(4)

/** 混合四槽对偶四元数权重（含反足校准与 ||qr_sum|| <= 1e-6 刚性回退）。 */
export function blendFourSlotDualQuats(
  dqs: readonly [DualQuat, DualQuat, DualQuat, DualQuat],
  weights: readonly [number, number, number, number]
): { readonly dq: DualQuat; readonly fellBackRigid: boolean } {
  const dqBuf = acquireBoneDqBuf(4)
  for (let i = 0; i < 4; i++) {
    writeDualQuatAt(dqBuf, i, dqs[i] ?? dualQuatIdentity())
    FOUR_SLOT_WEIGHTS[i] = weights[i] ?? 0
  }
  const outDq = SCRATCH_OUT_DQ
  const fellBackRigid = blendVertexDualQuat(dqBuf, {
    skinIndices: FOUR_SLOT_INDICES,
    skinWeights: FOUR_SLOT_WEIGHTS,
    v4: 0,
    outDq
  })
  return {
    dq: {
      real: [n0(outDq, 0), n0(outDq, 1), n0(outDq, 2), n1(outDq, 3)],
      dual: [n0(outDq, 4), n0(outDq, 5), n0(outDq, 6), n0(outDq, 7)]
    },
    fellBackRigid
  }
}

/** 将四槽蒙皮权重按权重严格降序排序并归一化（确保 w0 > 0 且总和为 1.0）。 */
export function sortAndNormalizeVertexSkinWeights(
  sample: DqsVertexWeightSample
): DqsVertexWeightSample {
  const slots = [0, 1, 2, 3].map((k) => {
    const rawW = sample.weights[k] ?? 0
    return { idx: sample.indices[k] ?? 0, w: Number.isFinite(rawW) && rawW > 0 ? rawW : 0 }
  })
  slots.sort((a, b) => (b.w !== a.w ? b.w - a.w : a.idx - b.idx))
  const s0 = slots[0] ?? { idx: 0, w: 0 }
  const s1 = slots[1] ?? { idx: 0, w: 0 }
  const s2 = slots[2] ?? { idx: 0, w: 0 }
  const s3 = slots[3] ?? { idx: 0, w: 0 }
  const sum = s0.w + s1.w + s2.w + s3.w
  if (!(sum > 1e-8)) return { indices: [s0.idx, 0, 0, 0], weights: [1, 0, 0, 0] }
  const inv = 1 / sum
  return {
    indices: [s0.idx, s1.idx, s2.idx, s3.idx],
    weights: [s0.w * inv, s1.w * inv, s2.w * inv, s3.w * inv]
  }
}

/** 纯 TS CPU 双四元数蒙皮求值器，输出网格局部空间坐标与归一化法线（零 NaN 保证）。 */
export function evaluateDqsSkinningCpu(
  mesh: SkinnedVoxelMeshData,
  input: DqsSkinningInput,
  out?: DqsCpuOutputTarget
): DqsCpuEvalResult {
  const vertCount = Math.floor(mesh.positions.length / 3)
  const outPos =
    out?.positions && out.positions.length >= mesh.positions.length
      ? out.positions
      : new Float32Array(mesh.positions.length)
  const outNorm =
    out?.normals && out.normals.length >= mesh.normals.length
      ? out.normals
      : new Float32Array(mesh.normals.length)

  const dqBuf = fillRelativeBoneDualQuatBuf(mesh, input)
  const outDq = SCRATCH_OUT_DQ
  let fellBackRigidCount = 0
  for (let v = 0; v < vertCount; v++) {
    const fellBack = blendVertexDualQuat(dqBuf, {
      skinIndices: mesh.skinIndices,
      skinWeights: mesh.skinWeights,
      v4: v * 4,
      outDq
    })
    if (fellBack) fellBackRigidCount++
    applyDualQuatToVertex(outDq, {
      srcPos: mesh.positions,
      srcNorm: mesh.normals,
      v3: v * 3,
      outPos,
      outNorm
    })
  }
  return { positions: outPos, normals: outNorm, fellBackRigidCount }
}
