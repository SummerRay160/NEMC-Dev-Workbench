import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MC_GRAVITY_PX_S2,
  eulerFromQuat,
  evaluateClipPose,
  quatFromEuler,
  unbakeSamplesToBoneTracks,
  type AnimationClip,
  type PhysicsStepSample,
  type Vec3
} from '../index'

function makeBouncingSamples(): PhysicsStepSample[] {
  const samples: PhysicsStepSample[] = []
  const dt = 1 / 60
  const g = Math.abs(DEFAULT_MC_GRAVITY_PX_S2)
  let [x, y, z] = [0, 24, 0]
  let [vx, vy, vz] = [20, 12, -8]
  let yawDeg = 0
  let sleeping = false
  let sleepTimer = 0

  for (let i = 0; i <= 120; i++) {
    const t = Number((i * dt).toFixed(6))
    let contactCount = 0
    if (!sleeping) {
      vy -= g * dt
      x += vx * dt
      y += vy * dt
      z += vz * dt
      yawDeg += 420 * dt
      if (y <= 0) {
        y = 0
        contactCount = 2
        if (Math.abs(vy) > 12) {
          vy = Math.abs(vy) * 0.45
          vx *= 0.72
          vz *= 0.72
        } else {
          vy = 0
          vx *= 0.75
          vz *= 0.75
        }
      }
      if (contactCount > 0 && Math.hypot(vx, vy, vz) < 0.8) {
        sleepTimer += dt
        if (sleepTimer >= 0.12) {
          sleeping = true
          vx = 0
          vy = 0
          vz = 0
        }
      } else {
        sleepTimer = 0
      }
    } else {
      contactCount = 2
    }

    samples.push({
      time: t,
      position: [x, y, z],
      quaternion: quatFromEuler([0, yawDeg, 0], 'ZYX'),
      linearVel: [vx, vy, vz],
      angularVel: sleeping ? [0, 0, 0] : [0, 7.3, 0],
      contactCount,
      sleeping
    })
  }
  return samples
}

