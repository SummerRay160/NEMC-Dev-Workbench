/** 刚体物理烘焙非零静态旋转骨骼在战斗站姿与四元数插值模式下的世界姿态还原回归测试。 */
import {
  composePoseWithStance,
  createEmptyCubeFaces,
  createEmptySceneDocument,
  evaluateClipPose,
  getFormatProfile,
  quatFromEuler,
  solveSceneForwardKinematics,
  type AnimationClip,
  type BoneGroupNode,
  type CubeNode,
  type PhysicsStepSample,
  type PhysicsWorldPort,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import { describe, expect, it } from 'vitest'
import { buildPhysicsObbSpecFromBone, simulateAndBakeBonePhysics } from './sim/physics-bake-ops'
import { createRapierWorldAdapter } from './sim/rapier-world-adapter'

function createGimbalLockPropDoc(): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'gimbal_prop' })
  const prop: BoneGroupNode = {
    kind: 'group',
    id: 'g_prop',
    name: 'prop',
    parentId: null,
    origin: [4, 20, -2],
    rotation: [15, 90, 20],
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    children: ['c_prop']
  }
  const cube: CubeNode = {
    kind: 'cube',
    id: 'c_prop',
    name: 'c_prop',
    parentId: 'g_prop',
    from: [2, 18, -4],
    to: [6, 22, 0],
    origin: [4, 20, -2],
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
  return { ...base, rootNodes: ['g_prop'], nodes: { g_prop: prop, c_prop: cube } }
}

function createRotatedPropDoc(): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'rotated_prop' })
  const prop: BoneGroupNode = {
    kind: 'group',
    id: 'g_prop',
    name: 'prop',
    parentId: null,
    origin: [4, 20, -2],
    rotation: [25, -40, 15],
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    children: ['c_prop']
  }
  const cube: CubeNode = {
    kind: 'cube',
    id: 'c_prop',
    name: 'c_prop',
    parentId: 'g_prop',
    from: [2, 18, -4],
    to: [6, 22, 0],
    origin: [4, 20, -2],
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
  return { ...base, rootNodes: ['g_prop'], nodes: { g_prop: prop, c_prop: cube } }
}

function quatAngleErr(a: Vec4, b: Vec4): number {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  return 2 * Math.acos(Math.min(1, dot))
}

