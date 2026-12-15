import { describe, expect, it } from 'vitest'
import {
  compileFkHierarchy,
  createEmptySceneDocument,
  createFkBufferWorkspace,
  createFkLocalPoseBuffers,
  mat4FromQuat,
  mat4FromTranslationRotationScale,
  mat4Multiply,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  solveSceneFkIntoBuffers,
  solveSceneForwardKinematics,
  vec3Add,
  vec3Sub,
  type BoneGroupNode,
  type FkBonePoseInput,
  type LocatorNode,
  type Mat4Tuple,
  type SceneDocument,
  type Vec3
} from '../index'

function makeGroup(
  id: string,
  name: string,
  opts: {
    readonly parentId?: string | null
    readonly origin?: Vec3
    readonly rotation?: Vec3
    readonly children?: readonly string[]
  } = {}
): BoneGroupNode {
  return {
    kind: 'group',
    id,
    name,
    parentId: opts.parentId ?? null,
    origin: opts.origin ?? [0, 0, 0],
    rotation: opts.rotation ?? [0, 0, 0],
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    children: opts.children ?? []
  }
}

function makeLocator(
  id: string,
  name: string,
  opts: {
    readonly parentId?: string | null
    readonly position?: Vec3
    readonly rotation?: Vec3
    readonly ignoreInheritedScale?: boolean
  } = {}
): LocatorNode {
  return {
    kind: 'locator',
    id,
    name,
    parentId: opts.parentId ?? null,
    position: opts.position ?? [0, 0, 0],
    rotation: opts.rotation ?? [0, 0, 0],
    ignoreInheritedScale: opts.ignoreInheritedScale ?? false,
    visible: true,
    locked: false,
    export: true
  }
}

function expectMatClose(actual: ArrayLike<number>, expected: Mat4Tuple, digits = 10): void {
  for (let i = 0; i < 16; i++) {
    expect(actual[i]).toBeCloseTo(expected[i] ?? 0, digits)
  }
}

function expectVecClose(actual: ArrayLike<number>, expected: readonly number[], digits = 10): void {
  for (let i = 0; i < expected.length; i++) {
    expect(actual[i]).toBeCloseTo(expected[i] ?? 0, digits)
  }
}

