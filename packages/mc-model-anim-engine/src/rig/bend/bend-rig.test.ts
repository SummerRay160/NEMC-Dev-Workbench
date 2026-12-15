import { describe, expect, it } from 'vitest'
import {
  bakeStancePoseToClip,
  buildBendGeoDocument,
  buildProceduralPlayerRigDocument,
  canExpandSingleSegmentBendRig,
  canSplitTorso,
  computeBoxFacePixelRects,
  createEmptyCubeFaces,
  createEmptySceneDocument,
  decodeBedrockGeo,
  encodeBedrockGeo,
  expandSingleSegmentBendRig,
  inferRigPhysicsMeta,
  normalizeRigMeta,
  quatFromEuler,
  quatRotateVec3,
  type AnimationClip,
  type BoneGroupNode,
  type CubeNode,
  type SceneDocument,
  type SceneNode,
  type StanceBasePoseConfig,
  type Vec3
} from '../../index'
import { computeAdaptiveSeamOverlap, validatePoseLibraryEntries } from '../index'
import { validateBendConfig } from '../meta/rig-bend-validate'

function findBone(doc: SceneDocument, name: string): BoneGroupNode | undefined {
  return Object.values(doc.nodes).find(
    (n): n is BoneGroupNode => n.kind === 'group' && n.name === name
  )
}

function getBoneCubes(doc: SceneDocument, bone: BoneGroupNode): CubeNode[] {
  return bone.children.map((id) => doc.nodes[id]).filter((n): n is CubeNode => n?.kind === 'cube')
}

function buildCustomSixBoneDoc(): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'custom_humanoid' })
  const nodes: Record<string, SceneNode> = {}
  const makePart = (
    name: string,
    opts: {
      readonly origin: Vec3
      readonly from: Vec3
      readonly to: Vec3
      readonly inflate?: number
      readonly withOuterSleeve?: boolean
      readonly perFaceRotated?: boolean
    }
  ) => {
    const boneId = `bone:${name}`
    const coreId = `cube:${name}`
    const children = [coreId]
    const baseFaces = createEmptyCubeFaces('skin_tex', true)
    nodes[coreId] = {
      kind: 'cube',
      id: coreId,
      name,
      parentId: boneId,
      from: opts.from,
      to: opts.to,
      origin: opts.origin,
      rotation: [0, 0, 0],
      inflate: opts.inflate ?? 0,
      stretch: [1, 1, 1],
      boxUv: !opts.perFaceRotated,
      uvOffset: [40, 16],
      mirrorUv: false,
      faces: opts.perFaceRotated
        ? {
            ...baseFaces,
            north: {
              uv: [16, 20, 24, 32],
              rotation: 90,
              textureId: 'skin_tex',
              enabled: true,
              materialInstance: 'cloth_mat'
            },
            south: {
              uv: [28, 20, 36, 32],
              rotation: 180,
              textureId: 'skin_tex',
              enabled: true,
              materialInstance: 'cloth_mat'
            },
            east: {
              uv: [0, 20, 4, 32],
              rotation: 270,
              textureId: 'skin_tex',
              enabled: true
            }
          }
        : baseFaces,
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true
    }

    if (opts.withOuterSleeve) {
      const sleeveId = `cube:${name}_sleeve`
      children.push(sleeveId)
      nodes[sleeveId] = {
        ...(nodes[coreId] as CubeNode),
        id: sleeveId,
        name: `${name}_sleeve`,
        inflate: 0.25,
        boxUv: true,
        uvOffset: [40, 32]
      }
    }

    nodes[boneId] = {
      kind: 'group',
      id: boneId,
      name,
      parentId: null,
      origin: opts.origin,
      rotation: [0, 0, 0],
      mirrorUv: false,
      reset: false,
      colorIndex: 0,
      visible: true,
      locked: false,
      export: true,
      children
    }
    return boneId
  }

  const rootNodes = [
    makePart('head', { origin: [0, 24, 0], from: [-4, 24, -4], to: [4, 32, 4] }),
    makePart('body', { origin: [0, 24, 0], from: [-4, 12, -2], to: [4, 24, 2] }),
    makePart('rightArm', {
      origin: [5, 22, 0],
      from: [4, 12, -2],
      to: [8, 24, 2],
      withOuterSleeve: true
    }),
    makePart('leftArm', {
      origin: [-5, 22, 0],
      from: [-8, 12, -2],
      to: [-4, 24, 2],
      perFaceRotated: true
    }),
    makePart('rightLeg', { origin: [2, 12, 0], from: [0, 0, -2], to: [4, 12, 2] }),
    makePart('leftLeg', { origin: [-2, 12, 0], from: [-4, 0, -2], to: [0, 12, 2] })
  ]

  return { ...base, rootNodes, nodes }
}

