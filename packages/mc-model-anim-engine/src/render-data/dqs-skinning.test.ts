import { describe, expect, it } from 'vitest'
import {
  CUBE_FACE_DIRS,
  createEmptyCubeFaces,
  type CubeNode,
  type Mat4Tuple,
  type Vec3
} from '../ir'
import { mat4FromQuat, mat4Multiply, quatFromEuler, vec3Cross, vec3Length, vec3Sub } from '../math'
import { FORMAT_PROFILES } from '../profile'
import {
  blendFourSlotDualQuats,
  buildCubeGeometryData,
  buildSubdividedLimbMesh,
  buildSubdividedSkinnedBoxData,
  buildSubdividedTorsoMesh,
  computeThreeBoneTorsoWeights,
  computeTwoBoneLimbWeights,
  createHandheldAttachmentPlan,
  createLimbSkinPlan,
  createTorsoSkinPlan,
  dualQuatFromQuatTranslation,
  dualQuatIdentity,
  evaluateDqsSkinningCpu,
  resolveHumanoidDqsLimbSpecs,
  sortAndNormalizeVertexSkinWeights,
  type SkinnedVoxelMeshData
} from './index'

function makeCube(overrides: Partial<CubeNode> = {}): CubeNode {
  return {
    kind: 'cube',
    id: 'test-cube',
    name: 'test-cube',
    parentId: null,
    from: [-4, 12, -2],
    to: [4, 24, 2],
    origin: [0, 24, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: true,
    uvOffset: [16, 16],
    mirrorUv: false,
    faces: createEmptyCubeFaces('skin'),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    ...overrides
  }
}

function readVec3(arr: Float32Array, idx: number): Vec3 {
  return [arr[idx * 3] ?? 0, arr[idx * 3 + 1] ?? 0, arr[idx * 3 + 2] ?? 0]
}

function makePivotWorldMat(pivot: Vec3, eulerDeg: Vec3): Mat4Tuple {
  const q = quatFromEuler(eulerDeg, 'ZYX')
  return mat4FromQuat(q, pivot)
}

function countNonFinite(arr: Float32Array): number {
  let bad = 0
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) bad++
  }
  return bad
}

function collectRingAreas(mesh: SkinnedVoxelMeshData, deformed: Float32Array): number[] {
  const areas: number[] = []
  const vertCount = mesh.positions.length / 3
  const xs = Array.from({ length: vertCount }, (_, v) => mesh.positions[v * 3] ?? 0)
  const zs = Array.from({ length: vertCount }, (_, v) => mesh.positions[v * 3 + 2] ?? 0)
  const xMin = Math.min(...xs)
  const xMax = Math.max(...xs)
  const zMin = Math.min(...zs)
  const zMax = Math.max(...zs)
  const yKeys = Array.from(
    new Set(
      Array.from({ length: vertCount }, (_, v) =>
        Math.round((mesh.positions[v * 3 + 1] ?? 0) * 1000)
      )
    )
  ).sort((a, b) => a - b)

  for (const yKey of yKeys) {
    const corners: Vec3[] = []
    for (const [tx, tz] of [
      [xMin, zMin],
      [xMax, zMin],
      [xMax, zMax],
      [xMin, zMax]
    ] as const) {
      let found: Vec3 | null = null
      for (let v = 0; v < vertCount; v++) {
        const bp = readVec3(mesh.positions, v)
        if (
          Math.round(bp[1] * 1000) === yKey &&
          Math.abs(bp[0] - tx) < 1e-4 &&
          Math.abs(bp[2] - tz) < 1e-4
        ) {
          found = readVec3(deformed, v)
          break
        }
      }
      if (found) corners.push(found)
    }
    if (corners.length === 4) {
      const a1 =
        vec3Length(
          vec3Cross(vec3Sub(corners[1]!, corners[0]!), vec3Sub(corners[2]!, corners[0]!))
        ) * 0.5
      const a2 =
        vec3Length(
          vec3Cross(vec3Sub(corners[2]!, corners[0]!), vec3Sub(corners[3]!, corners[0]!))
        ) * 0.5
      areas.push(a1 + a2)
    }
  }
  return areas
}

