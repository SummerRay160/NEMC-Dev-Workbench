import { describe, expect, it } from 'vitest'
import {
  applyIntervalEdit,
  applyLegacySixBoneCompensation,
  applyPoseLibraryEntry,
  applyTweenBias,
  bakeAdditiveLayer,
  bakeStancePoseToClip,
  buildProceduralPlayerRigDocument,
  captureClipPoseSnapshot,
  clampBezierSegmentHandles,
  collectControllerAndClipMolangVars,
  compileAnimationClip,
  composePoseWithStance,
  computeStancePoseFromDepth,
  copyKeyframesSelection,
  createControllerRuntime,
  createEmptySceneDocument,
  DEFAULT_MIRROR_RULES,
  evaluateClampedBezier,
  evaluateClampedBezierVec3,
  evaluateClipPose,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta,
  MAX_TRANSITIONS_PER_TICK,
  mirrorClipPose,
  pasteKeyframesSelection,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  scaleKeyframesTime,
  shiftKeyframesTime,
  snapTimeToFps,
  solveBezierHandlesFromPoint,
  solveSceneForwardKinematics,
  stackAnimations,
  stanceConfigToBasePoseMap,
  stepControllerRuntime,
  subtractStanceFromBoneDelta,
  unwrapEulerPair,
  unwrapEulerTrack,
  type AnimationClip,
  type AnimationController,
  type BoneGroupNode,
  type BoneTrack,
  type ClampedBezierOptions,
  type CompiledAnimationClip,
  type CompiledBoneTrack,
  type ControllerRuntimeState,
  type ControllerStepContext,
  type ControllerStepResult,
  type ControllerTransitionLogEntry,
  type EulerFilterOptions,
  type EvaluatedBonePose,
  type FpsSnapTarget,
  type IntervalDecayMode,
  type IntervalEditOptions,
  type KeyframeClipboardItem,
  type MirrorBoneRule,
  type PoseBoneTransform,
  type PoseEvaluateOptions,
  type PoseLibraryEntry,
  type SceneDocument,
  type SolvedBezierHandles,
  type StackAnimationsOptions,
  type StanceBasePoseConfig,
  type TweenBiasOptions,
  type Vec4
} from '../index'

function quatDot(a: Vec4, b: Vec4): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
}

function makeGroup(
  id: string,
  name: string,
  opts: {
    readonly parentId: string | null
    readonly rotation: readonly [number, number, number]
    readonly children: readonly string[]
  }
): BoneGroupNode {
  return {
    kind: 'group',
    id,
    name,
    parentId: opts.parentId,
    visible: true,
    locked: false,
    export: true,
    origin: [0, 0, 0],
    rotation: opts.rotation,
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    children: opts.children
  }
}

function makeLinearClip(id: string, tracks: readonly BoneTrack[], length = 1): AnimationClip {
  return {
    id,
    name: id,
    loop: 'once',
    override: false,
    length,
    snapping: 24,
    tracks,
    effects: []
  }
}

describe('clamped-bezier', () => {
  it('clamps overshoot slopes monotonically and preserves discontinuities when flagged', () => {
    const opts: ClampedBezierOptions = { clampTime: true, clampOvershoot: true }
    const seg = {
      dt: 1,
      v0: 0,
      v1: 10,
      rightTime: 1.5,
      rightValue: 25,
      leftTime: -1.4,
      leftValue: -20
    }
    const clamped = clampBezierSegmentHandles(seg, opts)
    expect(clamped.rightTime).toBeLessThanOrEqual(1)
    expect(clamped.leftTime).toBeGreaterThanOrEqual(-1)

    let prev = -Infinity
    for (let i = 0; i <= 40; i++) {
      const t = i / 40
      const val = evaluateClampedBezier(seg, t, opts)
      expect(val).toBeGreaterThanOrEqual(0 - 1e-6)
      expect(val).toBeLessThanOrEqual(10 + 1e-6)
      expect(val).toBeGreaterThanOrEqual(prev - 1e-6)
      prev = val
    }

    const v3 = evaluateClampedBezierVec3(
      [seg, { ...seg, v0: 10, v1: 0, rightValue: -20, leftValue: 20 }, seg],
      0.5
    )
    expect(v3[0]).toBeGreaterThanOrEqual(0)
    expect(v3[0]).toBeLessThanOrEqual(10)
    expect(v3[1]).toBeGreaterThanOrEqual(0)
    expect(v3[1]).toBeLessThanOrEqual(10)

    const broken = evaluateClampedBezier(
      { dt: 1, v0: 0, v1: 10, rightTime: 0.33, rightValue: 25, leftTime: -0.33, leftValue: 0 },
      0.3,
      { breakDiscontinuity: true }
    )
    expect(broken).toBeGreaterThan(10)
  })

  it('solves locked and unlocked bezier handles from dragged control point', () => {
    const current = {
      dt: 2,
      v0: 0,
      v1: 10,
      rightTime: 0.5,
      rightValue: 2,
      leftTime: -0.5,
      leftValue: -2
    }
    const lockedRes: SolvedBezierHandles = solveBezierHandlesFromPoint({
      dt: 2,
      v0: 0,
      v1: 10,
      tNorm: 0.25,
      targetValue: 4,
      side: 'right',
      currentSegment: current,
      locked: true
    })
    expect(lockedRes.rightTime).toBeCloseTo(0.5, 6)
    expect(lockedRes.rightValue).toBeCloseTo(4, 6)
    expect(lockedRes.leftTime).toBeCloseTo(-0.5, 6)
    expect(lockedRes.leftValue).toBeCloseTo(-4, 6)

    const unlockedLeft = solveBezierHandlesFromPoint({
      dt: 2,
      v0: 0,
      v1: 10,
      tNorm: 0.75,
      targetValue: 7,
      side: 'left',
      currentSegment: current,
      locked: false
    })
    expect(unlockedLeft.leftTime).toBeCloseTo(-0.5, 6)
    expect(unlockedLeft.leftValue).toBeCloseTo(-3, 6)
    expect(unlockedLeft.rightTime).toBeCloseTo(0.5, 6)
    expect(unlockedLeft.rightValue).toBeCloseTo(2, 6)
  })
})

