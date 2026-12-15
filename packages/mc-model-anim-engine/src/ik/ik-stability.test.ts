/** 连续拖拽稳定性、部位隔离边界、局部极向量与脊柱弹性恢复黑盒验收测试。 */
import { describe, expect, it } from 'vitest'
import {
  buildProceduralPlayerRigDocument,
  createEmptyCubeFaces,
  createEmptySceneDocument,
  createFbikRigContext,
  createFbikWorkspace,
  decomposeSwingTwist,
  eulerFromQuat,
  expandSingleSegmentBendRig,
  inferRigPhysicsMeta,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  solveFullBodyIk,
  solveSceneForwardKinematics,
  solveTwoBoneIk,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type BoneGroupNode,
  type CubeNode,
  type FbikEffector,
  type SceneDocument,
  type SceneNode,
  type Vec3,
  type Vec4
} from '../index'

interface BoneSpec {
  readonly name: string
  readonly parent?: string | null
  readonly origin: Vec3
}

function makeRigDoc(specs: readonly BoneSpec[], name: string): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name })
  const nodes: Record<string, SceneNode> = {}
  const childrenMap = new Map<string, string[]>()
  for (const s of specs) childrenMap.set(s.name, [])
  for (const s of specs) {
    if (s.parent) childrenMap.get(s.parent)?.push(`bone:${s.name}`)
    const cubeId = `cube:${s.name}`
    childrenMap.get(s.name)?.push(cubeId)
    const cube: CubeNode = {
      kind: 'cube',
      id: cubeId,
      name: `${s.name}_cube`,
      parentId: `bone:${s.name}`,
      from: [s.origin[0] - 1, s.origin[1] - 2, s.origin[2] - 1],
      to: [s.origin[0] + 1, s.origin[1] + 2, s.origin[2] + 1],
      origin: s.origin,
      rotation: [0, 0, 0],
      inflate: 0,
      stretch: [1, 1, 1],
      boxUv: true,
      uvOffset: [0, 0],
      mirrorUv: false,
      faces: createEmptyCubeFaces(null, true),
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true
    }
    nodes[cubeId] = cube
  }
  const rootNodes: string[] = []
  for (const s of specs) {
    const id = `bone:${s.name}`
    const parentId = s.parent ? `bone:${s.parent}` : null
    if (!parentId) rootNodes.push(id)
    const group: BoneGroupNode = {
      kind: 'group',
      id,
      name: s.name,
      parentId,
      origin: s.origin,
      rotation: [0, 0, 0],
      mirrorUv: false,
      reset: false,
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true,
      children: childrenMap.get(s.name) ?? []
    }
    nodes[id] = group
  }
  return { ...base, rootNodes, nodes }
}

function buildStandingHumanoid14Doc(): SceneDocument {
  return makeRigDoc(
    [
      { name: 'pelvis', origin: [0, 12, 0] },
      { name: 'spine', parent: 'pelvis', origin: [0, 16, 0] },
      { name: 'chest', parent: 'spine', origin: [0, 20, 0] },
      { name: 'head', parent: 'chest', origin: [0, 25, 0] },
      { name: 'leftArm', parent: 'chest', origin: [-5, 22, 0] },
      { name: 'leftForearm', parent: 'leftArm', origin: [-5, 17, 0] },
      { name: 'leftHand', parent: 'leftForearm', origin: [-5, 12, 0] },
      { name: 'rightArm', parent: 'chest', origin: [5, 22, 0] },
      { name: 'rightForearm', parent: 'rightArm', origin: [5, 17, 0] },
      { name: 'rightHand', parent: 'rightForearm', origin: [5, 12, 0] },
      { name: 'leftThigh', parent: 'pelvis', origin: [-2, 12, 0] },
      { name: 'leftShin', parent: 'leftThigh', origin: [-2, 6, 0] },
      { name: 'leftFoot', parent: 'leftShin', origin: [-2, 0, 0] },
      { name: 'rightThigh', parent: 'pelvis', origin: [2, 12, 0] },
      { name: 'rightShin', parent: 'rightThigh', origin: [2, 6, 0] },
      { name: 'rightFoot', parent: 'rightShin', origin: [2, 0, 0] }
    ],
    'standing_14'
  )
}

