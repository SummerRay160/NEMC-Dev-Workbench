import {
  createEmptyCubeFaces,
  createEmptySceneDocument,
  DEFAULT_MC_GRAVITY_PX_S2,
  DEFAULT_PX_PER_METER,
  evaluateClipPose,
  quatFromEuler,
  solveParabolicArcFromTarget,
  solveSceneForwardKinematics,
  unbakeSamplesToBoneTracks,
  type AnimationClip,
  type BoneGroupNode,
  type CubeNode,
  type SceneDocument,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import { describe, expect, it } from 'vitest'
import {
  applyBakedTracksToClip,
  buildPhysicsObbSpecFromBone,
  computeBoneObbBounds,
  simulateAndBakeBonePhysics,
  type PhysicsBakeMetadata
} from './sim/physics-bake-ops'
import { ensureRapierReady } from './sim/rapier-loader'
import { createRapierWorldAdapter } from './sim/rapier-world-adapter'

function makePropModelDoc(): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'crate_prop' })
  const bone: BoneGroupNode = {
    kind: 'group',
    id: 'b_crate',
    name: 'crate',
    parentId: null,
    origin: [0, 24, 0],
    rotation: [0, 0, 0],
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    children: ['c_top', 'c_side']
  }
  const cTop: CubeNode = {
    kind: 'cube',
    id: 'c_top',
    name: 'c_top',
    parentId: 'b_crate',
    from: [-4, 24, -4],
    to: [4, 30, 4],
    origin: [0, 27, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: false,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces(null),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true
  }
  const cSide: CubeNode = {
    kind: 'cube',
    id: 'c_side',
    name: 'c_side',
    parentId: 'b_crate',
    from: [4, 24, -2],
    to: [8, 28, 2],
    origin: [6, 26, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: false,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces(null),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true
  }
  return {
    ...base,
    rootNodes: ['b_crate'],
    nodes: { b_crate: bone, c_top: cTop, c_side: cSide }
  }
}

function makeEmptyClip(): AnimationClip {
  return {
    id: 'clip_throw',
    name: 'throw',
    loop: 'once',
    override: false,
    length: 1.5,
    snapping: 30,
    tracks: [],
    effects: []
  }
}

describe('Rapier3D WASM world adapter & physics bake ops', () => {
  it('initializes WASM singleton and simulates OBB bounce, multi-point contact, and rolling stop settlement', async () => {
    const rapierA = await ensureRapierReady()
    const rapierB = await ensureRapierReady()
    expect(rapierA).toBe(rapierB)

    const doc = makePropModelDoc()
    const bounds = computeBoneObbBounds(doc, 'crate')
    expect(bounds.halfExtents).toEqual([6, 3, 4])
    expect(bounds.centerOffset).toEqual([2, 3, 0])
    expect(bounds.compoundBoxes).toHaveLength(2)

    const adapter = createRapierWorldAdapter()
    const arc = solveParabolicArcFromTarget({
      startPos: [0, 24, 0],
      targetPos: [28, 3, 0],
      arcHeightOffset: 16,
      gravityY: DEFAULT_MC_GRAVITY_PX_S2
    })

    const body = buildPhysicsObbSpecFromBone({
      doc,
      boneName: 'crate',
      initialLinearVel: arc.launchVelocity,
      initialAngularVel: [0.5, 1.2, -2.5],
      collider: { restitution: 0.45, friction: 0.75, linearDamping: 0.15, angularDamping: 0.2 }
    })

    const samples = await adapter.simulateObbBody({
      world: {
        gravity: [0, DEFAULT_MC_GRAVITY_PX_S2, 0],
        pxPerMeter: DEFAULT_PX_PER_METER,
        groundY: 0,
        groundFriction: 0.85,
        groundRestitution: 0.4,
        substeps: 2
      },
      body,
      maxDurationSec: 3.0,
      dt: 1 / 60,
      sleepSpeedThreshold: 2.0,
      sleepMinTimeSec: 0.15
    })

    expect(samples.length).toBeGreaterThan(20)
    expect(samples[0]!.position[1]).toBeCloseTo(24, 2)
    expect(samples.some((s) => s.contactCount > 0)).toBe(true)

    const last = samples[samples.length - 1]!
    expect(last.sleeping).toBe(true)
    expect(last.position[0]).toBeGreaterThan(15)
    expect(last.position[1]).toBeGreaterThanOrEqual(-0.5)
    expect(last.position[1]).toBeLessThan(8)
    const finalSpeed = Math.hypot(last.linearVel[0], last.linearVel[1], last.linearVel[2])
    expect(finalSpeed).toBeLessThan(2.5)
  })

  it('bakes Rapier simulation via unbake pipeline into editable BoneTracks and frees worlds cleanly across repeated runs', async () => {
    const adapter = createRapierWorldAdapter()
    const doc = makePropModelDoc()
    const clip = makeEmptyClip()
    const body = buildPhysicsObbSpecFromBone({
      doc,
      clip,
      boneName: 'crate',
      initialLinearVel: [18, 12, -6],
      initialAngularVel: [0.2, 2.0, 0.4]
    })

    const bakeRes = await simulateAndBakeBonePhysics({
      port: adapter,
      doc,
      clip,
      boneName: 'crate',
      world: {
        gravity: [0, DEFAULT_MC_GRAVITY_PX_S2, 0],
        groundY: 0,
        groundFriction: 0.8,
        groundRestitution: 0.4,
        substeps: 2
      },
      body,
      maxDurationSec: 2.5,
      posTolerance: 0.35,
      rotToleranceDeg: 2.0
    })

    expect(bakeRes.unbaked.posTrack.keyframes.length).toBeGreaterThanOrEqual(3)
    expect(bakeRes.unbaked.posTrack.keyframes.length).toBeLessThan(bakeRes.samples.length)
    const meta: PhysicsBakeMetadata = bakeRes.metadata
    expect(meta.boneName).toBe('crate')
    const reapplied = applyBakedTracksToClip({
      clip,
      posTrack: bakeRes.unbaked.posTrack,
      rotTrack: bakeRes.unbaked.rotTrack
    })
    expect(reapplied.tracks).toEqual(bakeRes.updatedClip.tracks)
    expect(
      bakeRes.updatedClip.tracks.some((t) => t.boneName === 'crate' && t.channel === 'position')
    ).toBe(true)

    // Verify evaluated baked clip FK world positions match simulated start & end positions
    const startFk = [
      ...solveSceneForwardKinematics(doc, {
        poses: evaluateClipPose(bakeRes.updatedClip, 0, { doc })
      }).values()
    ].find((f) => f.boneName === 'crate')
    const endSample = bakeRes.samples[bakeRes.samples.length - 1]!
    const endFk = [
      ...solveSceneForwardKinematics(doc, {
        poses: evaluateClipPose(bakeRes.updatedClip, endSample.time, { doc })
      }).values()
    ].find((f) => f.boneName === 'crate')
    expect(startFk?.worldPos[1]).toBeCloseTo(24, 1)
    expect(endFk?.worldPos[0]).toBeCloseTo(endSample.position[0], 0)
    expect(endFk?.worldPos[1]).toBeCloseTo(endSample.position[1], 0)

    // Repeated short runs verify world.free() leaves WASM heap intact with zero errors
    for (let i = 0; i < 12; i++) {
      const quick = await adapter.simulateObbBody({
        world: {
          gravity: [0, DEFAULT_MC_GRAVITY_PX_S2, 0],
          pxPerMeter: DEFAULT_PX_PER_METER,
          groundY: 0,
          groundFriction: 0.7,
          groundRestitution: 0.3,
          substeps: 2
        },
        body: { ...body, initialPos: [0, 12 + i, 0] as Vec3 },
        maxDurationSec: 0.5,
        dt: 1 / 60
      })
      expect(quick.length).toBeGreaterThan(2)
    }
  })

  it('keeps rotational trajectory error within 1.5 deg when unbaking tilted OBB multi-bounce samples with ClampedBezier', async () => {
    const adapter = createRapierWorldAdapter()
    const samples = await adapter.simulateObbBody({
      world: {
        gravity: [0, DEFAULT_MC_GRAVITY_PX_S2, 0],
        pxPerMeter: DEFAULT_PX_PER_METER,
        groundY: 0,
        groundFriction: 0.65,
        groundRestitution: 0.45,
        substeps: 4
      },
      body: {
        id: 'tilted_unbake_box',
        mass: 2,
        halfExtents: [4, 4, 4],
        centerOffset: [0, 0, 0],
        initialPos: [0, 36, 0],
        initialQuat: quatFromEuler([25, 10, 20], 'ZYX'),
        initialLinearVel: [32, 12, -16],
        initialAngularVel: [2.5, 1, -1.5],
        restitution: 0.45,
        friction: 0.65,
        linearDamping: 0.05,
        angularDamping: 0.05
      },
      maxDurationSec: 3.0,
      dt: 1 / 60
    })

    const unbaked = unbakeSamplesToBoneTracks({
      samples,
      boneName: 'box',
      eulerOrder: 'ZYX',
      posTolerance: 0.15,
      rotToleranceDeg: 1.0,
      fitCurves: true
    })
    const bakedClip: AnimationClip = {
      id: 'tilted_baked',
      name: 'tilted_baked',
      loop: 'hold_on_last_frame',
      override: false,
      length: samples[samples.length - 1]!.time,
      snapping: 60,
      tracks: [unbaked.posTrack, unbaked.rotTrack],
      effects: []
    }
    const quatErrDeg = (a: Vec4, b: Vec4): number => {
      const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))
      return (2 * Math.acos(dot) * 180) / Math.PI
    }
    let maxRotErrDeg = 0
    for (const s of samples) {
      const pose = evaluateClipPose(bakedClip, s.time, { eulerOrder: 'ZYX' }).get('box')
      if (!pose?.rotationDeg) continue
      const err = quatErrDeg(quatFromEuler(pose.rotationDeg, 'ZYX'), s.quaternion)
      if (err > maxRotErrDeg) maxRotErrDeg = err
    }
    expect(maxRotErrDeg).toBeLessThan(1.5)
  })

  it('captures transient ground contact inside substeps and validates finite inputs (P0-9, P1-8)', async () => {
    const adapter = createRapierWorldAdapter()
    const samples = await adapter.simulateObbBody({
      world: {
        gravity: [0, -512, 0],
        pxPerMeter: DEFAULT_PX_PER_METER,
        groundY: 0,
        groundFriction: 0.5,
        groundRestitution: 0.7,
        substeps: 4
      },
      body: {
        id: 'fast_drop',
        mass: 1,
        halfExtents: [2, 2, 2],
        centerOffset: [0, 0, 0],
        initialPos: [0, 3, 0],
        initialQuat: [0, 0, 0, 1],
        initialLinearVel: [0, -240, 0],
        initialAngularVel: [0, 0, 0],
        restitution: 0.7,
        friction: 0.5,
        linearDamping: 0,
        angularDamping: 0
      },
      maxDurationSec: 0.25,
      dt: 1 / 60
    })
    expect(samples.some((s) => s.contactCount > 0)).toBe(true)

    await expect(
      adapter.simulateObbBody({
        world: {
          gravity: [0, Number.NaN, 0],
          pxPerMeter: DEFAULT_PX_PER_METER,
          groundY: 0,
          groundFriction: 0.5,
          groundRestitution: 0,
          substeps: 2
        },
        body: {
          id: 'bad_nan',
          mass: 1,
          halfExtents: [2, 2, 2],
          centerOffset: [0, 0, 0],
          initialPos: [0, 10, 0],
          initialQuat: [0, 0, 0, 1],
          initialLinearVel: [0, 0, 0],
          initialAngularVel: [0, 0, 0],
          restitution: 0,
          friction: 0.5,
          linearDamping: 0,
          angularDamping: 0
        },
        maxDurationSec: 0.5,
        dt: 1 / 60
      })
    ).rejects.toThrow(RangeError)
  })

  it('rejects non-finite or non-positive pxPerMeter, sleepSpeedThreshold, halfExtents, and compoundBoxes with RangeError', async () => {
    const adapter = createRapierWorldAdapter()
    const baseWorld = {
      gravity: [0, -512, 0] as Vec3,
      pxPerMeter: DEFAULT_PX_PER_METER,
      groundY: 0,
      groundFriction: 0.5,
      groundRestitution: 0,
      substeps: 2
    }
    const baseBody = {
      id: 'val_box',
      mass: 1,
      halfExtents: [2, 2, 2] as Vec3,
      centerOffset: [0, 0, 0] as Vec3,
      initialPos: [0, 10, 0] as Vec3,
      initialQuat: [0, 0, 0, 1] as Vec4,
      initialLinearVel: [0, 0, 0] as Vec3,
      initialAngularVel: [0, 0, 0] as Vec3,
      restitution: 0,
      friction: 0.5,
      linearDamping: 0,
      angularDamping: 0
    }
    await expect(
      adapter.simulateObbBody({
        world: { ...baseWorld, pxPerMeter: Number.NaN },
        body: baseBody,
        maxDurationSec: 0.2,
        dt: 1 / 60
      })
    ).rejects.toThrow(RangeError)
    await expect(
      adapter.simulateObbBody({
        world: { ...baseWorld, pxPerMeter: 0 },
        body: baseBody,
        maxDurationSec: 0.2,
        dt: 1 / 60
      })
    ).rejects.toThrow(RangeError)
    await expect(
      adapter.simulateObbBody({
        world: baseWorld,
        body: baseBody,
        maxDurationSec: 0.2,
        dt: 1 / 60,
        sleepSpeedThreshold: -0.5
      })
    ).rejects.toThrow(RangeError)
    await expect(
      adapter.simulateObbBody({
        world: baseWorld,
        body: { ...baseBody, halfExtents: [0, 1, 1] },
        maxDurationSec: 0.2,
        dt: 1 / 60
      })
    ).rejects.toThrow(RangeError)
    await expect(
      adapter.simulateObbBody({
        world: baseWorld,
        body: { ...baseBody, halfExtents: [-1, 2, 2] },
        maxDurationSec: 0.2,
        dt: 1 / 60
      })
    ).rejects.toThrow(RangeError)
    await expect(
      adapter.simulateObbBody({
        world: baseWorld,
        body: {
          ...baseBody,
          compoundBoxes: [{ halfExtents: [0, 1, 1], centerOffset: [0, 0, 0] }]
        },
        maxDurationSec: 0.2,
        dt: 1 / 60
      })
    ).rejects.toThrow(RangeError)
    await expect(
      adapter.simulateObbBody({
        world: baseWorld,
        body: {
          ...baseBody,
          compoundBoxes: [{ halfExtents: [1, 1, 1], centerOffset: [Number.NaN, 0, 0] }]
        },
        maxDurationSec: 0.2,
        dt: 1 / 60
      })
    ).rejects.toThrow(RangeError)
  })
})
