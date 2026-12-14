/** 纯 TS 运动学诊断单测：双脚离地高度、CoM 投影与支撑多边形裕度、姿态叠加及关节限位越界。 */
import { describe, expect, it } from 'vitest'
import {
  buildProceduralPlayerRigDocument,
  computeStancePoseFromDepth,
  inferRigPhysicsMeta,
  type AnimationClip,
  type RigPhysicsMeta
} from '../index'
import { diagnosePoseKinematics } from './kinematics-diagnostics'

function makeClipWithTracks(tracks: AnimationClip['tracks']): AnimationClip {
  return {
    id: 'clip_diag',
    name: 'diag',
    length: 1,
    loop: 'once',
    override: false,
    snapping: 24,
    effects: [],
    tracks
  }
}

describe('diagnosePoseKinematics', () => {
  it('computes grounded foot heights, CoM projection, and balanced support margin at rest pose', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(doc)
    const diag = diagnosePoseKinematics({ doc, rigMeta: meta, timeSec: 0, groundY: 0 })

    expect(diag.footMinY).not.toBeNull()
    expect(diag.footLeftMinY).not.toBeNull()
    expect(diag.footRightMinY).not.toBeNull()
    expect(Math.abs(diag.footMinY ?? 99)).toBeLessThan(0.5)
    expect(Math.abs(diag.footLeftHeightPx ?? 99)).toBeLessThan(0.5)
    expect(Math.abs(diag.footRightHeightPx ?? 99)).toBeLessThan(0.5)
    expect(diag.comWorldPos[1]).toBeGreaterThan(8)
    expect(diag.comDiagnostics.comGroundProjection).toEqual([
      diag.comWorldPos[0],
      0,
      diag.comWorldPos[2]
    ])
    expect(diag.comDiagnostics.supportPolygonXZ.length).toBeGreaterThanOrEqual(3)
    expect(diag.comDiagnostics.balanced).toBe(true)
    expect(diag.supportMarginPx).toBeGreaterThanOrEqual(-0.5)
    expect(diag.jointLimitViolations).toHaveLength(0)
  })

  it('tracks elevated foot height relative to groundY when leg rotates or root lifts', () => {
    const doc = buildProceduralPlayerRigDocument('alex')
    const meta = inferRigPhysicsMeta(doc)
    const clip = makeClipWithTracks([
      {
        boneName: 'leftLeg',
        channel: 'rotation',
        keyframes: [
          {
            id: 'kf_leg',
            time: 0.5,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [-45, 0, 0] }]
          }
        ]
      }
    ])

    const lifted = diagnosePoseKinematics({ doc, clip, rigMeta: meta, timeSec: 0.5, groundY: 0 })
    expect(lifted.footLeftHeightPx).not.toBeNull()
    expect(lifted.footRightHeightPx).not.toBeNull()
    expect((lifted.footLeftHeightPx ?? 0) - (lifted.footRightHeightPx ?? 0)).toBeGreaterThan(1)

    const raisedGround = diagnosePoseKinematics({
      doc,
      clip,
      rigMeta: meta,
      timeSec: 0.5,
      groundY: -4
    })
    expect(raisedGround.footRightHeightPx).toBeCloseTo((lifted.footRightHeightPx ?? 0) + 4, 2)
  })

  it('reports unbalanced CoM and negative support margin when upper body shifts far outside foot hull', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(doc)
    const clip = makeClipWithTracks([
      {
        boneName: 'body',
        channel: 'position',
        keyframes: [
          {
            id: 'kf_lean_body',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 0, 16] }]
          }
        ]
      },
      {
        boneName: 'head',
        channel: 'position',
        keyframes: [
          {
            id: 'kf_lean_head',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 0, 18] }]
          }
        ]
      }
    ])

    const diag = diagnosePoseKinematics({ doc, clip, rigMeta: meta, timeSec: 0 })
    expect(diag.comDiagnostics.balanced).toBe(false)
    expect(diag.supportMarginPx).toBeLessThan(-0.5)
  })

  it('detects joint limit violations while ignoring 360-degree wrapped equivalents', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(doc)
    const customMeta: RigPhysicsMeta = {
      ...baseMeta,
      jointLimits: {
        ...baseMeta.jointLimits,
        rightArm: { min: [-30, -25, -20], max: [45, 25, 20] }
      }
    }

    const violatingClip = makeClipWithTracks([
      {
        boneName: 'rightArm',
        channel: 'rotation',
        keyframes: [
          {
            id: 'kf_arm_over',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [80, 0, -35] }]
          }
        ]
      }
    ])
    const bad = diagnosePoseKinematics({
      doc,
      clip: violatingClip,
      rigMeta: customMeta,
      timeSec: 0
    })
    expect(bad.jointLimitViolations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ boneName: 'rightArm', axis: 'x', excessDeg: 35 }),
        expect.objectContaining({ boneName: 'rightArm', axis: 'z', excessDeg: 15 })
      ])
    )

    const wrappedOkClip = makeClipWithTracks([
      {
        boneName: 'rightArm',
        channel: 'rotation',
        keyframes: [
          {
            id: 'kf_arm_wrap',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [370, 0, -350] }]
          }
        ]
      }
    ])
    const okDiag = diagnosePoseKinematics({
      doc,
      clip: wrappedOkClip,
      rigMeta: customMeta,
      timeSec: 0
    })
    expect(okDiag.jointLimitViolations).toHaveLength(0)
  })

  it('applies stanceBasePose offsets into evaluated kinematics', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(doc)
    const offsets = computeStancePoseFromDepth(doc, meta, { squatDepth: 0.6, armBend: 0.4 })
    const rest = diagnosePoseKinematics({ doc, rigMeta: meta, timeSec: 0 })
    const squatted = diagnosePoseKinematics({
      doc,
      rigMeta: meta,
      timeSec: 0,
      stanceBasePose: { enabled: true, squatDepth: 0.6, armBend: 0.4, boneOffsets: offsets }
    })

    expect(squatted.comWorldPos[1]).toBeLessThan(rest.comWorldPos[1])
  })
})
