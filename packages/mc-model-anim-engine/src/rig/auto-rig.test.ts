import { describe, expect, it } from 'vitest'
import {
  buildProceduralPlayerRigDocument,
  createEmptyCubeFaces,
  createEmptySceneDocument,
  inferRigPhysicsMeta,
  normalizeRigMeta,
  validateRigPhysicsMeta,
  validateRigSidecarDocument,
  type BoneGroupNode,
  type CubeNode,
  type RigPhysicsMeta,
  type RigSidecarDocument,
  type SceneDocument,
  type SceneNode,
  type Vec3
} from '../index'

interface BoneSpec {
  readonly name: string
  readonly parent?: string | null
  readonly origin: Vec3
  readonly withCube?: boolean
}

function makeFixtureDoc(specs: readonly BoneSpec[], name = 'fixture'): SceneDocument {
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

describe('Auto-Rig inferRigPhysicsMeta golden fixtures', () => {
  it('classifies builtin 6-bone Steve and Alex as humanoid_6 with roles, 1-bone IK chains, limits, and massOverrides', () => {
    for (const variant of ['steve', 'alex'] as const) {
      const doc = buildProceduralPlayerRigDocument(variant)
      const meta = inferRigPhysicsMeta(doc)

      expect(meta.version).toBe(1)
      expect(meta.skeletonKind).toBe('humanoid_6')
      expect(meta.fulcrumSensitivity).toBe(0.5)
      expect(meta.boneRoles).toEqual({
        head: 'head',
        body: 'chest',
        rightArm: 'arm_r',
        leftArm: 'arm_l',
        rightLeg: 'thigh_r',
        leftLeg: 'thigh_l',
        rightItem: 'weapon',
        leftItem: 'weapon'
      })

      expect(meta.ikChains).toEqual([
        {
          id: 'left_arm',
          name: 'Left Arm',
          bones: ['leftArm'],
          effector: 'leftArm',
          poleVector: [0, 0, 1]
        },
        {
          id: 'right_arm',
          name: 'Right Arm',
          bones: ['rightArm'],
          effector: 'rightArm',
          poleVector: [0, 0, 1]
        },
        {
          id: 'left_leg',
          name: 'Left Leg',
          bones: ['leftLeg'],
          effector: 'leftLeg',
          poleVector: [0, 0, -1]
        },
        {
          id: 'right_leg',
          name: 'Right Leg',
          bones: ['rightLeg'],
          effector: 'rightLeg',
          poleVector: [0, 0, -1]
        }
      ])

      expect(meta.jointLimits['head']?.stiffness).toBe(0.6)
      expect(meta.jointLimits['rightArm']).toEqual({
        min: [-175, -90, -160],
        max: [175, 90, 160],
        stiffness: 0.5
      })
      expect(meta.jointLimits['leftLeg']).toEqual({
        min: [-125, -45, -60],
        max: [100, 45, 60],
        stiffness: 0.6
      })
      expect(meta.massOverrides['body']).toEqual({ density: 1.2 })
      expect(meta.massOverrides['rightItem']).toEqual({ density: 0.5 })
      expect(meta.massOverrides['head']).toEqual({ density: 1.0 })
    }
  })

  it('falls back to geometric symmetry when 6-bone humanoid uses generic bone names', () => {
    const doc = makeFixtureDoc([
      { name: 'seg_0', origin: [0, 26, 0] },
      { name: 'seg_1', origin: [0, 18, 0] },
      { name: 'seg_2', origin: [-5, 22, 0] },
      { name: 'seg_3', origin: [5, 22, 0] },
      { name: 'seg_4', origin: [-2, 12, 0] },
      { name: 'seg_5', origin: [2, 12, 0] }
    ])
    const meta = inferRigPhysicsMeta(doc)
    expect(meta.skeletonKind).toBe('humanoid_6')
    expect(meta.boneRoles['seg_0']).toBe('head')
    expect(meta.boneRoles['seg_1']).toBe('chest')
    expect(meta.boneRoles['seg_2']).toBe('arm_l')
    expect(meta.boneRoles['seg_3']).toBe('arm_r')
    expect(meta.boneRoles['seg_4']).toBe('thigh_l')
    expect(meta.boneRoles['seg_5']).toBe('thigh_r')
    expect(meta.ikChains).toHaveLength(4)
  })

  it('classifies multi-segment humanoid as humanoid_14 with 2-bone IK chains, hands/feet effectors, and drape overrides', () => {
    const doc = makeFixtureDoc([
      { name: 'pelvis', origin: [0, 12, 0] },
      { name: 'spine', parent: 'pelvis', origin: [0, 16, 0] },
      { name: 'chest', parent: 'spine', origin: [0, 20, 0] },
      { name: 'head', parent: 'chest', origin: [0, 25, 0] },
      { name: 'cape', parent: 'chest', origin: [0, 22, 2] },
      { name: 'leftArm', parent: 'chest', origin: [-5, 22, 0] },
      { name: 'leftForearm', parent: 'leftArm', origin: [-5, 17, 0] },
      { name: 'leftHand', parent: 'leftForearm', origin: [-5, 12, 0] },
      { name: 'rightArm', parent: 'chest', origin: [5, 22, 0] },
      { name: 'rightForearm', parent: 'rightArm', origin: [5, 17, 0] },
      { name: 'rightHand', parent: 'rightForearm', origin: [5, 12, 0] },
      { name: 'leftThigh', parent: 'pelvis', origin: [-2, 12, 0] },
      { name: 'leftShin', parent: 'leftThigh', origin: [-2, 6, 0] },
      { name: 'leftFoot', parent: 'leftShin', origin: [-2, 1, 0] },
      { name: 'rightThigh', parent: 'pelvis', origin: [2, 12, 0] },
      { name: 'rightShin', parent: 'rightThigh', origin: [2, 6, 0] },
      { name: 'rightFoot', parent: 'rightShin', origin: [2, 1, 0] }
    ])

    const meta = inferRigPhysicsMeta(doc)
    expect(meta.skeletonKind).toBe('humanoid_14')
    expect(meta.boneRoles['leftForearm']).toBe('forearm_l')
    expect(meta.boneRoles['rightForearm']).toBe('forearm_r')
    expect(meta.boneRoles['leftShin']).toBe('shin_l')
    expect(meta.boneRoles['rightShin']).toBe('shin_r')
    expect(meta.boneRoles['leftHand']).toBe('hand_l')
    expect(meta.boneRoles['rightFoot']).toBe('foot_r')
    expect(meta.boneRoles['cape']).toBe('cape')

    expect(meta.ikChains).toEqual([
      {
        id: 'left_arm',
        name: 'Left Arm',
        bones: ['leftArm', 'leftForearm'],
        effector: 'leftHand',
        poleVector: [0, 0, 1]
      },
      {
        id: 'right_arm',
        name: 'Right Arm',
        bones: ['rightArm', 'rightForearm'],
        effector: 'rightHand',
        poleVector: [0, 0, 1]
      },
      {
        id: 'left_leg',
        name: 'Left Leg',
        bones: ['leftThigh', 'leftShin'],
        effector: 'leftFoot',
        poleVector: [0, 0, -1]
      },
      {
        id: 'right_leg',
        name: 'Right Leg',
        bones: ['rightThigh', 'rightShin'],
        effector: 'rightFoot',
        poleVector: [0, 0, -1]
      }
    ])

    expect(meta.jointLimits['leftForearm']).toEqual({
      min: [0, -10, -10],
      max: [120, 10, 10],
      stiffness: 0.7
    })
    expect(meta.jointLimits['rightShin']).toEqual({
      min: [-120, -10, -10],
      max: [0, 10, 10],
      stiffness: 0.7
    })
    expect(meta.massOverrides['cape']).toEqual({ density: 0.35 })
  })

  it('classifies quadruped models (leg0..leg3 and named front/back legs) with quadruped IK chains', () => {
    const vanillaQuad = makeFixtureDoc([
      { name: 'body', origin: [0, 10, 0] },
      { name: 'head', origin: [0, 12, -8] },
      { name: 'tail', origin: [0, 10, 8] },
      { name: 'leg0', origin: [3, 6, -5] },
      { name: 'leg1', origin: [-3, 6, -5] },
      { name: 'leg2', origin: [3, 6, 5] },
      { name: 'leg3', origin: [-3, 6, 5] }
    ])
    const meta = inferRigPhysicsMeta(vanillaQuad)

    expect(meta.skeletonKind).toBe('quadruped')
    expect(meta.boneRoles).toEqual({
      body: 'chest',
      head: 'head',
      tail: 'tail',
      leg0: 'arm_r',
      leg1: 'arm_l',
      leg2: 'thigh_r',
      leg3: 'thigh_l'
    })
    expect(meta.ikChains.map((c) => c.name)).toEqual([
      'Front Left Leg',
      'Front Right Leg',
      'Back Left Leg',
      'Back Right Leg'
    ])
    expect(meta.ikChains[0]).toMatchObject({
      bones: ['leg1'],
      effector: 'leg1',
      poleVector: [0, 0, 1]
    })
    expect(meta.ikChains[2]).toMatchObject({
      bones: ['leg3'],
      effector: 'leg3',
      poleVector: [0, 0, -1]
    })

    const namedQuad = makeFixtureDoc([
      { name: 'torso', origin: [0, 10, 0] },
      { name: 'head', origin: [0, 12, -8] },
      { name: 'front_left_leg', origin: [-3, 6, -5] },
      { name: 'front_right_leg', origin: [3, 6, -5] },
      { name: 'back_left_leg', origin: [-3, 6, 5] },
      { name: 'back_right_leg', origin: [3, 6, 5] }
    ])
    const namedMeta = inferRigPhysicsMeta(namedQuad)
    expect(namedMeta.skeletonKind).toBe('quadruped')
    expect(namedMeta.boneRoles['front_left_leg']).toBe('arm_l')
    expect(namedMeta.boneRoles['back_right_leg']).toBe('thigh_r')
  })

  it('classifies non-humanoid slime and multi-segment dragon rigs as custom with hierarchy chains', () => {
    const slime = makeFixtureDoc([{ name: 'slime_core', origin: [0, 4, 0] }])
    const slimeMeta = inferRigPhysicsMeta(slime)
    expect(slimeMeta.skeletonKind).toBe('custom')
    expect(slimeMeta.ikChains).toEqual([])

    const dragon = makeFixtureDoc([
      { name: 'core_shell', origin: [0, 16, 0] },
      { name: 'neck_1', parent: 'core_shell', origin: [0, 20, -6] },
      { name: 'neck_2', parent: 'neck_1', origin: [0, 24, -12] },
      { name: 'jaw', parent: 'neck_2', origin: [0, 24, -17] },
      { name: 'wing_root_l', parent: 'core_shell', origin: [-4, 20, 0] },
      { name: 'wing_mid_l', parent: 'wing_root_l', origin: [-14, 24, 2] },
      { name: 'wing_tip_l', parent: 'wing_mid_l', origin: [-24, 24, 6] }
    ])
    const dragonMeta = inferRigPhysicsMeta(dragon)
    expect(dragonMeta.skeletonKind).toBe('custom')
    expect(dragonMeta.ikChains.length).toBeGreaterThan(0)
    expect(dragonMeta.ikChains.length).toBeLessThanOrEqual(4)
    expect(
      dragonMeta.ikChains.some(
        (c) => c.bones.includes('wing_root_l') && c.effector === 'wing_tip_l'
      )
    ).toBe(true)
  })

  it('infers RigPhysicsMeta for an 80-bone model with median runtime under 2 ms', () => {
    const specs: BoneSpec[] = []
    for (let i = 0; i < 80; i++) {
      const parent = i >= 4 ? `rig_b_${Math.floor(i / 4) - 1}` : null
      specs.push({
        name: `rig_b_${i}`,
        parent,
        origin: [((i % 8) - 4) * 2, Math.floor(i / 8) * 3, ((i % 4) - 1.5) * 2]
      })
    }
    const doc = makeFixtureDoc(specs, 'bench_80')

    // Warmup JIT before timing
    for (let w = 0; w < 5; w++) inferRigPhysicsMeta(doc)

    const perfNow = (): number =>
      (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now()

    const samples: number[] = []
    for (let r = 0; r < 25; r++) {
      const t0 = perfNow()
      const meta = inferRigPhysicsMeta(doc)
      samples.push(perfNow() - t0)
      expect(Object.keys(meta.boneRoles)).toHaveLength(80)
    }
    const ciBudgetFactor = (
      globalThis as { process?: { env?: Record<string, string | undefined> } }
    ).process?.env?.['CI']
      ? 6
      : 1
    samples.sort((a, b) => a - b)
    const medianMs = samples[Math.floor(samples.length / 2)]!
    expect(medianMs).toBeLessThan(2 * ciBudgetFactor)
  })
})

describe('normalizeRigMeta & validation', () => {
  it('handles added, removed, and renamed bones on model reload while preserving valid custom limits and chains', () => {
    const baseDoc = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(baseDoc)
    const customized: RigPhysicsMeta = {
      ...baseMeta,
      jointLimits: {
        ...baseMeta.jointLimits,
        head: { min: [-20, -30, -10], max: [20, 30, 10], stiffness: 0.95 }
      }
    }

    // Simulate reload: rename leftLeg -> leftleg (case change), remove leftItem, add rightForearm + customCape
    const reloaded = makeFixtureDoc([
      { name: 'head', origin: [0, 24, 0] },
      { name: 'body', origin: [0, 24, 0] },
      { name: 'rightArm', origin: [5, 22, 0] },
      { name: 'rightForearm', parent: 'rightArm', origin: [5, 17, 0] },
      { name: 'leftArm', origin: [-5, 22, 0] },
      { name: 'rightLeg', origin: [2, 12, 0] },
      { name: 'leftleg', origin: [-2, 12, 0] },
      { name: 'rightItem', parent: 'rightForearm', origin: [6, 14, -2], withCube: false },
      { name: 'customCape', parent: 'body', origin: [0, 22, 2] }
    ])

    const norm = normalizeRigMeta(reloaded, customized)
    expect(norm.missingBones).toContain('leftItem')
    expect(norm.addedBones).toContain('rightForearm')
    expect(norm.addedBones).toContain('customCape')
    expect(norm.meta.jointLimits['head']).toEqual({
      min: [-20, -30, -10],
      max: [20, 30, 10],
      stiffness: 0.95
    })
    // Case-insensitive match updates boneRoles key to actual reloaded casing
    expect(norm.meta.boneRoles['leftleg']).toBe('thigh_l')
    expect(norm.meta.boneRoles['rightForearm']).toBe('forearm_r')
    expect(norm.meta.boneRoles['customCape']).toBe('cape')
    expect(norm.meta.skeletonKind).toBe('humanoid_14')

    // When all existing IK chains reference removed bones, normalizeRigMeta falls back to inferred chains
    const brokenChainsMeta: RigPhysicsMeta = {
      ...customized,
      ikChains: [{ id: 'old', name: 'Old', bones: ['removed_upper'], effector: 'removed_tip' }]
    }
    const fallbackNorm = normalizeRigMeta(reloaded, brokenChainsMeta)
    expect(fallbackNorm.missingBones).toEqual(
      expect.arrayContaining(['removed_upper', 'removed_tip'])
    )
    expect(fallbackNorm.meta.ikChains.length).toBeGreaterThan(0)
    expect(fallbackNorm.meta.ikChains.every((ch) => ch.id !== 'old')).toBe(true)
  })

  it('validates RigPhysicsMeta and rejects invalid versions, out-of-range fields, and malformed limits/chains', () => {
    const validMeta = inferRigPhysicsMeta(buildProceduralPlayerRigDocument('steve'))
    expect(validateRigPhysicsMeta(validMeta)).toEqual({ valid: true, value: validMeta })

    const badVersion = validateRigPhysicsMeta({ ...validMeta, version: 2 })
    expect(badVersion.valid).toBe(false)

    const badKind = validateRigPhysicsMeta({ ...validMeta, skeletonKind: 'biped' })
    expect(badKind.valid).toBe(false)

    const badSensitivity = validateRigPhysicsMeta({ ...validMeta, fulcrumSensitivity: 1.5 })
    expect(badSensitivity.valid).toBe(false)

    const badLimit = validateRigPhysicsMeta({
      ...validMeta,
      jointLimits: { head: { min: [30, 0, 0], max: [10, 0, 0] } }
    })
    expect(badLimit.valid).toBe(false)

    const badMass = validateRigPhysicsMeta({
      ...validMeta,
      massOverrides: { head: { density: -1 } }
    })
    expect(badMass.valid).toBe(false)

    const badRole = validateRigPhysicsMeta({
      ...validMeta,
      boneRoles: { head: 'nonexistent_role' }
    })
    expect(badRole.valid).toBe(false)

    const badChain = validateRigPhysicsMeta({
      ...validMeta,
      ikChains: [{ id: 'c', name: 'C', bones: [], effector: 'head' }]
    })
    expect(badChain.valid).toBe(false)
  })

  it('validates RigSidecarDocument and rejects external path leakage or non-hash external keys', () => {
    const rigMeta = inferRigPhysicsMeta(buildProceduralPlayerRigDocument('alex'))
    const validProject: RigSidecarDocument = {
      version: 1,
      sourceKind: 'project',
      modelKey: 'project:models/entity/knight.geo.json',
      rigMeta,
      combatFramesByClip: {
        attack_1: [
          { id: 'cf_1', kind: 'windup', startTime: 0, endTime: 0.2, label: 'Windup' },
          { id: 'cf_2', kind: 'active', startTime: 0.2, endTime: 0.45, label: 'Slash' }
        ]
      },
      bendConfig: { enabled: true, splitRatio: 0.5, seamOverlap: 0.25, includeJointHelpers: false }
    }
    expect(validateRigSidecarDocument(validProject).valid).toBe(true)

    const validExternal: RigSidecarDocument = {
      version: 1,
      sourceKind: 'external',
      modelKey: 'external:0123456789abcdef0123456789abcdef',
      rigMeta
    }
    expect(validateRigSidecarDocument(validExternal).valid).toBe(true)

    const badExternalPathKey = validateRigSidecarDocument({
      ...validExternal,
      modelKey: 'external:C:/tmp/secret.geo.json'
    })
    expect(badExternalPathKey.valid).toBe(false)

    for (const badKey of ['externalPath', 'filePath', 'absolutePath', 'fullPath', 'fsPath']) {
      const leaked = validateRigSidecarDocument({
        ...validExternal,
        [badKey]: '/Users/tester/secret.geo.json'
      })
      expect(leaked.valid).toBe(false)
    }

    const badSidecarVer = validateRigSidecarDocument({ ...validProject, version: 99 })
    expect(badSidecarVer.valid).toBe(false)

    const badBendConfig = validateRigSidecarDocument({
      ...validProject,
      bendConfig: { enabled: 'yes' }
    })
    expect(badBendConfig.valid).toBe(false)

    const validStanceSidecar: RigSidecarDocument = {
      ...validProject,
      bendConfig: { enabled: true, splitTorso: true, torsoSplitRatio: 0.45 },
      stanceBasePose: {
        enabled: true,
        squatDepth: 0.4,
        armBend: 0.5,
        boneOffsets: {
          pelvis: { position: [0, -2, 0] },
          rightArm: { rotation: [-12.5, 0, 0] }
        }
      }
    }
    expect(validateRigSidecarDocument(validStanceSidecar).valid).toBe(true)

    const badStanceSquat = validateRigSidecarDocument({
      ...validStanceSidecar,
      stanceBasePose: { enabled: true, squatDepth: 1.5, boneOffsets: {} }
    })
    expect(badStanceSquat.valid).toBe(false)

    const badStanceKey = validateRigSidecarDocument({
      ...validStanceSidecar,
      stanceBasePose: JSON.parse(
        '{"enabled":true,"squatDepth":0.3,"boneOffsets":{"__proto__":{"position":[0,0,0]}}}'
      )
    })
    expect(badStanceKey.valid).toBe(false)
  })

  it('does not misclassify rightElbow/leftElbow/rightKnee/leftKnee as weapon on 25-bone bendable player rigs', () => {
    const doc = makeFixtureDoc([
      { name: 'root', origin: [0, 0, 0] },
      { name: 'waist', parent: 'root', origin: [0, 12, 0] },
      { name: 'body', parent: 'waist', origin: [0, 12, 0] },
      { name: 'head', parent: 'body', origin: [0, 24, 0] },
      { name: 'rightArm', parent: 'body', origin: [5, 22, 0] },
      { name: 'rightElbow', parent: 'rightArm', origin: [5, 17, 0] },
      { name: 'rightForearm', parent: 'rightArm', origin: [5, 17, 0] },
      { name: 'rightItem', parent: 'rightForearm', origin: [5, 12, -2] },
      { name: 'leftArm', parent: 'body', origin: [-5, 22, 0] },
      { name: 'leftElbow', parent: 'leftArm', origin: [-5, 17, 0] },
      { name: 'leftForearm', parent: 'leftArm', origin: [-5, 17, 0] },
      { name: 'rightLeg', parent: 'root', origin: [2, 12, 0] },
      { name: 'rightKnee', parent: 'rightLeg', origin: [2, 6, 0] },
      { name: 'rightShin', parent: 'rightLeg', origin: [2, 6, 0] },
      { name: 'leftLeg', parent: 'root', origin: [-2, 12, 0] },
      { name: 'leftKnee', parent: 'leftLeg', origin: [-2, 6, 0] },
      { name: 'leftShin', parent: 'leftLeg', origin: [-2, 6, 0] }
    ])

    const meta = inferRigPhysicsMeta(doc)
    expect(meta.skeletonKind).toBe('humanoid_14')
    expect(meta.boneRoles['rightElbow']).toBe('custom')
    expect(meta.boneRoles['leftElbow']).toBe('custom')
    expect(meta.boneRoles['rightKnee']).toBe('custom')
    expect(meta.boneRoles['leftKnee']).toBe('custom')
    expect(meta.boneRoles['rightItem']).toBe('weapon')
    expect(meta.boneRoles['rightForearm']).toBe('forearm_r')
    expect(meta.boneRoles['leftForearm']).toBe('forearm_l')
    expect(meta.ikChains.find((c) => c.id === 'right_arm')).toMatchObject({
      bones: ['rightArm', 'rightForearm'],
      effector: 'rightForearm'
    })

    // 旧缓存 .rig.json 中误判为 weapon 的 rightElbow / leftElbow 应在 normalizeRigMeta 时自动迁移
    const legacyCached = {
      ...meta,
      boneRoles: { ...meta.boneRoles, rightElbow: 'weapon' as const, leftElbow: 'weapon' as const },
      massOverrides: {
        ...meta.massOverrides,
        rightElbow: { density: 0.5 },
        leftElbow: { density: 0.5 }
      }
    }
    const migrated = normalizeRigMeta(doc, legacyCached)
    expect(migrated.meta.boneRoles['rightElbow']).toBe('custom')
    expect(migrated.meta.boneRoles['leftElbow']).toBe('custom')
    expect(migrated.meta.boneRoles['rightItem']).toBe('weapon')
    expect(migrated.meta.massOverrides['rightElbow']).toBeUndefined()
  })
})