describe('euler-filter', () => {
  it('unwraps ±180 wrap jumps and alternate Euler branches preserving quaternion equivalence', () => {
    const wrapped = unwrapEulerPair([175, 10, -170], [-178, 12, 185], 'ZYX')
    expect(wrapped[0]).toBeCloseTo(182, 4)
    expect(wrapped[2]).toBeCloseTo(-175, 4)
    const qOrig = quatFromEuler([-178, 12, 185], 'ZYX')
    const qWrapped = quatFromEuler(wrapped, 'ZYX')
    expect(Math.abs(quatDot(qOrig, qWrapped))).toBeGreaterThan(0.999999)

    // Alternate flipped representation: (x+180, 180-y, z+180)
    const flipped = unwrapEulerPair([10, 80, 20], [-168, 95, -158], 'XYZ')
    expect(Math.abs(flipped[0] - 10)).toBeLessThan(15)
    expect(Math.abs(flipped[1] - 80)).toBeLessThan(15)
    expect(
      Math.abs(quatDot(quatFromEuler([-168, 95, -158], 'XYZ'), quatFromEuler(flipped, 'XYZ')))
    ).toBeGreaterThan(0.999999)

    const track: BoneTrack = {
      boneName: 'arm',
      channel: 'rotation',
      keyframes: [
        {
          id: 'k0',
          time: 0,
          interpolation: 'linear',
          uniform: false,
          dataPoints: [{ pre: [0, 179, 0] }]
        },
        {
          id: 'k1',
          time: 0.5,
          interpolation: 'linear',
          uniform: false,
          dataPoints: [{ pre: [0, -179, 0], post: [0, -177, 0] }]
        }
      ]
    }
    const opts: EulerFilterOptions = { order: 'ZYX' }
    const filtered = unwrapEulerTrack(track, opts)
    expect(filtered.keyframes[1]?.dataPoints[0]?.pre[1]).toBeCloseTo(181, 4)
    expect(filtered.keyframes[1]?.dataPoints[0]?.post?.[1]).toBeCloseTo(183, 4)

    const posTrack: BoneTrack = { ...track, channel: 'position' }
    expect(unwrapEulerTrack(posTrack)).toBe(posTrack)
  })
})