describe('simulateAndBakeBonePhysics non-zero static bone.rotation regression', () => {
  it('recovers world pose when stanceBasePose is enabled on a bone with non-zero static rotation', async () => {
    const doc = createRotatedPropDoc()
    const clip: AnimationClip = {
      id: 'c_stance',
      name: 'throw_stance',
      length: 1.0,
      loop: 'once',
      override: false,
      snapping: 60,
      tracks: [],
      effects: []
    }
    const stanceBasePose: StanceBasePoseConfig = {
      enabled: true,
      squatDepth: 0,
      armBend: 0,
      boneOffsets: {
        prop: { position: [2, 1, -1], rotation: [12, -20, 8] }
      }
    }
    const worldSamples: PhysicsStepSample[] = [0, 0.2, 0.4].map((t) => ({
      time: t,
      position: [4 + 10 * t, 20 - 40 * t * t, -2],
      quaternion: quatFromEuler([20 * t, 35 * t, -15 * t], 'ZYX'),
      linearVel: [10, -80 * t, 0],
      angularVel: [0, 0, 0],
      contactCount: 0,
      sleeping: false
    }))
    const port: PhysicsWorldPort = { simulateObbBody: async () => worldSamples }
    const res = await simulateAndBakeBonePhysics({
      port,
      doc,
      clip,
      boneName: 'prop',
      world: {
        gravity: [0, -512, 0],
        groundY: 0,
        groundFriction: 0.8,
        groundRestitution: 0,
        substeps: 2
      },
      body: {
        id: 'prop',
        mass: 1,
        halfExtents: [2, 2, 2],
        centerOffset: [0, 0, 0],
        restitution: 0,
        friction: 0.6,
        linearDamping: 0,
        angularDamping: 0,
        initialPos: [4, 20, -2],
        initialQuat: [0, 0, 0, 1],
        initialLinearVel: [10, 0, 0],
        initialAngularVel: [0, 0, 0]
      },
      maxDurationSec: 0.5,
      launchTimeSec: 0.5,
      stanceBasePose,
      posTolerance: 0.01,
      rotToleranceDeg: 0.05
    })

    for (const s of worldSamples) {
      const poses = evaluateClipPose(res.updatedClip, 0.5 + s.time, { doc })
      composePoseWithStance(poses, stanceBasePose, { doc })
      const fk = solveSceneForwardKinematics(doc, { poses })
      const propFk = fk.get('g_prop')
      expect(propFk).toBeDefined()
      if (!propFk) continue
      expect(quatAngleErr(propFk.worldQuat, s.quaternion)).toBeLessThan(1e-2)
    }
  })

  it('recovers world pose when profile.quaternionInterpolation is enabled on a bone with non-zero static rotation', async () => {
    const doc = createRotatedPropDoc()
    const clip: AnimationClip = {
      id: 'c_quat',
      name: 'throw_quat',
      length: 1.0,
      loop: 'once',
      override: false,
      snapping: 60,
      tracks: [],
      effects: []
    }
    const worldSamples: PhysicsStepSample[] = [0, 0.2, 0.4].map((t) => ({
      time: t,
      position: [4 + 10 * t, 20, -2],
      quaternion: quatFromEuler([20 * t, 35 * t, -15 * t], 'ZYX'),
      linearVel: [10, 0, 0],
      angularVel: [0, 0, 0],
      contactCount: 0,
      sleeping: false
    }))
    const port: PhysicsWorldPort = { simulateObbBody: async () => worldSamples }
    const res = await simulateAndBakeBonePhysics({
      port,
      doc,
      clip,
      boneName: 'prop',
      world: {
        gravity: [0, -512, 0],
        groundY: 0,
        groundFriction: 0.8,
        groundRestitution: 0,
        substeps: 2
      },
      body: {
        id: 'prop',
        mass: 1,
        halfExtents: [2, 2, 2],
        centerOffset: [0, 0, 0],
        restitution: 0,
        friction: 0.6,
        linearDamping: 0,
        angularDamping: 0,
        initialPos: [4, 20, -2],
        initialQuat: [0, 0, 0, 1],
        initialLinearVel: [10, 0, 0],
        initialAngularVel: [0, 0, 0]
      },
      maxDurationSec: 0.5,
      launchTimeSec: 0,
      posTolerance: 0.01,
      rotToleranceDeg: 0.05
    })
    const quatProfile = { ...getFormatProfile('bedrock_entity'), quaternionInterpolation: true }
    for (const s of worldSamples) {
      const poses = evaluateClipPose(res.updatedClip, s.time, { doc, profile: quatProfile })
      const fk = solveSceneForwardKinematics(doc, { poses })
      const propFk = fk.get('g_prop')
      expect(propFk).toBeDefined()
      if (!propFk) continue
      expect(quatAngleErr(propFk.worldQuat, s.quaternion)).toBeLessThan(1e-2)
    }
  })

  it('prevents 180-degree gimbal flips across all frames when static bone.rotation sits at [15, 90, 20]', async () => {
    const doc = createGimbalLockPropDoc()
    const clip: AnimationClip = {
      id: 'c_gimbal',
      name: 'throw_gimbal',
      length: 1.5,
      loop: 'once',
      override: false,
      snapping: 60,
      tracks: [],
      effects: []
    }
    const body = buildPhysicsObbSpecFromBone({
      doc,
      clip,
      boneName: 'prop',
      initialLinearVel: [15, 10, 5],
      initialAngularVel: [1, 2, 1]
    })
    const res = await simulateAndBakeBonePhysics({
      port: createRapierWorldAdapter(),
      doc,
      clip,
      boneName: 'prop',
      world: {
        gravity: [0, -512, 0],
        groundY: 0,
        groundFriction: 0.8,
        groundRestitution: 0.4,
        substeps: 2
      },
      body,
      maxDurationSec: 1.5,
      launchTimeSec: 0,
      posTolerance: 0.15,
      rotToleranceDeg: 0.8
    })
    let maxRotErrDeg = 0
    let flippedFrames = 0
    for (const s of res.samples) {
      const poses = evaluateClipPose(res.updatedClip, s.time, { doc })
      const fk = solveSceneForwardKinematics(doc, { poses })
      const propFk = fk.get('g_prop')
      expect(propFk).toBeDefined()
      if (!propFk) continue
      const errDeg = (quatAngleErr(propFk.worldQuat, s.quaternion) * 180) / Math.PI
      if (errDeg > maxRotErrDeg) maxRotErrDeg = errDeg
      if (errDeg > 90) flippedFrames += 1
    }
    expect(flippedFrames).toBe(0)
    expect(maxRotErrDeg).toBeLessThan(1.5)
  })
})