describe('solveSceneForwardKinematics', () => {
  it('matches analytical ground-truth matrices across multi-level rotated bones and parentOrigin offsets', () => {
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity' })
    const doc: SceneDocument = {
      ...base,
      rootNodes: ['bone:root'],
      nodes: {
        'bone:root': makeGroup('bone:root', 'rootBone', {
          origin: [2, 10, -4],
          rotation: [0, 90, 0],
          children: ['bone:child']
        }),
        'bone:child': makeGroup('bone:child', 'childBone', {
          parentId: 'bone:root',
          origin: [6, 14, -4],
          rotation: [30, 0, 0],
          children: ['bone:leaf']
        }),
        'bone:leaf': makeGroup('bone:leaf', 'leafBone', {
          parentId: 'bone:child',
          origin: [6, 14, 2],
          rotation: [0, 0, -25]
        })
      }
    }

    const poses = new Map<string, FkBonePoseInput>([
      ['rootbone', { position: [1, 2, 3], rotationDeg: [10, 0, 0] }],
      ['CHILDBONE', { rotationDeg: [0, 45, 0] }],
      ['leafBone', { scale: [1.5, 2, 0.5] }]
    ])

    const result = solveSceneForwardKinematics(doc, { poses })

    const qRoot = quatFromEuler([10, 90, 0], 'ZYX')
    const mRoot = mat4FromQuat(qRoot, vec3Add([2, 10, -4], [1, 2, 3]), [1, 1, 1])
    const qChild = quatFromEuler([30, 45, 0], 'ZYX')
    const mChildLocal = mat4FromQuat(qChild, vec3Sub([6, 14, -4], [2, 10, -4]), [1, 1, 1])
    const mChild = mat4Multiply(mRoot, mChildLocal)
    const qLeaf = quatFromEuler([0, 0, -25], 'ZYX')
    const mLeafLocal = mat4FromQuat(qLeaf, vec3Sub([6, 14, 2], [6, 14, -4]), [1.5, 2, 0.5])
    const mLeaf = mat4Multiply(mChild, mLeafLocal)

    const rootOut = result.get('bone:root')!
    const childOut = result.get('bone:child')!
    const leafOut = result.get('bone:leaf')!

    expectMatClose(rootOut.worldMat, mRoot)
    expectMatClose(childOut.worldMat, mChild)
    expectMatClose(leafOut.worldMat, mLeaf)
    expectVecClose(leafOut.worldPos, [mLeaf[12], mLeaf[13], mLeaf[14]])
    expectVecClose(
      leafOut.worldQuat,
      quatNormalize(quatMultiply(quatMultiply(qRoot, qChild), qLeaf))
    )
    expect(childOut.parentOrigin).toEqual([2, 10, -4])
    expect(leafOut.parentOrigin).toEqual([6, 14, -4])
    expectMatClose(leafOut.parentWorldMat, mChild)
  })

  it('distinguishes rotationQuat composition from component-wise rotationDeg and respects eulerOrder', () => {
    const base = createEmptySceneDocument({ formatId: 'java_block' })
    const doc: SceneDocument = {
      ...base,
      rootNodes: ['bone:a', 'bone:b'],
      nodes: {
        'bone:a': makeGroup('bone:a', 'a', { origin: [0, 4, 0], rotation: [25, 35, 0] }),
        'bone:b': makeGroup('bone:b', 'b', { origin: [0, 4, 0], rotation: [25, 35, 0] })
      }
    }

    const deltaDeg: Vec3 = [15, -40, 20]
    const deltaQuat = quatFromEuler(deltaDeg, 'XYZ')
    const poses = new Map<string, FkBonePoseInput>([
      ['a', { rotationQuat: deltaQuat }],
      ['b', { rotationDeg: deltaDeg }]
    ])

    const xyzRes = solveSceneForwardKinematics(doc, { poses })
    const expectedQuatComp = quatNormalize(
      quatMultiply(quatFromEuler([25, 35, 0], 'XYZ'), deltaQuat)
    )
    const expectedDegComp = quatFromEuler([40, -5, 20], 'XYZ')

    expectVecClose(xyzRes.get('bone:a')!.worldQuat, expectedQuatComp)
    expectVecClose(xyzRes.get('bone:b')!.worldQuat, expectedDegComp)
    const maxDiff = Math.max(
      ...xyzRes
        .get('bone:a')!
        .worldQuat.map((v, idx) => Math.abs(v - xyzRes.get('bone:b')!.worldQuat[idx]!))
    )
    expect(maxDiff).toBeGreaterThan(1e-2)

    const zyxOverride = solveSceneForwardKinematics(doc, { poses, eulerOrder: 'ZYX' })
    const expectedZyx = quatNormalize(quatMultiply(quatFromEuler([25, 35, 0], 'ZYX'), deltaQuat))
    expectVecClose(zyxOverride.get('bone:a')!.worldQuat, expectedZyx)
  })

  it('handles LocatorNode.position, includeLocators flag, and ignoreInheritedScale with positive and negative parent scale', () => {
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity' })
    const doc: SceneDocument = {
      ...base,
      rootNodes: ['bone:arm', 'bone:neg'],
      nodes: {
        'bone:arm': makeGroup('bone:arm', 'arm', {
          origin: [4, 12, 0],
          rotation: [0, 30, 0],
          children: ['loc:inherited', 'loc:unscaled']
        }),
        'loc:inherited': makeLocator('loc:inherited', 'tipInherited', {
          parentId: 'bone:arm',
          position: [4, 6, 2],
          rotation: [10, 0, 0],
          ignoreInheritedScale: false
        }),
        'loc:unscaled': makeLocator('loc:unscaled', 'tipUnscaled', {
          parentId: 'bone:arm',
          position: [4, 6, 2],
          rotation: [10, 0, 0],
          ignoreInheritedScale: true
        }),
        'bone:neg': makeGroup('bone:neg', 'negArm', {
          origin: [0, 0, 0],
          children: ['loc:negUnscaled']
        }),
        'loc:negUnscaled': makeLocator('loc:negUnscaled', 'negTip', {
          parentId: 'bone:neg',
          position: [2, 0, 0],
          ignoreInheritedScale: true
        })
      }
    }

    const withoutLoc = solveSceneForwardKinematics(doc)
    expect(withoutLoc.has('loc:inherited')).toBe(false)
    expect(withoutLoc.has('loc:unscaled')).toBe(false)

    const poses = new Map<string, FkBonePoseInput>([
      ['arm', { scale: [2, 3, 0.5] }],
      ['tipInherited', { position: [1, -1, 0], scale: [1, 2, 1] }],
      ['tipUnscaled', { position: [1, -1, 0], scale: [1, 2, 1] }],
      ['negArm', { scale: [-2, 3, 0.5] }]
    ])

    const withLoc = solveSceneForwardKinematics(doc, { poses, includeLocators: true })
    const inh = withLoc.get('loc:inherited')!
    const uns = withLoc.get('loc:unscaled')!
    const negUns = withLoc.get('loc:negUnscaled')!

    // Inherited locator matches analytical M_arm * M_loc with non-uniform parent scale
    const mArm = mat4FromQuat(quatFromEuler([0, 30, 0], 'ZYX'), [4, 12, 0], [2, 3, 0.5])
    const mLoc = mat4FromQuat(quatFromEuler([10, 0, 0], 'ZYX'), [1, -7, 2], [1, 2, 1])
    expectMatClose(inh.worldMat, mat4Multiply(mArm, mLoc))

    // ignoreInheritedScale cancels parent scale columns before locator local matrix
    const mLocUns = mat4FromQuat(quatFromEuler([10, 0, 0], 'ZYX'), [1, -7, 2], [0.5, 2 / 3, 2])
    expectMatClose(uns.worldMat, mat4Multiply(mArm, mLocUns))
    // World position uses node.position - parentOrigin + pose.position = [1, -7, 2] transformed by arm
    expectVecClose(uns.worldPos, inh.worldPos)

    // Negative parent determinant cancels reflection on X so world X axis flips back to -1
    expect(negUns.worldMat[0]).toBeCloseTo(1, 10)
    expect(negUns.worldMat[5]).toBeCloseTo(1, 10)
    expect(negUns.worldMat[10]).toBeCloseTo(1, 10)
    expectVecClose(negUns.worldPos, [-4, 0, 0])
  })
})

