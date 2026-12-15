import { describe, expect, it } from 'vitest'
import {
  buildProceduralPlayerRigDocument,
  clampEulerWithLimit,
  clampRotationSwingTwist,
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
  quatRotateVec3,
  solveFullBodyIk,
  solveSceneForwardKinematics,
  solveSingleBoneAimIk,
  solveTwoBoneIk,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type BoneGroupNode,
  type CubeNode,
  type EulerOrder,
  type FbikChestPullConstraint,
  type FbikEffector,
  type FkBonePoseInput,
  type RigJointLimit,
  type RigPhysicsMeta,
  type SceneDocument,
  type SceneNode,
  type Vec3,
  type Vec4
} from '../index'

interface BoneFixtureSpec {
  readonly name: string
  readonly parent?: string | null
  readonly origin: Vec3
  readonly rotation?: Vec3
  readonly withCube?: boolean
}

function makeFixtureDoc(specs: readonly BoneFixtureSpec[], name = 'ik_fixture'): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name })
  const nodes: Record<string, SceneNode> = {}
  const childrenMap = new Map<string, string[]>()
  for (const s of specs) childrenMap.set(s.name, [])

  for (const s of specs) {
    if (s.parent) childrenMap.get(s.parent)?.push(`bone:${s.name}`)
    if (s.withCube !== false) {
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
      rotation: s.rotation ?? [0, 0, 0],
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

function findBonePos(
  fk: ReadonlyMap<
    string,
    { readonly boneName: string; readonly worldPos: Vec3; readonly worldQuat: Vec4 }
  >,
  name: string
): { readonly worldPos: Vec3; readonly worldQuat: Vec4 } {
  for (const entry of fk.values()) {
    if (entry.boneName === name) return entry
  }
  throw new Error(`Missing bone transform: ${name}`)
}

function quatCloseUpToSign(a: Vec4, b: Vec4, tol = 1e-6): boolean {
  const an = quatNormalize(a)
  const bn = quatNormalize(b)
  const posDiff = Math.max(
    Math.abs(an[0] - bn[0]),
    Math.abs(an[1] - bn[1]),
    Math.abs(an[2] - bn[2]),
    Math.abs(an[3] - bn[3])
  )
  const negDiff = Math.max(
    Math.abs(an[0] + bn[0]),
    Math.abs(an[1] + bn[1]),
    Math.abs(an[2] + bn[2]),
    Math.abs(an[3] + bn[3])
  )
  return Math.min(posDiff, negDiff) <= tol
}

function expectEulerWithinLimit(eulerDeg: Vec3, limit: RigJointLimit, tol = 1e-4): void {
  for (let i = 0; i < 3; i++) {
    const val = eulerDeg[i] ?? 0
    const min = limit.min[i] ?? -180
    const max = limit.max[i] ?? 180
    expect(Number.isFinite(val)).toBe(true)
    expect(val).toBeGreaterThanOrEqual(min - tol)
    expect(val).toBeLessThanOrEqual(max + tol)
  }
}

function buildHumanoid14Doc(): SceneDocument {
  return makeFixtureDoc([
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
  ])
}

function buildQuadrupedTwoSegDoc(): SceneDocument {
  return makeFixtureDoc([
    { name: 'body', origin: [0, 10, 0] },
    { name: 'head', parent: 'body', origin: [0, 12, -8] },
    { name: 'front_left_thigh', parent: 'body', origin: [-3, 10, -5] },
    { name: 'front_left_shin', parent: 'front_left_thigh', origin: [-3, 5, -5] },
    { name: 'front_left_paw', parent: 'front_left_shin', origin: [-3, 0, -5] },
    { name: 'front_right_thigh', parent: 'body', origin: [3, 10, -5] },
    { name: 'front_right_shin', parent: 'front_right_thigh', origin: [3, 5, -5] },
    { name: 'front_right_paw', parent: 'front_right_shin', origin: [3, 0, -5] },
    { name: 'back_left_thigh', parent: 'body', origin: [-3, 10, 5] },
    { name: 'back_left_shin', parent: 'back_left_thigh', origin: [-3, 5, 5] },
    { name: 'back_left_paw', parent: 'back_left_shin', origin: [-3, 0, 5] },
    { name: 'back_right_thigh', parent: 'body', origin: [3, 10, 5] },
    { name: 'back_right_shin', parent: 'back_right_thigh', origin: [3, 5, 5] },
    { name: 'back_right_paw', parent: 'back_right_shin', origin: [3, 0, 5] }
  ])
}

function buildCustomAppendageDoc(): SceneDocument {
  return makeFixtureDoc([
    { name: 'core_shell', origin: [0, 16, 0] },
    { name: 'wing_root_l', parent: 'core_shell', origin: [-4, 18, 0] },
    { name: 'wing_mid_l', parent: 'wing_root_l', origin: [-14, 18, 0] },
    { name: 'wing_tip_l', parent: 'wing_mid_l', origin: [-24, 18, 0] }
  ])
}

function buildBenchRig24Doc(): SceneDocument {
  return makeFixtureDoc(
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
    'bench_24_bones'
  )
}

function solveDocTwoBoneChain(
  doc: SceneDocument,
  meta: RigPhysicsMeta,
  chainNames: readonly [string, string, string],
  targetPos: Vec3,
  opts: { readonly poleVector?: Vec3; readonly useLimits?: boolean } = {}
) {
  const fk = solveSceneForwardKinematics(doc)
  const [upperName, lowerName, endName] = chainNames
  const upperFk = findBonePos(fk, upperName)
  const lowerFk = findBonePos(fk, lowerName)
  const endFk = findBonePos(fk, endName)
  const upperNode = Object.values(doc.nodes).find(
    (n): n is BoneGroupNode => n.kind === 'group' && n.name === upperName
  )!
  const parentFk = upperNode.parentId ? fk.get(upperNode.parentId) : undefined

  const res = solveTwoBoneIk({
    rootPos: upperFk.worldPos,
    midPos: lowerFk.worldPos,
    endPos: endFk.worldPos,
    targetPos,
    poleVector: opts.poleVector ?? [0, 0, 1],
    parentWorldQuat: parentFk?.worldQuat,
    upperCurrentWorldQuat: upperFk.worldQuat,
    lowerCurrentWorldQuat: lowerFk.worldQuat,
    upperLimit: opts.useLimits ? meta.jointLimits[upperName] : undefined,
    lowerLimit: opts.useLimits ? meta.jointLimits[lowerName] : undefined
  })

  // Cross-check solved local quaternions against forward kinematics
  const poses = new Map<string, FkBonePoseInput>([
    [upperName, { rotationQuat: res.upperPoseQuat }],
    [lowerName, { rotationQuat: res.lowerPoseQuat }]
  ])
  const fkAfter = solveSceneForwardKinematics(doc, { poses })
  const endAfter = findBonePos(fkAfter, endName)
  return { res, fkAfterEndPos: endAfter.worldPos }
}

describe('Swing-Twist decomposition & joint limits', () => {
  it('decomposeSwingTwist reconstructs q within 1e-6 with orthogonal swing and collinear twist', () => {
    const cases: readonly { readonly euler: Vec3; readonly axis: Vec3; readonly scale?: number }[] =
      [
        { euler: [0, 0, 0], axis: [0, 1, 0] },
        { euler: [35, -70, 25], axis: [0, 1, 0] },
        { euler: [-120, 45, 80], axis: [1, 0, 0], scale: 2.5 },
        { euler: [85, 89.5, -140], axis: [0, 0, 1], scale: -1.3 },
        { euler: [-42, 133, 19], axis: [1, 2, -1] },
        { euler: [179.9, 0, 0], axis: [0, 1, 0] }
      ]

    for (const c of cases) {
      const unitQ = quatFromEuler(c.euler, 'ZYX')
      const factor = c.scale ?? 1
      const rawQ: Vec4 = [
        unitQ[0] * factor,
        unitQ[1] * factor,
        unitQ[2] * factor,
        unitQ[3] * factor
      ]
      const { swing, twist } = decomposeSwingTwist(rawQ, c.axis)
      const reconstructed = quatMultiply(swing, twist)
      expect(quatCloseUpToSign(reconstructed, unitQ, 1e-6)).toBe(true)

      const normAxis = vec3Normalize(c.axis)
      const twistVec: Vec3 = [twist[0], twist[1], twist[2]]
      const swingVec: Vec3 = [swing[0], swing[1], swing[2]]
      expect(vec3Length(vec3Cross(twistVec, normAxis))).toBeLessThan(1e-6)
      expect(Math.abs(vec3Dot(swingVec, normAxis))).toBeLessThan(1e-6)
    }
  })

  it('clampEulerWithLimit wraps and clamps out-of-range angles within [min, max]', () => {
    const limit: RigJointLimit = { min: [-30, -45, -15], max: [60, 45, 20] }
    expect(clampEulerWithLimit([10, -20, 5], limit)).toEqual([10, -20, 5])
    expect(clampEulerWithLimit([200, -220, 350], limit)).toEqual([-30, 45, -10])
    expect(clampEulerWithLimit([-120, 90, 25], limit)).toEqual([-30, 45, 20])
  })

  it('clampRotationSwingTwist keeps Euler angles inside [min, max] and avoids gimbal flip at ±90 deg pitch', () => {
    const orders: readonly EulerOrder[] = ['ZYX', 'XYZ']
    const limits: readonly RigJointLimit[] = [
      { min: [0, -10, -10], max: [120, 10, 10] },
      { min: [-120, -10, -10], max: [0, 10, 10] },
      { min: [-60, -80, -35], max: [60, 80, 35] },
      { min: [-180, -90, -180], max: [180, 90, 180] }
    ]
    const testEulers: readonly Vec3[] = [
      [0, 0, 0],
      [45, 30, -20],
      [150, -50, 75],
      [35, 90, -25],
      [35, -90, -25],
      [-20, 89.9999, 40],
      [-20, -89.9999, 40]
    ]
    const axes: readonly Vec3[] = [
      [0, -1, 0],
      [0, 1, 0],
      [1, 0, 0]
    ]

    for (const order of orders) {
      for (const limit of limits) {
        for (const boneAxis of axes) {
          for (const e of testEulers) {
            const q = quatFromEuler(e, order)
            const clamped = clampRotationSwingTwist(q, limit, { boneAxis, order })
            expect(Math.hypot(...clamped)).toBeCloseTo(1, 6)
            const outEuler = eulerFromQuat(clamped, order)
            expectEulerWithinLimit(outEuler, limit, 1e-4)
          }
        }
      }
    }

    // Verify ±90 deg pitch within generous limits preserves rotation without flipping
    for (const pitch of [90, -90] as const) {
      for (const order of orders) {
        const qPole = quatFromEuler([25, pitch, -15], order)
        const wideLimit: RigJointLimit = { min: [-180, -90, -180], max: [180, 90, 180] }
        const clamped = clampRotationSwingTwist(qPole, wideLimit, { boneAxis: [0, 1, 0], order })
        expect(quatCloseUpToSign(clamped, qPole, 1e-4)).toBe(true)
      }
    }
  })
})

describe('Analytic 2-bone IK & single-bone Aim IK', () => {
  it('converges within 1e-3 px across humanoid_6 expanded, humanoid_14, quadruped, and custom topologies', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const steveExpanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true
    })
    expect(steveExpanded.applied).toBe(true)

    const h14 = buildHumanoid14Doc()
    const h14Meta = inferRigPhysicsMeta(h14)
    const quad = buildQuadrupedTwoSegDoc()
    const quadMeta = inferRigPhysicsMeta(quad)
    const custom = buildCustomAppendageDoc()
    const customMeta = inferRigPhysicsMeta(custom)

    const cases: readonly {
      readonly label: string
      readonly doc: SceneDocument
      readonly meta: RigPhysicsMeta
      readonly chain: readonly [string, string, string]
      readonly target: Vec3
      readonly pole: Vec3
    }[] = [
      {
        label: 'humanoid_6_expanded_arm',
        doc: steveExpanded.doc,
        meta: steveExpanded.rigMeta,
        chain: ['rightArm', 'rightForearm', 'rightItem'],
        target: [6, 17, -5],
        pole: [0, 0, 1]
      },
      {
        label: 'humanoid_6_expanded_leg',
        doc: steveExpanded.doc,
        meta: steveExpanded.rigMeta,
        chain: ['leftLeg', 'leftShin', 'leftShin'],
        target: [-2, 6, 0],
        pole: [0, 0, -1]
      },
      {
        label: 'humanoid_14_arm',
        doc: h14,
        meta: h14Meta,
        chain: ['leftArm', 'leftForearm', 'leftHand'],
        target: [-6, 17, -4.5],
        pole: [0, 0, 1]
      },
      {
        label: 'humanoid_14_leg',
        doc: h14,
        meta: h14Meta,
        chain: ['rightThigh', 'rightShin', 'rightFoot'],
        target: [2, 4, -5],
        pole: [0, 0, -1]
      },
      {
        label: 'quadruped_front_leg',
        doc: quad,
        meta: quadMeta,
        chain: ['front_left_thigh', 'front_left_shin', 'front_left_paw'],
        target: [-3, 3, -8.5],
        pole: [0, 0, 1]
      },
      {
        label: 'quadruped_back_leg',
        doc: quad,
        meta: quadMeta,
        chain: ['back_right_thigh', 'back_right_shin', 'back_right_paw'],
        target: [3, 3.5, 8.5],
        pole: [0, 0, -1]
      },
      {
        label: 'custom_wing',
        doc: custom,
        meta: customMeta,
        chain: ['wing_root_l', 'wing_mid_l', 'wing_tip_l'],
        target: [-18, 22, 4],
        pole: [0, 1, 0]
      }
    ]

    for (const c of cases) {
      if (c.chain[1] === c.chain[2]) continue
      const { res, fkAfterEndPos } = solveDocTwoBoneChain(c.doc, c.meta, c.chain, c.target, {
        poleVector: c.pole
      })
      expect(res.residual, c.label).toBeLessThan(1e-3)
      expect(res.hingeAngleDeg, c.label).toBeGreaterThanOrEqual(0)
      expect(vec3Length(vec3Sub(fkAfterEndPos, c.target)), c.label).toBeLessThan(1e-3)
    }

    // Also verify expanded humanoid_6 leg via explicit foot tip position below knee
    const leftLegFk = solveSceneForwardKinematics(steveExpanded.doc)
    const leftLegPos = findBonePos(leftLegFk, 'leftLeg').worldPos
    const leftShinPos = findBonePos(leftLegFk, 'leftShin').worldPos
    const leftFootTip: Vec3 = [leftShinPos[0], 0, leftShinPos[2]]
    const legTarget: Vec3 = [-2, 3.5, -4]
    const legRes = solveTwoBoneIk({
      rootPos: leftLegPos,
      midPos: leftShinPos,
      endPos: leftFootTip,
      targetPos: legTarget,
      poleVector: [0, 0, -1]
    })
    expect(legRes.residual).toBeLessThan(1e-3)
    expect(legRes.hingeAngleDeg).toBeGreaterThanOrEqual(0)
  })

  it('prevents anti-bend hyperextension across straight/over-extended/opposite sweeps and aligns with poleVector', () => {
    const rootPos: Vec3 = [0, 10, 0]
    const midPos: Vec3 = [0, 5, 0]
    const endPos: Vec3 = [0, 0, 0]

    const sweepTargets: readonly Vec3[] = [
      [0, -2, 0],
      [0, 0, 0],
      [0, 2, 0.001],
      [0, 2, -0.001],
      [0, 9.5, 0],
      [0, 10, 0.05],
      [3, 5, -2],
      [-3, 4, 2]
    ]

    for (const targetPos of sweepTargets) {
      for (const poleVector of [
        [0, 0, 1],
        [0, 0, -1],
        [1, 0, 0]
      ] as const) {
        const res = solveTwoBoneIk({ rootPos, midPos, endPos, targetPos, poleVector })
        expect(res.hingeAngleDeg).toBeGreaterThanOrEqual(0)
        expect(res.hingeAngleDeg).toBeLessThanOrEqual(180)
        expect(Number.isFinite(res.residual)).toBe(true)

        const chord = vec3Sub(targetPos, rootPos)
        const chordLen = vec3Length(chord)
        if (chordLen > 1e-3 && res.hingeAngleDeg > 1e-2 && res.hingeAngleDeg < 179.9) {
          const uDir = vec3Normalize(chord)
          const midOffset = vec3Sub(res.solvedMidPos, rootPos)
          const midPerp = vec3Sub(midOffset, vec3Scale(uDir, vec3Dot(midOffset, uDir)))
          const polePerp = vec3Sub(poleVector, vec3Scale(uDir, vec3Dot(poleVector, uDir)))
          if (vec3Length(polePerp) > 1e-4 && vec3Length(midPerp) > 1e-4) {
            expect(vec3Dot(vec3Normalize(midPerp), vec3Normalize(polePerp))).toBeGreaterThan(0.99)
          }
        }
      }
    }

    // Opposite pole vectors produce mirrored mid-joint positions with identical end reach
    const reachTarget: Vec3 = [0, 4, -4]
    const posPole = solveTwoBoneIk({
      rootPos,
      midPos,
      endPos,
      targetPos: reachTarget,
      poleVector: [0, 0, 1]
    })
    const negPole = solveTwoBoneIk({
      rootPos,
      midPos,
      endPos,
      targetPos: reachTarget,
      poleVector: [0, 0, -1]
    })
    expect(posPole.residual).toBeLessThan(1e-3)
    expect(negPole.residual).toBeLessThan(1e-3)
    expect(posPole.solvedMidPos[2]).toBeGreaterThan(negPole.solvedMidPos[2])
  })

  it('strictly enforces upperLimit and lowerLimit on extreme targets', () => {
    const upperLimit: RigJointLimit = { min: [-45, -20, -25], max: [45, 20, 25] }
    const lowerLimit: RigJointLimit = { min: [0, -10, -10], max: [90, 10, 10] }

    const res = solveTwoBoneIk({
      rootPos: [0, 12, 0],
      midPos: [0, 6, 0],
      endPos: [0, 0, 0],
      targetPos: [0, 18, 5],
      poleVector: [0, 0, 1],
      upperLimit,
      lowerLimit,
      eulerOrder: 'ZYX'
    })

    expect(res.clamped).toBe(true)
    expectEulerWithinLimit(res.upperEulerDeg, upperLimit, 1e-4)
    expectEulerWithinLimit(res.lowerEulerDeg, lowerLimit, 1e-4)
  })

  it('solveSingleBoneAimIk aligns unsplit humanoid_6 limb direction within 1e-3 and respects limits', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const fk = solveSceneForwardKinematics(steve)
    const arm = findBonePos(fk, 'rightArm')
    const item = findBonePos(fk, 'rightItem')

    const aimTarget: Vec3 = [12, 24, -10]
    const res = solveSingleBoneAimIk({
      rootPos: arm.worldPos,
      endPos: item.worldPos,
      targetPos: aimTarget,
      currentWorldQuat: arm.worldQuat
    })

    const desiredDir = vec3Normalize(vec3Sub(aimTarget, arm.worldPos))
    const actualDir = vec3Normalize(vec3Sub(res.solvedEndPos, arm.worldPos))
    expect(vec3Length(vec3Sub(desiredDir, actualDir))).toBeLessThan(1e-3)

    // Exact-length target reaches with residual < 1e-3 px
    const boneLen = vec3Length(vec3Sub(item.worldPos, arm.worldPos))
    const exactTarget: Vec3 = [
      arm.worldPos[0] + desiredDir[0] * boneLen,
      arm.worldPos[1] + desiredDir[1] * boneLen,
      arm.worldPos[2] + desiredDir[2] * boneLen
    ]
    const exactRes = solveSingleBoneAimIk({
      rootPos: arm.worldPos,
      endPos: item.worldPos,
      targetPos: exactTarget,
      currentWorldQuat: arm.worldQuat
    })
    expect(exactRes.residual).toBeLessThan(1e-3)

    // Tight limit clamps single-bone Aim-IK output inside [min, max]
    const tightLimit: RigJointLimit = { min: [-30, -30, -30], max: [30, 30, 30] }
    const limitedRes = solveSingleBoneAimIk({
      rootPos: arm.worldPos,
      endPos: item.worldPos,
      targetPos: [5, 34, 6],
      currentWorldQuat: arm.worldQuat,
      limit: tightLimit
    })
    expect(limitedRes.clamped).toBe(true)
    expectEulerWithinLimit(limitedRes.eulerDeg, tightLimit, 1e-4)
    expect(meta.skeletonKind).toBe('humanoid_6')
  })
})