function buildBenchRig24Doc(): SceneDocument {
  return makeRigDoc(
    [
      { name: 'pelvis', origin: [0, 12, 0] },
      { name: 'spine', parent: 'pelvis', origin: [0, 16, 0] },
      { name: 'chest', parent: 'spine', origin: [0, 20, 0] },
      { name: 'neck', parent: 'chest', origin: [0, 23, 0] },
      { name: 'head', parent: 'neck', origin: [0, 25, 0] },
      { name: 'cape_top', parent: 'chest', origin: [0, 22, 2] },
      { name: 'cape_mid', parent: 'cape_top', origin: [0, 16, 3] },
      { name: 'cape_tip', parent: 'cape_mid', origin: [0, 10, 4] },
      { name: 'leftShoulder', parent: 'chest', origin: [-3, 22, 0] },
      { name: 'leftArm', parent: 'leftShoulder', origin: [-5, 22, 0] },
      { name: 'leftForearm', parent: 'leftArm', origin: [-5, 17, 0] },
      { name: 'leftHand', parent: 'leftForearm', origin: [-5, 12, 0] },
      { name: 'leftThumb', parent: 'leftHand', origin: [-5, 10, -1] },
      { name: 'rightShoulder', parent: 'chest', origin: [3, 22, 0] },
      { name: 'rightArm', parent: 'rightShoulder', origin: [5, 22, 0] },
      { name: 'rightForearm', parent: 'rightArm', origin: [5, 17, 0] },
      { name: 'rightHand', parent: 'rightForearm', origin: [5, 12, 0] },
      { name: 'rightThumb', parent: 'rightHand', origin: [5, 10, -1] },
      { name: 'leftThigh', parent: 'pelvis', origin: [-2, 12, 0] },
      { name: 'leftShin', parent: 'leftThigh', origin: [-2, 6, 0] },
      { name: 'leftFoot', parent: 'leftShin', origin: [-2, 1, 0] },
      { name: 'rightThigh', parent: 'pelvis', origin: [2, 12, 0] },
      { name: 'rightShin', parent: 'rightThigh', origin: [2, 6, 0] },
      { name: 'rightFoot', parent: 'rightShin', origin: [2, 1, 0] }
    ],
    'bench_24_stability'
  )
}

function quatAt(buf: Float64Array, boneIdx: number): Vec4 {
  return [buf[boneIdx * 4]!, buf[boneIdx * 4 + 1]!, buf[boneIdx * 4 + 2]!, buf[boneIdx * 4 + 3]!]
}

function quatAngleDeg(q: Vec4): number {
  const n = quatNormalize(q)
  return (2 * Math.acos(Math.min(1, Math.abs(n[3]))) * 180) / Math.PI
}

function quatDeltaDeg(a: Vec4, b: Vec4): number {
  return quatAngleDeg(quatMultiply(quatNormalize(a), [-b[0], -b[1], -b[2], b[3]]))
}

function quatCloseUpToSign(a: Vec4, b: Vec4, tol = 1e-6): boolean {
  return quatDeltaDeg(a, b) <= tol
}

function findBoneWorldPos(
  fk: ReadonlyMap<string, { readonly boneName: string; readonly worldPos: Vec3 }>,
  name: string
): Vec3 {
  for (const entry of fk.values()) {
    if (entry.boneName.toLowerCase() === name.toLowerCase()) return entry.worldPos
  }
  throw new Error(`Missing bone: ${name}`)
}