function pointToTriDist(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const ab = vec3Sub(b, a)
  const ac = vec3Sub(c, a)
  const ap = vec3Sub(p, a)
  const d1 = ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]
  const d2 = ac[0] * ap[0] + ac[1] * ap[1] + ac[2] * ap[2]
  if (d1 <= 0 && d2 <= 0) return vec3Length(ap)

  const bp = vec3Sub(p, b)
  const d3 = ab[0] * bp[0] + ab[1] * bp[1] + ab[2] * bp[2]
  const d4 = ac[0] * bp[0] + ac[1] * bp[1] + ac[2] * bp[2]
  if (d3 >= 0 && d4 <= d3) return vec3Length(bp)

  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3)
    const proj: Vec3 = [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v]
    return vec3Length(vec3Sub(p, proj))
  }

  const cp = vec3Sub(p, c)
  const d5 = ab[0] * cp[0] + ab[1] * cp[1] + ab[2] * cp[2]
  const d6 = ac[0] * cp[0] + ac[1] * cp[1] + ac[2] * cp[2]
  if (d6 >= 0 && d5 <= d6) return vec3Length(cp)

  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6)
    const proj: Vec3 = [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w]
    return vec3Length(vec3Sub(p, proj))
  }

  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
    const bc = vec3Sub(c, b)
    const proj: Vec3 = [b[0] + bc[0] * w, b[1] + bc[1] * w, b[2] + bc[2] * w]
    return vec3Length(vec3Sub(p, proj))
  }

  const denom = 1 / (va + vb + vc)
  const v = vb * denom
  const w = vc * denom
  const proj: Vec3 = [
    a[0] + ab[0] * v + ac[0] * w,
    a[1] + ab[1] * v + ac[1] * w,
    a[2] + ab[2] * v + ac[2] * w
  ]
  return vec3Length(vec3Sub(p, proj))
}