describe('Full-Body IK solver (FBIK)', () => {
  it('pins feet & stabilizes pelvis while dragging hand to reachable target within 1e-3 px', () => {
    const doc = buildHumanoid14Doc()
    const baseMeta = inferRigPhysicsMeta(doc)
    // Broaden forearm twist slightly around anatomical hinge so 3D target stays inside joint limits
    const meta: RigPhysicsMeta = {
      ...baseMeta,
      jointLimits: {
        ...baseMeta.jointLimits,
        rightArm: { min: [-175, -90, -160], max: [175, 90, 160], stiffness: 0.2 },
        rightForearm: { min: [0, -15, -15], max: [120, 15, 15], stiffness: 0.2 }
      }
    }
    const rigCtx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(rigCtx.hierarchy.boneCount, 4)

    const leftFootIdx = rigCtx.hierarchy.indexByNameLower.get('leftfoot')!
    const rightFootIdx = rigCtx.hierarchy.indexByNameLower.get('rightfoot')!
    const pelvisIdx = rigCtx.hierarchy.indexByNameLower.get('pelvis')!
    const rightHandTarget: Vec3 = [5, 16, -6]

    const effectors: readonly FbikEffector[] = [
      { boneName: 'leftFoot', targetPos: [-2, 0, 0], pinTranslation: true, weight: 1 },
      { boneName: 'rightFoot', targetPos: [2, 0, 0], pinTranslation: true, weight: 1 },
      {
        boneName: 'pelvis',
        targetPos: [0, 12, 0],
        pinTranslation: true,
        chainLength: 0,
        weight: 1
      },
      {
        boneName: 'rightHand',
        targetPos: rightHandTarget,
        chainLength: 2,
        poleVector: [0, 0, 1],
        weight: 1
      }
    ]

    const result = solveFullBodyIk(rigCtx, effectors, {
      workspace: ws,
      maxIterations: 32,
      tolerance: 1e-3
    })

    expect(result.converged).toBe(true)
    expect(result.maxResidual).toBeLessThan(1e-3)
    expect(result.effectorResiduals[3]).toBeLessThan(1e-3)
    expect(
      Math.hypot(
        result.worldPos[leftFootIdx * 3]! - -2,
        result.worldPos[leftFootIdx * 3 + 1]!,
        result.worldPos[leftFootIdx * 3 + 2]!
      )
    ).toBeLessThan(1e-3)
    expect(
      Math.hypot(
        result.worldPos[rightFootIdx * 3]! - 2,
        result.worldPos[rightFootIdx * 3 + 1]!,
        result.worldPos[rightFootIdx * 3 + 2]!
      )
    ).toBeLessThan(1e-3)
    expect(
      Math.hypot(
        result.worldPos[pelvisIdx * 3]!,
        result.worldPos[pelvisIdx * 3 + 1]! - 12,
        result.worldPos[pelvisIdx * 3 + 2]!
      )
    ).toBeLessThan(1e-3)
  })

  it('respects per-bone stiffness damping and Swing-Twist joint limits per iteration', () => {
    const doc = makeFixtureDoc([
      { name: 'pelvis', origin: [0, 12, 0] },
      { name: 'spine', parent: 'pelvis', origin: [0, 16, 0] },
      { name: 'chest', parent: 'spine', origin: [0, 20, 0] },
      { name: 'rightArm', parent: 'chest', origin: [5, 22, 0] },
      { name: 'rightForearm', parent: 'rightArm', origin: [5, 17, 0] },
      { name: 'rightHand', parent: 'rightForearm', origin: [5, 12, 0] }
    ])
    const baseMeta = inferRigPhysicsMeta(doc)
    const lockedLimit: RigJointLimit = { min: [-35, -35, -20], max: [35, 35, 20], stiffness: 1.0 }
    const lowStiffLimit: RigJointLimit = {
      min: [-90, -90, -90],
      max: [90, 90, 90],
      stiffness: 0.05
    }
    const highStiffLimit: RigJointLimit = {
      min: [-90, -90, -90],
      max: [90, 90, 90],
      stiffness: 0.9
    }

    const makeCtx = (armStiffLimit: RigJointLimit) =>
      createFbikRigContext(doc, {
        ...baseMeta,
        jointLimits: {
          ...baseMeta.jointLimits,
          pelvis: lockedLimit,
          spine: lockedLimit,
          chest: { min: [-25, -30, -20], max: [25, 30, 20], stiffness: 0.4 },
          rightArm: armStiffLimit,
          rightForearm: { min: [0, -10, -10], max: [120, 10, 10], stiffness: 0.2 }
        }
      })

    const eff: readonly FbikEffector[] = [{ boneName: 'rightHand', targetPos: [5, 22, -9] }]

    const lowCtx = makeCtx(lowStiffLimit)
    const lowWs = createFbikWorkspace(lowCtx.hierarchy.boneCount, 1)
    const lowRes = solveFullBodyIk(lowCtx, eff, { workspace: lowWs, maxIterations: 1 })

    const highCtx = makeCtx(highStiffLimit)
    const highWs = createFbikWorkspace(highCtx.hierarchy.boneCount, 1)
    const highRes = solveFullBodyIk(highCtx, eff, { workspace: highWs, maxIterations: 1 })

    // Locked bone (stiffness=1.0) stays at identity rotation
    const pelvisIdx = lowCtx.hierarchy.indexByNameLower.get('pelvis')!
    const pelvisQuat: Vec4 = [
      lowRes.localQuats[pelvisIdx * 4]!,
      lowRes.localQuats[pelvisIdx * 4 + 1]!,
      lowRes.localQuats[pelvisIdx * 4 + 2]!,
      lowRes.localQuats[pelvisIdx * 4 + 3]!
    ]
    expect(quatCloseUpToSign(pelvisQuat, [0, 0, 0, 1], 1e-6)).toBe(true)

    // Higher stiffness yields smaller single-step angular deflection
    const armIdx = lowCtx.hierarchy.indexByNameLower.get('rightarm')!
    const lowAngle = 2 * Math.acos(Math.min(1, Math.abs(lowRes.localQuats[armIdx * 4 + 3]!)))
    const highAngle = 2 * Math.acos(Math.min(1, Math.abs(highRes.localQuats[armIdx * 4 + 3]!)))
    expect(highAngle).toBeLessThan(lowAngle)

    // Joint limits strictly respected after multi-iteration extreme drag
    const multiRes = solveFullBodyIk(lowCtx, [{ boneName: 'rightHand', targetPos: [20, 40, 20] }], {
      workspace: lowWs,
      maxIterations: 16
    })
    for (let i = 0; i < lowCtx.hierarchy.boneCount; i++) {
      const bName = lowCtx.hierarchy.boneNames[i]!
      const spec = lowCtx.limitSpecs[i]
      const jointLim =
        bName === 'rightArm'
          ? lowStiffLimit
          : bName === 'rightForearm'
            ? { min: [0, -10, -10] as Vec3, max: [120, 10, 10] as Vec3 }
            : bName === 'chest'
              ? { min: [-25, -30, -20] as Vec3, max: [25, 30, 20] as Vec3 }
              : undefined
      if (jointLim && spec) {
        expectSwingTwistWithinLimit(
          quatAt(multiRes.localQuats, i),
          [spec.axisX, spec.axisY, spec.axisZ],
          jointLim,
          1e-4
        )
      }
    }
  })

  it('orients head toward LookAt target within head joint limits', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const rigCtx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(rigCtx.hierarchy.boneCount, 1)

    const lookTarget: Vec3 = [6, 28, -12]
    const res = solveFullBodyIk(
      rigCtx,
      [{ boneName: 'pelvis', targetPos: [0, 12, 0], pinTranslation: true, chainLength: 0 }],
      {
        workspace: ws,
        maxIterations: 16,
        lookAt: { targetPos: lookTarget, forwardAxis: [0, 0, -1], weight: 1 }
      }
    )

    const headIdx = rigCtx.headBoneIndex
    expect(headIdx).toBeGreaterThanOrEqual(0)
    const headPos: Vec3 = [
      res.worldPos[headIdx * 3]!,
      res.worldPos[headIdx * 3 + 1]!,
      res.worldPos[headIdx * 3 + 2]!
    ]
    const headQuat: Vec4 = [
      res.worldQuats[headIdx * 4]!,
      res.worldQuats[headIdx * 4 + 1]!,
      res.worldQuats[headIdx * 4 + 2]!,
      res.worldQuats[headIdx * 4 + 3]!
    ]
    const forwardWorld = vec3Normalize(quatRotateVec3(headQuat, [0, 0, -1]))
    const toTarget = vec3Normalize(vec3Sub(lookTarget, headPos))
    expect(vec3Dot(forwardWorld, toTarget)).toBeGreaterThan(0.999)

    // Extreme behind-back target clamps head within limits
    const behindRes = solveFullBodyIk(
      rigCtx,
      [{ boneName: 'pelvis', targetPos: [0, 12, 0], pinTranslation: true, chainLength: 0 }],
      {
        workspace: ws,
        maxIterations: 16,
        lookAt: { targetPos: [0, 25, 20], forwardAxis: [0, 0, -1], weight: 1 }
      }
    )
    const headLocal: Vec4 = [
      behindRes.localQuats[headIdx * 4]!,
      behindRes.localQuats[headIdx * 4 + 1]!,
      behindRes.localQuats[headIdx * 4 + 2]!,
      behindRes.localQuats[headIdx * 4 + 3]!
    ]
    expectEulerWithinLimit(
      eulerFromQuat(headLocal, rigCtx.eulerOrder),
      meta.jointLimits['head']!,
      1e-4
    )
  })

  it('runs 24-bone FBIK (16 iterations) with median < 0.5 ms/frame and zero steady-state heap allocation', () => {
    const doc = buildBenchRig24Doc()
    const meta = inferRigPhysicsMeta(doc)
    const rigCtx = createFbikRigContext(doc, meta)
    expect(rigCtx.hierarchy.boneCount).toBeGreaterThanOrEqual(20)

    const effectors: FbikEffector[] = [
      {
        boneName: 'leftFoot',
        targetPos: [-2, 1, 0],
        pinTranslation: true,
        chainLength: 2,
        weight: 1
      },
      {
        boneName: 'rightFoot',
        targetPos: [2, 1, 0],
        pinTranslation: true,
        chainLength: 2,
        weight: 1
      },
      {
        boneName: 'leftHand',
        targetPos: [-6, 15, -4],
        chainLength: 3,
        poleVector: [0, 0, 1],
        weight: 1
      },
      {
        boneName: 'rightHand',
        targetPos: [6, 16, -5],
        chainLength: 3,
        poleVector: [0, 0, 1],
        weight: 1
      }
    ]
    const ws = createFbikWorkspace(rigCtx.hierarchy.boneCount, effectors.length)
    const lookAtTarget: Vec3 = [3, 27, -10]
    const solveOpts = {
      workspace: ws,
      maxIterations: 16,
      tolerance: 1e-6,
      lookAt: { targetPos: lookAtTarget, forwardAxis: [0, 0, -1] as Vec3, weight: 1 }
    }

    const { localPos, localQuats, worldPos, worldQuats, effectorResiduals } = ws.result

    // Warmup JIT and steady-state caches
    for (let w = 0; w < 1000; w++) {
      solveFullBodyIk(rigCtx, effectors, solveOpts)
    }
    expect(solveFullBodyIk(rigCtx, effectors, solveOpts)).toBe(ws.result)

    const perfNow = (): number =>
      (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now()

    const samples: number[] = []
    for (let i = 0; i < 120; i++) {
      const t0 = perfNow()
      solveFullBodyIk(rigCtx, effectors, solveOpts)
      samples.push(perfNow() - t0)
    }
    const ciBudgetFactor = (
      globalThis as { process?: { env?: Record<string, string | undefined> } }
    ).process?.env?.['CI']
      ? 6
      : 1
    samples.sort((a, b) => a - b)
    const medianMs = samples[Math.floor(samples.length / 2)]!
    expect(medianMs).toBeLessThan(0.5 * ciBudgetFactor)

    // Verify buffer identities and steady-state heap usage across a large batch
    const runBatch = (count: number): void => {
      for (let i = 0; i < count; i++) {
        solveFullBodyIk(rigCtx, effectors, solveOpts)
      }
    }
    runBatch(3000)
    const g = globalThis as {
      gc?: () => void
      process?: { memoryUsage?: () => { heapUsed: number } }
    }
    g.gc?.()
    const beforeHeap = g.process?.memoryUsage?.().heapUsed ?? 0
    runBatch(2000)
    const afterHeap = g.process?.memoryUsage?.().heapUsed ?? 0

    expect(ws.result.localPos).toBe(localPos)
    expect(ws.result.localQuats).toBe(localQuats)
    expect(ws.result.worldPos).toBe(worldPos)
    expect(ws.result.worldQuats).toBe(worldQuats)
    expect(ws.result.effectorResiduals).toBe(effectorResiduals)
    if (g.process?.memoryUsage) {
      expect(afterHeap - beforeHeap).toBeLessThan(128 * 1024)
    }
  })

  it('handles degenerate zero-length bones, dist === 0, over-reach, colinear poles, asymmetric limits, and conflicting FBIK pins without NaN or Infinity', () => {
    const isAllFinite = (arr: ArrayLike<number>): boolean => {
      for (let i = 0; i < arr.length; i++) {
        if (!Number.isFinite(arr[i])) return false
      }
      return true
    }

    const degenerateCases: readonly {
      readonly rootPos: Vec3
      readonly midPos: Vec3
      readonly endPos: Vec3
      readonly targetPos: Vec3
      readonly poleVector: Vec3
    }[] = [
      {
        rootPos: [0, 0, 0],
        midPos: [0, 0, 0],
        endPos: [0, 0, 0],
        targetPos: [0, 0, 0],
        poleVector: [0, 0, 1]
      },
      {
        rootPos: [0, 0, 0],
        midPos: [0, 0, 0],
        endPos: [0, 0, 0],
        targetPos: [0, 0, 0],
        poleVector: [0, 0, 0]
      },
      {
        rootPos: [0, 12, 0],
        midPos: [0, 6, 0],
        endPos: [0, 0, 0],
        targetPos: [0, 12, 0],
        poleVector: [0, 0, 1]
      },
      {
        rootPos: [0, 12, 0],
        midPos: [0, 6, 0],
        endPos: [0, 0, 0],
        targetPos: [1e6, -1e6, 1e6],
        poleVector: [0, 0, 1]
      },
      {
        rootPos: [0, 12, 0],
        midPos: [0, 6, 0],
        endPos: [0, 0, 0],
        targetPos: [0, 12, 10],
        poleVector: [0, 0, 1]
      },
      {
        rootPos: [0, 12, 0],
        midPos: [0, 6, 0],
        endPos: [0, 0, 0],
        targetPos: [0, 12, -10],
        poleVector: [0, 0, 1]
      }
    ]

    const extremeLimits: readonly RigJointLimit[] = [
      { min: [30, 30, 30], max: [30, 30, 30] },
      { min: [10, 10, 10], max: [20, 20, 20] },
      { min: [-120, -10, -10], max: [-10, -5, -5] }
    ]

    for (const c of degenerateCases) {
      for (const lim of extremeLimits) {
        const res2 = solveTwoBoneIk({ ...c, upperLimit: lim, lowerLimit: lim })
        expect(isAllFinite(res2.upperWorldQuat)).toBe(true)
        expect(isAllFinite(res2.lowerWorldQuat)).toBe(true)
        expect(isAllFinite(res2.upperEulerDeg)).toBe(true)
        expect(isAllFinite(res2.lowerEulerDeg)).toBe(true)
        expect(isAllFinite(res2.solvedMidPos)).toBe(true)
        expect(isAllFinite(res2.solvedEndPos)).toBe(true)
        expect(Number.isFinite(res2.hingeAngleDeg)).toBe(true)
        expect(Number.isFinite(res2.residual)).toBe(true)
      }
      const res1 = solveSingleBoneAimIk({
        rootPos: c.rootPos,
        endPos: c.endPos,
        targetPos: c.targetPos,
        limit: extremeLimits[2]
      })
      expect(isAllFinite(res1.worldQuat)).toBe(true)
      expect(isAllFinite(res1.eulerDeg)).toBe(true)
      expect(isAllFinite(res1.solvedEndPos)).toBe(true)
      expect(Number.isFinite(res1.residual)).toBe(true)
    }

    // Conflicting pinned FBIK effectors stay finite
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const rigCtx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(rigCtx.hierarchy.boneCount, 4)
    const conflictRes = solveFullBodyIk(
      rigCtx,
      [
        { boneName: 'pelvis', targetPos: [0, 12, 0], pinTranslation: true, weight: 1 },
        { boneName: 'rightHand', targetPos: [100, 100, 100], pinTranslation: true, weight: 1 },
        { boneName: 'rightHand', targetPos: [-100, -100, -100], pinTranslation: true, weight: 1 },
        { boneName: 'leftHand', targetPos: [0, 50, 0], pinTranslation: false, weight: 1 }
      ],
      { workspace: ws, maxIterations: 16, lookAt: { targetPos: [0, 0, 0], forwardAxis: [0, 0, 0] } }
    )
    expect(isAllFinite(conflictRes.localPos)).toBe(true)
    expect(isAllFinite(conflictRes.localQuats)).toBe(true)
    expect(isAllFinite(conflictRes.worldPos)).toBe(true)
    expect(isAllFinite(conflictRes.worldQuats)).toBe(true)
    expect(Number.isFinite(conflictRes.maxResidual)).toBe(true)
  })

  it('keeps outputs finite on non-finite targetPos and preserves bone rest rotation when FBIK initialPoses supplies rotationDeg', () => {
    const nanTargetRes = solveTwoBoneIk({
      rootPos: [0, 12, 0],
      midPos: [0, 6, 0],
      endPos: [0, 0, 0],
      targetPos: [Number.POSITIVE_INFINITY, 6, 0],
      poleVector: [0, 0, 1]
    })
    expect(nanTargetRes.upperWorldQuat.every(Number.isFinite)).toBe(true)
    expect(nanTargetRes.solvedEndPos.every(Number.isFinite)).toBe(true)
    expect(Number.isFinite(nanTargetRes.residual)).toBe(true)

    const doc = makeFixtureDoc([
      { name: 'pelvis', origin: [0, 12, 0] },
      { name: 'rightArm', parent: 'pelvis', origin: [5, 22, 0], rotation: [45, 0, 0] },
      { name: 'rightForearm', parent: 'rightArm', origin: [5, 17, 0] },
      { name: 'rightHand', parent: 'rightForearm', origin: [5, 12, 0] }
    ])
    const meta = inferRigPhysicsMeta(doc)
    const poses = new Map<string, FkBonePoseInput>([['rightArm', { rotationDeg: [15, 0, 0] }]])
    const fkExpected = solveSceneForwardKinematics(doc, { poses })
    const handExpected = findBonePos(fkExpected, 'rightHand').worldPos
    const ctx = createFbikRigContext(doc, meta, { initialPoses: poses })
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 1)
    const res = solveFullBodyIk(ctx, [{ boneName: 'rightHand', targetPos: handExpected }], {
      workspace: ws,
      maxIterations: 1
    })
    const handIdx = ctx.hierarchy.indexByNameLower.get('righthand')!
    const handErr = Math.hypot(
      res.worldPos[handIdx * 3]! - handExpected[0],
      res.worldPos[handIdx * 3 + 1]! - handExpected[1],
      res.worldPos[handIdx * 3 + 2]! - handExpected[2]
    )
    expect(handErr).toBeLessThan(1e-3)
  })

  it('对 pelvis/spine/chest 使用 [0, 1, 0] 扭转轴，不被左侧子骨骼偏移覆盖', () => {
    // 故意将 leftArm 放在 head 之前，将 leftThigh 放在 spine 之前
    const doc = makeFixtureDoc([
      { name: 'pelvis', origin: [0, 12, 0] },
      { name: 'leftThigh', parent: 'pelvis', origin: [-2, 12, 0] },
      { name: 'rightThigh', parent: 'pelvis', origin: [2, 12, 0] },
      { name: 'spine', parent: 'pelvis', origin: [0, 15, 0] },
      { name: 'chest', parent: 'spine', origin: [0, 18, 0] },
      { name: 'leftArm', parent: 'chest', origin: [-5, 22, 0] },
      { name: 'rightArm', parent: 'chest', origin: [5, 22, 0] },
      { name: 'rightHand', parent: 'rightArm', origin: [5, 12, 0] },
      { name: 'head', parent: 'chest', origin: [0, 24, 0] }
    ])
    const baseMeta = inferRigPhysicsMeta(doc)
    const meta: RigPhysicsMeta = {
      ...baseMeta,
      jointLimits: {
        ...baseMeta.jointLimits,
        pelvis: { min: [-20, -45, -15], max: [20, 45, 15], stiffness: 0.2 },
        spine: { min: [-20, -45, -15], max: [20, 45, 15], stiffness: 0.2 },
        chest: { min: [-20, -45, -15], max: [20, 45, 15], stiffness: 0.2 }
      }
    }
    const ctx = createFbikRigContext(doc, meta)
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    expect(ctx.limitSpecs[chestIdx]?.axisX).toBe(0)
    expect(ctx.limitSpecs[chestIdx]?.axisY).toBe(1)
    expect(ctx.limitSpecs[chestIdx]?.axisZ).toBe(0)
    expect(ctx.limitSpecs[pelvisIdx]?.axisY).toBe(1)

    // 围绕 Y 轴纯扭转 30° 应完整保留在限位内而不被侧向轴夹成 0
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 1)
    const res = solveFullBodyIk(
      ctx,
      [{ boneName: 'rightHand', targetPos: [0, 12, -5], chainLength: 3, weight: 1 }],
      { workspace: ws, maxIterations: 16 }
    )
    const chestQuat: Vec4 = [
      res.localQuats[chestIdx * 4]!,
      res.localQuats[chestIdx * 4 + 1]!,
      res.localQuats[chestIdx * 4 + 2]!,
      res.localQuats[chestIdx * 4 + 3]!
    ]
    const chestEuler = eulerFromQuat(chestQuat, ctx.eulerOrder)
    expect(Math.abs(chestEuler[1])).toBeGreaterThan(10)
  })

  it('骨盆下蹲拖拽触发双腿解析 2-Bone IK 屈膝贴地，破除直腿共线奇异点并强制地面与可达域约束', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 3)

    const leftFootIdx = ctx.hierarchy.indexByNameLower.get('leftfoot')!
    const rightFootIdx = ctx.hierarchy.indexByNameLower.get('rightfoot')!
    const leftShinIdx = ctx.hierarchy.indexByNameLower.get('leftshin')!
    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!

    // 骨盆下压 4px，双腿从完全笔直态出发应向前屈膝（knee Z < 0）且双脚严格贴地
    const squatRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'pelvis',
          targetPos: [0, 8, 0],
          pinTranslation: true,
          chainLength: 0,
          weight: 1
        },
        {
          boneName: 'leftFoot',
          targetPos: [-2, -3, 0],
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
      ],
      { workspace: ws, maxIterations: 8, groundY: 0 }
    )

    expect(squatRes.worldPos[pelvisIdx * 3 + 1]).toBeCloseTo(8, 2)
    expect(squatRes.worldPos[leftFootIdx * 3 + 1]).toBeGreaterThanOrEqual(-1e-3)
    expect(squatRes.worldPos[leftFootIdx * 3 + 1]).toBeLessThan(0.05)
    expect(squatRes.worldPos[rightFootIdx * 3 + 1]).toBeCloseTo(0, 2)
    // 膝盖向 -Z 弯曲
    expect(squatRes.worldPos[leftShinIdx * 3 + 2]).toBeLessThan(-1)

    // 向上拉高骨盆超出腿长时被可达域球钳制，双脚保持贴地
    const reachRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'pelvis',
          targetPos: [0, 22, 0],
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
      ],
      { workspace: ws, maxIterations: 8, groundY: 0 }
    )
    expect(reachRes.worldPos[pelvisIdx * 3 + 1]).toBeLessThanOrEqual(12.01)
    expect(reachRes.worldPos[leftFootIdx * 3 + 1]).toBeCloseTo(0, 2)

    // 极限深蹲（dy = -8 / Y = 4，以及推至地面以下 Y = 0、Y = -5）受膝限位最小弦长向上钳制，脚底不得穿透地面
    const distBetween = (wp: Float64Array, aIdx: number, bIdx: number): number =>
      Math.hypot(
        wp[aIdx * 3]! - wp[bIdx * 3]!,
        wp[aIdx * 3 + 1]! - wp[bIdx * 3 + 1]!,
        wp[aIdx * 3 + 2]! - wp[bIdx * 3 + 2]!
      )
    const leftThighIdx = ctx.hierarchy.indexByNameLower.get('leftthigh')!
    const restThighLen = distBetween(ctx.hierarchy.baseLocalPos, leftThighIdx, leftShinIdx) || 6
    expect(restThighLen).toBeGreaterThan(5)
    for (const targetY of [4, 0, -5]) {
      const deepRes = solveFullBodyIk(
        ctx,
        [
          {
            boneName: 'pelvis',
            targetPos: [0, targetY, 0],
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
        ],
        { workspace: ws, maxIterations: 8, groundY: 0 }
      )
      expect(deepRes.worldPos[pelvisIdx * 3 + 1]).toBeGreaterThanOrEqual(5.99)
      expect(deepRes.worldPos[leftFootIdx * 3 + 1]).toBeGreaterThanOrEqual(-1e-4)
      expect(deepRes.worldPos[rightFootIdx * 3 + 1]).toBeGreaterThanOrEqual(-1e-4)
      expect(distBetween(deepRes.worldPos, leftThighIdx, leftShinIdx)).toBeCloseTo(6, 3)
      expect(distBetween(deepRes.worldPos, leftShinIdx, leftFootIdx)).toBeCloseTo(6, 3)
    }

    // 虚拟双段弯折躯干无独立 foot 骨时，__ik_tip 启用脚底深度补偿并保持零堆分配稳态
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const leftShinNode = Object.values(expanded.doc.nodes).find(
      (n): n is BoneGroupNode => n.kind === 'group' && n.name === 'leftShin'
    )!
    const rightShinNode = Object.values(expanded.doc.nodes).find(
      (n): n is BoneGroupNode => n.kind === 'group' && n.name === 'rightShin'
    )!
    const virtualDoc: SceneDocument = {
      ...expanded.doc,
      nodes: {
        ...expanded.doc.nodes,
        'bone:leftShin': {
          ...leftShinNode,
          children: [...leftShinNode.children, '__ik_tip_left_leg']
        },
        'bone:rightShin': {
          ...rightShinNode,
          children: [...rightShinNode.children, '__ik_tip_right_leg']
        },
        __ik_tip_left_leg: {
          kind: 'group',
          id: '__ik_tip_left_leg',
          name: '__ik_tip_left_leg',
          parentId: leftShinNode.id,
          origin: [-2, 0, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: false,
          children: []
        },
        __ik_tip_right_leg: {
          kind: 'group',
          id: '__ik_tip_right_leg',
          name: '__ik_tip_right_leg',
          parentId: rightShinNode.id,
          origin: [2, 0, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: false,
          children: []
        }
      }
    }
    const vCtx = createFbikRigContext(virtualDoc, expanded.rigMeta)
    const vLeftShinIdx = vCtx.hierarchy.indexByNameLower.get('leftshin')!
    expect(vCtx.soleHalfDepths[vLeftShinIdx]).toBeCloseTo(2, 4)
    const vWs = createFbikWorkspace(vCtx.hierarchy.boneCount, 3)
    const vRes = solveFullBodyIk(
      vCtx,
      [
        {
          boneName: 'pelvis',
          targetPos: [0, 8, 0],
          pinTranslation: true,
          chainLength: 0,
          weight: 1
        },
        {
          boneName: '__ik_tip_left_leg',
          targetPos: [-2, 0, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          floorY: 0,
          pinRotation: true,
          weight: 1
        },
        {
          boneName: '__ik_tip_right_leg',
          targetPos: [2, 0, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          floorY: 0,
          pinRotation: true,
          weight: 1
        }
      ],
      { workspace: vWs, maxIterations: 8, groundY: 0 }
    )
    const tipIdx = vCtx.hierarchy.indexByNameLower.get('__ik_tip_left_leg')!
    // 脚底倾斜深度补偿使 __ik_tip 抬升，防止脚底前后角穿透地面
    expect(vRes.worldPos[tipIdx * 3 + 1]).toBeGreaterThan(0)
  })

  it('软可达域阈值 Torso Follow：阈值内躯干保持静止，超阈值平滑带动 chest->waist 且不旋转骨盆', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 2)

    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    const waistIdx = ctx.hierarchy.indexByNameLower.get('waist')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const armIdx = ctx.hierarchy.indexByNameLower.get('rightarm')!
    const itemIdx = ctx.hierarchy.indexByNameLower.get('rightitem')!

    const fkRest = solveSceneForwardKinematics(expanded.doc)
    const shoulderPos = findBonePos(fkRest, 'rightArm').worldPos
    const itemPos = findBonePos(fkRest, 'rightItem').worldPos
    const armReach = vec3Length(vec3Sub(itemPos, shoulderPos))

    // 1. 目标位于 60% 手臂伸展半径内（< 默认 75% 阈值）：仅手臂响应，chest 与 waist 保持零旋转
    const nearTarget: Vec3 = [shoulderPos[0], shoulderPos[1] - armReach * 0.45, -armReach * 0.35]
    const nearRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: nearTarget,
          torsoFollow: true,
          torsoStiffness: 0.3,
          reachThreshold: 0.75,
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 16 }
    )
    expect(quatCloseUpToSign(quatAt(nearRes.localQuats, chestIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(nearRes.localQuats, waistIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(nearRes.localQuats, armIdx), [0, 0, 0, 1], 1e-3)).toBe(false)

    // 2. 目标远超 75% 阈值：chest -> waist 平滑跟随，chest 主导且 pelvis 保持锚定不旋转
    const farTarget: Vec3 = [shoulderPos[0] - 8, shoulderPos[1] + 2, -armReach * 1.45]
    const lowStiffRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: farTarget,
          torsoFollow: true,
          torsoStiffness: 0.1,
          reachThreshold: 0.75,
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 16 }
    )
    const chestAngleLow = quatAngleDeg(quatAt(lowStiffRes.localQuats, chestIdx))
    const waistAngleLow = quatAngleDeg(quatAt(lowStiffRes.localQuats, waistIdx))
    expect(chestAngleLow).toBeGreaterThan(5)
    expect(waistAngleLow).toBeGreaterThan(2)
    expect(chestAngleLow).toBeGreaterThanOrEqual(waistAngleLow)
    expect(quatCloseUpToSign(quatAt(lowStiffRes.localQuats, pelvisIdx), [0, 0, 0, 1], 1e-6)).toBe(
      true
    )
    expect(lowStiffRes.worldPos[itemIdx * 3 + 2]).toBeLessThan(-armReach * 0.8)

    // 3. 更高 torsoStiffness 产生更克制的躯干跟随角度
    const highStiffRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: farTarget,
          torsoFollow: true,
          torsoStiffness: 0.9,
          reachThreshold: 0.75,
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 16 }
    )
    expect(quatAngleDeg(quatAt(highStiffRes.localQuats, chestIdx))).toBeLessThan(chestAngleLow)
  })

  it('躯干带转与骨盆下蹲期间 FbikLookAtConstraint 头部注视保持前向对准，且 24 骨全功能稳态保持零堆分配 < 0.5ms', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const lookTarget: Vec3 = [4, 24, -18]

    const res = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'pelvis',
          targetPos: [0, 9, 0],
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
          targetPos: [-6, 20, -14],
          torsoFollow: true,
          torsoStiffness: 0.25,
          reachThreshold: 0.75,
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 16,
        groundY: 0,
        lookAt: { targetPos: lookTarget, forwardAxis: [0, 0, -1], weight: 1 }
      }
    )

    const headIdx = ctx.headBoneIndex
    const headPos: Vec3 = [
      res.worldPos[headIdx * 3]!,
      res.worldPos[headIdx * 3 + 1]!,
      res.worldPos[headIdx * 3 + 2]!
    ]
    const headForward = vec3Normalize(quatRotateVec3(quatAt(res.worldQuats, headIdx), [0, 0, -1]))
    const toTarget = vec3Normalize(vec3Sub(lookTarget, headPos))
    expect(vec3Dot(headForward, toTarget)).toBeGreaterThan(0.98)

    // 24 骨全套（双腿 2-Bone IK + groundY + Torso Follow + LookAt）稳态零堆分配与耗时验证
    const benchDoc = buildBenchRig24Doc()
    const benchMeta = inferRigPhysicsMeta(benchDoc)
    const benchCtx = createFbikRigContext(benchDoc, benchMeta)
    const benchEffs: FbikEffector[] = [
      {
        boneName: 'pelvis',
        targetPos: [0, 9.5, 0],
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
        reachThreshold: 0.75,
        weight: 1
      }
    ]
    const benchWs = createFbikWorkspace(benchCtx.hierarchy.boneCount, benchEffs.length)
    const benchOpts = {
      workspace: benchWs,
      maxIterations: 16,
      groundY: 0,
      lookAt: { targetPos: [3, 25, -14] as Vec3, forwardAxis: [0, 0, -1] as Vec3, weight: 0.85 }
    }
    for (let w = 0; w < 500; w++) solveFullBodyIk(benchCtx, benchEffs, benchOpts)
    const perfNow = (): number =>
      (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now()
    const times: number[] = []
    for (let i = 0; i < 100; i++) {
      const t0 = perfNow()
      solveFullBodyIk(benchCtx, benchEffs, benchOpts)
      times.push(perfNow() - t0)
    }
    const ciBudgetFactor = (
      globalThis as { process?: { env?: Record<string, string | undefined> } }
    ).process?.env?.['CI']
      ? 6
      : 1
    times.sort((a, b) => a - b)
    expect(times[Math.floor(times.length / 2)]!).toBeLessThan(0.5 * ciBudgetFactor)
    for (let w = 0; w < 2000; w++) solveFullBodyIk(benchCtx, benchEffs, benchOpts)
    const g = globalThis as {
      gc?: () => void
      process?: { memoryUsage?: () => { heapUsed: number } }
    }
    g.gc?.()
    const h0 = g.process?.memoryUsage?.().heapUsed ?? 0
    for (let i = 0; i < 2000; i++) solveFullBodyIk(benchCtx, benchEffs, benchOpts)
    const h1 = g.process?.memoryUsage?.().heapUsed ?? 0
    if (g.process?.memoryUsage) expect(h1 - h0).toBeLessThan(128 * 1024)
  })

  it('Twist-Swing 解耦脊柱 Pass：收紧 TORSO_LIMIT、消除水平扭转寄生俯仰、零骨盆泄漏、溢出重分与双臂对称无偏置', () => {
    const alex = buildProceduralPlayerRigDocument('alex')
    const baseMeta = inferRigPhysicsMeta(alex)
    expect(baseMeta.jointLimits['body']).toEqual({
      min: [-25, -30, -18],
      max: [30, 30, 18],
      stiffness: 0.72
    })

    const expanded = expandSingleSegmentBendRig(alex, baseMeta, {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    expect(expanded.rigMeta.jointLimits['waist']).toEqual({
      min: [-25, -30, -18],
      max: [30, 30, 18],
      stiffness: 0.72
    })
    expect(expanded.rigMeta.jointLimits['chest']).toEqual({
      min: [-25, -30, -18],
      max: [30, 30, 18],
      stiffness: 0.72
    })

    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    const waistIdx = ctx.hierarchy.indexByNameLower.get('waist')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!

    // 1. 绕 Y 轴扭腰 45° / 60°（含 Alex 横向肩偏置）：XZ 偏航按 0.45:0.55 均分、寄生俯仰极低且 pelvis 零泄漏
    const fkRest = solveSceneForwardKinematics(expanded.doc)
    const shoulderRest = findBonePos(fkRest, 'rightArm').worldPos
    const itemRest = findBonePos(fkRest, 'rightItem').worldPos
    const forwardReachPt: Vec3 = [shoulderRest[0], shoulderRest[1], shoulderRest[2] - 11]
    const pivotY12: Vec3 = [0, 12, 0]
    for (const twistDeg of [45, 60]) {
      const qTwist = quatFromEuler([0, twistDeg, 0], 'ZYX')
      const rel = vec3Sub(forwardReachPt, pivotY12)
      const rotRel = quatRotateVec3(qTwist, rel)
      const targetPos: Vec3 = [
        pivotY12[0] + rotRel[0],
        pivotY12[1] + rotRel[1],
        pivotY12[2] + rotRel[2]
      ]
      const res = solveFullBodyIk(
        ctx,
        [
          {
            boneName: 'rightItem',
            targetPos,
            torsoFollow: true,
            torsoStiffness: 0.1,
            reachThreshold: 0.75,
            weight: 1
          }
        ],
        { workspace: ws, maxIterations: 32 }
      )
      expect(quatCloseUpToSign(quatAt(res.localQuats, pelvisIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
      const waistEuler = eulerFromQuat(quatAt(res.localQuats, waistIdx), ctx.eulerOrder)
      const chestEuler = eulerFromQuat(quatAt(res.localQuats, chestIdx), ctx.eulerOrder)
      expectEulerWithinLimit(waistEuler, expanded.rigMeta.jointLimits['waist']!, 1e-3)
      expectEulerWithinLimit(chestEuler, expanded.rigMeta.jointLimits['chest']!, 1e-3)
      // 胸椎与腰椎共同贡献 Yaw 且寄生俯仰保持低位
      expect(Math.abs(chestEuler[1])).toBeGreaterThan(10)
      expect(Math.abs(waistEuler[1])).toBeGreaterThan(8)
      expect(Math.abs(chestEuler[1])).toBeGreaterThanOrEqual(Math.abs(waistEuler[1]) - 1e-3)
      expect(Math.abs(waistEuler[0] + chestEuler[0])).toBeLessThan(8)
    }

    // 2. 双臂对称拖拽顺序无关：无论 [left, right] 或 [right, left]，脊柱不产生横向偏置
    const leftHandFwd: Vec3 = [-5.5, 26, -15]
    const rightHandFwd: Vec3 = [5.5, 26, -15]
    const resLR = solveFullBodyIk(
      ctx,
      [
        { boneName: 'leftItem', targetPos: leftHandFwd, torsoFollow: true, torsoStiffness: 0.1 },
        { boneName: 'rightItem', targetPos: rightHandFwd, torsoFollow: true, torsoStiffness: 0.1 }
      ],
      { workspace: ws, maxIterations: 32 }
    )
    const lrWaist = eulerFromQuat(quatAt(resLR.localQuats, waistIdx), ctx.eulerOrder)
    const lrChest = eulerFromQuat(quatAt(resLR.localQuats, chestIdx), ctx.eulerOrder)
    expect(Math.abs(lrWaist[1])).toBeLessThan(1e-3)
    expect(Math.abs(lrWaist[2])).toBeLessThan(1e-3)
    expect(Math.abs(lrChest[1])).toBeLessThan(1e-3)
    expect(Math.abs(lrChest[2])).toBeLessThan(1e-3)
    expect(lrWaist[0] + lrChest[0]).toBeGreaterThan(10)

    const resRL = solveFullBodyIk(
      ctx,
      [
        { boneName: 'rightItem', targetPos: rightHandFwd, torsoFollow: true, torsoStiffness: 0.1 },
        { boneName: 'leftItem', targetPos: leftHandFwd, torsoFollow: true, torsoStiffness: 0.1 }
      ],
      { workspace: ws, maxIterations: 32 }
    )
    const rlChest = eulerFromQuat(quatAt(resRL.localQuats, chestIdx), ctx.eulerOrder)
    expect(rlChest[0]).toBeCloseTo(lrChest[0], 4)

    // 3. 拖拽骨盆配合钉住双臂时，waist 与 chest 协同俯仰保持钉住手部且骨盆不产生额外旋转
    const leftRest = findBonePos(fkRest, 'leftItem').worldPos
    const pelvisDragRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'pelvis',
          targetPos: [0, 10, 5],
          pinTranslation: true,
          chainLength: 0,
          weight: 1
        },
        { boneName: 'rightItem', targetPos: itemRest, chainLength: 2, weight: 0.9 },
        { boneName: 'leftItem', targetPos: leftRest, chainLength: 2, weight: 0.9 }
      ],
      { workspace: ws, maxIterations: 32 }
    )
    expect(quatCloseUpToSign(quatAt(pelvisDragRes.localQuats, pelvisIdx), [0, 0, 0, 1], 1e-6)).toBe(
      true
    )
    const dragChestEuler = eulerFromQuat(quatAt(pelvisDragRes.localQuats, chestIdx), ctx.eulerOrder)
    const dragWaistEuler = eulerFromQuat(quatAt(pelvisDragRes.localQuats, waistIdx), ctx.eulerOrder)
    expect(Math.abs(dragChestEuler[0]) + Math.abs(dragWaistEuler[0])).toBeGreaterThan(5)

    // 4. 限位溢出重分：当 chest 扭转上限收紧至 12° 时，剩余偏航角自动溢出重分至 waist（> 18°）
    const tightChestMeta: RigPhysicsMeta = {
      ...expanded.rigMeta,
      jointLimits: {
        ...expanded.rigMeta.jointLimits,
        chest: { min: [-25, -12, -18], max: [30, 12, 18], stiffness: 0.72 }
      }
    }
    const tightCtx = createFbikRigContext(expanded.doc, tightChestMeta)
    const tightWs = createFbikWorkspace(tightCtx.hierarchy.boneCount, 2)
    const q45 = quatFromEuler([0, 45, 0], 'ZYX')
    const rel45 = vec3Sub(forwardReachPt, pivotY12)
    const rot45 = quatRotateVec3(q45, rel45)
    const tightRes = solveFullBodyIk(
      tightCtx,
      [
        {
          boneName: 'rightItem',
          targetPos: [pivotY12[0] + rot45[0], pivotY12[1] + rot45[1], pivotY12[2] + rot45[2]],
          torsoFollow: true,
          torsoStiffness: 0.1,
          reachThreshold: 0.75,
          weight: 1
        }
      ],
      { workspace: tightWs, maxIterations: 32 }
    )
    const tightChestEuler = eulerFromQuat(
      quatAt(tightRes.localQuats, chestIdx),
      tightCtx.eulerOrder
    )
    const tightWaistEuler = eulerFromQuat(
      quatAt(tightRes.localQuats, waistIdx),
      tightCtx.eulerOrder
    )
    expect(Math.abs(tightChestEuler[1])).toBeLessThanOrEqual(12 + 1e-3)
    expect(Math.abs(tightWaistEuler[1])).toBeGreaterThan(22)
  })

  it('三段拆分下双骨手臂解析 IK + Warm-Start 连续扫掠无跳变，并支持主动胸口导向/扭转、骨盆扭胯贴地与无侧倾头部视线', () => {
    const alex = buildProceduralPlayerRigDocument('alex')
    const expanded = expandSingleSegmentBendRig(alex, inferRigPhysicsMeta(alex), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    const waistIdx = ctx.hierarchy.indexByNameLower.get('waist')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const headIdx = ctx.hierarchy.indexByNameLower.get('head')!
    const armIdx = ctx.hierarchy.indexByNameLower.get('rightarm')!
    const forearmIdx = ctx.hierarchy.indexByNameLower.get('rightforearm')!
    const leftLegIdx = ctx.hierarchy.indexByNameLower.get('leftshin')!

    // 1. 连续 24 帧扫掠手臂（2-bone 解析 IK + 极向量 + Torso Follow + Warm-Start）：任意相邻两帧骨骼角跳变 < 20°
    const warmPos = new Float64Array(ctx.restLocalPos)
    const warmQuats = new Float64Array(ctx.restLocalQuats)
    let prevArmQ: Vec4 | null = null
    let prevChestQ: Vec4 | null = null
    for (let s = 0; s < 24; s++) {
      const t = s / 23
      const targetPos: Vec3 = [5 - t * 14, 18 + Math.sin(t * Math.PI) * 5, -6 - t * 9]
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
            torsoStiffness: 0.35,
            reachThreshold: 0.75,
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
      const curArmQ = quatAt(res.localQuats, armIdx)
      const curChestQ = quatAt(res.localQuats, chestIdx)
      const forearmEuler = eulerFromQuat(quatAt(res.localQuats, forearmIdx), ctx.eulerOrder)
      expect(forearmEuler[0]).toBeGreaterThanOrEqual(-1)
      if (prevArmQ && prevChestQ) {
        const dArm = quatAngleDeg(
          quatMultiply(curArmQ, [-prevArmQ[0], -prevArmQ[1], -prevArmQ[2], prevArmQ[3]])
        )
        const dChest = quatAngleDeg(
          quatMultiply(curChestQ, [-prevChestQ[0], -prevChestQ[1], -prevChestQ[2], prevChestQ[3]])
        )
        expect(dArm).toBeLessThan(26)
        expect(dChest).toBeLessThan(15)
      }
      prevArmQ = curArmQ
      prevChestQ = curChestQ
    }

    // 2. 主动胸口导向（torsoAim.targetPos）与扭转/侧倾（deltaEulerDeg）均按胸腰分配且无寄生滚转
    const aimRes = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 24,
      torsoAim: { targetPos: [14, 19, -12], weight: 1 }
    })
    const aimChest = eulerFromQuat(quatAt(aimRes.localQuats, chestIdx), ctx.eulerOrder)
    const aimWaist = eulerFromQuat(quatAt(aimRes.localQuats, waistIdx), ctx.eulerOrder)
    expect(Math.abs(aimChest[1])).toBeGreaterThan(10)
    expect(Math.abs(aimWaist[1])).toBeGreaterThan(8)
    expect(Math.abs(aimChest[2] + aimWaist[2])).toBeLessThan(4)

    const twistRes = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 16,
      torsoAim: { deltaEulerDeg: [0, 42, -14], weight: 1 }
    })
    const twChest = eulerFromQuat(quatAt(twistRes.localQuats, chestIdx), ctx.eulerOrder)
    const twWaist = eulerFromQuat(quatAt(twistRes.localQuats, waistIdx), ctx.eulerOrder)
    expect(twChest[1] + twWaist[1]).toBeGreaterThan(35)
    expect(twChest[2] + twWaist[2]).toBeLessThan(-10)

    // 3. 主动骨盆扭胯（pelvisRotate）配合双腿贴地 IK：骨盆转体且腿部协同解算不漂浮
    const pelRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'pelvis',
          targetPos: [0, 12, 0],
          pinTranslation: true,
          chainLength: 0,
          weight: 1
        },
        {
          boneName: 'leftShin',
          targetPos: [-2, 6, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          floorY: 0,
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 24,
        groundY: 0,
        pelvisRotate: { deltaEulerDeg: [0, 26, 0], weight: 1 }
      }
    )
    const pelEuler = eulerFromQuat(quatAt(pelRes.localQuats, pelvisIdx), ctx.eulerOrder)
    expect(pelEuler[1]).toBeGreaterThan(20)
    expect(Math.abs(pelRes.worldPos[leftLegIdx * 3 + 1]! - 6)).toBeLessThan(1.5)

    // 4. 世界 Y-Up 稳定头部视线（含轻微胸椎联动）：对准目标且寄生歪头 Roll < 3°
    const lookTarget: Vec3 = [12, 27, -12]
    const headRes = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 24,
      lookAt: { targetPos: lookTarget, forwardAxis: [0, 0, -1], weight: 1, chestFollowWeight: 0.2 }
    })
    const headPos: Vec3 = [
      headRes.worldPos[headIdx * 3]!,
      headRes.worldPos[headIdx * 3 + 1]!,
      headRes.worldPos[headIdx * 3 + 2]!
    ]
    const headFwd = vec3Normalize(quatRotateVec3(quatAt(headRes.worldQuats, headIdx), [0, 0, -1]))
    expect(vec3Dot(headFwd, vec3Normalize(vec3Sub(lookTarget, headPos)))).toBeGreaterThan(0.98)
    const headEuler = eulerFromQuat(quatAt(headRes.localQuats, headIdx), ctx.eulerOrder)
    expect(Math.abs(headEuler[2])).toBeLessThan(3)
    const followChest = eulerFromQuat(quatAt(headRes.localQuats, chestIdx), ctx.eulerOrder)
    expect(Math.abs(followChest[1])).toBeGreaterThan(3)
  })
})