describe('compileFkHierarchy & solveSceneFkIntoBuffers', () => {
  it('matches solveSceneForwardKinematics within 1e-10 across nested bones, locators, and poses', () => {
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity' })
    const doc: SceneDocument = {
      ...base,
      rootNodes: ['bone:pelvis'],
      nodes: {
        'bone:pelvis': makeGroup('bone:pelvis', 'pelvis', {
          origin: [0, 12, 0],
          rotation: [5, -15, 8],
          children: ['bone:torso']
        }),
        'bone:torso': makeGroup('bone:torso', 'torso', {
          parentId: 'bone:pelvis',
          origin: [0, 18, 0],
          rotation: [12, 20, -6],
          children: ['bone:arm', 'loc:cape']
        }),
        'bone:arm': makeGroup('bone:arm', 'arm', {
          parentId: 'bone:torso',
          origin: [5, 22, 0],
          rotation: [-35, 10, 15],
          children: ['loc:hand']
        }),
        'loc:hand': makeLocator('loc:hand', 'handTip', {
          parentId: 'bone:arm',
          position: [6, 13, -1],
          rotation: [15, 0, -10],
          ignoreInheritedScale: true
        }),
        'loc:cape': makeLocator('loc:cape', 'capePin', {
          parentId: 'bone:torso',
          position: [0, 21, 2],
          ignoreInheritedScale: false
        })
      }
    }

    const poses = new Map<string, FkBonePoseInput>([
      ['pelvis', { position: [2, -1, 3], rotationDeg: [10, 25, -5], scale: [1.2, 0.9, 1.1] }],
      ['torso', { rotationQuat: quatFromEuler([-18, 30, 12], 'ZYX'), scale: [1.5, 2, 0.75] }],
      ['arm', { rotationDeg: [20, -40, 5] }],
      ['handTip', { position: [0.5, -0.5, 1], scale: [1.25, 1.25, 1.25] }]
    ])

    const refMap = solveSceneForwardKinematics(doc, { poses, includeLocators: true })
    const hierarchy = compileFkHierarchy(doc, { includeLocators: true })
    const local = createFkLocalPoseBuffers(hierarchy)
    const workspace = createFkBufferWorkspace(hierarchy.boneCount)

    // Populate pre-allocated local buffers matching poses
    const writePose = (nameLower: string, pose: FkBonePoseInput, nodeRotation: Vec3) => {
      const idx = hierarchy.indexByNameLower.get(nameLower)!
      const p3 = idx * 3
      const q4 = idx * 4
      if (pose.position) {
        for (let k = 0; k < 3; k++) {
          local.localPos[p3 + k] = (local.localPos[p3 + k] ?? 0) + (pose.position[k] ?? 0)
        }
      }
      if (pose.rotationQuat) {
        const q = quatNormalize(quatMultiply(quatFromEuler(nodeRotation, 'ZYX'), pose.rotationQuat))
        for (let k = 0; k < 4; k++) local.localQuat[q4 + k] = q[k] ?? 0
      } else if (pose.rotationDeg) {
        const q = quatFromEuler(vec3Add(nodeRotation, pose.rotationDeg), 'ZYX')
        for (let k = 0; k < 4; k++) local.localQuat[q4 + k] = q[k] ?? 0
      }
      if (pose.scale) {
        for (let k = 0; k < 3; k++) local.localScale[p3 + k] = pose.scale[k] ?? 1
      }
    }

    writePose('pelvis', poses.get('pelvis')!, [5, -15, 8])
    writePose('torso', poses.get('torso')!, [12, 20, -6])
    writePose('arm', poses.get('arm')!, [-35, 10, 15])
    writePose('handtip', poses.get('handTip')!, [15, 0, -10])

    solveSceneFkIntoBuffers(hierarchy, local, workspace)

    for (let i = 0; i < hierarchy.boneCount; i++) {
      const id = hierarchy.nodeIds[i]!
      const ref = refMap.get(id)!
      const matSlice = workspace.worldMats.subarray(i * 16, i * 16 + 16)
      const posSlice = workspace.worldPos.subarray(i * 3, i * 3 + 3)
      const quatSlice = workspace.worldQuats.subarray(i * 4, i * 4 + 4)
      expectMatClose(matSlice, ref.worldMat, 10)
      expectVecClose(posSlice, ref.worldPos, 10)
      expectVecClose(quatSlice, ref.worldQuat, 10)
    }
  })

  it('performs zero heap allocations per frame in steady-state solveSceneFkIntoBuffers calls', () => {
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity' })
    const nodes: Record<string, BoneGroupNode> = {}
    const rootNodes: string[] = []
    for (let i = 0; i < 24; i++) {
      const id = `bone:${i}`
      const parentId = i === 0 ? null : `bone:${i - 1}`
      nodes[id] = makeGroup(id, `b_${i}`, {
        parentId,
        origin: [i * 0.5, i * 2, 0],
        rotation: [5, -3, 2],
        children: i < 23 ? [`bone:${i + 1}`] : []
      })
      if (i === 0) rootNodes.push(id)
    }
    const doc: SceneDocument = { ...base, rootNodes, nodes }
    const hierarchy = compileFkHierarchy(doc)
    const local = createFkLocalPoseBuffers(hierarchy)
    const workspace = createFkBufferWorkspace(hierarchy.boneCount)
    const { worldMats, worldPos, worldQuats, scratchMat } = workspace

    const runBatch = (count: number): void => {
      for (let i = 0; i < count; i++) {
        const qx = (i % 7) * 0.01
        const invLen = 1 / Math.sqrt(qx * qx + 1)
        local.localQuat[0] = qx * invLen
        local.localQuat[3] = invLen
        solveSceneFkIntoBuffers(hierarchy, local, workspace)
      }
    }

    runBatch(2000)

    const proc = (globalThis as { process?: { memoryUsage?: () => { heapUsed: number } } }).process
    const beforeHeap = proc?.memoryUsage?.().heapUsed ?? 0
    runBatch(30000)
    const afterHeap = proc?.memoryUsage?.().heapUsed ?? 0

    expect(workspace.worldMats).toBe(worldMats)
    expect(workspace.worldPos).toBe(worldPos)
    expect(workspace.worldQuats).toBe(worldQuats)
    expect(workspace.scratchMat).toBe(scratchMat)
    expect(Number.isFinite(workspace.worldPos[(hierarchy.boneCount - 1) * 3]!)).toBe(true)
    if (proc?.memoryUsage) {
      // Even with test-loop overhead, zero-alloc solver keeps heap delta near zero across 30k frames
      expect(afterHeap - beforeHeap).toBeLessThan(256 * 1024)
    }
  })

  it('guards against cyclic bone hierarchies in both solveSceneForwardKinematics and compileFkHierarchy (HIGH-16)', () => {
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity' })
    const doc: SceneDocument = {
      ...base,
      rootNodes: ['bone:a'],
      nodes: {
        'bone:a': makeGroup('bone:a', 'a', { parentId: 'bone:b', children: ['bone:b'] }),
        'bone:b': makeGroup('bone:b', 'b', { parentId: 'bone:a', children: ['bone:a'] })
      }
    }
    const fk = solveSceneForwardKinematics(doc)
    expect(fk.size).toBe(2)
    const hierarchy = compileFkHierarchy(doc)
    expect(hierarchy.boneCount).toBe(2)
  })

  it('supports explicit XYZ euler order in mat4FromTranslationRotationScale (LOW-01)', () => {
    const mZyx = mat4FromTranslationRotationScale([1, 2, 3], [30, 45, 60])
    const mXyz = mat4FromTranslationRotationScale([1, 2, 3], [30, 45, 60], {
      scale: [2, 2, 2],
      order: 'XYZ'
    })
    expectMatClose(mZyx, mat4FromQuat(quatFromEuler([30, 45, 60], 'ZYX'), [1, 2, 3], [1, 1, 1]))
    expectMatClose(mXyz, mat4FromQuat(quatFromEuler([30, 45, 60], 'XYZ'), [1, 2, 3], [2, 2, 2]))
  })
})