describe('DQS 双四元数蒙皮与细分化体素几何', () => {
  it('||qr_sum|| <= 1e-6 等权正交对立触发刚性主骨回退且严格输出 0 NaN', () => {
    const dqId = dualQuatIdentity()
    const dqPosX180 = dualQuatFromQuatTranslation([1, 0, 0, 0], [0, 0, 0])
    const dqNegX180 = dualQuatFromQuatTranslation([-1, 0, 0, 0], [0, 0, 0])
    // slot 0 为单位四元数 [0,0,0,1]（w=0），slot 1 与 slot 2 正交对顶且点积为 0，qr_sum 模长为 0
    const degenerate = blendFourSlotDualQuats([dqId, dqPosX180, dqNegX180, dqId], [0, 0.5, 0.5, 0])
    expect(degenerate.fellBackRigid).toBe(true)
    expect(degenerate.dq.real).toEqual([0, 0, 0, 1])
    expect(degenerate.dq.real.every(Number.isFinite)).toBe(true)
    expect(degenerate.dq.dual.every(Number.isFinite)).toBe(true)

    // 验证经过 Mesh 求值器同样触发刚性兜底且无 NaN
    const dummyMesh: SkinnedVoxelMeshData = {
      positions: new Float32Array([1, 0, 0, 0, 2, 0]),
      normals: new Float32Array([1, 0, 0, 0, 1, 0]),
      uvs: new Float32Array([0, 0, 1, 1]),
      indices: new Uint16Array([0, 1, 0]),
      highlight: new Uint8Array([0, 0]),
      groups: [],
      triToFaceDir: [],
      skinIndices: new Uint16Array([0, 1, 2, 0, 0, 1, 2, 0]),
      skinWeights: new Float32Array([0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0]),
      boneNames: ['b0', 'b1', 'b2'],
      bindWorldMatricesInv: [
        new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
        new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
        new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
      ]
    }
    const res = evaluateDqsSkinningCpu(dummyMesh, { boneDualQuats: [dqId, dqPosX180, dqNegX180] })
    expect(res.fellBackRigidCount).toBe(2)
    expect(countNonFinite(res.positions)).toBe(0)
    expect(countNonFinite(res.normals)).toBe(0)
    expect(res.positions[0]).toBeCloseTo(1, 6)
    expect(res.positions[4]).toBeCloseTo(2, 6)
  })

  it('构建期四槽权重严格降序排序并正确处理 [0°, 90°, 190°] 与 0° vs -q(170°) 反足短弧', () => {
    const sorted = sortAndNormalizeVertexSkinWeights({
      indices: [0, 1, 2, 0],
      weights: [0, 0.5, 0.5, 0]
    })
    expect(sorted.indices[0]).toBe(1)
    expect(sorted.weights[0]).toBeCloseTo(0.5, 6)
    expect(sorted.weights[1]).toBeCloseTo(0.5, 6)
    expect(sorted.weights[0]).toBeGreaterThan(0)
    expect(sorted.weights[0]! >= sorted.weights[1]!).toBe(true)
    expect(sorted.weights[1]! >= sorted.weights[2]!).toBe(true)
    expect(sorted.weights[2]! >= sorted.weights[3]!).toBe(true)

    // [0°, 90°, 190°] 混合 w=[0, 0.5, 0.5]：经排序后 slot 0 为 90°，短弧插值为 +140°
    const q0 = quatFromEuler([0, 0, 0], 'ZYX')
    const q90 = quatFromEuler([0, 90, 0], 'ZYX')
    const q190 = quatFromEuler([0, 190, 0], 'ZYX')
    const dq0 = dualQuatFromQuatTranslation(q0, [0, 0, 0])
    const dq90 = dualQuatFromQuatTranslation(q90, [0, 0, 0])
    const dq190 = dualQuatFromQuatTranslation(q190, [0, 0, 0])
    const mesh140: SkinnedVoxelMeshData = {
      positions: new Float32Array([4, 21, 2]),
      normals: new Float32Array([0, 0, 1]),
      uvs: new Float32Array([0, 0]),
      indices: new Uint16Array([0, 0, 0]),
      highlight: new Uint8Array([0]),
      groups: [],
      triToFaceDir: [],
      skinIndices: new Uint16Array(sorted.indices),
      skinWeights: new Float32Array(sorted.weights),
      boneNames: ['pelvis', 'waist', 'chest'],
      bindWorldMatricesInv: []
    }
    const eval140 = evaluateDqsSkinningCpu(mesh140, { boneDualQuats: [dq0, dq90, dq190] })
    const rad140 = (140 * Math.PI) / 180
    const expectedX = 4 * Math.cos(rad140) + 2 * Math.sin(rad140)
    const expectedZ = -4 * Math.sin(rad140) + 2 * Math.cos(rad140)
    expect(eval140.positions[0]).toBeCloseTo(expectedX, 4)
    expect(eval140.positions[1]).toBeCloseTo(21, 5)
    expect(eval140.positions[2]).toBeCloseTo(expectedZ, 4)

    // 0° vs -q(170°)：反足符号对齐至 +85° 短弧而非 -95° 长弧
    const q170 = quatFromEuler([0, 170, 0], 'ZYX')
    const negQ170 = [-q170[0], -q170[1], -q170[2], -q170[3]] as const
    const blended85 = blendFourSlotDualQuats(
      [dq0, dualQuatFromQuatTranslation(negQ170, [0, 0, 0]), dq0, dq0],
      [0.5, 0.5, 0, 0]
    )
    expect(blended85.fellBackRigid).toBe(false)
    const mesh85: SkinnedVoxelMeshData = {
      ...mesh140,
      positions: new Float32Array([4, 16, 0]),
      skinIndices: new Uint16Array([0, 1, 0, 0]),
      skinWeights: new Float32Array([0.5, 0.5, 0, 0])
    }
    const eval85 = evaluateDqsSkinningCpu(mesh85, {
      boneDualQuats: [dq0, dualQuatFromQuatTranslation(negQ170, [0, 0, 0])]
    })
    const rad85 = (85 * Math.PI) / 180
    expect(eval85.positions[0]).toBeCloseTo(4 * Math.cos(rad85), 4)
    expect(eval85.positions[2]).toBeCloseTo(-4 * Math.sin(rad85), 4)
  })

  it('45° / 90° / 170° 扭转及双轴复合弯曲下截面面积 100.00% 保持，且全部顶点权重严格降序', () => {
    const cube = makeCube()
    const mesh = buildSubdividedTorsoMesh(
      cube,
      { bonePivotYs: [12, 16, 20], ringCount: 7 },
      { textureWidth: 64, textureHeight: 64 }
    )
    const vertCount = mesh.positions.length / 3
    for (let v = 0; v < vertCount; v++) {
      const w0 = mesh.skinWeights[v * 4]!
      const w1 = mesh.skinWeights[v * 4 + 1]!
      const w2 = mesh.skinWeights[v * 4 + 2]!
      const w3 = mesh.skinWeights[v * 4 + 3]!
      expect(w0).toBeGreaterThan(0)
      expect(w0 + w1 + w2 + w3).toBeCloseTo(1, 5)
      expect(w0).toBeGreaterThanOrEqual(w1)
      expect(w1).toBeGreaterThanOrEqual(w2)
      expect(w2).toBeGreaterThanOrEqual(w3)
    }

    const baseArea = 8 * 4
    for (const twistDeg of [45, 90, 170]) {
      const res = evaluateDqsSkinningCpu(mesh, {
        boneWorldMatrices: [
          makePivotWorldMat([0, 12, 0], [0, 0, 0]),
          makePivotWorldMat([0, 16, 0], [0, twistDeg * 0.5, 0]),
          makePivotWorldMat([0, 20, 0], [0, twistDeg, 0])
        ]
      })
      expect(countNonFinite(res.positions)).toBe(0)
      expect(countNonFinite(res.normals)).toBe(0)
      const areas = collectRingAreas(mesh, res.positions)
      expect(areas.length).toBe(7)
      for (const area of areas) {
        expect(area).toBeCloseTo(baseArea, 3)
      }
    }

    // 30° 侧倾 + 35° 前屈双轴复合弯曲同样保持 100.00% 截面面积
    const bendRes = evaluateDqsSkinningCpu(mesh, {
      boneWorldMatrices: [
        makePivotWorldMat([0, 12, 0], [0, 0, 0]),
        makePivotWorldMat([0, 16, 0], [17.5, 0, 15]),
        makePivotWorldMat([0, 20, 0], [35, 0, 30])
      ]
    })
    for (const area of collectRingAreas(mesh, bendRes.positions)) {
      expect(area).toBeCloseTo(baseArea, 3)
    }
  })

  it('170° 极端扭转下外衣层（inflate=0.25）环平面严格对齐核心 [12..24] 且最小间隙 >= 0.16 px', () => {
    const coreCube = makeCube({ inflate: 0 })
    const outerCube = makeCube({ inflate: 0.25 })
    const measureMinClearance = (
      coreMesh: SkinnedVoxelMeshData,
      outerMesh: SkinnedVoxelMeshData,
      poseInput: { readonly boneWorldMatrices: readonly Mat4Tuple[] }
    ): { readonly minAll: number; readonly minBoundary: number } => {
      const coreDef = evaluateDqsSkinningCpu(coreMesh, poseInput).positions
      const outerDef = evaluateDqsSkinningCpu(outerMesh, poseInput).positions
      const coreTris: readonly [Vec3, Vec3, Vec3][] = Array.from(
        { length: coreMesh.indices.length / 3 },
        (_, t) => [
          readVec3(coreDef, coreMesh.indices[t * 3]!),
          readVec3(coreDef, coreMesh.indices[t * 3 + 1]!),
          readVec3(coreDef, coreMesh.indices[t * 3 + 2]!)
        ]
      )
      let minAll = Infinity
      let minBoundary = Infinity
      for (let t = 0; t < outerMesh.indices.length / 3; t++) {
        const a = readVec3(outerDef, outerMesh.indices[t * 3]!)
        const b = readVec3(outerDef, outerMesh.indices[t * 3 + 1]!)
        const c = readVec3(outerDef, outerMesh.indices[t * 3 + 2]!)
        const isFirstTri = t % 2 === 0
        const samples: readonly (readonly [boolean, Vec3])[] = [
          [true, a],
          [true, b],
          [true, c],
          [true, [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5]],
          [!isFirstTri, [(b[0] + c[0]) * 0.5, (b[1] + c[1]) * 0.5, (b[2] + c[2]) * 0.5]],
          [isFirstTri, [(c[0] + a[0]) * 0.5, (c[1] + a[1]) * 0.5, (c[2] + a[2]) * 0.5]],
          [false, [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]]
        ]
        for (const [isBoundary, sp] of samples) {
          let best = Infinity
          for (const [ta, tb, tc] of coreTris) {
            const d = pointToTriDist(sp, ta, tb, tc)
            if (d < best) best = d
          }
          if (best < minAll) minAll = best
          if (isBoundary && best < minBoundary) minBoundary = best
        }
      }
      return { minAll, minBoundary }
    }

    // 1. 全长 [12, 24] Bernstein 权重在 170° 极扭下外衣环严格对齐核心，边界间隙 >= 0.16 px 且全表面零穿透
    const coreBern = buildSubdividedTorsoMesh(
      coreCube,
      { bonePivotYs: [12, 16, 20], ringCount: 7, weightCurve: 'bernstein', rangeY: [12, 24] },
      { textureWidth: 64, textureHeight: 64 }
    )
    const outerBern = buildSubdividedTorsoMesh(
      outerCube,
      {
        bonePivotYs: [12, 16, 20],
        ringCount: 7,
        weightCurve: 'bernstein',
        rangeY: [12, 24],
        isOuterLayer: true,
        coreRangeY: [12, 24]
      },
      { textureWidth: 64, textureHeight: 64 }
    )
    const outerYs = Array.from(
      new Set(
        Array.from({ length: outerBern.positions.length / 3 }, (_, v) =>
          Number((outerBern.positions[v * 3 + 1] ?? 0).toFixed(4))
        )
      )
    ).sort((a, b) => a - b)
    expect(outerYs).toEqual([11.75, 12, 14, 16, 18, 20, 22, 24, 24.25])

    const twist170 = {
      boneWorldMatrices: [
        makePivotWorldMat([0, 12, 0], [0, 0, 0]),
        makePivotWorldMat([0, 16, 0], [0, 85, 0]),
        makePivotWorldMat([0, 20, 0], [0, 170, 0])
      ]
    }
    const bernClr = measureMinClearance(coreBern, outerBern, twist170)
    expect(bernClr.minBoundary).toBeGreaterThanOrEqual(0.16)
    expect(bernClr.minAll).toBeGreaterThan(0.1)

    // 2. Smoothstep [12, 16, 20] 在极限三轴复合摆动（单节 ±30° 扭转 + ±30° 俯仰 + ±18° 侧倾）下间隙 >= 0.16 px
    const coreSmooth = buildSubdividedTorsoMesh(
      coreCube,
      { bonePivotYs: [12, 16, 20], ringCount: 7 },
      { textureWidth: 64, textureHeight: 64 }
    )
    const outerSmooth = buildSubdividedTorsoMesh(
      outerCube,
      { bonePivotYs: [12, 16, 20], ringCount: 7, isOuterLayer: true, coreRangeY: [12, 24] },
      { textureWidth: 64, textureHeight: 64 }
    )
    const waistMat = makePivotWorldMat([0, 16, 0], [30, 30, 18])
    const chestOffset = mat4Multiply(waistMat, makePivotWorldMat([0, 4, 0], [30, 30, 18]))
    const extremeSweep = {
      boneWorldMatrices: [makePivotWorldMat([0, 12, 0], [0, 0, 0]), waistMat, chestOffset]
    }
    const sweepClr = measureMinClearance(coreSmooth, outerSmooth, extremeSweep)
    expect(sweepClr.minBoundary).toBeGreaterThanOrEqual(0.16)
    expect(sweepClr.minAll).toBeGreaterThan(0.1)
  })

  it('旋转立方体选择与世界 Y 最对齐局部轴细分并焊死共享角点位置与权重', () => {
    const rotZ90 = makeCube({
      from: [-6, -2, -2],
      to: [6, 2, 2],
      origin: [0, 18, 0],
      rotation: [0, 0, 90]
    })
    const plan = createTorsoSkinPlan({ bonePivotYs: [12, 16, 20], ringCount: 7 })
    const mesh = buildSubdividedSkinnedBoxData(rotZ90, plan, {
      textureWidth: 64,
      textureHeight: 64
    })
    const ys = Array.from(
      new Set(
        Array.from({ length: mesh.positions.length / 3 }, (_, v) =>
          Number((mesh.positions[v * 3 + 1] ?? 0).toFixed(4))
        )
      )
    ).sort((a, b) => a - b)
    expect(ys).toEqual([12, 14, 16, 18, 20, 22, 24])

    // 验证相同三维角点在不同面上位置与权重完全焊死
    const cornerMap = new Map<string, string>()
    for (let v = 0; v < mesh.positions.length / 3; v++) {
      const key = `${mesh.positions[v * 3]!.toFixed(4)},${mesh.positions[v * 3 + 1]!.toFixed(4)},${mesh.positions[v * 3 + 2]!.toFixed(4)}`
      const sig = `${mesh.skinIndices[v * 4]},${mesh.skinIndices[v * 4 + 1]},${mesh.skinIndices[v * 4 + 2]}|${mesh.skinWeights[v * 4]!.toFixed(6)},${mesh.skinWeights[v * 4 + 1]!.toFixed(6)},${mesh.skinWeights[v * 4 + 2]!.toFixed(6)}`
      const prev = cornerMap.get(key)
      if (prev !== undefined) expect(sig).toBe(prev)
      else cornerMap.set(key, sig)
    }
    expect(cornerMap.size).toBe(28)
  })

  it('旋转立方体沿 X/Z 局部轴细分时全部三角面绕序必须与外法线同向（防止正面剔除）', () => {
    const plan = createTorsoSkinPlan({ bonePivotYs: [12, 16, 20], ringCount: 7 })
    const cases: readonly { readonly label: string; readonly cube: CubeNode }[] = [
      {
        label: 'rotZ90',
        cube: makeCube({
          from: [-6, -2, -2],
          to: [6, 2, 2],
          origin: [0, 18, 0],
          rotation: [0, 0, 90]
        })
      },
      {
        label: 'rotX90',
        cube: makeCube({
          from: [-4, -2, -6],
          to: [4, 2, 6],
          origin: [0, 18, 0],
          rotation: [90, 0, 0]
        })
      },
      { label: 'axisAligned', cube: makeCube() }
    ]
    for (const { label, cube } of cases) {
      const mesh = buildSubdividedSkinnedBoxData(cube, plan, {
        textureWidth: 64,
        textureHeight: 64
      })
      const triCount = mesh.indices.length / 3
      let inverted = 0
      for (let t = 0; t < triCount; t++) {
        const i0 = mesh.indices[t * 3]!
        const i1 = mesh.indices[t * 3 + 1]!
        const i2 = mesh.indices[t * 3 + 2]!
        const p0 = readVec3(mesh.positions, i0)
        const p1 = readVec3(mesh.positions, i1)
        const p2 = readVec3(mesh.positions, i2)
        const geoNormal = vec3Cross(vec3Sub(p1, p0), vec3Sub(p2, p0))
        const vNorm = readVec3(mesh.normals, i0)
        const dot = geoNormal[0] * vNorm[0] + geoNormal[1] * vNorm[1] + geoNormal[2] * vNorm[2]
        if (dot <= 0) inverted++
      }
      expect(inverted, `${label} inverted triangles`).toBe(0)
    }
  })

  it('boxUv 与 Per-Face UV（含旋转与翻书）在 T-pose 下与 buildCubeGeometryData 严格 0 像素误差', () => {
    const plan = createTorsoSkinPlan({ bonePivotYs: [12, 16, 20], ringCount: 7 })
    const boxed = makeCube({ boxUv: true, mirrorUv: true, uvOffset: [16, 16] })
    const boxOpts = {
      profile: FORMAT_PROFILES.bedrock_entity,
      boxUvFloatSize: true,
      textureWidth: 64,
      textureHeight: 64,
      frameIndex: 1,
      frameCount: 2
    }
    const rigidBox = buildCubeGeometryData(boxed, boxOpts)
    const dqsBox = buildSubdividedSkinnedBoxData(boxed, plan, boxOpts)
    expect(dqsBox.groups.map((g) => g.faceDir)).toEqual(rigidBox.groups.map((g) => g.faceDir))
    // 比较 up/down 封盖 UV 逐顶点精确一致（0 px 误差）
    for (const capDir of ['up', 'down'] as const) {
      const fIdx = CUBE_FACE_DIRS.indexOf(capDir)
      const triIdx = dqsBox.triToFaceDir.indexOf(capDir)
      expect(triIdx).toBeGreaterThanOrEqual(0)
      const rigidUvs = Array.from(rigidBox.uvs.slice(fIdx * 8, fIdx * 8 + 8))
      const baseVert = dqsBox.indices[triIdx * 3]!
      const dqsUvs = Array.from(dqsBox.uvs.slice(baseVert * 2, baseVert * 2 + 8))
      for (let i = 0; i < 8; i++) expect(dqsUvs[i]).toBeCloseTo(rigidUvs[i]!, 6)
    }

    // Per-Face UV + 90°/180°/270° 旋转 + perTextureUvSize + flipbook
    const perFace = makeCube({
      boxUv: false,
      faces: {
        ...createEmptyCubeFaces('texA'),
        north: { uv: [4, 8, 12, 20], rotation: 90, textureId: 'texA' },
        south: { uv: [0, 0, 8, 12], rotation: 270, textureId: 'texB' },
        east: { uv: [8, 0, 12, 12], rotation: 180, textureId: 'texA' }
      }
    })
    const perOpts = {
      profile: FORMAT_PROFILES.optifine_jem,
      textureWidth: 64,
      textureHeight: 64,
      uvSizeByTextureId: { texA: [32, 32] as const, texB: [64, 64] as const },
      flipbookByTextureId: { texB: { frameIndex: 1, frameCount: 4 } }
    }
    const rigidPer = buildCubeGeometryData(perFace, perOpts)
    const dqsPer = buildSubdividedSkinnedBoxData(perFace, plan, perOpts)
    for (const sideDir of ['east', 'south', 'north'] as const) {
      const rf = CUBE_FACE_DIRS.indexOf(sideDir) * 8
      const rTL = [rigidPer.uvs[rf]!, rigidPer.uvs[rf + 1]!]
      const rTR = [rigidPer.uvs[rf + 2]!, rigidPer.uvs[rf + 3]!]
      const rBL = [rigidPer.uvs[rf + 4]!, rigidPer.uvs[rf + 5]!]
      const rBR = [rigidPer.uvs[rf + 6]!, rigidPer.uvs[rf + 7]!]
      const firstTri = dqsPer.triToFaceDir.indexOf(sideDir)
      const firstVert = dqsPer.indices[firstTri * 3]!
      // 首行对应 TL/TR，末行对应 BL/BR（共 7 环 = 14 顶点）
      const lastVert = firstVert + 12
      expect(dqsPer.uvs[firstVert * 2]).toBeCloseTo(rTL[0]!, 6)
      expect(dqsPer.uvs[firstVert * 2 + 1]).toBeCloseTo(rTL[1]!, 6)
      expect(dqsPer.uvs[(firstVert + 1) * 2]).toBeCloseTo(rTR[0]!, 6)
      expect(dqsPer.uvs[(firstVert + 1) * 2 + 1]).toBeCloseTo(rTR[1]!, 6)
      expect(dqsPer.uvs[lastVert * 2]).toBeCloseTo(rBL[0]!, 6)
      expect(dqsPer.uvs[lastVert * 2 + 1]).toBeCloseTo(rBL[1]!, 6)
      expect(dqsPer.uvs[(lastVert + 1) * 2]).toBeCloseTo(rBR[0]!, 6)
      expect(dqsPer.uvs[(lastVert + 1) * 2 + 1]).toBeCloseTo(rBR[1]!, 6)
    }
  })

  it('肢体 120° 屈肘严格保持 4.000 px 厚度，且 rightItem 锁定至 rightForearm 权重 1.0', () => {
    const armCube = makeCube({
      from: [4, 12, -2],
      to: [8, 24, 2],
      origin: [5, 22, 0],
      uvOffset: [40, 16]
    })
    const mesh = buildSubdividedLimbMesh(
      armCube,
      {
        upperBoneName: 'rightArm',
        lowerBoneName: 'rightForearm',
        upperPivotY: 22,
        hingePivotY: 18,
        blendHalfWindow: 2.0,
        lockLowerBelowY: 15,
        boneBindOrigins: [
          [5, 22, 0],
          [5, 18, 2]
        ]
      },
      { textureWidth: 64, textureHeight: 64 }
    )

    // 验证 rightItem 高度（y=14）与肘下端锁定 forearm 权重 1.0
    const itemRegionW = computeTwoBoneLimbWeights(14, {
      pivotY: 18,
      halfWindow: 2.0,
      lockLowerBelowY: 15
    })
    expect(itemRegionW).toEqual([0, 1])
    const itemPlan = createHandheldAttachmentPlan('rightForearm', { boneBindOrigin: [5, 18, 2] })
    expect(itemPlan.evaluateWeights([5, 14, -2])).toEqual({
      indices: [0, 0, 0, 0],
      weights: [1, 0, 0, 0]
    })

    // 绕肘后沿铰链 [5, 18, 2] 屈肘 120°
    const forearmWorld = makePivotWorldMat([5, 18, 2], [120, 0, 0])
    const armWorld = makePivotWorldMat([5, 22, 0], [0, 0, 0])
    const outPos = new Float32Array(mesh.positions.length)
    const outNorm = new Float32Array(mesh.normals.length)
    const evalRes = evaluateDqsSkinningCpu(
      mesh,
      { boneWorldMatrices: [armWorld, forearmWorld] },
      { positions: outPos, normals: outNorm }
    )
    expect(evalRes.positions).toBe(outPos)
    expect(evalRes.normals).toBe(outNorm)
    expect(countNonFinite(outPos)).toBe(0)

    // 校验所有 7 个截面环从前缘 (z=-2) 到后缘 (z=+2) 的厚度严格为 4.000 px
    const yKeys = Array.from(
      new Set(
        Array.from({ length: mesh.positions.length / 3 }, (_, v) =>
          Math.round((mesh.positions[v * 3 + 1] ?? 0) * 1000)
        )
      )
    )
    expect(yKeys.length).toBe(7)
    for (const yKey of yKeys) {
      let front: Vec3 | null = null
      let back: Vec3 | null = null
      for (let v = 0; v < mesh.positions.length / 3; v++) {
        const bp = readVec3(mesh.positions, v)
        if (Math.round(bp[1] * 1000) !== yKey || Math.abs(bp[0] - 4) > 1e-4) continue
        if (Math.abs(bp[2] + 2) < 1e-4) front = readVec3(outPos, v)
        if (Math.abs(bp[2] - 2) < 1e-4) back = readVec3(outPos, v)
      }
      expect(front).not.toBeNull()
      expect(back).not.toBeNull()
      expect(vec3Length(vec3Sub(back!, front!))).toBeCloseTo(4.0, 5)
    }

    // 校验非单位 meshParent 矩阵将输出对齐至父级局部空间
    const parentWorld = makePivotWorldMat([0, 12, 0], [0, 0, 0])
    const localRes = evaluateDqsSkinningCpu(mesh, {
      boneWorldMatrices: [armWorld, forearmWorld],
      meshParentWorldMatrix: parentWorld
    })
    // 顶部肩环 y=24 相对 parent(y=12) 应输出 y=12
    const topRingIdx = Array.from({ length: mesh.positions.length / 3 }).findIndex(
      (_, v) => Math.abs((mesh.positions[v * 3 + 1] ?? 0) - 24) < 1e-4
    )
    expect(localRes.positions[topRingIdx * 3 + 1]).toBeCloseTo(12, 5)
  })

  it('三骨 Smoothstep 权重在骨盆/腰椎/胸椎枢轴处精确对齐峰值', () => {
    expect(computeThreeBoneTorsoWeights(10, [12, 16, 20])).toEqual([1, 0, 0])
    expect(computeThreeBoneTorsoWeights(12, [12, 16, 20])).toEqual([1, 0, 0])
    expect(computeThreeBoneTorsoWeights(16, [12, 16, 20])).toEqual([0, 1, 0])
    expect(computeThreeBoneTorsoWeights(20, [12, 16, 20])).toEqual([0, 0, 1])
    expect(computeThreeBoneTorsoWeights(24, [12, 16, 20])).toEqual([0, 0, 1])
    const mid = computeThreeBoneTorsoWeights(14, [12, 16, 20])
    expect(mid[0]).toBeCloseTo(0.5, 6)
    expect(mid[1]).toBeCloseTo(0.5, 6)
    expect(mid[2]).toBe(0)

    // 校验四肢与袖套方案生成无误
    const sleevePlan = createLimbSkinPlan({
      upperBoneName: 'leftArm',
      lowerBoneName: 'leftForearm',
      upperPivotY: 22,
      hingePivotY: 18,
      isOuterLayer: true,
      coreRangeY: [12, 24]
    })
    expect(sleevePlan.spec.isOuterLayer).toBe(true)
    expect(sleevePlan.spec.coreRangeY).toEqual([12, 24])
    expect(resolveHumanoidDqsLimbSpecs('steve')[0]?.upperPivot[1]).toBe(22)
    expect(resolveHumanoidDqsLimbSpecs('alex')[0]?.upperPivot[1]).toBe(21.5)
    expect(
      mat4Multiply(
        makePivotWorldMat([0, 0, 0], [0, 0, 0]),
        makePivotWorldMat([1, 2, 3], [0, 0, 0])
      )[12]
    ).toBeCloseTo(1, 6)
  })

  it('连续多次调用 evaluateDqsSkinningCpu 复用模块级 scratch 时无串台残留', () => {
    const cubeA = makeCube()
    const meshLarge = buildSubdividedTorsoMesh(
      cubeA,
      { bonePivotYs: [12, 16, 20], ringCount: 7 },
      { textureWidth: 64, textureHeight: 64 }
    )
    const meshSmall = buildSubdividedLimbMesh(
      makeCube({ from: [4, 12, -2], to: [8, 24, 2], origin: [5, 22, 0] }),
      {
        upperBoneName: 'rightArm',
        lowerBoneName: 'rightForearm',
        upperPivotY: 22,
        hingePivotY: 18,
        blendHalfWindow: 2.0,
        lockLowerBelowY: 15,
        boneBindOrigins: [
          [5, 22, 0],
          [5, 18, 2]
        ]
      },
      { textureWidth: 64, textureHeight: 64 }
    )
    const r1 = evaluateDqsSkinningCpu(meshLarge, {
      boneWorldMatrices: [
        makePivotWorldMat([0, 12, 0], [0, 45, 0]),
        makePivotWorldMat([0, 16, 0], [0, 90, 0]),
        makePivotWorldMat([0, 20, 0], [0, 120, 0])
      ]
    })
    const r2 = evaluateDqsSkinningCpu(meshSmall, {
      boneWorldMatrices: [
        makePivotWorldMat([5, 22, 0], [0, 0, 0]),
        makePivotWorldMat([5, 18, 2], [0, 0, 0])
      ]
    })
    expect(countNonFinite(r1.positions)).toBe(0)
    expect(countNonFinite(r2.positions)).toBe(0)
    // 单位姿态应与原始绑定顶点位置一致
    for (let i = 0; i < meshSmall.positions.length; i++) {
      expect(r2.positions[i]).toBeCloseTo(meshSmall.positions[i]!, 5)
    }
  })
})