describe('IK 连续拖拽稳定性与交互隔离黑盒验收', () => {
  it('1. 大范围手臂连续扫掠（过顶、跨胸、背后与 180° 转体）无反复抖动且无 180° 翻转', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 2)
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const rightArmIdx = ctx.hierarchy.indexByNameLower.get('rightarm')!
    const rightForearmIdx = ctx.hierarchy.indexByNameLower.get('rightforearm')!

    // 1a. 过顶 -> 跨胸 -> 背后大范围连续弧线（共 80 步），验证每步平滑连续、无 180° 翻转与反复抖动
    const warmPos = new Float64Array(ctx.restLocalPos)
    const warmQuats = new Float64Array(ctx.restLocalQuats)
    let prevArmQ: Vec4 | null = null
    let prevForearmQ: Vec4 | null = null
    for (let s = 0; s < 80; s++) {
      const t = s / 79
      const theta = -Math.PI * 0.45 + t * Math.PI * 1.45
      const targetPos: Vec3 = [
        -5 + Math.sin(theta) * 9,
        22 + Math.cos(theta) * 9,
        -6 + (t - 0.5) * 14
      ]
      const res = solveFullBodyIk(
        ctx,
        [
          {
            boneName: 'rightItem',
            targetPos,
            solverMode: 'two_bone',
            chainLength: 2,
            poleVector: [0, 0, 1],
            torsoFollow: true,
            torsoStiffness: 0.3,
            weight: 1
          }
        ],
        {
          workspace: ws,
          maxIterations: 24,
          initialLocalPos: s > 0 ? warmPos : undefined,
          initialLocalQuats: s > 0 ? warmQuats : undefined
        }
      )
      warmPos.set(res.localPos)
      warmQuats.set(res.localQuats)
      const curArmQ = quatAt(res.localQuats, rightArmIdx)
      const curForearmQ = quatAt(res.localQuats, rightForearmIdx)
      for (const v of curArmQ) expect(Number.isFinite(v)).toBe(true)
      for (const v of curForearmQ) expect(Number.isFinite(v)).toBe(true)
      // Swing-Twist 分解沿骨骼实际扭转轴严格满足限位盒投影区间（无 ±90° 万向节死锁翻转）
      const armSpec = ctx.limitSpecs[rightArmIdx]
      if (armSpec) {
        const twistAxis: Vec3 = [armSpec.axisX, armSpec.axisY, armSpec.axisZ]
        const { twist } = decomposeSwingTwist(curArmQ, twistAxis)
        const tDot = twist[0] * twistAxis[0] + twist[1] * twistAxis[1] + twist[2] * twistAxis[2]
        const tDeg = (2 * Math.atan2(tDot, twist[3]) * 180) / Math.PI
        const tMax =
          twistAxis[0] * (twistAxis[0] >= 0 ? armSpec.maxX : armSpec.minX) +
          twistAxis[1] * (twistAxis[1] >= 0 ? armSpec.maxY : armSpec.minY) +
          twistAxis[2] * (twistAxis[2] >= 0 ? armSpec.maxZ : armSpec.minZ)
        expect(Math.abs(tDeg)).toBeLessThanOrEqual(tMax + 0.5)
      }
      if (prevArmQ && prevForearmQ) {
        expect(quatDeltaDeg(curArmQ, prevArmQ)).toBeLessThan(35)
        expect(quatDeltaDeg(curForearmQ, prevForearmQ)).toBeLessThan(35)
      }
      prevArmQ = curArmQ
      prevForearmQ = curForearmQ
    }

    // 1b. 静止停留在固定目标点重复求解 10 帧，零反复抖动（delta < 0.05°）
    const holdTarget: Vec3 = [-2, 26, -7]
    const holdSamples: Vec4[] = []
    for (let h = 0; h < 10; h++) {
      const res = solveFullBodyIk(
        ctx,
        [
          {
            boneName: 'rightItem',
            targetPos: holdTarget,
            solverMode: 'two_bone',
            chainLength: 2,
            poleVector: [0, 0, 1],
            weight: 1
          }
        ],
        {
          workspace: ws,
          maxIterations: 24,
          initialLocalPos: warmPos,
          initialLocalQuats: warmQuats
        }
      )
      warmPos.set(res.localPos)
      warmQuats.set(res.localQuats)
      holdSamples.push(quatAt(res.localQuats, rightArmIdx))
    }
    for (let h = 3; h < holdSamples.length; h++) {
      expect(quatDeltaDeg(holdSamples[h]!, holdSamples[h - 1]!)).toBeLessThan(0.05)
    }

    // 1c. 躯干 0° 时右臂（+X=5）屈肘朝向世界 +Z；躯干旋转 180° 后右臂移至 -X=-5，局部极向量 [0, 0, 1] 自动随 chest 转至世界 -Z
    const elbowIdx = rightForearmIdx
    const res0 = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: [5, 18, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, 1],
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 16 }
    )
    expect(res0.worldPos[elbowIdx * 3 + 2]).toBeGreaterThan(0.5)

    const rot180Quats = new Float64Array(ctx.restLocalQuats)
    rot180Quats.set(quatFromEuler([0, 180, 0], ctx.eulerOrder), chestIdx * 4)
    const res180 = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: [-5, 18, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, 1],
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 16, initialLocalQuats: rot180Quats }
    )
    expect(res180.worldPos[elbowIdx * 3 + 2]).toBeLessThan(-0.5)

    // 1d. 双骨解析求解器穿越共线极点区保持法平面连续
    const rootPos: Vec3 = [5, 22, 0]
    let midPos: Vec3 = [5, 17, 0.5]
    let endPos: Vec3 = [5, 12, 0]
    let qUp: Vec4 = [0, 0, 0, 1]
    let qLow: Vec4 = [0, 0, 0, 1]
    let prevBendDir: Vec3 | undefined
    let prevMid: Vec3 | undefined
    for (let s = 0; s <= 32; s++) {
      const a = -0.8 + (s / 32) * 2.2
      const targetPos: Vec3 = [5 - Math.sin(a) * 4, 22 - Math.cos(a) * 6, -4 + (s / 32) * 8]
      const r = solveTwoBoneIk({
        rootPos,
        midPos,
        endPos,
        targetPos,
        poleVector: [0, 0, 1],
        prevBendDir,
        upperCurrentWorldQuat: qUp,
        lowerCurrentWorldQuat: qLow,
        upperLimit: { min: [-175, -90, -160], max: [175, 90, 160] },
        lowerLimit: { min: [0, -10, -10], max: [120, 10, 10] }
      })
      if (prevMid) expect(vec3Length(vec3Sub(r.solvedMidPos, prevMid))).toBeLessThan(2.5)
      prevMid = r.solvedMidPos
      midPos = r.solvedMidPos
      endPos = r.solvedEndPos
      qUp = r.upperWorldQuat
      qLow = r.lowerWorldQuat
      const uVec = vec3Normalize(vec3Sub(targetPos, rootPos))
      const midOff = vec3Sub(r.solvedMidPos, rootPos)
      const perp = vec3Sub(midOff, vec3Scale(uVec, vec3Dot(midOff, uVec)))
      if (vec3Length(perp) > 1e-4) prevBendDir = vec3Normalize(perp)
    }
  })

  it('2. 切换操作骨骼/手柄（head_aim -> chest_aim -> right_arm -> left_leg -> pelvis）零串扰与零全身突跳', () => {
    const doc = buildStandingHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)

    const idx = {
      pelvis: ctx.hierarchy.indexByNameLower.get('pelvis')!,
      spine: ctx.hierarchy.indexByNameLower.get('spine')!,
      chest: ctx.hierarchy.indexByNameLower.get('chest')!,
      head: ctx.hierarchy.indexByNameLower.get('head')!,
      rightArm: ctx.hierarchy.indexByNameLower.get('rightarm')!,
      rightForearm: ctx.hierarchy.indexByNameLower.get('rightforearm')!,
      leftArm: ctx.hierarchy.indexByNameLower.get('leftarm')!,
      leftForearm: ctx.hierarchy.indexByNameLower.get('leftforearm')!,
      leftThigh: ctx.hierarchy.indexByNameLower.get('leftthigh')!,
      leftShin: ctx.hierarchy.indexByNameLower.get('leftshin')!,
      rightThigh: ctx.hierarchy.indexByNameLower.get('rightthigh')!,
      rightShin: ctx.hierarchy.indexByNameLower.get('rightshin')!
    }

    // 阶段 A：head_aim 仅转动 head，脊柱、骨盆与四肢完全不动
    const resHead = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 24,
      lookAt: { targetPos: [14, 27, -10], forwardAxis: [0, 0, -1], weight: 1 }
    })
    expect(quatAngleDeg(quatAt(resHead.localQuats, idx.head))).toBeGreaterThan(25)
    for (const k of [
      idx.pelvis,
      idx.spine,
      idx.chest,
      idx.rightArm,
      idx.leftArm,
      idx.leftThigh,
      idx.rightThigh
    ]) {
      expect(quatCloseUpToSign(quatAt(resHead.localQuats, k), [0, 0, 0, 1], 1e-5)).toBe(true)
    }

    // 阶段 B：切换 chest_aim，仅改动 spine/chest，不带动骨盆、腿部或头部姿态
    const warmPos = new Float64Array(resHead.localPos)
    const warmQuats = new Float64Array(resHead.localQuats)
    const resChest = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 24,
      initialLocalPos: warmPos,
      initialLocalQuats: warmQuats,
      torsoAim: { targetPos: [10, 20, -12], weight: 1 }
    })
    expect(quatAngleDeg(quatAt(resChest.localQuats, idx.chest))).toBeGreaterThan(5)
    expect(
      quatCloseUpToSign(quatAt(resChest.localQuats, idx.head), quatAt(warmQuats, idx.head), 1e-4)
    ).toBe(true)
    expect(quatCloseUpToSign(quatAt(resChest.localQuats, idx.pelvis), [0, 0, 0, 1], 1e-5)).toBe(
      true
    )
    expect(quatCloseUpToSign(quatAt(resChest.localQuats, idx.leftThigh), [0, 0, 0, 1], 1e-5)).toBe(
      true
    )
    expect(quatCloseUpToSign(quatAt(resChest.localQuats, idx.rightThigh), [0, 0, 0, 1], 1e-5)).toBe(
      true
    )

    // 阶段 C：切换单臂 right_arm（默认不带躯干），仅改右臂，左臂/双腿/头部/脊柱保持原状
    warmPos.set(resChest.localPos)
    warmQuats.set(resChest.localQuats)
    const resRightArm = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightHand',
          targetPos: [8, 18, -6],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, 1],
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 24,
        initialLocalPos: warmPos,
        initialLocalQuats: warmQuats
      }
    )
    expect(quatAngleDeg(quatAt(resRightArm.localQuats, idx.rightArm))).toBeGreaterThan(10)
    expect(
      quatCloseUpToSign(
        quatAt(resRightArm.localQuats, idx.chest),
        quatAt(warmQuats, idx.chest),
        1e-4
      )
    ).toBe(true)
    expect(
      quatCloseUpToSign(quatAt(resRightArm.localQuats, idx.head), quatAt(warmQuats, idx.head), 1e-4)
    ).toBe(true)
    expect(quatCloseUpToSign(quatAt(resRightArm.localQuats, idx.leftArm), [0, 0, 0, 1], 1e-5)).toBe(
      true
    )
    expect(
      quatCloseUpToSign(quatAt(resRightArm.localQuats, idx.leftThigh), [0, 0, 0, 1], 1e-5)
    ).toBe(true)

    // 阶段 D：切换左腿 left_leg，右臂已摆好姿态不被篡改
    warmPos.set(resRightArm.localPos)
    warmQuats.set(resRightArm.localQuats)
    const resLeftLeg = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'leftFoot',
          targetPos: [-2, 4, -5],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 24,
        initialLocalPos: warmPos,
        initialLocalQuats: warmQuats
      }
    )
    expect(quatAngleDeg(quatAt(resLeftLeg.localQuats, idx.leftThigh))).toBeGreaterThan(10)
    expect(
      quatCloseUpToSign(
        quatAt(resLeftLeg.localQuats, idx.rightArm),
        quatAt(warmQuats, idx.rightArm),
        1e-4
      )
    ).toBe(true)
    expect(
      quatCloseUpToSign(
        quatAt(resLeftLeg.localQuats, idx.rightForearm),
        quatAt(warmQuats, idx.rightForearm),
        1e-4
      )
    ).toBe(true)
    expect(
      quatCloseUpToSign(quatAt(resLeftLeg.localQuats, idx.rightThigh), [0, 0, 0, 1], 1e-5)
    ).toBe(true)

    // 阶段 E：切换 pelvis 仅微幅平移，头部/右臂已摆姿态无突跳（< 1e-3）
    warmPos.set(resLeftLeg.localPos)
    warmQuats.set(resLeftLeg.localQuats)
    const resPelvis = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'pelvis',
          targetPos: [0, 10.5, 0],
          pinTranslation: true,
          chainLength: 0,
          weight: 1
        },
        {
          boneName: 'rightFoot',
          targetPos: [2, 0, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          floorY: 0,
          pinRotation: true,
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 24,
        groundY: 0,
        initialLocalPos: warmPos,
        initialLocalQuats: warmQuats
      }
    )
    expect(resPelvis.worldPos[idx.pelvis * 3 + 1]).toBeCloseTo(10.5, 1)
    expect(
      quatCloseUpToSign(
        quatAt(resPelvis.localQuats, idx.rightArm),
        quatAt(warmQuats, idx.rightArm),
        1e-3
      )
    ).toBe(true)
    expect(
      quatCloseUpToSign(quatAt(resPelvis.localQuats, idx.head), quatAt(warmQuats, idx.head), 1e-3)
    ).toBe(true)
  })

  it('3. 直腿站姿激活骨盆（零位移点击）产生 0 屈膝与 0 姿态跳变，下压时平滑屈膝', () => {
    const doc = buildStandingHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 3)

    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    const leftThighIdx = ctx.hierarchy.indexByNameLower.get('leftthigh')!
    const leftShinIdx = ctx.hierarchy.indexByNameLower.get('leftshin')!
    const rightThighIdx = ctx.hierarchy.indexByNameLower.get('rightthigh')!
    const rightShinIdx = ctx.hierarchy.indexByNameLower.get('rightshin')!

    const effectorsAt = (pelvisY: number): FbikEffector[] => [
      {
        boneName: 'pelvis',
        targetPos: [0, pelvisY, 0],
        pinTranslation: true,
        chainLength: 0,
        weight: 1
      },
      {
        boneName: 'leftFoot',
        targetPos: [-2, 0, 0],
        solverMode: 'two_bone',
        chainLength: 2,
        poleVector: [0, 0, -1],
        floorY: 0,
        pinRotation: true,
        weight: 1
      },
      {
        boneName: 'rightFoot',
        targetPos: [2, 0, 0],
        solverMode: 'two_bone',
        chainLength: 2,
        poleVector: [0, 0, -1],
        floorY: 0,
        pinRotation: true,
        weight: 1
      }
    ]

    const clickRes = solveFullBodyIk(ctx, effectorsAt(12), {
      workspace: ws,
      maxIterations: 16,
      groundY: 0
    })
    expect(clickRes.worldPos[pelvisIdx * 3 + 1]).toBeCloseTo(12, 5)
    expect(quatAngleDeg(quatAt(clickRes.localQuats, leftThighIdx))).toBeLessThan(1e-4)
    expect(quatAngleDeg(quatAt(clickRes.localQuats, leftShinIdx))).toBeLessThan(1e-4)
    expect(quatAngleDeg(quatAt(clickRes.localQuats, rightThighIdx))).toBeLessThan(1e-4)
    expect(quatAngleDeg(quatAt(clickRes.localQuats, rightShinIdx))).toBeLessThan(1e-4)

    // 下蹲 2px 后双膝沿前向极向量自然弯曲且无翻转
    const squatRes = solveFullBodyIk(ctx, effectorsAt(10), {
      workspace: ws,
      maxIterations: 24,
      groundY: 0,
      initialLocalPos: clickRes.localPos,
      initialLocalQuats: clickRes.localQuats
    })
    expect(squatRes.worldPos[pelvisIdx * 3 + 1]).toBeCloseTo(10, 1)
    expect(quatAngleDeg(quatAt(squatRes.localQuats, leftShinIdx))).toBeGreaterThan(25)
    expect(quatAngleDeg(quatAt(squatRes.localQuats, rightShinIdx))).toBeGreaterThan(25)
    expect(squatRes.worldPos[leftShinIdx * 3 + 2]).toBeLessThan(-0.5)
  })

  it('4. 远拉手臂触发 Yaw 优先躯干随动，回缩手臂后脊柱自动弹性回正', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 2)
    const waistIdx = ctx.hierarchy.indexByNameLower.get('waist')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!

    const fkRest = solveSceneForwardKinematics(expanded.doc)
    const shoulder = findBoneWorldPos(fkRest, 'rightArm')
    const itemRest = findBoneWorldPos(fkRest, 'rightItem')
    const armReach = vec3Length(vec3Sub(itemRest, shoulder))

    // 86% 伸展（<= 88% 默认死区）：脊柱完全挺直不随动
    const insideDeadzone = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: [shoulder[0] - armReach * 0.86, shoulder[1], shoulder[2]],
          torsoFollow: true,
          torsoStiffness: 0.2,
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 16 }
    )
    expect(quatAngleDeg(quatAt(insideDeadzone.localQuats, chestIdx))).toBeLessThan(1e-4)
    expect(quatAngleDeg(quatAt(insideDeadzone.localQuats, waistIdx))).toBeLessThan(1e-4)

    // 远拉至 145% 可达半径且带侧向偏转：Yaw 主导旋转，无过度前倾驼背
    const pullRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: [shoulder[0] - armReach * 1.45, shoulder[1], shoulder[2] - 5],
          torsoFollow: true,
          torsoStiffness: 0.2,
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 24 }
    )
    const chestEuler = eulerFromQuat(quatAt(pullRes.localQuats, chestIdx), ctx.eulerOrder)
    const waistEuler = eulerFromQuat(quatAt(pullRes.localQuats, waistIdx), ctx.eulerOrder)
    expect(Math.abs(chestEuler[1])).toBeGreaterThan(8)
    expect(Math.abs(chestEuler[1])).toBeGreaterThan(Math.abs(chestEuler[0]))
    expect(Math.abs(waistEuler[0] + chestEuler[0])).toBeLessThan(10)

    // Warm-start 下将手单帧瞬时缩回死区内（含 65% 屈肘目标，即使 2-bone 臂首步即命中也能单帧收敛回正 < 0.5°）
    const snapRetractRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: [shoulder[0], shoulder[1] - armReach * 0.65, shoulder[2]],
          torsoFollow: true,
          torsoStiffness: 0.2,
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 20,
        initialLocalPos: pullRes.localPos,
        initialLocalQuats: pullRes.localQuats
      }
    )
    expect(quatAngleDeg(quatAt(snapRetractRes.localQuats, chestIdx))).toBeLessThan(0.5)
    expect(quatAngleDeg(quatAt(snapRetractRes.localQuats, waistIdx))).toBeLessThan(0.5)

    // Warm-start 下将手缩回休息位（死区内）：脊柱自动弹性恢复至休止姿态（< 0.5°）
    const retractRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: itemRest,
          torsoFollow: true,
          torsoStiffness: 0.2,
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 20,
        initialLocalPos: pullRes.localPos,
        initialLocalQuats: pullRes.localQuats
      }
    )
    expect(quatAngleDeg(quatAt(retractRes.localQuats, chestIdx))).toBeLessThan(0.5)
    expect(quatAngleDeg(quatAt(retractRes.localQuats, waistIdx))).toBeLessThan(0.5)
  })

  it('5. 大角度自由转头不拉动躯干或骨盆，且显式 chestFollowWeight 不跨迭代复利叠加', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 1)
    const waistIdx = ctx.hierarchy.indexByNameLower.get('waist')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!

    expect(ctx.limitSpecs[ctx.headBoneIndex]?.axisX).toBe(0)
    expect(ctx.limitSpecs[ctx.headBoneIndex]?.axisY).toBe(1)
    expect(ctx.limitSpecs[ctx.headBoneIndex]?.axisZ).toBe(0)

    const lookFree = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 32,
      lookAt: { targetPos: [18, 30, -8], forwardAxis: [0, 0, -1], weight: 1 }
    })
    expect(quatAngleDeg(quatAt(lookFree.localQuats, ctx.headBoneIndex))).toBeGreaterThan(35)
    expect(quatCloseUpToSign(quatAt(lookFree.localQuats, chestIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(lookFree.localQuats, waistIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(lookFree.localQuats, pelvisIdx), [0, 0, 0, 1], 1e-6)).toBe(true)

    const res8 = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 8,
      lookAt: {
        targetPos: [16, 28, -10],
        forwardAxis: [0, 0, -1],
        weight: 1,
        chestFollowWeight: 0.22
      }
    })
    const res32 = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 32,
      lookAt: {
        targetPos: [16, 28, -10],
        forwardAxis: [0, 0, -1],
        weight: 1,
        chestFollowWeight: 0.22
      }
    })
    const chest8 = quatAngleDeg(quatAt(res8.localQuats, chestIdx))
    const chest32 = quatAngleDeg(quatAt(res32.localQuats, chestIdx))
    expect(chest8).toBeGreaterThan(3)
    expect(Math.abs(chest32 - chest8)).toBeLessThan(0.1)
  })

  it('6. 24 骨全解算稳态零堆分配且中位耗时 < 0.5ms', () => {
    const doc24 = buildBenchRig24Doc()
    const meta24 = inferRigPhysicsMeta(doc24)
    const ctx = createFbikRigContext(doc24, meta24)
    expect(ctx.hierarchy.boneCount).toBe(24)

    const effs: FbikEffector[] = [
      {
        boneName: 'pelvis',
        targetPos: [0, 11.2, 0],
        pinTranslation: true,
        chainLength: 0,
        weight: 1
      },
      {
        boneName: 'leftFoot',
        targetPos: [-2, 0, 0],
        solverMode: 'two_bone',
        chainLength: 2,
        poleVector: [0, 0, -1],
        floorY: 0,
        pinRotation: true,
        weight: 1
      },
      {
        boneName: 'rightFoot',
        targetPos: [2, 0, 0],
        solverMode: 'two_bone',
        chainLength: 2,
        poleVector: [0, 0, -1],
        floorY: 0,
        pinRotation: true,
        weight: 1
      },
      {
        boneName: 'rightHand',
        targetPos: [-4, 18, -12],
        torsoFollow: true,
        torsoStiffness: 0.4,
        weight: 1
      }
    ]
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, effs.length)
    const opts = {
      workspace: ws,
      maxIterations: 16,
      groundY: 0,
      lookAt: { targetPos: [3, 25, -14] as Vec3, forwardAxis: [0, 0, -1] as Vec3, weight: 0.85 }
    }
    for (let w = 0; w < 500; w++) solveFullBodyIk(ctx, effs, opts)

    const perfNow = (): number =>
      (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now()
    const times: number[] = []
    for (let i = 0; i < 120; i++) {
      const t0 = perfNow()
      solveFullBodyIk(ctx, effs, opts)
      times.push(perfNow() - t0)
    }
    const ciBudgetFactor = (
      globalThis as { process?: { env?: Record<string, string | undefined> } }
    ).process?.env?.['CI']
      ? 6
      : 1
    times.sort((a, b) => a - b)
    expect(times[Math.floor(times.length / 2)]!).toBeLessThan(0.5 * ciBudgetFactor)

    const g = globalThis as {
      gc?: () => void
      process?: { memoryUsage?: () => { heapUsed: number } }
    }
    for (let w = 0; w < 1000; w++) solveFullBodyIk(ctx, effs, opts)
    g.gc?.()
    const h0 = g.process?.memoryUsage?.().heapUsed ?? 0
    for (let i = 0; i < 2000; i++) solveFullBodyIk(ctx, effs, opts)
    const h1 = g.process?.memoryUsage?.().heapUsed ?? 0
    if (g.process?.memoryUsage) expect(h1 - h0).toBeLessThan(128 * 1024)
  })

  it('7. compensateSoleGround 不跨迭代单调棘轮抬脚，且 boneRoles 大小写不敏感匹配', () => {
    const doc = buildStandingHumanoid14Doc()
    const baseMeta = inferRigPhysicsMeta(doc)
    // 构造大小写混合的 boneRoles
    const mixedRoles: Record<string, (typeof baseMeta.boneRoles)[string]> = {}
    for (const [k, v] of Object.entries(baseMeta.boneRoles)) {
      mixedRoles[k.toUpperCase()] = v
    }
    const ctx = createFbikRigContext(doc, { ...baseMeta, boneRoles: mixedRoles })
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 3)

    // 先将骨盆大幅下蹲再回正至直立，验证脚底高度不产生棘轮累积偏移
    const squatRes = solveFullBodyIk(
      ctx,
      [
        { boneName: 'pelvis', targetPos: [0, 8, 0], pinTranslation: true, chainLength: 0 },
        {
          boneName: 'leftFoot',
          targetPos: [-2, 0, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          floorY: 0,
          pinRotation: true
        }
      ],
      { workspace: ws, maxIterations: 24, groundY: 0 }
    )
    const standRes = solveFullBodyIk(
      ctx,
      [
        { boneName: 'pelvis', targetPos: [0, 12, 0], pinTranslation: true, chainLength: 0 },
        {
          boneName: 'leftFoot',
          targetPos: [-2, 0, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          floorY: 0,
          pinRotation: true
        }
      ],
      {
        workspace: ws,
        maxIterations: 24,
        groundY: 0,
        initialLocalPos: squatRes.localPos,
        initialLocalQuats: squatRes.localQuats
      }
    )
    const lFootIdx = ctx.hierarchy.indexByNameLower.get('leftfoot')!
    expect(Math.abs(standRes.worldPos[lFootIdx * 3 + 1]!)).toBeLessThan(0.02)
  })
})