describe('evaluator & rotationGlobal', () => {
  it('supports pre-compiled cache, loopWrap Catmull-Rom, pre/post breakpoints, and Slerp', () => {
    const clip: AnimationClip = {
      id: 'loop_cat',
      name: 'loop_cat',
      loop: 'loop',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'body',
          channel: 'position',
          keyframes: [
            {
              id: 'k2',
              time: 1,
              interpolation: 'catmullrom',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'k0',
              time: 0,
              interpolation: 'catmullrom',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'k1',
              time: 0.5,
              interpolation: 'catmullrom',
              uniform: false,
              dataPoints: [{ pre: [0, 10, 0], post: [0, 20, 0] }]
            }
          ]
        },
        {
          boneName: 'head',
          channel: 'rotation',
          quaternionInterpolation: true,
          keyframes: [
            {
              id: 'r0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 170, 0] }]
            },
            {
              id: 'r1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, -170, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const compiled: CompiledAnimationClip = compileAnimationClip(clip)
    const bodyCompiledTrack: CompiledBoneTrack | undefined = compiled.tracks[0]
    expect(bodyCompiledTrack?.sortedKeyframes.map((k) => k.id)).toEqual(['k0', 'k1', 'k2'])

    const atStart = evaluateClipPose(compiled, 0)
    const atWrap = evaluateClipPose(compiled, 1)
    expect(atStart.get('body')?.position?.[1]).toBeCloseTo(
      atWrap.get('body')?.position?.[1] ?? -1,
      5
    )

    const beforeBreak = evaluateClipPose(compiled, 0.4999)
    const atBreak = evaluateClipPose(compiled, 0.5)
    expect(beforeBreak.get('body')?.position?.[1]).toBeCloseTo(10, 1)
    expect(atBreak.get('body')?.position?.[1]).toBeCloseTo(20, 4)

    const slerpMid = evaluateClipPose(clip, 0.5)
    const qMid = slerpMid.get('head')?.rotationQuat
    expect(qMid).toBeDefined()
    // Shortest path between +170 and -170 passes through 180 deg around Y
    expect(
      Math.abs(quatDot(qMid ?? [0, 0, 0, 1], quatFromEuler([0, 180, 0], 'ZYX')))
    ).toBeGreaterThan(0.9999)
  })

  it('solves rotationGlobal topologically across nested bones with bind-pose rotations', () => {
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'chain' })
    const doc: SceneDocument = {
      ...base,
      rootNodes: ['root_id'],
      nodes: {
        root_id: makeGroup('root_id', 'root_bone', {
          parentId: null,
          rotation: [15, 25, 0],
          children: ['mid_id']
        }),
        mid_id: makeGroup('mid_id', 'mid_bone', {
          parentId: 'root_id',
          rotation: [0, 35, 10],
          children: ['tip_id']
        }),
        tip_id: makeGroup('tip_id', 'tip_bone', {
          parentId: 'mid_id',
          rotation: [20, 0, -15],
          children: []
        })
      }
    }

    const globalTargetEuler: readonly [number, number, number] = [40, -30, 25]
    // Intentionally put child track BEFORE parent tracks
    const clip = makeLinearClip('global_test', [
      {
        boneName: 'tip_bone',
        channel: 'rotation',
        rotationGlobal: true,
        keyframes: [
          {
            id: 't0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: globalTargetEuler }]
          }
        ]
      },
      {
        boneName: 'root_bone',
        channel: 'rotation',
        keyframes: [
          {
            id: 'r0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [10, 15, 5] }]
          }
        ]
      },
      {
        boneName: 'mid_bone',
        channel: 'rotation',
        keyframes: [
          {
            id: 'm0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [-5, 20, 12] }]
          }
        ]
      }
    ])

    const opts: PoseEvaluateOptions = { doc, profile: getFormatProfile('bedrock_entity') }
    const poses = evaluateClipPose(clip, 0, opts)
    const tipPose: EvaluatedBonePose | undefined = poses.get('tip_bone')
    expect(tipPose?.rotationQuat).toBeDefined()

    const qBindRoot = quatFromEuler([15, 25, 0], 'ZYX')
    const qAnimRoot = quatFromEuler(poses.get('root_bone')?.rotationDeg ?? [0, 0, 0], 'ZYX')
    const qBindMid = quatFromEuler([0, 35, 10], 'ZYX')
    const qAnimMid = quatFromEuler(poses.get('mid_bone')?.rotationDeg ?? [0, 0, 0], 'ZYX')
    const qBindTip = quatFromEuler([20, 0, -15], 'ZYX')
    const qAnimTip = tipPose?.rotationQuat ?? [0, 0, 0, 1]

    const qWorldRoot = quatMultiply(qBindRoot, qAnimRoot)
    const qWorldMid = quatMultiply(qWorldRoot, quatMultiply(qBindMid, qAnimMid))
    const qWorldTip = quatNormalize(quatMultiply(qWorldMid, quatMultiply(qBindTip, qAnimTip)))
    const qExpected = quatFromEuler(globalTargetEuler, 'ZYX')
    expect(Math.abs(quatDot(qWorldTip, qExpected))).toBeGreaterThan(0.99999)
  })
})

describe('blender & edit-ops', () => {
  it('stacks weighted, override, masked, and additive layers with reusable outPoses', () => {
    const clipA = makeLinearClip('a', [
      {
        boneName: 'arm',
        channel: 'position',
        keyframes: [
          {
            id: 'a0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [10, 0, 0] }]
          }
        ]
      },
      {
        boneName: 'leg',
        channel: 'position',
        keyframes: [
          {
            id: 'l0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 4, 0] }]
          }
        ]
      }
    ])
    const clipB = makeLinearClip('b', [
      {
        boneName: 'arm',
        channel: 'position',
        keyframes: [
          {
            id: 'b0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [20, 0, 0] }]
          }
        ]
      },
      {
        boneName: 'leg',
        channel: 'position',
        keyframes: [
          {
            id: 'lb0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 12, 0] }]
          }
        ]
      }
    ])
    const clipAdd = makeLinearClip('add', [
      {
        boneName: 'arm',
        channel: 'position',
        keyframes: [
          {
            id: 'ad0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [2, 3, 0] }]
          }
        ]
      }
    ])

    const outPoses = new Map<string, EvaluatedBonePose>()
    const stackOpts: StackAnimationsOptions = { outPoses }
    const res = stackAnimations(
      [
        { clip: clipA, timeSec: 0, weight: 0.5 },
        { clip: clipB, timeSec: 0, weight: 0.5, maskBones: new Set(['arm']), shortestPath: true },
        { clip: clipAdd, timeSec: 0, additive: true, weight: 1 }
      ],
      stackOpts
    )
    expect(res).toBe(outPoses)
    expect(res.get('arm')?.position?.[0]).toBeCloseTo(17, 4)
    expect(res.get('arm')?.position?.[1]).toBeCloseTo(3, 4)
    // leg masked out from clipB so only clipA weight 0.5 applies -> 2
    expect(res.get('leg')?.position?.[1]).toBeCloseTo(2, 4)

    const ovRes = stackAnimations([
      { clip: clipA, timeSec: 0, weight: 1 },
      { clip: clipB, timeSec: 0, weight: 1, override: true }
    ])
    expect(ovRes.get('arm')?.position?.[0]).toBeCloseTo(20, 4)

    // Weighted scale regression: 0 < weight < 1 (with & without basePose) and weight > 1
    const scaleClip2 = makeLinearClip('scale2', [
      {
        boneName: 'arm',
        channel: 'scale',
        keyframes: [
          {
            id: 'sc2',
            time: 0,
            interpolation: 'linear',
            uniform: true,
            dataPoints: [{ pre: [2, 2, 2] }]
          }
        ]
      }
    ])
    const scaleClip4 = makeLinearClip('scale4', [
      {
        boneName: 'arm',
        channel: 'scale',
        keyframes: [
          {
            id: 'sc4',
            time: 0,
            interpolation: 'linear',
            uniform: true,
            dataPoints: [{ pre: [4, 4, 4] }]
          }
        ]
      }
    ])
    const partialScale = stackAnimations([{ clip: scaleClip2, timeSec: 0, weight: 0.5 }])
    expect(partialScale.get('arm')?.scale).toEqual([1.5, 1.5, 1.5])

    const basePose = new Map<string, EvaluatedBonePose>([['arm', { scale: [2, 2, 2] }]])
    const partialWithBase = stackAnimations([{ clip: scaleClip4, timeSec: 0, weight: 0.5 }], {
      basePose
    })
    expect(partialWithBase.get('arm')?.scale).toEqual([3, 3, 3])

    const multiScale = stackAnimations([
      { clip: scaleClip2, timeSec: 0, weight: 1 },
      { clip: scaleClip4, timeSec: 0, weight: 1 }
    ])
    expect(multiScale.get('arm')?.scale).toEqual([3, 3, 3])
  })

  it('preserves weight normalization when non-override layers follow override or masked override layers', () => {
    const ovClip = makeLinearClip('ov_rot', [
      {
        boneName: 'arm',
        channel: 'position',
        keyframes: [
          {
            id: 'op',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [10, 0, 0] }]
          }
        ]
      },
      {
        boneName: 'arm',
        channel: 'rotation',
        keyframes: [
          {
            id: 'or',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 90, 0] }]
          }
        ]
      }
    ])
    const followClip = makeLinearClip('follow_rot', [
      {
        boneName: 'arm',
        channel: 'position',
        keyframes: [
          {
            id: 'fp',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [20, 0, 0] }]
          }
        ]
      },
      {
        boneName: 'arm',
        channel: 'rotation',
        keyframes: [
          {
            id: 'fr',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 0, 0] }]
          }
        ]
      }
    ])
    const ovThenWeighted = stackAnimations([
      { clip: ovClip, timeSec: 0, override: true, weight: 1 },
      { clip: followClip, timeSec: 0, override: false, weight: 0.5 }
    ])
    expect(ovThenWeighted.get('arm')?.position?.[0]).toBeLessThan(16)
    expect(ovThenWeighted.get('arm')?.rotationDeg?.[1]).toBeGreaterThan(30)

    const legOv = makeLinearClip('leg_ov', [
      {
        boneName: 'leg',
        channel: 'position',
        keyframes: [
          {
            id: 'lp',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [5, 0, 0] }]
          }
        ]
      }
    ])
    const basePose = new Map<string, EvaluatedBonePose>([['arm', { position: [100, 0, 0] }]])
    const maskedMid = stackAnimations(
      [
        { clip: ovClip, timeSec: 0, weight: 0.2 },
        { clip: legOv, timeSec: 0, override: true, weight: 1, maskBones: new Set(['leg']) },
        { clip: followClip, timeSec: 0, weight: 0.2 }
      ],
      { basePose }
    )
    expect(maskedMid.get('arm')?.position?.[0]).toBeCloseTo(66, 4)
  })

  it('supports interval edit, tween bias, additive bake round-trip, pose library, mirror, and time ops', () => {
    const base = makeLinearClip(
      'base',
      [
        {
          boneName: 'arm_l',
          channel: 'position',
          keyframes: [
            {
              id: 'p0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'p1',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [4, 0, 0] }]
            },
            {
              id: 'p2',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [8, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'arm_l',
          channel: 'rotation',
          keyframes: [
            {
              id: 'r0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [10, 20, 30] }]
            },
            {
              id: 'r1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [20, 40, 60] }]
            }
          ]
        }
      ],
      1
    )

    const decay: IntervalDecayMode = 'cosine'
    const intervalOpts: IntervalEditOptions = {
      boneNames: ['arm_l'],
      channel: 'position',
      centerTime: 0.5,
      startTime: 0,
      endTime: 1,
      delta: [0, 10, 0],
      decayMode: decay
    }
    const edited = applyIntervalEdit(base, intervalOpts)
    const editedPoses = evaluateClipPose(edited, 0.5)
    expect(editedPoses.get('arm_l')?.position?.[1]).toBeCloseTo(10, 4)
    expect(evaluateClipPose(edited, 0).get('arm_l')?.position?.[1]).toBeCloseTo(0, 4)

    const gaussEdited = applyIntervalEdit(base, {
      ...intervalOpts,
      decayMode: 'gaussian',
      sigma: 0.25
    })
    expect(evaluateClipPose(gaussEdited, 0.5).get('arm_l')?.position?.[1]).toBeCloseTo(10, 4)

    const tweenOpts: TweenBiasOptions = {
      boneName: 'arm_l',
      channel: 'rotation',
      time: 0.5,
      bias: 0.5
    }
    const tweened = applyTweenBias(base, tweenOpts)
    expect(evaluateClipPose(tweened, 0.5).get('arm_l')?.rotationDeg?.[0]).toBeCloseTo(17.5, 4)

    const addLayer = makeLinearClip(
      'add_rot',
      [
        {
          boneName: 'arm_l',
          channel: 'rotation',
          keyframes: [
            {
              id: 'a0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 15, 0] }]
            },
            {
              id: 'a1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 30, 0] }]
            }
          ]
        }
      ],
      1
    )
    const baked = bakeAdditiveLayer(base, addLayer, { weight: 0.8, sampleFps: 10 })
    for (const t of [0, 0.5, 1]) {
      const stacked = stackAnimations([
        { clip: base, timeSec: t },
        { clip: addLayer, timeSec: t, additive: true, weight: 0.8 }
      ])
      const bakedPose = evaluateClipPose(baked, t)
      const qStack = quatFromEuler(stacked.get('arm_l')?.rotationDeg ?? [0, 0, 0], 'ZYX')
      const qBake = quatFromEuler(bakedPose.get('arm_l')?.rotationDeg ?? [0, 0, 0], 'ZYX')
      expect(Math.abs(quatDot(qStack, qBake))).toBeGreaterThan(0.9999)
    }

    const snap: PoseLibraryEntry = captureClipPoseSnapshot(base, 0, { id: 'pose_1', name: 'Guard' })
    const tf: PoseBoneTransform | undefined = snap.bones['arm_l']
    expect(tf?.rotation).toEqual([10, 20, 30])
    const rules: readonly MirrorBoneRule[] = DEFAULT_MIRROR_RULES
    const appliedMirror = applyPoseLibraryEntry(base, snap, {
      timeSec: 0,
      mirror: true,
      mirrorRules: rules
    })
    const mirroredPose = evaluateClipPose(appliedMirror, 0).get('arm_r')
    expect(mirroredPose?.rotationDeg).toEqual([10, -20, -30])

    const fullMirrored = mirrorClipPose(base)
    expect(fullMirrored.tracks[0]?.boneName).toBe('arm_r')

    const fps: FpsSnapTarget = 20
    expect(snapTimeToFps(0.123, fps)).toBeCloseTo(0.1, 6)

    const sel = new Set(['p1', 'p2'])
    const scaled = scaleKeyframesTime(base, {
      keyframeIds: sel,
      anchorTime: 0,
      factor: 2,
      snapFps: 20
    })
    expect(scaled.tracks[0]?.keyframes[2]?.time).toBeCloseTo(2, 6)

    const shifted = shiftKeyframesTime(base, { keyframeIds: sel, deltaTime: 0.25 })
    expect(shifted.tracks[0]?.keyframes[1]?.time).toBeCloseTo(0.75, 6)

    const clipboard: readonly KeyframeClipboardItem[] = copyKeyframesSelection(base, sel)
    expect(clipboard).toHaveLength(2)
    const pasted = pasteKeyframesSelection(base, clipboard, 2)
    expect(pasted.tracks[0]?.keyframes.some((k) => Math.abs(k.time - 2.5) < 1e-5)).toBe(true)
  })
})

describe('controller-runtime & performance', () => {
  it('executes idle -> walk -> run -> attack -> idle with Hermite blend and circuit breaker', () => {
    const idleClip = makeLinearClip(
      'idle',
      [
        {
          boneName: 'body',
          channel: 'rotation',
          keyframes: [
            {
              id: 'i0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            }
          ]
        }
      ],
      1
    )
    const walkClip = makeLinearClip(
      'walk',
      [
        {
          boneName: 'body',
          channel: 'rotation',
          keyframes: [
            {
              id: 'w0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [20, 0, 0] }]
            }
          ]
        }
      ],
      1
    )
    const runClip = makeLinearClip(
      'run',
      [
        {
          boneName: 'body',
          channel: 'rotation',
          keyframes: [
            {
              id: 'rn0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [45, 0, 0] }]
            }
          ]
        }
      ],
      1
    )
    const attackClip = makeLinearClip(
      'attack',
      [
        {
          boneName: 'body',
          channel: 'rotation',
          keyframes: [
            {
              id: 'ak0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [90, 0, 0] }]
            }
          ]
        }
      ],
      0.4
    )
    const clipsByName = new Map<string, AnimationClip>([
      ['idle', idleClip],
      ['walk', walkClip],
      ['run', runClip],
      ['attack', attackClip]
    ])

    const controller: AnimationController = {
      id: 'combat_ctrl',
      name: 'combat_ctrl',
      initialState: 'idle',
      states: {
        idle: {
          animations: ['idle'],
          blendTransition: 0.2,
          blendViaShortestPath: true,
          onExit: ['v.exited_idle = 1'],
          transitions: [{ targetState: 'walk', condition: 'v.speed > 0.1' }]
        },
        walk: {
          animations: ['walk'],
          blendTransition: 0.2,
          onEntry: ['v.in_walk = 1'],
          variables: {
            'v.mapped_speed': {
              input: 'v.speed',
              remapCurve: { '0.0': 0, '1.0': 10 }
            }
          },
          transitions: [{ targetState: 'run', condition: 'v.mapped_speed >= 8' }]
        },
        run: {
          animations: ['run'],
          blendTransition: 0.1,
          transitions: [{ targetState: 'attack', condition: 'v.trigger_attack > 0' }]
        },
        attack: {
          animations: ['attack'],
          blendTransition: 0.2,
          transitions: [{ targetState: 'idle', condition: 'q.all_animations_finished' }]
        }
      }
    }

    const vars = collectControllerAndClipMolangVars(
      [idleClip, walkClip, runClip, attackClip],
      [controller]
    )
    expect(vars).toContain('v.speed')
    expect(vars).toContain('v.trigger_attack')

    const runtimeVars: Record<string, number> = { 'v.speed': 0.5, 'v.trigger_attack': 0 }
    let rt: ControllerRuntimeState = createControllerRuntime(controller)
    const stepCtx: ControllerStepContext = {
      controller,
      clipsByName,
      molangContext: { variables: runtimeVars },
      evaluatePoses: true
    }

    // idle -> walk
    let step: ControllerStepResult = stepControllerRuntime(rt, 0.05, stepCtx)
    rt = step.state
    expect(rt.currentState).toBe('walk')
    expect(rt.prevState).toBe('idle')
    expect(runtimeVars['v.exited_idle']).toBe(1)
    expect(runtimeVars['v.in_walk']).toBe(1)

    // Mid-transition Hermite smoothstep at u = 0.5 (dt = 0.1 of 0.2 -> w = 0.5)
    step = stepControllerRuntime(rt, 0.1, stepCtx)
    rt = step.state
    expect(step.activeLayers).toHaveLength(2)
    expect(step.activeLayers[0]?.shortestPath).toBe(true)
    expect(step.poses?.get('body')?.rotationDeg?.[0]).toBeCloseTo(10, 3)

    // walk -> run -> attack
    runtimeVars['v.speed'] = 0.9
    step = stepControllerRuntime(rt, 0.2, stepCtx)
    rt = step.state
    expect(rt.currentState).toBe('run')

    runtimeVars['v.trigger_attack'] = 1
    step = stepControllerRuntime(rt, 0.05, stepCtx)
    rt = step.state
    expect(rt.currentState).toBe('attack')

    // Finish attack (0.4s) -> idle
    runtimeVars['v.speed'] = 0
    runtimeVars['v.trigger_attack'] = 0
    step = stepControllerRuntime(rt, 0.45, stepCtx)
    rt = step.state
    expect(rt.currentState).toBe('idle')
    const logEntry: ControllerTransitionLogEntry | undefined = rt.transitionLog[0]
    expect(logEntry?.fromState).toBe('idle')

    // Circuit breaker test on infinite toggle A <-> B
    const loopCtrl: AnimationController = {
      id: 'loop_ctrl',
      name: 'loop_ctrl',
      initialState: 'a',
      states: {
        a: { animations: [], transitions: [{ targetState: 'b', condition: '1' }] },
        b: { animations: [], transitions: [{ targetState: 'a', condition: '1' }] }
      }
    }
    const loopStep = stepControllerRuntime(createControllerRuntime(loopCtrl), 0.016, {
      controller: loopCtrl,
      clipsByName,
      molangContext: { variables: {} }
    })
    expect(loopStep.state.circuitBroken).toBe(true)
    expect(loopStep.state.transitionLog.length).toBeLessThanOrEqual(MAX_TRANSITIONS_PER_TICK)
  })

  it('meets performance budgets for 80-bone 2-layer Bezier pose eval and controller step', () => {
    const mk80Clip = (id: string): AnimationClip => {
      const tracks: BoneTrack[] = []
      for (let b = 0; b < 80; b++) {
        const name = `bone_${b}`
        for (const channel of ['position', 'rotation', 'scale'] as const) {
          tracks.push({
            boneName: name,
            channel,
            keyframes: [
              {
                id: `${id}_${b}_${channel}_0`,
                time: 0,
                interpolation: 'bezier',
                uniform: false,
                dataPoints: [{ pre: channel === 'scale' ? [1, 1, 1] : [0, 0, 0] }],
                bezierRightTime: [0.3, 0.3, 0.3],
                bezierRightValue: [1, 1, 1]
              },
              {
                id: `${id}_${b}_${channel}_1`,
                time: 1,
                interpolation: 'bezier',
                uniform: false,
                dataPoints: [{ pre: channel === 'scale' ? [1.2, 1.2, 1.2] : [10, 20, 30] }],
                bezierLeftTime: [-0.3, -0.3, -0.3],
                bezierLeftValue: [-1, -1, -1]
              }
            ]
          })
        }
      }
      return makeLinearClip(id, tracks, 1)
    }

    const c1 = compileAnimationClip(mk80Clip('layer1'))
    const c2 = compileAnimationClip(mk80Clip('layer2'))
    const outPoses = new Map<string, EvaluatedBonePose>()

    // Warmup JIT
    for (let i = 0; i < 150; i++) {
      stackAnimations(
        [
          { clip: c1, timeSec: (i % 100) * 0.01, weight: 0.7 },
          { clip: c2, timeSec: (i % 100) * 0.01, weight: 0.3, additive: true }
        ],
        { outPoses }
      )
    }

    const perfObj = (globalThis as { readonly performance?: { now(): number } }).performance
    const now = (): number => perfObj?.now() ?? Date.now()
    const batchIters = 150
    const batchMeans: number[] = []
    for (let b = 0; b < 7; b++) {
      const t0 = now()
      for (let i = 0; i < batchIters; i++) {
        stackAnimations(
          [
            { clip: c1, timeSec: (i % 100) * 0.01, weight: 0.7 },
            { clip: c2, timeSec: (i % 100) * 0.01, weight: 0.3, additive: true }
          ],
          { outPoses }
        )
      }
      batchMeans.push((now() - t0) / batchIters)
    }
    const ciBudgetFactor = (
      globalThis as { process?: { env?: Record<string, string | undefined> } }
    ).process?.env?.['CI']
      ? 6
      : 1
    batchMeans.sort((a, b) => a - b)
    const medianEvalMs = batchMeans[Math.floor(batchMeans.length / 2)] ?? 1
    expect(outPoses.size).toBe(80)
    expect(medianEvalMs).toBeLessThan(0.3 * ciBudgetFactor)

    const ctrl: AnimationController = {
      id: 'perf_ctrl',
      name: 'perf_ctrl',
      initialState: 'idle',
      states: {
        idle: {
          animations: ['layer1'],
          blendTransition: 0.2,
          transitions: [{ targetState: 'walk', condition: 'v.go > 0' }]
        },
        walk: {
          animations: ['layer2'],
          blendTransition: 0.2,
          transitions: [{ targetState: 'idle', condition: 'v.go <= 0' }]
        }
      }
    }
    const clipsByName = new Map<string, AnimationClip>([
      ['layer1', c1.clip],
      ['layer2', c2.clip]
    ])
    const vars: Record<string, number> = { 'v.go': 0 }
    let rt = createControllerRuntime(ctrl)
    for (let i = 0; i < 50; i++) {
      vars['v.go'] = i % 2
      rt = stepControllerRuntime(rt, 0.016, {
        controller: ctrl,
        clipsByName,
        molangContext: { variables: vars }
      }).state
    }
    const stepIters = 400
    const s0 = now()
    for (let i = 0; i < stepIters; i++) {
      vars['v.go'] = i % 2
      rt = stepControllerRuntime(rt, 0.016, {
        controller: ctrl,
        clipsByName,
        molangContext: { variables: vars }
      }).state
    }
    const avgStepMs = (now() - s0) / stepIters
    expect(avgStepMs).toBeLessThan(0.15 * ciBudgetFactor)
  })
})

describe('legacy-hierarchy & stance-pose', () => {
  it('在双段躯干虚拟层级上精确补偿原版 6 骨平级动画，并保持层级动画原样求值', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const expanded = expandSingleSegmentBendRig(steve, meta, {
      enabled: true,
      splitTorso: true
    })

    const legacyClip = makeLinearClip('legacy_6', [
      {
        boneName: 'body',
        channel: 'rotation',
        keyframes: [
          {
            id: 'b0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [35, 20, -10] }]
          }
        ]
      },
      {
        boneName: 'body',
        channel: 'position',
        keyframes: [
          {
            id: 'bp0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, -2, 1] }]
          }
        ]
      },
      {
        boneName: 'head',
        channel: 'rotation',
        keyframes: [
          {
            id: 'h0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [-15, 10, 0] }]
          }
        ]
      },
      {
        boneName: 'rightArm',
        channel: 'rotation',
        keyframes: [
          {
            id: 'ra0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [-40, 0, 15] }]
          }
        ]
      }
    ])

    const flatPoses = evaluateClipPose(legacyClip, 0)
    const flatFk = solveSceneForwardKinematics(steve, { poses: flatPoses })

    // 经 evaluateClipPose 补偿
    const compPoses = evaluateClipPose(legacyClip, 0, { doc: expanded.doc })
    expect(compPoses.has('body')).toBe(false)
    expect(compPoses.get('chest')?.rotationDeg).toEqual([0, 0, 0])
    const compFk = solveSceneForwardKinematics(expanded.doc, { poses: compPoses })

    for (const boneName of ['head', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg']) {
      const a = [...flatFk.values()].find((v) => v.boneName === boneName)!
      const b = [...compFk.values()].find((v) => v.boneName === boneName)!
      expect(b.worldPos[0]).toBeCloseTo(a.worldPos[0], 4)
      expect(b.worldPos[1]).toBeCloseTo(a.worldPos[1], 4)
      expect(b.worldPos[2]).toBeCloseTo(a.worldPos[2], 4)
      expect(Math.abs(quatDot(a.worldQuat, b.worldQuat))).toBeGreaterThan(0.99999)
    }

    // 经 stackAnimations 同样执行补偿
    const stackedComp = stackAnimations([{ clip: legacyClip, timeSec: 0, weight: 1 }], {
      doc: expanded.doc
    })
    expect(stackedComp.has('body')).toBe(false)
    expect(stackedComp.get('waist')?.rotationDeg?.[0]).toBeCloseTo(35, 3)

    // 显式调用 applyLegacySixBoneCompensation
    const directMap = evaluateClipPose(legacyClip, 0)
    applyLegacySixBoneCompensation(directMap, expanded.doc, { clipOrLayers: legacyClip })
    expect(directMap.has('waist')).toBe(true)

    // 包含 waist/chest 轨道的层级动画不应被扁平补偿
    const hierClip = makeLinearClip('hier_clip', [
      {
        boneName: 'chest',
        channel: 'rotation',
        keyframes: [
          {
            id: 'c0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [25, 0, 0] }]
          }
        ]
      }
    ])
    const hierPoses = evaluateClipPose(hierClip, 0, { doc: expanded.doc })
    expect(hierPoses.get('chest')?.rotationDeg?.[0]).toBeCloseTo(25, 4)
    expect(hierPoses.has('waist')).toBe(false)
  })

  it('计算、合成（含 weight=1 叠播）、逆减并烘焙 stanceBasePose 到动画片段', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta6 = inferRigPhysicsMeta(steve)
    const offsets6 = computeStancePoseFromDepth(steve, meta6, { squatDepth: 0.6, armBend: 0.5 })
    expect(offsets6['body']?.position?.[1]).toBeLessThan(0)
    expect(offsets6['leftLeg']?.position?.[1]).toBeCloseTo(offsets6['body']!.position![1], 4)

    const expanded = expandSingleSegmentBendRig(steve, meta6, { enabled: true, splitTorso: true })
    const offsets14 = computeStancePoseFromDepth(expanded.doc, expanded.rigMeta, {
      squatDepth: 0.5,
      armBend: 0.8
    })
    expect(offsets14['pelvis']!.position![1]).toBeLessThan(0)
    expect(offsets14['leftLeg']?.rotation?.[0]).toBeDefined()
    expect(offsets14['leftShin']?.rotation?.[0]).toBeDefined()
    expect(offsets14['rightForearm']?.rotation?.[0]).toBeCloseTo(44, 2)

    const stance: StanceBasePoseConfig = {
      enabled: true,
      squatDepth: 0.5,
      armBend: 0.8,
      boneOffsets: offsets14
    }
    expect(stanceConfigToBasePoseMap(stance)?.get('pelvis')).toBeDefined()
    expect(stanceConfigToBasePoseMap({ ...stance, enabled: false })).toBeUndefined()

    // 即使层 weight=1，composePoseWithStance 仍将 stance 作为底层基底叠加
    const animClip = makeLinearClip('swing', [
      {
        boneName: 'rightArm',
        channel: 'rotation',
        keyframes: [
          {
            id: 'ra',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [-30, 15, 0] }]
          }
        ]
      }
    ])
    const stacked = stackAnimations([{ clip: animClip, timeSec: 0, weight: 1 }], {
      doc: expanded.doc
    })
    composePoseWithStance(stacked, stance, { doc: expanded.doc })
    expect(stacked.get('pelvis')!.position![1]).toBeCloseTo(offsets14['pelvis']!.position![1], 4)
    const armCombined = stacked.get('rightArm')!.rotationQuat!
    const subtracted = subtractStanceFromBoneDelta(
      'rightArm',
      { position: stacked.get('pelvis')!.position, rotationQuat: armCombined },
      stance
    )
    expect(subtracted.rotationDeg?.[0]).toBeCloseTo(-30, 3)
    expect(subtracted.rotationDeg?.[1]).toBeCloseTo(15, 3)

    // 烘焙到片段并与原混合姿态一致
    const baked = bakeStancePoseToClip(animClip, stance, { timeSec: 0 })
    const bakedPoses = evaluateClipPose(baked, 0, { doc: expanded.doc })
    expect(bakedPoses.get('pelvis')!.position![1]).toBeCloseTo(offsets14['pelvis']!.position![1], 4)
    const bakedArmPose = bakedPoses.get('rightArm')!
    const qBakedArm = bakedArmPose.rotationQuat ?? quatFromEuler(bakedArmPose.rotationDeg!, 'ZYX')
    expect(Math.abs(quatDot(qBakedArm, armCombined))).toBeGreaterThan(0.9999)
  })

  it('在三段躯干（waist.origin=[0,16,0], chest.origin=[0,20,0]）上使用真实 waistOrigin 补偿原版 6 骨动画，零错轴漂移', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const expanded3 = expandSingleSegmentBendRig(steve, meta, {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    expect(expanded3.doc.virtualTorsoMeta?.torsoSplitMode).toBe('three_seg')

    const legacyClip = makeLinearClip('legacy_three_seg', [
      {
        boneName: 'body',
        channel: 'rotation',
        keyframes: [
          {
            id: 'b_rot',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [30, -25, 15] }]
          }
        ]
      },
      {
        boneName: 'body',
        channel: 'position',
        keyframes: [
          {
            id: 'b_pos',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [1, -1.5, -2] }]
          }
        ]
      },
      {
        boneName: 'head',
        channel: 'rotation',
        keyframes: [
          {
            id: 'h_rot',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [-20, 15, 0] }]
          }
        ]
      },
      {
        boneName: 'rightArm',
        channel: 'rotation',
        keyframes: [
          {
            id: 'ra_rot',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [-35, 10, 20] }]
          }
        ]
      }
    ])

    const flatFk = solveSceneForwardKinematics(steve, { poses: evaluateClipPose(legacyClip, 0) })
    const compPoses = evaluateClipPose(legacyClip, 0, { doc: expanded3.doc })
    expect(compPoses.has('body')).toBe(false)
    expect(compPoses.get('waist')?.position).toBeDefined()
    const compFk = solveSceneForwardKinematics(expanded3.doc, { poses: compPoses })

    for (const boneName of ['head', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg']) {
      const a = [...flatFk.values()].find((v) => v.boneName === boneName)!
      const b = [...compFk.values()].find((v) => v.boneName === boneName)!
      expect(b.worldPos[0]).toBeCloseTo(a.worldPos[0], 4)
      expect(b.worldPos[1]).toBeCloseTo(a.worldPos[1], 4)
      expect(b.worldPos[2]).toBeCloseTo(a.worldPos[2], 4)
      expect(Math.abs(quatDot(a.worldQuat, b.worldQuat))).toBeGreaterThan(0.99999)
    }

    // chest 在 [0, 20, 0] 上相对 legacyBody [0, 24, 0] 也严格保持刚体同位（无 2.45px 漂移）
    const bodyFk = [...flatFk.values()].find((v) => v.boneName === 'body')!
    const chestFk = [...compFk.values()].find((v) => v.boneName === 'chest')!
    expect(Math.abs(quatDot(bodyFk.worldQuat, chestFk.worldQuat))).toBeGreaterThan(0.99999)
  })

  it('Molang 轨道遵循 step 插值、统一贝塞尔触发条件，并按大小写无关合并骨骼姿态', () => {
    const stepMolangClip = makeLinearClip(
      'molang_step',
      [
        {
          boneName: 'LeftArm',
          channel: 'position',
          keyframes: [
            {
              id: 'm0',
              time: 0,
              interpolation: 'step',
              uniform: false,
              dataPoints: [{ pre: ['q.anim_time + 1', 0, 0] }]
            },
            {
              id: 'm1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [10, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'leftarm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'r0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'r1',
              time: 1,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [90, 0, 0] }],
              bezierLeftTime: [-0.2, -0.2, -0.2],
              bezierLeftValue: [-45, 0, 0]
            }
          ]
        }
      ],
      1
    )
    const midPose = evaluateClipPose(stepMolangClip, 0.5)
    // Molang + step 在区间内保持前帧值，不退化为线性插值
    expect(midPose.get('LeftArm')?.position?.[0]).toBeCloseTo(1.5, 4)
    expect(midPose.size).toBe(1)
    // k0=linear -> k1=bezier 触发贝塞尔求值而非线性 45 度
    expect(midPose.get('LeftArm')?.rotationDeg?.[0]).not.toBeCloseTo(45, 1)

    const stacked = stackAnimations([{ clip: stepMolangClip, timeSec: 0.5, weight: 0.5 }], {
      basePose: new Map<string, EvaluatedBonePose>([['LEFTARM', { position: [10, 0, 0] }]])
    })
    expect(stacked.size).toBe(1)
    expect(stacked.get('LeftArm')?.position?.[0]).toBeCloseTo(5.75, 4)
  })

  it('shiftKeyframesTime 在触碰 t=0 边界时刚性截断 delta 以保持相对帧距', () => {
    const clip = makeLinearClip(
      'shift_rigid',
      [
        {
          boneName: 'arm',
          channel: 'position',
          keyframes: [
            {
              id: 's0',
              time: 0.2,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 's1',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [5, 0, 0] }]
            }
          ]
        }
      ],
      1
    )
    const shifted = shiftKeyframesTime(clip, {
      keyframeIds: new Set(['s0', 's1']),
      deltaTime: -0.4
    })
    const kfs = shifted.tracks[0]?.keyframes ?? []
    expect(kfs[0]?.time).toBeCloseTo(0, 6)
    expect(kfs[1]?.time).toBeCloseTo(0.3, 6)
  })

  it('mirrorAnimationClip 对称交换中缀 _r_/_l_ 与后缀骨骼名', () => {
    const clip = makeLinearClip(
      'mirror_mid',
      [
        {
          boneName: 'arm_r_lower',
          channel: 'rotation',
          keyframes: [
            {
              id: 'm0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [10, 20, -30] }]
            }
          ]
        },
        {
          boneName: 'leg.L.upper',
          channel: 'position',
          keyframes: [
            {
              id: 'm1',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [4, 2, 1] }]
            }
          ]
        }
      ],
      1
    )
    const mirrored = mirrorClipPose(clip)
    const names = mirrored.tracks.map((tr) => tr.boneName)
    expect(names).toContain('arm_l_lower')
    expect(names).toContain('leg.R.upper')
    const armTrack = mirrored.tracks.find((tr) => tr.boneName === 'arm_l_lower')
    expect(armTrack?.keyframes[0]?.dataPoints[0]?.pre).toEqual([10, -20, 30])
  })

  it('shiftKeyframesTime 与 scaleKeyframesTime 碰撞去重、负缩放翻转手柄、粘贴延展 clip.length', () => {
    const clip = makeLinearClip(
      'time_ops_edge',
      [
        {
          boneName: 'head',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k0',
              time: 0,
              interpolation: 'bezier',
              uniform: false,
              dataPoints: [{ pre: [10, 0, 0], post: [20, 0, 0] }],
              bezierLeftTime: [-0.1, -0.1, -0.1],
              bezierLeftValue: [1, 2, 3],
              bezierRightTime: [0.2, 0.2, 0.2],
              bezierRightValue: [4, 5, 6]
            },
            {
              id: 'k1',
              time: 1.0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [90, 0, 0] }]
            }
          ]
        }
      ],
      1.0
    )

    // 平移 k0 至 1.0 碰撞 k1：优先保留被移动的 k0
    const shiftedOnto = shiftKeyframesTime(clip, { keyframeIds: new Set(['k0']), deltaTime: 1.0 })
    expect(shiftedOnto.tracks[0]?.keyframes).toHaveLength(1)
    expect(shiftedOnto.tracks[0]?.keyframes[0]?.id).toBe('k0')
    expect(evaluateClipPose(shiftedOnto, 1.0).get('head')?.rotationDeg?.[0]).toBeCloseTo(20, 4)

    // factor = 0 折叠：仅保留一个关键帧（优先被缩放帧）
    const collapsed = scaleKeyframesTime(clip, {
      keyframeIds: new Set(['k0', 'k1']),
      anchorTime: 0.5,
      factor: 0
    })
    expect(collapsed.tracks[0]?.keyframes).toHaveLength(1)
    expect(collapsed.tracks[0]?.keyframes[0]?.time).toBeCloseTo(0.5, 6)

    // factor = -1：交换时间前后缀句柄与 step pre/post
    const reversed = scaleKeyframesTime(clip, {
      keyframeIds: new Set(['k0']),
      anchorTime: 0.5,
      factor: -1
    })
    const rk0 = reversed.tracks[0]?.keyframes.find((k) => k.id === 'k0')
    expect(rk0).toBeDefined()
    if (!rk0) throw new Error('expected k0')
    expect(rk0.time).toBeCloseTo(1.0, 6)
    expect(rk0.bezierLeftTime).toEqual([-0.2, -0.2, -0.2])
    expect(rk0.bezierRightTime).toEqual([0.1, 0.1, 0.1])
    expect(rk0.bezierLeftValue).toEqual([4, 5, 6])
    expect(rk0.bezierRightValue).toEqual([1, 2, 3])
    expect(rk0.dataPoints[0]?.pre).toEqual([20, 0, 0])
    expect(rk0.dataPoints[0]?.post).toEqual([10, 0, 0])

    // 粘贴超出 clip.length 时自动延展 length
    const copied = copyKeyframesSelection(clip, new Set(['k0']))
    const pasted = pasteKeyframesSelection(clip, copied, 2.5)
    expect(pasted.length).toBeCloseTo(2.5, 6)
  })

  it('stackAnimations 在传入含 pelvis/waist/chest 的 basePose 时仍补偿 6 骨旧动画', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const expanded = expandSingleSegmentBendRig(steve, meta, { enabled: true, splitTorso: true })
    const legacyClip = makeLinearClip('legacy_with_stance', [
      {
        boneName: 'body',
        channel: 'rotation',
        keyframes: [
          {
            id: 'b0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [30, 0, 0] }]
          }
        ]
      }
    ])
    const basePose = new Map<string, EvaluatedBonePose>([
      ['pelvis', { position: [0, -3, 0] }],
      ['waist', { rotationDeg: [10, 0, 0] }]
    ])
    const stacked = stackAnimations([{ clip: legacyClip, timeSec: 0, weight: 1 }], {
      doc: expanded.doc,
      basePose
    })
    expect(stacked.has('body')).toBe(false)
    expect(stacked.get('pelvis')?.position?.[1]).toBeCloseTo(-3, 4)
    expect(stacked.get('waist')?.rotationDeg?.[0]).toBeCloseTo(40, 3)
  })

  it('stepControllerRuntime 独立推进 prevStateElapsedSec 且尊重显式 0 查询返回值', () => {
    const idle = makeLinearClip(
      'idle',
      [
        {
          boneName: 'body',
          channel: 'rotation',
          keyframes: [
            {
              id: 'i0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'i1',
              time: 2,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [90, 0, 0] }]
            }
          ]
        }
      ],
      2
    )
    const walk = makeLinearClip(
      'walk',
      [
        {
          boneName: 'head',
          channel: 'rotation',
          keyframes: [
            {
              id: 'w0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'w1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [45, 0, 0] }]
            }
          ]
        }
      ],
      1
    )
    const controller: AnimationController = {
      id: 'ctrl_prev_elapsed',
      name: 'ctrl_prev_elapsed',
      initialState: 'idle',
      states: {
        idle: {
          animations: ['idle'],
          transitions: [{ targetState: 'walk', condition: 'v.go > 0' }],
          blendTransition: 1.0
        },
        walk: { animations: ['walk'], transitions: [] }
      }
    }
    const clipsByName = new Map([
      ['idle', idle],
      ['walk', walk]
    ])
    const vars: Record<string, number> = { go: 0 }
    const ctx: ControllerStepContext = {
      controller,
      clipsByName,
      molangContext: {
        variables: vars,
        query: { 'q.anim_time': 0 }
      }
    }
    const r1 = stepControllerRuntime(createControllerRuntime(controller), 0.5, ctx)
    expect(r1.state.stateElapsedSec).toBeCloseTo(0.5, 6)
    vars['go'] = 1
    const r2 = stepControllerRuntime(r1.state, 0.25, ctx)
    expect(r2.state.currentState).toBe('walk')
    expect(r2.state.prevState).toBe('idle')
    expect(r2.state.stateElapsedSec).toBeCloseTo(0, 6)
    expect(r2.state.prevStateElapsedSec).toBeCloseTo(0.75, 6)
    const r3 = stepControllerRuntime(r2.state, 0.25, ctx)
    const clipName = (c: (typeof r3.activeLayers)[number]['clip']): string =>
      'name' in c ? c.name : c.clip.name
    const prevLayer = r3.activeLayers.find((l) => clipName(l.clip) === 'idle')
    const currLayer = r3.activeLayers.find((l) => clipName(l.clip) === 'walk')
    expect(prevLayer?.timeSec).toBeCloseTo(1.0, 6)
    expect(currLayer?.timeSec).toBeCloseTo(0.25, 6)
  })
})