describe('trajectory-unbake', () => {
  it('compresses 60Hz bounce/settle samples into ClampedBezier tracks preserving contact events and accuracy', () => {
    const samples = makeBouncingSamples()
    const result = unbakeSamplesToBoneTracks({
      samples,
      boneName: 'prop_box',
      posTolerance: 0.25,
      rotToleranceDeg: 1.5,
      fitCurves: true
    })

    expect(result.posTrack.keyframes.length).toBeGreaterThanOrEqual(4)
    expect(result.posTrack.keyframes.length).toBeLessThan(samples.length * 0.5)
    expect(result.rotTrack.keyframes.length).toBeLessThan(samples.length * 0.5)
    expect(result.keyframeCount).toBe(
      result.posTrack.keyframes.length + result.rotTrack.keyframes.length
    )

    // First impact transition and sleep settle timestamps are preserved
    const impactIdx = samples.findIndex(
      (s, i) => i > 0 && s.contactCount > 0 && samples[i - 1]!.contactCount === 0
    )
    const settleIdx = samples.findIndex((s, i) => i > 0 && s.sleeping && !samples[i - 1]!.sleeping)
    expect(impactIdx).toBeGreaterThan(0)
    expect(settleIdx).toBeGreaterThan(impactIdx)
    expect(result.preservedIndices).toContain(0)
    expect(result.preservedIndices).toContain(impactIdx)
    expect(result.preservedIndices).toContain(settleIdx)
    expect(result.preservedIndices).toContain(samples.length - 1)

    // Evaluate baked tracks through the engine clip evaluator and verify trajectory accuracy
    const bakedClip: AnimationClip = {
      id: 'clip_baked',
      name: 'baked',
      loop: 'once',
      override: false,
      length: samples[samples.length - 1]!.time,
      snapping: 60,
      tracks: [result.posTrack, result.rotTrack],
      effects: []
    }
    let maxPosErr = 0
    for (const s of samples) {
      const pose = evaluateClipPose(bakedClip, s.time).get('prop_box')
      expect(pose?.position).toBeDefined()
      const p = pose!.position as Vec3
      const err = Math.hypot(p[0] - s.position[0], p[1] - s.position[1], p[2] - s.position[2])
      if (err > maxPosErr) maxPosErr = err
    }
    expect(maxPosErr).toBeLessThan(1.2)

    // Rotation track unwraps continuously across +-180 deg crossings
    const rotVals = result.rotTrack.keyframes.map((k) => Number(k.dataPoints[0]!.pre[1]))
    for (let i = 1; i < rotVals.length; i++) {
      expect(Math.abs(rotVals[i]! - rotVals[i - 1]!)).toBeLessThan(180)
    }
  })

  it('supports fps timestamp snapping with resampled values, linear mode, and empty sample guard', () => {
    const emptyRes = unbakeSamplesToBoneTracks({ samples: [], boneName: 'box' })
    expect(emptyRes.keyframeCount).toBe(0)
    expect(emptyRes.posTrack.keyframes).toEqual([])

    const samples = makeBouncingSamples().slice(0, 40)
    const snapped = unbakeSamplesToBoneTracks({
      samples,
      boneName: 'box',
      fps: 24,
      fitCurves: false,
      initialReferenceEuler: eulerFromQuat(samples[0]!.quaternion, 'ZYX')
    })
    for (const kf of snapped.posTrack.keyframes) {
      expect(kf.interpolation).toBe('linear')
      const frame = kf.time * 24
      expect(Math.abs(frame - Math.round(frame))).toBeLessThan(1e-3)
    }

    // Resampled values at 24fps snapped timestamps stay accurate on fast-rotating curved motion
    const spinSamples: PhysicsStepSample[] = []
    for (let i = 0; i <= 90; i++) {
      const t = i / 60
      const pitch = 45 * Math.sin(t * 5)
      const yaw = 180 * t
      const roll = 30 * Math.cos(t * 4)
      spinSamples.push({
        time: t,
        position: [12 * t, 20 * Math.sin(t * Math.PI), 0],
        quaternion: quatFromEuler([pitch, yaw, roll], 'ZYX'),
        linearVel: [12, 0, 0],
        angularVel: [0, 3, 0],
        contactCount: i === 45 ? 1 : 0,
        sleeping: false
      })
    }
    const snappedSpin = unbakeSamplesToBoneTracks({
      samples: spinSamples,
      boneName: 'spinner',
      eulerOrder: 'ZYX',
      posTolerance: 0.15,
      rotToleranceDeg: 1.0,
      fps: 24,
      fitCurves: true
    })
    const spinClip: AnimationClip = {
      id: 'spin_24',
      name: 'spin_24',
      loop: 'hold_on_last_frame',
      override: false,
      length: 1.5,
      snapping: 24,
      tracks: [snappedSpin.posTrack, snappedSpin.rotTrack],
      effects: []
    }
    let maxRotErr = 0
    for (const s of spinSamples) {
      const pose = evaluateClipPose(spinClip, s.time, { eulerOrder: 'ZYX' }).get('spinner')
      if (!pose?.rotationDeg) continue
      const qEval = quatFromEuler(pose.rotationDeg, 'ZYX')
      const dot = Math.min(
        1,
        Math.abs(
          qEval[0] * s.quaternion[0] +
            qEval[1] * s.quaternion[1] +
            qEval[2] * s.quaternion[2] +
            qEval[3] * s.quaternion[3]
        )
      )
      const errDeg = (2 * Math.acos(dot) * 180) / Math.PI
      if (errDeg > maxRotErr) maxRotErr = errDeg
    }
    expect(maxRotErr).toBeLessThan(1.5)
    expect(snappedSpin.rotTrack.keyframes.length).toBeLessThan(spinSamples.length * 0.6)
  })

  it('preserves parabolic apex and sharp V-trough ground contact at 30fps without floating', () => {
    const dt = 1 / 60
    const samples: PhysicsStepSample[] = []
    // 构造精确抛物线与 t = 0.5167s（非 30fps 整数格点）V 形落地反弹
    for (let i = 0; i <= 60; i++) {
      const t = Number((i * dt).toFixed(6))
      const y =
        i <= 31 ? 24 * Math.sin((Math.PI * i) / 31) : 16 * Math.sin((Math.PI * (i - 31)) / 29)
      const vy =
        i < 31 ? 60 * Math.cos((Math.PI * i) / 31) : 40 * Math.cos((Math.PI * (i - 31)) / 29)
      samples.push({
        time: t,
        position: [10 * t, Math.max(0, y), 0],
        quaternion: [0, 0, 0, 1],
        linearVel: [10, vy, 0],
        angularVel: [0, 0, 0],
        contactCount: i === 31 ? 1 : 0,
        sleeping: false
      })
    }

    const res30 = unbakeSamplesToBoneTracks({
      samples,
      boneName: 'ball',
      fps: 30,
      posTolerance: 0.25,
      fitCurves: true
    })
    const yValues = res30.posTrack.keyframes.map((k) => Number(k.dataPoints[0]!.pre[1]))
    // 必留弧顶与落地谷底，谷底最低点精确贴地 y === 0 不悬空
    expect(Math.min(...yValues)).toBe(0)
    expect(Math.max(...yValues)).toBeGreaterThan(23)
    expect(res30.posTrack.keyframes.length).toBeGreaterThanOrEqual(4)
  })

  it('maintains bounded pos/rot reconstruction error across fps 20, 24, 30 on multi-bounce spinning trajectory', () => {
    const samples = makeBouncingSamples()
    for (const fps of [20, 24, 30] as const) {
      const posTolerance = 0.25
      const rotToleranceDeg = 1.5
      const res = unbakeSamplesToBoneTracks({
        samples,
        boneName: 'prop_box',
        fps,
        posTolerance,
        rotToleranceDeg,
        fitCurves: true
      })
      const clip: AnimationClip = {
        id: `bounce_${fps}`,
        name: `bounce_${fps}`,
        loop: 'hold_on_last_frame',
        override: false,
        length: samples[samples.length - 1]!.time,
        snapping: fps,
        tracks: [res.posTrack, res.rotTrack],
        effects: []
      }
      let maxPosErr = 0
      let maxRotErrDeg = 0
      for (const s of samples) {
        const pose = evaluateClipPose(clip, s.time, { eulerOrder: 'ZYX' }).get('prop_box')
        expect(pose?.position).toBeDefined()
        expect(pose?.rotationDeg).toBeDefined()
        const p = pose!.position as Vec3
        const posErr = Math.hypot(p[0] - s.position[0], p[1] - s.position[1], p[2] - s.position[2])
        if (posErr > maxPosErr) maxPosErr = posErr
        const qEval = quatFromEuler(pose!.rotationDeg as Vec3, 'ZYX')
        const dot = Math.min(
          1,
          Math.abs(
            qEval[0] * s.quaternion[0] +
              qEval[1] * s.quaternion[1] +
              qEval[2] * s.quaternion[2] +
              qEval[3] * s.quaternion[3]
          )
        )
        const rotErr = (2 * Math.acos(dot) * 180) / Math.PI
        if (rotErr > maxRotErrDeg) maxRotErrDeg = rotErr
      }
      expect(maxPosErr).toBeLessThanOrEqual(posTolerance)
      expect(maxRotErrDeg).toBeLessThanOrEqual(rotToleranceDeg)
    }
  })

  it('accepts precomputedEulers without gimbal-branch flips near 90 deg pitch', () => {
    const staticRot: Vec3 = [15, 90, 20]
    const samples: PhysicsStepSample[] = []
    const precomputedEulers: Vec3[] = []
    for (let i = 0; i <= 30; i++) {
      const t = i / 60
      const animEuler: Vec3 = [i * 2, i * 3, -i * 1.5]
      precomputedEulers.push(animEuler)
      const qTotal = quatFromEuler(
        [staticRot[0] + animEuler[0], staticRot[1] + animEuler[1], staticRot[2] + animEuler[2]],
        'ZYX'
      )
      samples.push({
        time: t,
        position: [0, 24 - 10 * t * t, 0],
        quaternion: qTotal,
        linearVel: [0, -20 * t, 0],
        angularVel: [2, 3, -1.5],
        contactCount: 0,
        sleeping: false
      })
    }
    const res = unbakeSamplesToBoneTracks({
      samples,
      boneName: 'prop_box',
      eulerOrder: 'ZYX',
      precomputedEulers,
      fitCurves: true
    })
    const clip: AnimationClip = {
      id: 'pre_euler',
      name: 'pre_euler',
      loop: 'hold_on_last_frame',
      override: false,
      length: 0.5,
      snapping: 60,
      tracks: [res.posTrack, res.rotTrack],
      effects: []
    }
    const lastPose = evaluateClipPose(clip, 0.5, { eulerOrder: 'ZYX' }).get('prop_box')
    expect(lastPose?.rotationDeg?.[0]).toBeCloseTo(60, 1)
    expect(lastPose?.rotationDeg?.[1]).toBeCloseTo(90, 1)
    expect(lastPose?.rotationDeg?.[2]).toBeCloseTo(-45, 1)
  })
})