describe('IK isolation, pole continuity, Swing-Twist & elastic spine recovery', () => {
  it('assigns [0, 1, 0] twist axis to head and isolates default lookAt to head without compounding chest rotation', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const headSpec = ctx.limitSpecs[ctx.headBoneIndex]
    expect(headSpec?.axisX).toBe(0)
    expect(headSpec?.axisY).toBe(1)
    expect(headSpec?.axisZ).toBe(0)

    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 1)
    const waistIdx = ctx.hierarchy.indexByNameLower.get('waist')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    const lookRes = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 32,
      lookAt: { targetPos: [15, 28, -10], forwardAxis: [0, 0, -1], weight: 1 }
    })
    expect(quatCloseUpToSign(quatAt(lookRes.localQuats, waistIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(lookRes.localQuats, chestIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(lookRes.localQuats, pelvisIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatAngleDeg(quatAt(lookRes.localQuats, ctx.headBoneIndex))).toBeGreaterThan(30)

    // With explicit chestFollowWeight, spine share applies once rather than compounding across 32 iterations
    const res8 = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 8,
      lookAt: {
        targetPos: [15, 28, -10],
        forwardAxis: [0, 0, -1],
        weight: 1,
        chestFollowWeight: 0.25
      }
    })
    const res32 = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 32,
      lookAt: {
        targetPos: [15, 28, -10],
        forwardAxis: [0, 0, -1],
        weight: 1,
        chestFollowWeight: 0.25
      }
    })
    const chest8 = quatAngleDeg(quatAt(res8.localQuats, chestIdx))
    const chest32 = quatAngleDeg(quatAt(res32.localQuats, chestIdx))
    expect(chest8).toBeGreaterThan(3)
    expect(chest8).toBeLessThan(20)
    expect(Math.abs(chest32 - chest8)).toBeLessThan(0.1)
  })

  it('produces zero knee bend and zero pelvis jump when activating on a straight-leg standing pose', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 3)

    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    const leftThighIdx = ctx.hierarchy.indexByNameLower.get('leftthigh')!
    const leftShinIdx = ctx.hierarchy.indexByNameLower.get('leftshin')!
    const rightThighIdx = ctx.hierarchy.indexByNameLower.get('rightthigh')!
    const rightShinIdx = ctx.hierarchy.indexByNameLower.get('rightshin')!

    const res = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'pelvis',
          targetPos: [0, 12, 0],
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
      ],
      { workspace: ws, maxIterations: 16, groundY: 0 }
    )

    expect(res.worldPos[pelvisIdx * 3 + 1]).toBeCloseTo(12, 5)
    expect(quatCloseUpToSign(quatAt(res.localQuats, leftThighIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(res.localQuats, leftShinIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(res.localQuats, rightThighIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
    expect(quatCloseUpToSign(quatAt(res.localQuats, rightShinIdx), [0, 0, 0, 1], 1e-6)).toBe(true)
  })

  it('skips hinge twist re-alignment when pre-step residual is within tolerance', () => {
    const qUpperCur = quatFromEuler([-30, 25, 15], 'ZYX')
    const qLowerCur = quatFromEuler([45, 0, 0], 'ZYX')
    const v1 = quatRotateVec3(qUpperCur, [0, -5, 0])
    const v2 = quatRotateVec3(quatMultiply(qUpperCur, qLowerCur), [0, -5, 0])
    const rootPos: Vec3 = [5, 22, 0]
    const midPos: Vec3 = [rootPos[0] + v1[0], rootPos[1] + v1[1], rootPos[2] + v1[2]]
    const endPos: Vec3 = [midPos[0] + v2[0], midPos[1] + v2[1], midPos[2] + v2[2]]
    const uDir = vec3Normalize(vec3Sub(endPos, rootPos))
    const currentPlanePole = vec3Normalize(vec3Sub(v1, vec3Scale(uDir, vec3Dot(v1, uDir))))
    const res = solveTwoBoneIk({
      rootPos,
      midPos,
      endPos,
      targetPos: endPos,
      poleVector: currentPlanePole,
      upperCurrentWorldQuat: qUpperCur,
      lowerCurrentWorldQuat: quatMultiply(qUpperCur, qLowerCur),
      lowerLimit: { min: [0, -10, -10], max: [120, 10, 10] }
    })
    expect(quatCloseUpToSign(res.upperWorldQuat, qUpperCur, 1e-4)).toBe(true)
  })

  it('rotates local-space pole vectors with chest/pelvis yaw and smoothly traverses collinear pole without 180-deg flip', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 2)

    // Rotate chest 180 deg via initialLocalQuats so local [0,0,1] maps to world [0,0,-1]
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const elbowIdx = ctx.hierarchy.indexByNameLower.get('rightforearm')!
    const initQuats = new Float64Array(ctx.restLocalQuats)
    const q180 = quatFromEuler([0, 180, 0], ctx.eulerOrder)
    initQuats.set(q180, chestIdx * 4)
    const res180 = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightHand',
          targetPos: [-5, 17, 4],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, 1],
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 16, initialLocalQuats: initQuats }
    )
    // Behind rotated chest is now -Z in world space
    expect(res180.worldPos[elbowIdx * 3 + 2]).toBeLessThan(-0.5)

    // Continuous overhead / cross-body / pole-collinear sweep with prevBendDir in solveTwoBoneIk
    const rootPos: Vec3 = [5, 22, 0]
    let midPos: Vec3 = [5, 17, 0.5]
    let endPos: Vec3 = [5, 12, 0]
    let qUp: Vec4 = [0, 0, 0, 1]
    let qLow: Vec4 = [0, 0, 0, 1]
    let prevBendDir: Vec3 | undefined
    let prevMid: Vec3 | undefined
    for (let s = 0; s <= 36; s++) {
      const a = -0.9 + (s / 36) * 2.4
      const targetPos: Vec3 = [5 - Math.sin(a) * 4, 22 - Math.cos(a) * 6, -4 + (s / 36) * 8]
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
      if (prevMid) {
        expect(vec3Length(vec3Sub(r.solvedMidPos, prevMid))).toBeLessThan(2.5)
      }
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

  it('engages yaw-first torso follow above 88% reach and elastically recovers spine upright on retraction', () => {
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
    const shoulder = findBonePos(fkRest, 'rightArm').worldPos
    const itemRest = findBonePos(fkRest, 'rightItem').worldPos
    const armReach = vec3Length(vec3Sub(itemRest, shoulder))

    // At 85% reach (inside default 88% deadzone), spine remains completely upright
    const res85 = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: [shoulder[0] - armReach * 0.85, shoulder[1], shoulder[2]],
          torsoFollow: true,
          torsoStiffness: 0.2,
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 16 }
    )
    expect(quatAngleDeg(quatAt(res85.localQuats, chestIdx))).toBeLessThan(1e-4)
    expect(quatAngleDeg(quatAt(res85.localQuats, waistIdx))).toBeLessThan(1e-4)

    // Pull far laterally to rotate torso, then retract inside deadzone under warm-start
    const pullRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: [shoulder[0] - armReach * 1.4, shoulder[1] + 1, shoulder[2] - 4],
          torsoFollow: true,
          torsoStiffness: 0.2,
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 24 }
    )
    expect(quatAngleDeg(quatAt(pullRes.localQuats, chestIdx))).toBeGreaterThan(8)
    const pullPos = new Float64Array(pullRes.localPos)
    const pullQuats = new Float64Array(pullRes.localQuats)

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
        initialLocalPos: pullPos,
        initialLocalQuats: pullQuats
      }
    )
    expect(quatAngleDeg(quatAt(retractRes.localQuats, chestIdx))).toBeLessThan(0.5)
    expect(quatAngleDeg(quatAt(retractRes.localQuats, waistIdx))).toBeLessThan(0.5)

    // With 2-bone arm already reaching target on iteration 0, retracting bent spine still runs until spine settles upright
    const twoBoneRestRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: itemRest,
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, 1],
          torsoFollow: true,
          torsoStiffness: 0.2,
          weight: 1
        }
      ],
      { workspace: ws, maxIterations: 24 }
    )
    expect(twoBoneRestRes.iterations).toBe(1)

    const twoBoneRetractRes = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'rightItem',
          targetPos: [shoulder[0], shoulder[1] - armReach * 0.6, shoulder[2] - armReach * 0.4],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, 1],
          torsoFollow: true,
          torsoStiffness: 0.2,
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 24,
        initialLocalPos: pullPos,
        initialLocalQuats: pullQuats
      }
    )
    expect(twoBoneRetractRes.iterations).toBeGreaterThan(1)
    expect(twoBoneRetractRes.maxResidual).toBeLessThan(1e-3)
    expect(quatAngleDeg(quatAt(twoBoneRetractRes.localQuats, chestIdx))).toBeLessThan(0.2)
    expect(quatAngleDeg(quatAt(twoBoneRetractRes.localQuats, waistIdx))).toBeLessThan(0.2)
  })

  it('traverses 360-deg pole-collinear orbits in FBIK and solveTwoBoneIk without > 45-deg snap', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const fk = solveSceneForwardKinematics(expanded.doc)
    const uIdx = ctx.hierarchy.indexByNameLower.get('rightarm')!
    const effIdx = ctx.hierarchy.indexByNameLower.get('rightitem')!
    const lIdx = ctx.hierarchy.parentIndices[effIdx]!
    const uPos = findBonePos(fk, 'rightArm').worldPos
    const hPos = findBonePos(fk, 'rightItem').worldPos
    const reach = vec3Length(vec3Sub(hPos, uPos)) * 0.72

    const quatStepDeg = (a: Vec4, b: Vec4): number => {
      const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
      return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI
    }
    const runSweep = (
      warm: boolean,
      plane: (rad: number, r: number) => Vec3,
      pole: Vec3,
      opts?: { readonly radius?: number; readonly maxIterations?: number }
    ): void => {
      const rUse = opts?.radius ?? reach
      const itersUse = opts?.maxIterations ?? 16
      let prevU: Vec4 | null = null
      let prevL: Vec4 | null = null
      let localPos: Float64Array | undefined
      let localQuats: Float64Array | undefined
      for (let deg = 0; deg <= 360; deg += 3) {
        const off = plane((deg * Math.PI) / 180, rUse)
        const res = solveFullBodyIk(
          ctx,
          [
            {
              boneName: 'rightItem',
              solverMode: 'two_bone',
              targetPos: [uPos[0] + off[0], uPos[1] + off[1], uPos[2] + off[2]],
              poleVector: pole,
              chainLength: 2,
              torsoFollow: false
            }
          ],
          {
            workspace: ws,
            maxIterations: itersUse,
            ...(warm && localPos
              ? { initialLocalPos: localPos, initialLocalQuats: localQuats }
              : {})
          }
        )
        if (warm) {
          localPos = new Float64Array(res.localPos)
          localQuats = new Float64Array(res.localQuats)
        }
        const curU = quatAt(res.worldQuats, uIdx)
        const curL = quatAt(res.worldQuats, lIdx)
        if (prevU && prevL) {
          expect(quatStepDeg(prevU, curU)).toBeLessThan(45)
          expect(quatStepDeg(prevL, curL)).toBeLessThan(45)
        }
        prevU = curU
        prevL = curL
      }
    }

    runSweep(true, (rad, r) => [0, r * Math.sin(rad), r * Math.cos(rad)], [0, 0, 1])
    runSweep(false, (rad, r) => [0, r * Math.sin(rad), r * Math.cos(rad)], [0, 0, 1])
    runSweep(false, (rad, r) => [0, r * Math.sin(rad), r * Math.cos(rad)], [0, 0, 1], {
      radius: 9,
      maxIterations: 32
    })
    runSweep(true, (rad, r) => [r * Math.cos(rad), r * Math.sin(rad), 0.05], [0, 0, 1])
    runSweep(false, (rad, r) => [r * Math.cos(rad), r * Math.sin(rad), 0.05], [0, 0, 1], {
      radius: 9,
      maxIterations: 32
    })
    runSweep(true, (rad, r) => [r * Math.sin(rad), r * Math.cos(rad), 0.01], [0, 1, 0])
    runSweep(true, (rad, r) => [r * Math.cos(rad), r * Math.sin(rad), 0.01], [1, 0, 0])

    const rootPos: Vec3 = [0, 10, 0]
    let curMid: Vec3 = [0, 6, 0.2]
    let curEnd: Vec3 = [0, 2, 0]
    const pole: Vec3 = [0, 1, 0]
    let prevDir: Vec3 | undefined
    let prevUp: Vec4 | undefined
    let prevLow: Vec4 | undefined
    let prevBend: Vec3 | undefined
    for (let deg = 0; deg <= 180; deg += 2) {
      const rad = (deg * Math.PI) / 180
      const res = solveTwoBoneIk({
        rootPos,
        midPos: curMid,
        endPos: curEnd,
        targetPos: [0, 10 + 6 * Math.cos(rad), 6 * Math.sin(rad)],
        poleVector: pole,
        prevBendDir: prevDir,
        upperCurrentWorldQuat: prevUp,
        lowerCurrentWorldQuat: prevLow
      })
      const bend = vec3Normalize(vec3Sub(res.solvedMidPos, rootPos))
      if (prevUp && prevBend) {
        expect(quatStepDeg(prevUp, res.upperWorldQuat)).toBeLessThan(45)
        const bendAngle = (Math.acos(Math.min(1, vec3Dot(prevBend, bend))) * 180) / Math.PI
        expect(bendAngle).toBeLessThan(35)
      }
      curMid = res.solvedMidPos
      curEnd = res.solvedEndPos
      prevUp = res.upperWorldQuat
      prevLow = res.lowerWorldQuat
      prevBend = bend
      prevDir = vec3Sub(res.solvedMidPos, rootPos)
    }
    const cold0 = solveTwoBoneIk({
      rootPos,
      midPos: [0, 6, 0.2],
      endPos: [0, 2, 0],
      targetPos: [0, 16, 0],
      poleVector: pole
    })
    const cold2 = solveTwoBoneIk({
      rootPos,
      midPos: [0, 6, 0.2],
      endPos: [0, 2, 0],
      targetPos: [0, 10 + 6 * Math.cos((2 * Math.PI) / 180), 6 * Math.sin((2 * Math.PI) / 180)],
      poleVector: pole
    })
    expect(quatStepDeg(cold0.upperWorldQuat, cold2.upperWorldQuat)).toBeLessThan(45)
  })

  it('prevents multi-frame warm-start compounding on head LookAt when chestFollowWeight > 0', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const waistIdx = ctx.hierarchy.indexByNameLower.get('waist')!
    const headIdx = ctx.headBoneIndex
    const quatStepDeg = (a: Vec4, b: Vec4): number => {
      const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
      return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI
    }
    const lookAt = { targetPos: [14, 28, -12] as Vec3, weight: 1, chestFollowWeight: 0.25 }
    const cold = solveFullBodyIk(ctx, [], { workspace: ws, maxIterations: 16, lookAt })
    const coldChest = quatAt(cold.localQuats, chestIdx)
    const coldWaist = quatAt(cold.localQuats, waistIdx)
    const coldHead = quatAt(cold.worldQuats, headIdx)

    let localPos = new Float64Array(cold.localPos)
    let localQuats = new Float64Array(cold.localQuats)
    for (let f = 1; f <= 20; f++) {
      const res = solveFullBodyIk(ctx, [], {
        workspace: ws,
        maxIterations: 16,
        initialLocalPos: localPos,
        initialLocalQuats: localQuats,
        lookAt
      })
      localPos = new Float64Array(res.localPos)
      localQuats = new Float64Array(res.localQuats)
      expect(quatStepDeg(coldChest, quatAt(res.localQuats, chestIdx))).toBeLessThan(0.05)
      expect(quatStepDeg(coldWaist, quatAt(res.localQuats, waistIdx))).toBeLessThan(0.05)
      expect(quatStepDeg(coldHead, quatAt(res.worldQuats, headIdx))).toBeLessThan(0.05)
    }
  })
})