describe('Single-segment bend rig expansion', () => {
  it('performs non-destructive split on Steve and Alex without mutating sourceDoc or sourceMeta', () => {
    for (const variant of ['steve', 'alex'] as const) {
      const sourceDoc = buildProceduralPlayerRigDocument(variant)
      const sourceMeta = inferRigPhysicsMeta(sourceDoc)
      const docSnapshot = JSON.parse(JSON.stringify(sourceDoc))
      const metaSnapshot = JSON.parse(JSON.stringify(sourceMeta))

      expect(canExpandSingleSegmentBendRig(sourceDoc, sourceMeta)).toBe(true)
      const res = expandSingleSegmentBendRig(sourceDoc, sourceMeta, { enabled: true })

      expect(res.applied).toBe(true)
      expect(res.addedBones).toEqual(['rightForearm', 'leftForearm', 'rightShin', 'leftShin'])
      expect(sourceDoc).toEqual(docSnapshot)
      expect(sourceMeta).toEqual(metaSnapshot)

      // Promotes humanoid_6 -> humanoid_14 with 4 valid 2-bone IK chains
      expect(res.rigMeta.skeletonKind).toBe('humanoid_14')
      expect(res.rigMeta.ikChains).toHaveLength(4)
      for (const ch of res.rigMeta.ikChains) {
        expect(ch.bones).toHaveLength(2)
      }
      expect(res.rigMeta.ikChains.find((c) => c.id === 'right_arm')?.bones).toEqual([
        'rightArm',
        'rightForearm'
      ])
      expect(res.rigMeta.ikChains.find((c) => c.id === 'left_leg')?.bones).toEqual([
        'leftLeg',
        'leftShin'
      ])

      // Reparents rightItem / leftItem under rightForearm / leftForearm
      const rightArm = findBone(res.doc, 'rightArm')!
      const rightForearm = findBone(res.doc, 'rightForearm')!
      const leftForearm = findBone(res.doc, 'leftForearm')!
      const rightItem = findBone(res.doc, 'rightItem')!
      const leftItem = findBone(res.doc, 'leftItem')!

      expect(rightItem.parentId).toBe(rightForearm.id)
      expect(leftItem.parentId).toBe(leftForearm.id)
      expect(rightForearm.children).toContain(rightItem.id)
      expect(leftForearm.children).toContain(leftItem.id)
      expect(rightArm.children).not.toContain(rightItem.id)
    }
  })

  it('converts boxUv to Per-Face UVs via computeBoxFacePixelRects, slices at splitRatio, applies seam inflate, and places elbow zMax / knee zMin pivots', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const res = expandSingleSegmentBendRig(steve, meta, {
      enabled: true,
      splitRatio: 0.5,
      seamOverlap: 0.25
    })

    const rightArm = findBone(res.doc, 'rightArm')!
    const rightForearm = findBone(res.doc, 'rightForearm')!
    const rightLeg = findBone(res.doc, 'rightLeg')!
    const rightShin = findBone(res.doc, 'rightShin')!

    // Posterior elbow hinge on zMax ([6, 18, 2]), anterior knee hinge on zMin ([2, 6, -2])
    expect(rightForearm.origin).toEqual([6, 18, 2])
    expect(rightShin.origin).toEqual([2, 6, -2])
    expect(rightLeg.children).toContain(rightShin.id)
    expect(res.rigMeta.jointLimits['rightForearm']).toEqual({
      min: [0, -10, -10],
      max: [120, 10, 10],
      stiffness: 0.7
    })
    expect(res.rigMeta.jointLimits['rightShin']).toEqual({
      min: [-120, -10, -10],
      max: [0, 10, 10],
      stiffness: 0.7
    })

    const armUpper = getBoneCubes(res.doc, rightArm)[0]!
    const armLower = getBoneCubes(res.doc, rightForearm)[0]!
    expect(armUpper.boxUv).toBe(false)
    expect(armLower.boxUv).toBe(false)
    expect(armUpper.from).toEqual([4, 18, -2])
    expect(armUpper.to).toEqual([8, 24, 2])
    expect(armLower.from).toEqual([4, 12, -2])
    expect(armLower.to).toEqual([8, 18.25, 2])
    expect(armLower.inflate).toBeCloseTo(-0.012, 6)

    const rects = computeBoxFacePixelRects([4, 12, 4], [40, 16], {
      mirrorUv: false,
      boxUvFloatSize: false
    })
    const [nu1, nv1, nu2, nv2] = rects.north
    const nMid = nv1 + (nv2 - nv1) * 0.5
    expect(armUpper.faces.north.uv).toEqual([nu1, nv1, nu2, nMid])
    expect(armLower.faces.north.uv).toEqual([nu1, nMid - 0.25, nu2, nv2])
    expect(armUpper.faces.down.enabled).toBe(true)
    expect(armLower.faces.up.enabled).toBe(true)
  })

  it('preserves outer layer sleeves (inflate >= 0.2), rotated Per-Face UVs, textureId, materialInstance, and optional joint helpers', () => {
    const customDoc = buildCustomSixBoneDoc()
    const meta = inferRigPhysicsMeta(customDoc)
    const res = expandSingleSegmentBendRig(customDoc, meta, {
      enabled: true,
      splitRatio: 0.4,
      seamOverlap: 0.2,
      includeJointHelpers: true
    })

    expect(res.applied).toBe(true)
    expect(res.addedBones).toContain('rightElbow')
    expect(res.addedBones).toContain('leftKnee')
    expect(findBone(res.doc, 'rightElbow')?.locked).toBe(true)

    const rightArm = findBone(res.doc, 'rightArm')!
    const rightForearm = findBone(res.doc, 'rightForearm')!
    const upperSleeve = getBoneCubes(res.doc, rightArm).find((c) => c.name.includes('sleeve'))!
    const lowerSleeve = getBoneCubes(res.doc, rightForearm).find((c) => c.name.includes('sleeve'))!

    // Outer layer keeps inflate >= 0.2 on upper, applies outerInflateDelta (-0.015) on lower, and disables internal caps
    expect(upperSleeve.inflate).toBe(0.25)
    expect(lowerSleeve.inflate).toBeCloseTo(0.235, 6)
    expect(upperSleeve.faces.down.enabled).toBe(false)
    expect(lowerSleeve.faces.up.enabled).toBe(false)

    // Left arm uses rotated Per-Face UVs + materialInstance + textureId
    const leftArm = findBone(res.doc, 'leftArm')!
    const leftForearm = findBone(res.doc, 'leftForearm')!
    const leftUpper = getBoneCubes(res.doc, leftArm)[0]!
    const leftLower = getBoneCubes(res.doc, leftForearm)[0]!
    expect(leftUpper.faces.north.rotation).toBe(90)
    expect(leftUpper.faces.north.materialInstance).toBe('cloth_mat')
    expect(leftUpper.faces.north.textureId).toBe('skin_tex')
    expect(leftLower.faces.north.rotation).toBe(90)
    expect(leftLower.faces.north.materialInstance).toBe('cloth_mat')
    // splitRatio 0.4 slices 16..24 along U for rotation=90 -> uMid = 16 + 8 * 0.4 = 19.2; seamOverlap=0.2 extends lower by 8*(0.2/12)=0.133333
    expect(leftUpper.faces.north.uv[2]).toBeCloseTo(19.2, 6)
    expect(leftLower.faces.north.uv[0]).toBeCloseTo(19.2 - (8 * 0.2) / 12, 6)
    // rotation=180 slices from v2 upward: 32 + (20 - 32) * 0.4 = 27.2; seamOverlap=0.2 extends lower to 27.4
    expect(leftUpper.faces.south.uv).toEqual([28, 27.2, 36, 32])
    expect(leftLower.faces.south.uv[0]).toBe(28)
    expect(leftLower.faces.south.uv[1]).toBe(20)
    expect(leftLower.faces.south.uv[2]).toBe(36)
    expect(leftLower.faces.south.uv[3]).toBeCloseTo(27.4, 6)
  })

  it('is idempotent and skips models that are disabled or already have forearm/shin bones', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)

    const disabled = expandSingleSegmentBendRig(steve, meta, { enabled: false })
    expect(disabled.applied).toBe(false)
    expect(disabled.addedBones).toEqual([])
    expect(disabled.doc).toBe(steve)

    const expanded = expandSingleSegmentBendRig(steve, meta, { enabled: true })
    expect(canExpandSingleSegmentBendRig(expanded.doc, expanded.rigMeta)).toBe(false)

    const secondPass = expandSingleSegmentBendRig(expanded.doc, expanded.rigMeta, { enabled: true })
    expect(secondPass.applied).toBe(false)
    expect(secondPass.addedBones).toEqual([])
    expect(secondPass.doc).toBe(expanded.doc)

    // Pre-existing forearm_l / shin_l naming also reports non-expandable
    const preSplitBase = createEmptySceneDocument({ formatId: 'bedrock_entity' })
    const preSplitDoc: SceneDocument = {
      ...preSplitBase,
      rootNodes: ['bone:arm', 'bone:leg'],
      nodes: {
        'bone:arm': {
          kind: 'group',
          id: 'bone:arm',
          name: 'rightArm',
          parentId: null,
          origin: [5, 22, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['bone:fa', 'cube:a']
        },
        'bone:fa': {
          kind: 'group',
          id: 'bone:fa',
          name: 'forearm_r',
          parentId: 'bone:arm',
          origin: [5, 18, 2],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: []
        },
        'cube:a': {
          kind: 'cube',
          id: 'cube:a',
          name: 'a',
          parentId: 'bone:arm',
          from: [4, 18, -2],
          to: [8, 24, 2],
          origin: [5, 22, 0],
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
        },
        'bone:leg': {
          kind: 'group',
          id: 'bone:leg',
          name: 'rightLeg',
          parentId: null,
          origin: [2, 12, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['bone:sh']
        },
        'bone:sh': {
          kind: 'group',
          id: 'bone:sh',
          name: 'shin_r',
          parentId: 'bone:leg',
          origin: [2, 6, -2],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: []
        }
      }
    }
    expect(canExpandSingleSegmentBendRig(preSplitDoc)).toBe(false)
  })

  it('buildBendGeoDocument clears rawSource/rigMeta and round-trips cleanly through Bedrock .geo.json encode/decode', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const withRaw: SceneDocument = {
      ...steve,
      rawSource: { text: '{"stale":true}', formatId: 'bedrock_entity' }
    }
    const meta = inferRigPhysicsMeta(withRaw)
    const bendDoc = buildBendGeoDocument(withRaw, meta, { enabled: false, splitRatio: 0.5 })

    expect(bendDoc.rawSource).toBeUndefined()
    expect(bendDoc.rigMeta).toBeUndefined()

    const encoded = encodeBedrockGeo(bendDoc)
    expect(encoded.diagnostics).toEqual([])
    expect(encoded.text).toContain('"rightForearm"')
    expect(encoded.text).toContain('"leftShin"')
    expect(encoded.text).not.toContain('"stale"')

    const decoded = decodeBedrockGeo(encoded.text)
    expect(decoded.diagnostics).toEqual([])
    const rightForearm = findBone(decoded.document, 'rightForearm')!
    const rightItem = findBone(decoded.document, 'rightItem')!
    const lowerCube = getBoneCubes(decoded.document, rightForearm)[0]!
    expect(rightForearm.origin).toEqual([6, 18, 2])
    expect(rightItem.parentId).toBe(rightForearm.id)
    expect(lowerCube.boxUv).toBe(false)
    expect(lowerCube.inflate).toBeCloseTo(-0.012, 4)
  })

  it('clamps extreme splitRatio and seamOverlap, supports mirrorUv across 64x32/64x64/128x128 skins, and round-trips special bone names', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const steveMeta = inferRigPhysicsMeta(steve)

    for (const splitRatio of [0.3, 0.7, -5, 5]) {
      for (const seamOverlap of [0, 0.8, -2, 3]) {
        const res = expandSingleSegmentBendRig(steve, steveMeta, {
          enabled: true,
          splitRatio,
          seamOverlap
        })
        expect(res.applied).toBe(true)
        const forearm = findBone(res.doc, 'rightForearm')!
        expect(forearm.origin.every(Number.isFinite)).toBe(true)
      }
    }

    // NaN splitRatio / seamOverlap must fall back to finite defaults
    const nanRes = expandSingleSegmentBendRig(steve, steveMeta, {
      enabled: true,
      splitRatio: Number.NaN,
      seamOverlap: Number.NaN
    })
    expect(findBone(nanRes.doc, 'rightForearm')!.origin.every(Number.isFinite)).toBe(true)

    // 64x32 legacy, 64x64, and 128x128 HD skins with mirrorUv
    for (const [formatId, tw, th] of [
      ['bedrock_old', 64, 32],
      ['bedrock_entity', 64, 64],
      ['bedrock_entity', 128, 128]
    ] as const) {
      const base = createEmptySceneDocument({ formatId, name: `skin_${tw}x${th}` })
      const doc: SceneDocument = {
        ...base,
        textureWidth: tw,
        textureHeight: th,
        rootNodes: ['bone:rightArm'],
        nodes: {
          'bone:rightArm': {
            kind: 'group',
            id: 'bone:rightArm',
            name: 'rightArm',
            parentId: null,
            origin: [5, 22, 0],
            rotation: [0, 0, 0],
            mirrorUv: true,
            reset: false,
            colorIndex: 0,
            visible: true,
            locked: false,
            export: true,
            children: ['cube:arm']
          },
          'cube:arm': {
            kind: 'cube',
            id: 'cube:arm',
            name: 'arm_cube',
            parentId: 'bone:rightArm',
            from: [4, 12, -2],
            to: [8, 24, 2],
            origin: [5, 22, 0],
            rotation: [0, 0, 0],
            inflate: 0,
            stretch: [-1, 1, 1],
            boxUv: true,
            uvOffset: [40, 16],
            mirrorUv: true,
            faces: createEmptyCubeFaces('skin', true),
            colorIndex: 0,
            visible: true,
            locked: false,
            export: true
          }
        }
      }
      const bendDoc = buildBendGeoDocument(doc, inferRigPhysicsMeta(doc), { enabled: true })
      const encoded = encodeBedrockGeo(bendDoc)
      expect(encoded.diagnostics).toEqual([])
      const decoded = decodeBedrockGeo(encoded.text)
      expect(decoded.diagnostics).toEqual([])
      expect(decoded.document.textureWidth).toBe(tw)
      expect(decoded.document.textureHeight).toBe(th)
      expect(findBone(decoded.document, 'rightForearm')).toBeDefined()
    }

    // Custom bones with special characters round-trip through buildBendGeoDocument
    const specialBase = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'special' })
    const specialDoc: SceneDocument = {
      ...specialBase,
      rootNodes: ['bone:core', 'bone:ra', 'bone:la', 'bone:rl', 'bone:ll'],
      nodes: {
        'bone:core': {
          kind: 'group',
          id: 'bone:core',
          name: 'body/main:v1 (core)',
          parentId: null,
          origin: [0, 12, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: []
        },
        'bone:ra': {
          kind: 'group',
          id: 'bone:ra',
          name: 'right_arm [custom]#1',
          parentId: null,
          origin: [5, 22, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['cube:ra']
        },
        'cube:ra': {
          kind: 'cube',
          id: 'cube:ra',
          name: 'ra_c',
          parentId: 'bone:ra',
          from: [4, 12, -2],
          to: [8, 24, 2],
          origin: [5, 22, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: true,
          uvOffset: [40, 16],
          mirrorUv: false,
          faces: createEmptyCubeFaces(),
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true
        },
        'bone:la': {
          kind: 'group',
          id: 'bone:la',
          name: 'left_arm.01@hero',
          parentId: null,
          origin: [-5, 22, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['cube:la']
        },
        'cube:la': {
          kind: 'cube',
          id: 'cube:la',
          name: 'la_c',
          parentId: 'bone:la',
          from: [-8, 12, -2],
          to: [-4, 24, 2],
          origin: [-5, 22, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: true,
          uvOffset: [40, 16],
          mirrorUv: false,
          faces: createEmptyCubeFaces(),
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true
        },
        'bone:rl': {
          kind: 'group',
          id: 'bone:rl',
          name: 'rightLeg$2',
          parentId: null,
          origin: [2, 12, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['cube:rl']
        },
        'cube:rl': {
          kind: 'cube',
          id: 'cube:rl',
          name: 'rl_c',
          parentId: 'bone:rl',
          from: [0, 0, -2],
          to: [4, 12, 2],
          origin: [2, 12, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: true,
          uvOffset: [0, 16],
          mirrorUv: false,
          faces: createEmptyCubeFaces(),
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true
        },
        'bone:ll': {
          kind: 'group',
          id: 'bone:ll',
          name: 'left_leg~v2',
          parentId: null,
          origin: [-2, 12, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['cube:ll']
        },
        'cube:ll': {
          kind: 'cube',
          id: 'cube:ll',
          name: 'll_c',
          parentId: 'bone:ll',
          from: [-4, 0, -2],
          to: [0, 12, 2],
          origin: [-2, 12, 0],
          rotation: [0, 0, 0],
          inflate: 0,
          stretch: [1, 1, 1],
          boxUv: true,
          uvOffset: [0, 16],
          mirrorUv: false,
          faces: createEmptyCubeFaces(),
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true
        }
      }
    }
    const specialBend = buildBendGeoDocument(specialDoc, inferRigPhysicsMeta(specialDoc), {
      enabled: true
    })
    const specialEnc = encodeBedrockGeo(specialBend)
    expect(specialEnc.diagnostics).toEqual([])
    const specialDec = decodeBedrockGeo(specialEnc.text)
    expect(specialDec.diagnostics).toEqual([])
    expect(findBone(specialDec.document, 'body/main:v1 (core)')).toBeDefined()
    expect(findBone(specialDec.document, 'rightForearm')).toBeDefined()
  })

  it('保留用户自定义的虚拟弯折骨关节限位，且经 normalizeRigMeta 重载不丢失', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve)
    const customElbow = { min: [0, -5, -5] as const, max: [95, 5, 5] as const, stiffness: 0.5 }
    const withCustom = {
      ...baseMeta,
      jointLimits: { ...baseMeta.jointLimits, rightForearm: customElbow }
    }
    const normalized = normalizeRigMeta(steve, withCustom).meta
    expect(normalized.jointLimits['rightForearm']).toEqual(customElbow)
    const expanded = expandSingleSegmentBendRig(steve, normalized, { enabled: true })
    expect(expanded.applied).toBe(true)
    expect(expanded.rigMeta.jointLimits['rightForearm']).toEqual(customElbow)
  })

  it('支持双段躯干拆分（pelvis/waist/chest）、薄方片与披风重挂载、虚拟限位保留及 .geo.json 导出', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve)
    const docWithBeltAndCape: SceneDocument = {
      ...steve,
      nodes: {
        ...steve.nodes,
        'bone:body': {
          ...(steve.nodes['bone:body'] as BoneGroupNode),
          children: ['cube:body', 'cube:belt_thin', 'bone:cape']
        },
        'cube:belt_thin': {
          ...(steve.nodes['cube:body'] as CubeNode),
          id: 'cube:belt_thin',
          name: 'belt_thin',
          from: [-4, 12, -2.5],
          to: [4, 12.4, 2.5]
        },
        'bone:cape': {
          kind: 'group',
          id: 'bone:cape',
          name: 'cape',
          parentId: 'bone:body',
          origin: [0, 24, 2],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: []
        }
      }
    }
    const meta = inferRigPhysicsMeta(docWithBeltAndCape)
    expect(canSplitTorso(docWithBeltAndCape, meta)).toBe(true)
    expect(canExpandSingleSegmentBendRig(docWithBeltAndCape, meta, { enabled: true })).toBe(true)

    const splitRes = expandSingleSegmentBendRig(docWithBeltAndCape, meta, {
      enabled: true,
      splitTorso: true,
      torsoSplitRatio: 0.5
    })
    expect(splitRes.applied).toBe(true)
    expect(splitRes.addedBones).toEqual(
      expect.arrayContaining(['pelvis', 'waist', 'chest', 'rightForearm', 'leftShin'])
    )
    expect(splitRes.doc.virtualTorsoMeta?.legacyBodyName).toBe('body')
    expect(splitRes.doc.virtualTorsoMeta?.reparentedFromRoot).toEqual(
      expect.arrayContaining(['head', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'])
    )
    // 源文档保持完全不可变
    expect(findBone(docWithBeltAndCape, 'body')).toBeDefined()
    expect(findBone(docWithBeltAndCape, 'pelvis')).toBeUndefined()

    const pelvis = findBone(splitRes.doc, 'pelvis')!
    const waist = findBone(splitRes.doc, 'waist')!
    const chest = findBone(splitRes.doc, 'chest')!
    const head = findBone(splitRes.doc, 'head')!
    const rightArm = findBone(splitRes.doc, 'rightArm')!
    const leftLeg = findBone(splitRes.doc, 'leftLeg')!
    const cape = findBone(splitRes.doc, 'cape')!
    expect(pelvis.origin).toEqual([0, 12, 0])
    expect(waist.parentId).toBe(pelvis.id)
    expect(chest.parentId).toBe(waist.id)
    expect(chest.origin).toEqual([0, 18, 0])
    expect(head.parentId).toBe(chest.id)
    expect(rightArm.parentId).toBe(chest.id)
    expect(cape.parentId).toBe(chest.id)
    expect(leftLeg.parentId).toBe(pelvis.id)
    expect(waist.children).toContain('cube:belt_thin')
    expect(splitRes.rigMeta.boneRoles['body']).toBeUndefined()
    expect(splitRes.rigMeta.boneRoles['pelvis']).toBe('pelvis')
    expect(splitRes.rigMeta.boneRoles['waist']).toBe('spine')
    expect(splitRes.rigMeta.boneRoles['chest']).toBe('chest')
    expect(canSplitTorso(splitRes.doc, splitRes.rigMeta)).toBe(false)

    // 保留虚拟躯干限位并正确写回 .geo.json
    const norm = normalizeRigMeta(steve, {
      ...baseMeta,
      jointLimits: { ...baseMeta.jointLimits, waist: { min: [-20, -25, -15], max: [30, 25, 15] } }
    }).meta
    expect(norm.jointLimits['waist']).toEqual({ min: [-20, -25, -15], max: [30, 25, 15] })

    const geoDoc = buildBendGeoDocument(docWithBeltAndCape, meta, {
      enabled: true,
      splitTorso: true
    })
    expect(geoDoc.rawSource).toBeUndefined()
    expect(geoDoc.rigMeta).toBeUndefined()
    expect(geoDoc.virtualTorsoMeta).toBeUndefined()
    const encoded = encodeBedrockGeo(geoDoc)
    expect(encoded.diagnostics).toEqual([])
    const decoded = decodeBedrockGeo(encoded.text)
    expect(findBone(decoded.document, 'pelvis')).toBeDefined()
    expect(findBone(decoded.document, 'waist')).toBeDefined()
    expect(findBone(decoded.document, 'chest')).toBeDefined()
  })

  it('buildBendGeoDocument({ enabled: true, splitTorso: true }) 导出完整分层 .bend.geo.json（含 Alex 21.5 臂枢轴与全部子方体往返）', () => {
    for (const variant of ['steve', 'alex'] as const) {
      const rig = buildProceduralPlayerRigDocument(variant)
      const meta = inferRigPhysicsMeta(rig)
      const geoDoc = buildBendGeoDocument(rig, meta, { enabled: true, splitTorso: true })
      const encoded = encodeBedrockGeo(geoDoc)
      expect(encoded.diagnostics).toEqual([])
      const round = decodeBedrockGeo(encoded.text).document

      const pelvis = findBone(round, 'pelvis')!
      const waist = findBone(round, 'waist')!
      const chest = findBone(round, 'chest')!
      const head = findBone(round, 'head')!
      const rightArm = findBone(round, 'rightArm')!
      const leftArm = findBone(round, 'leftArm')!
      const rightForearm = findBone(round, 'rightForearm')!
      const rightItem = findBone(round, 'rightItem')!
      const leftLeg = findBone(round, 'leftLeg')!
      const rightLeg = findBone(round, 'rightLeg')!
      const leftShin = findBone(round, 'leftShin')!

      expect(pelvis.parentId).toBeNull()
      expect(waist.parentId).toBe(pelvis.id)
      expect(chest.parentId).toBe(waist.id)
      expect(head.parentId).toBe(chest.id)
      expect(rightArm.parentId).toBe(chest.id)
      expect(leftArm.parentId).toBe(chest.id)
      expect(rightForearm.parentId).toBe(rightArm.id)
      expect(rightItem.parentId).toBe(rightForearm.id)
      expect(leftLeg.parentId).toBe(pelvis.id)
      expect(rightLeg.parentId).toBe(pelvis.id)
      expect(leftShin.parentId).toBe(leftLeg.id)

      // 保留 Alex 细手臂 21.5 枢轴与躯干/四肢全部几何体
      expect(rightArm.origin[1]).toBe(variant === 'alex' ? 21.5 : 22)
      expect(getBoneCubes(round, waist)).toHaveLength(1)
      expect(getBoneCubes(round, chest)).toHaveLength(1)
      expect(getBoneCubes(round, rightForearm)).toHaveLength(1)
      expect(getBoneCubes(round, leftShin)).toHaveLength(1)
    }
  })

  it('三段刚性躯干：参数化枢轴 [12,16,20,24]、阶梯 inflate、27 角点极值闭缝 0.0000 px、1.000x UV 与外衣保边封盖', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const jacketDoc: SceneDocument = {
      ...steve,
      nodes: {
        ...steve.nodes,
        'bone:body': {
          ...(steve.nodes['bone:body'] as BoneGroupNode),
          children: ['cube:body', 'cube:jacket']
        },
        'cube:jacket': {
          ...(steve.nodes['cube:body'] as CubeNode),
          id: 'cube:jacket',
          name: 'jacket',
          inflate: 0.25,
          uvOffset: [16, 32]
        }
      }
    }
    const meta = inferRigPhysicsMeta(jacketDoc)
    const res = expandSingleSegmentBendRig(jacketDoc, meta, {
      enabled: true,
      deformationMode: 'rigid_approx',
      splitTorso: true,
      torsoSplitMode: 'three_seg',
      torsoSplitRatio: 0.5,
      adaptiveSeamOverlap: true,
      seamOverlap: 0.25
    })
    expect(res.applied).toBe(true)
    expect(res.doc.virtualTorsoMeta?.torsoSplitMode).toBe('three_seg')

    const pelvis = findBone(res.doc, 'pelvis')!
    const waist = findBone(res.doc, 'waist')!
    const chest = findBone(res.doc, 'chest')!
    expect(pelvis.origin).toEqual([0, 12, 0])
    expect(waist.origin).toEqual([0, 16, 0])
    expect(chest.origin).toEqual([0, 20, 0])

    // 紧缩单节限位 [-25,-30,-18] ~ [30,30,18], stiffness: 0.72
    expect(res.rigMeta.jointLimits['waist']).toEqual({
      min: [-25, -30, -18],
      max: [30, 30, 18],
      stiffness: 0.72
    })
    expect(res.rigMeta.jointLimits['chest']).toEqual({
      min: [-25, -30, -18],
      max: [30, 30, 18],
      stiffness: 0.72
    })

    const pelvisCubes = getBoneCubes(res.doc, pelvis)
    const waistCubes = getBoneCubes(res.doc, waist)
    const chestCubes = getBoneCubes(res.doc, chest)
    expect(pelvisCubes).toHaveLength(2)
    expect(waistCubes).toHaveLength(2)
    expect(chestCubes).toHaveLength(2)

    const corePelvis = pelvisCubes.find((c) => c.name.startsWith('body'))!
    const coreWaist = waistCubes.find((c) => c.name.startsWith('body'))!
    const coreChest = chestCubes.find((c) => c.name.startsWith('body'))!
    expect(corePelvis.inflate).toBeCloseTo(0, 6)
    expect(coreWaist.inflate).toBeCloseTo(-0.015, 6)
    expect(coreChest.inflate).toBeCloseTo(-0.03, 6)
    expect(corePelvis.from[1]).toBe(12)
    expect(corePelvis.to[1]).toBeCloseTo(18.6, 5)
    expect(coreWaist.from[1]).toBe(16)
    expect(coreWaist.to[1]).toBeCloseTo(22.6, 5)
    expect(coreChest.from[1]).toBe(20)
    expect(coreChest.to[1]).toBe(24)

    const outerPelvis = pelvisCubes.find((c) => c.name.startsWith('jacket'))!
    const outerWaist = waistCubes.find((c) => c.name.startsWith('jacket'))!
    const outerChest = chestCubes.find((c) => c.name.startsWith('jacket'))!
    expect(outerPelvis.inflate).toBeCloseTo(0.25, 6)
    expect(outerWaist.inflate).toBeCloseTo(0.235, 6)
    expect(outerChest.inflate).toBeCloseTo(0.22, 6)

    // isOuter 保边封盖启用且采样邻接侧面纹理带（非禁用也非 1x1 原顶底黑边）
    expect(outerPelvis.faces.up.enabled).toBe(true)
    expect(outerWaist.faces.up.enabled).toBe(true)
    expect(outerWaist.faces.down.enabled).toBe(true)
    expect(outerChest.faces.down.enabled).toBe(true)
    const jacketRects = computeBoxFacePixelRects([8, 12, 4], [16, 32], {
      mirrorUv: false,
      boxUvFloatSize: false
    })
    const [jnU1, jnV1, jnU2, jnV2] = jacketRects.north
    expect(outerPelvis.faces.up.uv[0]).toBeGreaterThanOrEqual(jnU1 - 1e-6)
    expect(outerPelvis.faces.up.uv[2]).toBeLessThanOrEqual(jnU2 + 1e-6)
    expect(outerPelvis.faces.up.uv[1]).toBeGreaterThanOrEqual(jnV1 - 1e-6)
    expect(outerPelvis.faces.up.uv[3]).toBeLessThanOrEqual(jnV2 + 1e-6)

    // 侧壁 UV 向上同步延伸：像素密度严格维持 1.000x 且钳制于源矩形内
    const bodyRects = computeBoxFacePixelRects([8, 12, 4], [16, 16], {
      mirrorUv: false,
      boxUvFloatSize: false
    })
    for (const seg of [corePelvis, coreWaist, coreChest]) {
      const physH = seg.to[1] - seg.from[1]
      for (const dir of ['north', 'south', 'east', 'west'] as const) {
        const src = bodyRects[dir]
        const uv = seg.faces[dir].uv
        const uvH = Math.abs(uv[3] - uv[1])
        expect(uvH / physH).toBeCloseTo(1.0, 6)
        expect(Math.min(uv[1], uv[3])).toBeGreaterThanOrEqual(Math.min(src[1], src[3]) - 1e-6)
        expect(Math.max(uv[1], uv[3])).toBeLessThanOrEqual(Math.max(src[1], src[3]) + 1e-6)
      }
    }

    // 27 角点三轴极限扫描（Pitch [-25,0,30] x Yaw [-30,0,30] x Roll [-18,0,18]）接缝垂直间隙为 0.0000 px
    const halfX = 4 + outerWaist.inflate
    const halfZ = 2 + outerWaist.inflate
    const overlapDist = outerPelvis.to[1] - 16
    let maxGap = 0
    for (const rx of [-25, 0, 30]) {
      for (const ry of [-30, 0, 30]) {
        for (const rz of [-18, 0, 18]) {
          const q = quatFromEuler([rx, ry, rz], 'ZYX')
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const rotated = quatRotateVec3(q, [sx * halfX, 0, sz * halfZ])
              const gap = Math.max(0, rotated[1] - overlapDist)
              if (gap > maxGap) maxGap = gap
            }
          }
        }
      }
    }
    expect(maxGap).toBe(0)

    // 参数化非对称比例 torsoSplitRatio = 0.4 及自定义自适应接缝计算
    const customRatio = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg',
      torsoSplitRatio: 0.4
    })
    expect(findBone(customRatio.doc, 'waist')!.origin[1]).toBeCloseTo(15.2, 5)
    expect(findBone(customRatio.doc, 'chest')!.origin[1]).toBeCloseTo(19.2, 5)
    expect(computeAdaptiveSeamOverlap(0.25, 0)).toBeCloseTo(0.25, 5)
    expect(computeAdaptiveSeamOverlap(0.25, 60)).toBeCloseTo(2.6, 5)

    // 高度 < 6 的短躯干在 three_seg 下安全回退至两段并输出警告
    const shortBase = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'short_torso' })
    const shortDoc: SceneDocument = {
      ...shortBase,
      rootNodes: ['bone:body'],
      nodes: {
        'bone:body': {
          kind: 'group',
          id: 'bone:body',
          name: 'body',
          parentId: null,
          origin: [0, 17, 0],
          rotation: [0, 0, 0],
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: ['cube:body']
        },
        'cube:body': {
          ...(steve.nodes['cube:body'] as CubeNode),
          from: [-4, 12, -2],
          to: [4, 17, 2]
        }
      }
    }
    const fallbackRes = expandSingleSegmentBendRig(shortDoc, inferRigPhysicsMeta(shortDoc), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    expect(fallbackRes.applied).toBe(true)
    expect(fallbackRes.doc.virtualTorsoMeta?.torsoSplitMode).toBe('two_seg_legacy')
    expect(fallbackRes.diagnostics?.some((d) => d.code === 'torso_three_seg_height_fallback')).toBe(
      true
    )

    // validateBendConfig 边界校验
    const okErrors: string[] = []
    const parsedCfg = validateBendConfig(
      {
        enabled: true,
        deformationMode: 'flexible_dqs',
        torsoSplitMode: 'three_seg',
        seamOverlap: 2.6,
        adaptiveSeamOverlap: true,
        dqsRingCount: 8
      },
      okErrors
    )
    expect(okErrors).toEqual([])
    expect(parsedCfg?.dqsRingCount).toBe(8)

    const badErrors: string[] = []
    validateBendConfig(
      {
        enabled: true,
        deformationMode: 'bad',
        torsoSplitMode: 'four_seg',
        seamOverlap: 3.2,
        dqsRingCount: 5
      },
      badErrors
    )
    expect(badErrors.length).toBe(4)
  })

  it('bakeStancePoseToClip 沿整条轨道偏置所有关键帧（含 step pre/post 与 dataPoints[1]）且仅对空轨插入', () => {
    const clip: AnimationClip = {
      id: 'stance_bake_multi',
      name: 'stance_bake_multi',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 20,
      effects: [],
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k0',
              time: 0,
              interpolation: 'step',
              uniform: false,
              dataPoints: [{ pre: [10, 0, 0], post: [20, 0, 0] }, { pre: [5, 0, 0] }]
            },
            {
              id: 'k1',
              time: 0.8,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [-15, 0, 0] }]
            }
          ]
        }
      ]
    }
    const stance: StanceBasePoseConfig = {
      enabled: true,
      squatDepth: 0.4,
      armBend: 0.5,
      boneOffsets: {
        rightArm: { rotation: [5, 0, 0] },
        pelvis: { position: [0, -2, 0] }
      }
    }
    const baked = bakeStancePoseToClip(clip, stance, { timeSec: 0 })
    const armTr = baked.tracks.find((t) => t.boneName === 'rightArm')!
    expect(armTr.keyframes).toHaveLength(2)
    expect(armTr.keyframes[0]?.dataPoints[0]?.pre[0]).toBeCloseTo(15, 3)
    expect(armTr.keyframes[0]?.dataPoints[0]?.post?.[0]).toBeCloseTo(25, 3)
    expect(armTr.keyframes[0]?.dataPoints[1]?.pre[0]).toBeCloseTo(10, 3)
    expect(armTr.keyframes[1]?.dataPoints[0]?.pre[0]).toBeCloseTo(-10, 3)
    const pelvisTr = baked.tracks.find((t) => t.boneName === 'pelvis')
    expect(pelvisTr?.keyframes).toHaveLength(1)
    expect(pelvisTr?.keyframes[0]?.dataPoints[0]?.pre).toEqual([0, -2, 0])

    const poseErrors: string[] = []
    const poseEntries = validatePoseLibraryEntries([], poseErrors)
    expect(poseEntries).toEqual([])
    expect(poseErrors).toEqual([])
  })
})