function quatAt(buf: Float64Array, boneIdx: number): Vec4 {
  return [buf[boneIdx * 4]!, buf[boneIdx * 4 + 1]!, buf[boneIdx * 4 + 2]!, buf[boneIdx * 4 + 3]!]
}

function quatAngleDeg(q: Vec4): number {
  const n = quatNormalize(q)
  return (2 * Math.acos(Math.min(1, Math.abs(n[3]))) * 180) / Math.PI
}

function expectSwingTwistWithinLimit(q: Vec4, axis: Vec3, limit: RigJointLimit, tol = 1e-4): void {
  const normAxis = vec3Normalize(axis)
  const { swing, twist } = decomposeSwingTwist(q, normAxis)
  const twistDot = twist[0] * normAxis[0] + twist[1] * normAxis[1] + twist[2] * normAxis[2]
  const rawT = (2 * Math.atan2(twistDot, twist[3]) * 180) / Math.PI
  const wrapT = ((((rawT + 180) % 360) + 360) % 360) - 180
  const tDeg = wrapT === -180 && rawT > 0 ? 180 : wrapT
  const tMin =
    normAxis[0] * (normAxis[0] < 0 ? limit.max[0] : limit.min[0]) +
    normAxis[1] * (normAxis[1] < 0 ? limit.max[1] : limit.min[1]) +
    normAxis[2] * (normAxis[2] < 0 ? limit.max[2] : limit.min[2])
  const tMax =
    normAxis[0] * (normAxis[0] >= 0 ? limit.max[0] : limit.min[0]) +
    normAxis[1] * (normAxis[1] >= 0 ? limit.max[1] : limit.min[1]) +
    normAxis[2] * (normAxis[2] >= 0 ? limit.max[2] : limit.min[2])
  expect(tDeg).toBeGreaterThanOrEqual(tMin - tol)
  expect(tDeg).toBeLessThanOrEqual(tMax + tol)
  const sLen = Math.hypot(swing[0], swing[1], swing[2])
  const sAngDeg = sLen <= 1e-12 ? 0 : (2 * Math.atan2(sLen, swing[3]) * 180) / Math.PI
  const su = sLen <= 1e-12 ? 0 : (swing[0] / sLen) * sAngDeg
  const sv = sLen <= 1e-12 ? 0 : (swing[2] / sLen) * sAngDeg
  expect(su).toBeGreaterThanOrEqual(limit.min[0] - tol)
  expect(su).toBeLessThanOrEqual(limit.max[0] + tol)
  expect(sv).toBeGreaterThanOrEqual(limit.min[2] - tol)
  expect(sv).toBeLessThanOrEqual(limit.max[2] + tol)
}

describe('FbikChestPullConstraint cooperative torso pull', () => {
  const maxLocalDelta = (a: Float64Array, b: Float64Array): number => {
    let m = 0
    for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!))
    return m
  }

  it('zero-jump at delta=0 and smooth proportional small drag without flip', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)

    const zeroPull: FbikChestPullConstraint = {
      targetWorldPos: [0, 20, 0],
      initialLeftFootWorldPos: [-2, 0, 0],
      initialRightFootWorldPos: [2, 0, 0]
    }
    const zeroRes = solveFullBodyIk(ctx, [], {
      workspace: ws,
      chestPull: zeroPull
    })
    expect(maxLocalDelta(zeroRes.localPos, ctx.restLocalPos)).toBeLessThan(1e-4)
    expect(maxLocalDelta(zeroRes.localQuats, ctx.restLocalQuats)).toBeLessThan(1e-4)

    const microRes = solveFullBodyIk(ctx, [], {
      workspace: ws,
      chestPull: {
        targetWorldPos: [0, 20, -0.08],
        initialLeftFootWorldPos: [-2, 0, 0],
        initialRightFootWorldPos: [2, 0, 0]
      }
    })
    const spineIdx = ctx.hierarchy.indexByNameLower.get('spine')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    expect(quatAngleDeg(quatAt(microRes.localQuats, spineIdx))).toBeLessThan(3)
    expect(quatAngleDeg(quatAt(microRes.localQuats, chestIdx))).toBeLessThan(3)
    expect(microRes.worldPos[chestIdx * 3 + 2]!).toBeLessThan(-0.01)
  })

  it('default mode bends waist+chest cooperatively within limits, overflows to pelvis, flexes grounded unpinned legs and lifts beyond reach', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    const spineIdx = ctx.hierarchy.indexByNameLower.get('spine')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    const lShinIdx = ctx.hierarchy.indexByNameLower.get('leftshin')!
    const lFootIdx = ctx.hierarchy.indexByNameLower.get('leftfoot')!
    const rFootIdx = ctx.hierarchy.indexByNameLower.get('rightfoot')!

    const squatPull = solveFullBodyIk(ctx, [], {
      workspace: ws,
      groundY: 0,
      chestPull: {
        targetWorldPos: [0, 15, -5],
        initialLeftFootWorldPos: [-2, 0, 0],
        initialRightFootWorldPos: [2, 0, 0]
      }
    })
    expect(quatAngleDeg(quatAt(squatPull.localQuats, spineIdx))).toBeGreaterThan(2)
    expect(quatAngleDeg(quatAt(squatPull.localQuats, chestIdx))).toBeGreaterThan(2)
    expectSwingTwistWithinLimit(
      quatAt(squatPull.localQuats, spineIdx),
      [0, 1, 0],
      meta.jointLimits['spine']!
    )
    expectSwingTwistWithinLimit(
      quatAt(squatPull.localQuats, chestIdx),
      [0, 1, 0],
      meta.jointLimits['chest']!
    )
    expect(squatPull.worldPos[pelvisIdx * 3 + 1]!).toBeLessThan(11.5)
    expect(squatPull.worldPos[lShinIdx * 3 + 2]!).toBeLessThan(-0.5)
    expect(
      Math.hypot(
        squatPull.worldPos[lFootIdx * 3]! + 2,
        squatPull.worldPos[lFootIdx * 3 + 1]!,
        squatPull.worldPos[lFootIdx * 3 + 2]!
      )
    ).toBeLessThan(0.25)
    expect(
      Math.hypot(
        squatPull.worldPos[rFootIdx * 3]! - 2,
        squatPull.worldPos[rFootIdx * 3 + 1]!,
        squatPull.worldPos[rFootIdx * 3 + 2]!
      )
    ).toBeLessThan(0.25)

    // Large upward pull beyond leg reach: unpinned legs must NOT block pelvis and must lift smoothly
    const liftPull = solveFullBodyIk(ctx, [], {
      workspace: ws,
      groundY: 0,
      chestPull: {
        targetWorldPos: [0, 34, -2],
        initialLeftFootWorldPos: [-2, 0, 0],
        initialRightFootWorldPos: [2, 0, 0]
      }
    })
    expect(liftPull.worldPos[pelvisIdx * 3 + 1]!).toBeGreaterThan(18)
    expect(liftPull.worldPos[lFootIdx * 3 + 1]!).toBeGreaterThan(4)
    expect(liftPull.worldPos[rFootIdx * 3 + 1]!).toBeGreaterThan(4)
  })

  it('keeps explicitly pinned foot locked while unpinned foot follows pelvis overflow', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const pelvisIdx = ctx.hierarchy.indexByNameLower.get('pelvis')!
    const lFootIdx = ctx.hierarchy.indexByNameLower.get('leftfoot')!

    const res = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'leftFoot',
          targetPos: [-2, 0, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          pinRotation: true,
          floorY: 0,
          weight: 1
        }
      ],
      {
        workspace: ws,
        groundY: 0,
        chestPull: {
          targetWorldPos: [0, 28, 0],
          leftFootPinned: true,
          rightFootPinned: false,
          initialLeftFootWorldPos: [-2, 0, 0],
          initialRightFootWorldPos: [2, 0, 0]
        }
      }
    )
    expect(
      Math.hypot(
        res.worldPos[lFootIdx * 3]! + 2,
        res.worldPos[lFootIdx * 3 + 1]!,
        res.worldPos[lFootIdx * 3 + 2]!
      )
    ).toBeLessThan(0.25)
    expect(res.worldPos[pelvisIdx * 3 + 1]!).toBeLessThan(12.2)
  })

  it('Alt lockPelvisAndLegs=true strictly freezes pelvis and all leg bones at zero delta', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const freezeBones = [
      'pelvis',
      'leftThigh',
      'leftShin',
      'leftFoot',
      'rightThigh',
      'rightShin',
      'rightFoot'
    ]

    const res = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'leftFoot',
          targetPos: [-2, 2, -2],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          weight: 1
        }
      ],
      {
        workspace: ws,
        chestPull: {
          targetWorldPos: [0, 14, -14],
          lockPelvisAndLegs: true,
          initialLeftFootWorldPos: [-2, 0, 0],
          initialRightFootWorldPos: [2, 0, 0]
        }
      }
    )
    for (const bName of freezeBones) {
      const idx = ctx.hierarchy.indexByNameLower.get(bName.toLowerCase())!
      for (let k = 0; k < 3; k++) {
        expect(Math.abs(res.localPos[idx * 3 + k]! - ctx.restLocalPos[idx * 3 + k]!)).toBeLessThan(
          1e-6
        )
      }
      for (let k = 0; k < 4; k++) {
        expect(
          Math.abs(res.localQuats[idx * 4 + k]! - ctx.restLocalQuats[idx * 4 + k]!)
        ).toBeLessThan(1e-6)
      }
    }
    const spineIdx = ctx.hierarchy.indexByNameLower.get('spine')!
    const chestIdx = ctx.hierarchy.indexByNameLower.get('chest')!
    expect(quatAngleDeg(quatAt(res.localQuats, spineIdx))).toBeGreaterThan(5)
    expect(quatAngleDeg(quatAt(res.localQuats, chestIdx))).toBeGreaterThan(5)
    expectSwingTwistWithinLimit(
      quatAt(res.localQuats, spineIdx),
      [0, 1, 0],
      meta.jointLimits['spine']!
    )
    expectSwingTwistWithinLimit(
      quatAt(res.localQuats, chestIdx),
      [0, 1, 0],
      meta.jointLimits['chest']!
    )
  })

  it('preserves pinned hand target while leaving unpinned arm local rotations completely untouched', () => {
    const doc = buildHumanoid14Doc()
    const meta = inferRigPhysicsMeta(doc)
    const ctx = createFbikRigContext(doc, meta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)
    const lHandIdx = ctx.hierarchy.indexByNameLower.get('lefthand')!
    const rArmIdx = ctx.hierarchy.indexByNameLower.get('rightarm')!
    const rForearmIdx = ctx.hierarchy.indexByNameLower.get('rightforearm')!

    const res = solveFullBodyIk(
      ctx,
      [
        {
          boneName: 'leftHand',
          targetPos: [-5, 13.5, -1],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, 1],
          weight: 1
        }
      ],
      {
        workspace: ws,
        maxIterations: 24,
        chestPull: {
          targetWorldPos: [1, 18.5, -2.5],
          leftHandPinned: true,
          rightHandPinned: false,
          initialLeftFootWorldPos: [-2, 0, 0],
          initialRightFootWorldPos: [2, 0, 0]
        }
      }
    )
    expect(
      Math.hypot(
        res.worldPos[lHandIdx * 3]! + 5,
        res.worldPos[lHandIdx * 3 + 1]! - 13.5,
        res.worldPos[lHandIdx * 3 + 2]! + 1
      )
    ).toBeLessThan(0.2)
    for (const idx of [rArmIdx, rForearmIdx]) {
      for (let k = 0; k < 4; k++) {
        expect(
          Math.abs(res.localQuats[idx * 4 + k]! - ctx.restLocalQuats[idx * 4 + k]!)
        ).toBeLessThan(1e-6)
      }
    }
  })

  it('chest_move enforces groundY+0.5 with unpinned feet, bends unsplit 6-bone body forward, and clamps pinned hand sphere reach', () => {
    // 1. 未钉住双脚时向下牵引胸口：骨盆严格受 groundY + 0.5 下界保护且膝盖朝前(-Z)弯折不穿地
    const doc14 = buildHumanoid14Doc()
    const meta14 = inferRigPhysicsMeta(doc14)
    const ctx14 = createFbikRigContext(doc14, meta14)
    const ws14 = createFbikWorkspace(ctx14.hierarchy.boneCount, 4)
    const resLow = solveFullBodyIk(ctx14, [], {
      workspace: ws14,
      maxIterations: 24,
      groundY: 0,
      chestPull: {
        targetWorldPos: [0, 2, -2],
        leftFootPinned: false,
        rightFootPinned: false,
        initialLeftFootWorldPos: [-2, 0, 0],
        initialRightFootWorldPos: [2, 0, 0]
      }
    })
    expect(resLow.worldPos[ctx14.pelvisBoneIndex * 3 + 1]!).toBeGreaterThanOrEqual(0.5 - 1e-4)
    const lShinIdx = ctx14.hierarchy.indexByNameLower.get('leftshin')!
    expect(resLow.worldPos[lShinIdx * 3 + 2]!).toBeLessThan(0.1)

    // 2. 未拆分 6 骨人偶向前(-Z)拖胸口：body 前倾（+X 旋转）而非后仰
    const steve = buildProceduralPlayerRigDocument('steve')
    const steveMeta = inferRigPhysicsMeta(steve)
    const ctx6 = createFbikRigContext(steve, steveMeta)
    const ws6 = createFbikWorkspace(ctx6.hierarchy.boneCount, 2)
    const bodyIdx = ctx6.hierarchy.indexByNameLower.get('body')!
    const res6 = solveFullBodyIk(ctx6, [], {
      workspace: ws6,
      maxIterations: 16,
      chestPull: { targetWorldPos: [0, 23, -6] }
    })
    const bodyEuler = eulerFromQuat(quatAt(res6.localQuats, bodyIdx), ctx6.eulerOrder)
    expect(bodyEuler[0]).toBeGreaterThan(5)

    // 3. leftHandPinned=true 时极端远拉胸口将骨盆溢出钳制在左肩可达球面内，防止钉手被拽脱
    const lHandIdx = ctx14.hierarchy.indexByNameLower.get('lefthand')!
    const resHandPin = solveFullBodyIk(
      ctx14,
      [
        {
          boneName: 'leftHand',
          targetPos: [-5, 12, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, 1],
          weight: 1
        }
      ],
      {
        workspace: ws14,
        maxIterations: 24,
        groundY: 0,
        chestPull: {
          targetWorldPos: [14, 18, -12],
          leftHandPinned: true,
          rightHandPinned: false,
          initialLeftFootWorldPos: [-2, 0, 0],
          initialRightFootWorldPos: [2, 0, 0]
        }
      }
    )
    const handRes = Math.hypot(
      resHandPin.worldPos[lHandIdx * 3]! + 5,
      resHandPin.worldPos[lHandIdx * 3 + 1]! - 12,
      resHandPin.worldPos[lHandIdx * 3 + 2]!
    )
    expect(handRes).toBeLessThan(0.5)
  })

  it('尊重非 -Z forwardAxis、chestPull+lookAt 不被重置、以及按 boneRoles 识别非命名左右手', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const expanded = expandSingleSegmentBendRig(steve, meta, { enabled: true, splitTorso: true })
    const ctx = createFbikRigContext(expanded.doc, expanded.rigMeta)
    const ws = createFbikWorkspace(ctx.hierarchy.boneCount, 4)

    // 1. lookAt.forwardAxis = [1, 0, 0] 指向 [+10, headY, 0] -> 本地 +X 对齐世界 +X（~0°）而非 -Z 对齐
    const headIdx = ctx.headBoneIndex
    const hy = expanded.doc.nodes[ctx.hierarchy.nodeIds[headIdx]!]?.kind === 'group' ? 24 : 24
    const resLook = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 16,
      lookAt: {
        targetPos: [0, hy, 20],
        forwardAxis: [1, 0, 0],
        weight: 1
      }
    })
    const fwdWorld = quatRotateVec3(quatAt(resLook.worldQuats, headIdx), [1, 0, 0])
    expect(fwdWorld[2]).toBeGreaterThan(0.9)

    // 2. chestPull + lookAt(chestFollowWeight > 0)：不应在 iter<=1 重置 chestPull 脊柱弯折
    const waistIdx = ctx.hierarchy.indexByNameLower.get('waist')!
    const cpOnly = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 12,
      chestPull: { targetWorldPos: [0, 18, -8] }
    })
    const cpWaistRotX = eulerFromQuat(quatAt(cpOnly.localQuats, waistIdx), ctx.eulerOrder)[0]
    const cpAndLook = solveFullBodyIk(ctx, [], {
      workspace: ws,
      maxIterations: 12,
      chestPull: { targetWorldPos: [0, 18, -8] },
      lookAt: { targetPos: [0, 26, -12], chestFollowWeight: 0.4, weight: 1 }
    })
    const combinedWaistRotX = eulerFromQuat(
      quatAt(cpAndLook.localQuats, waistIdx),
      ctx.eulerOrder
    )[0]
    expect(Math.abs(combinedWaistRotX)).toBeGreaterThan(Math.abs(cpWaistRotX) * 0.4)

    // 3. 无 left/right 命名但 boneRoles 指定 arm_l/hand_l 的自定义骨架仍可触发钉手骨盆钳制
    const makeGroup = (
      id: string,
      name: string,
      parentId: string | null,
      origin: [number, number, number]
    ): BoneGroupNode => ({
      id,
      kind: 'group',
      name,
      parentId,
      children: [],
      origin,
      rotation: [0, 0, 0],
      colorIndex: 0,
      visible: true,
      locked: false,
      mirrorUv: false,
      reset: false,
      export: true
    })
    const rootG = { ...makeGroup('g_pelvis', 'pelvisNode', null, [0, 12, 0]), children: ['g_armA'] }
    const armG = {
      ...makeGroup('g_armA', 'manipulatorA', 'g_pelvis', [4, 22, 0]),
      children: ['g_handA']
    }
    const handG = makeGroup('g_handA', 'gripA', 'g_armA', [4, 12, 0])
    const custom: SceneDocument = {
      ...createEmptySceneDocument({ id: 'custom_arm_roles', formatId: 'bedrock_entity' }),
      nodes: { g_pelvis: rootG, g_armA: armG, g_handA: handG },
      rootNodes: ['g_pelvis']
    }
    const customMeta: RigPhysicsMeta = {
      ...inferRigPhysicsMeta(custom),
      boneRoles: { pelvisNode: 'pelvis', manipulatorA: 'arm_l', gripA: 'hand_l' }
    }
    const cCtx = createFbikRigContext(custom, customMeta)
    const cWs = createFbikWorkspace(cCtx.hierarchy.boneCount, 2)
    const cpOpt: FbikChestPullConstraint = {
      targetWorldPos: [40, 22, 0],
      leftHandPinned: true
    }
    const cRes = solveFullBodyIk(
      cCtx,
      [
        {
          boneName: 'gripA',
          targetPos: [4, 12, 0],
          solverMode: 'two_bone',
          chainLength: 2,
          weight: 1
        }
      ],
      { workspace: cWs, maxIterations: 16, chestPull: cpOpt }
    )
    const gIdx = cCtx.hierarchy.indexByNameLower.get('gripa')!
    const dist = Math.hypot(
      cRes.worldPos[gIdx * 3]! - 4,
      cRes.worldPos[gIdx * 3 + 1]! - 12,
      cRes.worldPos[gIdx * 3 + 2]!
    )
    expect(dist).toBeLessThan(0.5)
  })
})
