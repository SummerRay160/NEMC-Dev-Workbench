/** 中轴姿态快速回正（ik-pose-reset）与 Alt+R 快捷键分发黑盒测试。 */
import { describe, expect, it, vi } from 'vitest'
import {
  buildProceduralPlayerRigDocument,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta,
  type AnimationClip,
  type BoneTrack,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import {
  dispatchModelAnimShortcut,
  type ModelAnimShortcutHandlers
} from '../../model-anim-shortcuts'
import {
  createCentralPoseResetAction,
  resetCentralPoseKeyframes,
  resolveCentralResetBoneNames
} from './ik-pose-reset'

function makeTrack(
  boneName: string,
  channel: 'rotation' | 'position',
  points: readonly { readonly time: number; readonly vec: Vec3 }[]
): BoneTrack {
  return {
    boneName,
    channel,
    keyframes: points.map((p, i) => ({
      id: `kf_${boneName}_${channel}_${i}`,
      time: p.time,
      interpolation: 'linear',
      uniform: false,
      dataPoints: [{ pre: [...p.vec] as Vec3 }]
    }))
  }
}

function makeClip(tracks: readonly BoneTrack[]): AnimationClip {
  return {
    id: 'clip_reset_test',
    name: 'animation.hero.pose',
    loop: 'loop',
    override: false,
    length: 1,
    snapping: 24,
    tracks: [...tracks],
    effects: []
  }
}

function makeShortcutHandlers(
  overrides: Partial<ModelAnimShortcutHandlers> = {}
): ModelAnimShortcutHandlers & { readonly resetCentralPose: ReturnType<typeof vi.fn> } {
  const resetCentralPose = vi.fn()
  return {
    submode: () => 'animation',
    gizmoSpace: () => 'global',
    hasSelection: () => false,
    save: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    duplicateSelected: vi.fn(),
    deleteSelected: vi.fn(),
    focusSelection: vi.fn(),
    setGizmoMode: vi.fn(),
    setGizmoSpace: vi.fn(),
    togglePlay: vi.fn(),
    cancelDrag: () => false,
    clearSelection: vi.fn(),
    resetCentralPose,
    ...overrides
  } as ModelAnimShortcutHandlers & { readonly resetCentralPose: ReturnType<typeof vi.fn> }
}

function makeKeyEvent(init: {
  readonly key: string
  readonly code?: string
  readonly altKey?: boolean
  readonly shiftKey?: boolean
  readonly ctrlKey?: boolean
  readonly metaKey?: boolean
  readonly target?: unknown
}): KeyboardEvent {
  return {
    key: init.key,
    code: init.code ?? '',
    altKey: Boolean(init.altKey),
    shiftKey: Boolean(init.shiftKey),
    ctrlKey: Boolean(init.ctrlKey),
    metaKey: Boolean(init.metaKey),
    target: init.target ?? null,
    preventDefault: vi.fn()
  } as unknown as KeyboardEvent
}

describe('ik-pose-reset 中轴骨骼解析与关键帧回正', () => {
  it('按作用域与选区准确解析中轴骨骼并严格排除四肢和自定义骨骼', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })

    const all = resolveCentralResetBoneNames(expanded.doc, expanded.rigMeta, {
      scope: 'all_central'
    })
    expect(new Set(all.rotationBones)).toEqual(new Set(['pelvis', 'waist', 'chest', 'head']))
    expect(all.positionBones).toEqual(['pelvis'])

    const onlyHead = resolveCentralResetBoneNames(expanded.doc, expanded.rigMeta, {
      scope: 'head'
    })
    expect(onlyHead.rotationBones).toEqual(['head'])
    expect(onlyHead.positionBones).toEqual([])

    const onlyTorso = resolveCentralResetBoneNames(expanded.doc, expanded.rigMeta, {
      scope: 'torso'
    })
    expect(new Set(onlyTorso.rotationBones)).toEqual(new Set(['waist', 'chest']))
    expect(onlyTorso.positionBones).toEqual([])

    // auto 模式：选中 chest 时仅回正躯干；选中四肢骨骼或空选区时回正全部中轴
    const autoChest = resolveCentralResetBoneNames(expanded.doc, expanded.rigMeta, {
      scope: 'auto',
      selectedNodeIds: ['bone:chest']
    })
    expect(new Set(autoChest.rotationBones)).toEqual(new Set(['waist', 'chest']))

    const autoArm = resolveCentralResetBoneNames(expanded.doc, expanded.rigMeta, {
      scope: 'auto',
      selectedNodeIds: ['bone:rightArm']
    })
    expect(new Set(autoArm.rotationBones)).toEqual(new Set(['pelvis', 'waist', 'chest', 'head']))

    // 未拆分 6 骨人偶：torso 对应 body
    const baseMeta = inferRigPhysicsMeta(steve)
    const sixBone = resolveCentralResetBoneNames(steve, baseMeta, { scope: 'all_central' })
    expect(new Set(sixBone.rotationBones)).toEqual(new Set(['body', 'head']))
    expect(sixBone.positionBones).toEqual([])
  })

  it('单帧轨直接清理且多帧轨在当前时间点写零并解缠，绝不破坏已摆好的四肢关键帧', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })

    const clip = makeClip([
      makeTrack('pelvis', 'position', [{ time: 0.25, vec: [1.5, -2.2, 0.5] }]),
      makeTrack('pelvis', 'rotation', [{ time: 0.25, vec: [8, 22, -4] }]),
      makeTrack('waist', 'rotation', [{ time: 0.25, vec: [12, 18, 0] }]),
      makeTrack('chest', 'rotation', [
        { time: 0, vec: [0, 355, 0] },
        { time: 0.25, vec: [15, 380, 0] },
        { time: 1, vec: [0, 360, 0] }
      ]),
      makeTrack('head', 'rotation', [{ time: 0.25, vec: [-10, -40, 5] }]),
      makeTrack('rightArm', 'rotation', [{ time: 0.25, vec: [-65, 25, -10] }]),
      makeTrack('rightForearm', 'rotation', [{ time: 0.25, vec: [75, 0, 0] }]),
      makeTrack('leftLeg', 'rotation', [{ time: 0.25, vec: [-35, 0, 0] }]),
      makeTrack('rightShin', 'rotation', [{ time: 0.25, vec: [45, 0, 0] }])
    ])

    const res = resetCentralPoseKeyframes({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      clip,
      timeSec: 0.25,
      scope: 'all_central',
      eulerOrder: 'ZYX'
    })

    expect(new Set(res.resetBones)).toEqual(new Set(['pelvis', 'waist', 'chest', 'head']))
    // 仅当前帧有关键帧的中轴轨被干净移除
    expect(res.nextClip.tracks.some((t) => t.boneName === 'pelvis')).toBe(false)
    expect(res.nextClip.tracks.some((t) => t.boneName === 'waist')).toBe(false)
    expect(res.nextClip.tracks.some((t) => t.boneName === 'head')).toBe(false)

    // 多帧 chest 轨保留 0s/1s 关键帧，0.25s 处归零并连续解缠
    const chestTrack = res.nextClip.tracks.find((t) => t.boneName === 'chest')
    expect(chestTrack?.keyframes).toHaveLength(3)
    const chestMid = chestTrack?.keyframes.find((k) => Math.abs(k.time - 0.25) < 0.002)
    const chestMidVec = chestMid?.dataPoints[0]?.pre as Vec3
    expect(chestMidVec[0]).toBeCloseTo(0, 4)
    expect(chestMidVec[1] % 360).toBeCloseTo(0, 4)
    expect(chestMidVec[2]).toBeCloseTo(0, 4)

    // 已摆好的四肢关键帧一字不差地保留
    expect(res.nextClip.tracks.find((t) => t.boneName === 'rightArm')).toEqual(
      clip.tracks.find((t) => t.boneName === 'rightArm')
    )
    expect(res.nextClip.tracks.find((t) => t.boneName === 'rightForearm')).toEqual(
      clip.tracks.find((t) => t.boneName === 'rightForearm')
    )
    expect(res.nextClip.tracks.find((t) => t.boneName === 'leftLeg')).toEqual(
      clip.tracks.find((t) => t.boneName === 'leftLeg')
    )
    expect(res.nextClip.tracks.find((t) => t.boneName === 'rightShin')).toEqual(
      clip.tracks.find((t) => t.boneName === 'rightShin')
    )

    // 仅含四肢轨道时调用回正返回原 clip 引用（无多余提交）
    const limbOnlyClip = makeClip([
      makeTrack('rightArm', 'rotation', [{ time: 0.25, vec: [-45, 0, 0] }])
    ])
    const noop = resetCentralPoseKeyframes({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      clip: limbOnlyClip,
      timeSec: 0.25
    })
    expect(noop.nextClip).toBe(limbOnlyClip)
    expect(noop.resetBones).toEqual([])
  })

  it('分部位回正（head / torso / pelvis）只影响对应部位，不误伤其他中轴骨骼', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const clip = makeClip([
      makeTrack('pelvis', 'position', [{ time: 0, vec: [0, -2, 0] }]),
      makeTrack('chest', 'rotation', [{ time: 0, vec: [15, 25, 0] }]),
      makeTrack('head', 'rotation', [{ time: 0, vec: [0, -35, 0] }])
    ])

    const headOnly = resetCentralPoseKeyframes({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      clip,
      timeSec: 0,
      scope: 'head'
    })
    expect(headOnly.resetBones).toEqual(['head'])
    expect(headOnly.nextClip.tracks.some((t) => t.boneName === 'head')).toBe(false)
    expect(headOnly.nextClip.tracks.some((t) => t.boneName === 'chest')).toBe(true)
    expect(headOnly.nextClip.tracks.some((t) => t.boneName === 'pelvis')).toBe(true)
  })
})

describe('Alt+R 快捷键与 createCentralPoseResetAction 集成', () => {
  it('Alt+R 仅在 animation 子模式且无输入框/弹窗隔离时触发 resetCentralPose', () => {
    const animH = makeShortcutHandlers()
    const evR = makeKeyEvent({ key: 'r', code: 'KeyR', altKey: true })
    expect(dispatchModelAnimShortcut(evR, animH)).toBe(true)
    expect(evR.preventDefault).toHaveBeenCalledTimes(1)
    expect(animH.resetCentralPose).toHaveBeenCalledTimes(1)
    expect(animH.setGizmoMode).not.toHaveBeenCalled()

    // 大写或不同键盘布局通过 code === 'KeyR' 识别
    const animUpper = makeShortcutHandlers()
    expect(
      dispatchModelAnimShortcut(makeKeyEvent({ key: '®', code: 'KeyR', altKey: true }), animUpper)
    ).toBe(true)
    expect(animUpper.resetCentralPose).toHaveBeenCalledTimes(1)

    // model 子模式不触发
    const modelH = makeShortcutHandlers({ submode: () => 'model' })
    expect(
      dispatchModelAnimShortcut(makeKeyEvent({ key: 'r', code: 'KeyR', altKey: true }), modelH)
    ).toBe(false)
    expect(modelH.resetCentralPose).not.toHaveBeenCalled()

    // Shift+Alt+R / Ctrl+Alt+R 或位于隔离浮层内不触发
    const shiftH = makeShortcutHandlers()
    expect(
      dispatchModelAnimShortcut(
        makeKeyEvent({ key: 'r', code: 'KeyR', altKey: true, shiftKey: true }),
        shiftH
      )
    ).toBe(false)
    expect(shiftH.resetCentralPose).not.toHaveBeenCalled()

    const modalH = makeShortcutHandlers()
    const modalTarget = { closest: (sel: string) => sel.includes('.n-modal') }
    expect(
      dispatchModelAnimShortcut(
        makeKeyEvent({ key: 'r', code: 'KeyR', altKey: true, target: modalTarget }),
        modalH
      )
    ).toBe(false)
    expect(modalH.resetCentralPose).not.toHaveBeenCalled()
  })

  it('createCentralPoseResetAction 先取消拖拽再单步提交回正结果', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    let clips: readonly AnimationClip[] = [
      makeClip([
        makeTrack('chest', 'rotation', [{ time: 0.5, vec: [10, 20, 0] }]),
        makeTrack('rightArm', 'rotation', [{ time: 0.5, vec: [-50, 0, 0] }])
      ])
    ]
    const cancelDrag = vi.fn(() => true)
    const commitClips = vi.fn((next: readonly AnimationClip[]) => {
      clips = next
    })
    let mode: 'model' | 'animation' = 'animation'
    const runReset = createCentralPoseResetAction({
      submode: () => mode,
      getDoc: () => expanded.doc,
      getRigMeta: () => expanded.rigMeta,
      getProfile: () => getFormatProfile('bedrock_entity'),
      getClips: () => clips,
      getClipId: () => clips[0]?.id ?? null,
      getCurrentTime: () => 0.5,
      getSelectedNodeIds: () => [],
      cancelDrag,
      commitClips
    })

    expect(runReset('auto')).toBe(true)
    expect(cancelDrag).toHaveBeenCalledTimes(1)
    expect(commitClips).toHaveBeenCalledTimes(1)
    expect(clips[0]?.tracks.some((t) => t.boneName === 'chest')).toBe(false)
    expect(clips[0]?.tracks.some((t) => t.boneName === 'rightArm')).toBe(true)

    // 再次回正无中轴可改时不重复提交
    expect(runReset('auto')).toBe(false)
    expect(commitClips).toHaveBeenCalledTimes(1)

    // 非 animation 子模式直接返回 false
    mode = 'model'
    expect(runReset('all_central')).toBe(false)
    expect(cancelDrag).toHaveBeenCalledTimes(2)
  })

  it('将 ±360° 等价角度视为中立态，并在重置 Bezier 关键帧时清除旧控制柄 (P1-12)', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const clip360: AnimationClip = {
      id: 'c360',
      name: 'c360',
      loop: 'hold_on_last_frame',
      override: false,
      length: 1,
      snapping: 24,
      effects: [],
      tracks: [
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [10, 0, 0] }]
            },
            {
              id: 'k1',
              time: 0.5,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [360, -360, 0] }]
            }
          ]
        }
      ]
    }
    const noopRes = resetCentralPoseKeyframes({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      clip: clip360,
      timeSec: 0.5,
      scope: 'all_central',
      eulerOrder: 'ZYX'
    })
    expect(noopRes.nextClip).toBe(clip360)
    expect(noopRes.resetBones).toEqual([])

    const bezierClip: AnimationClip = {
      ...clip360,
      tracks: [
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'b0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [15, 0, 0] }]
            },
            {
              id: 'b1',
              time: 0.5,
              interpolation: 'bezier',
              uniform: false,
              bezierLeftTime: [-0.1, -0.1, -0.1],
              bezierLeftValue: [5, 5, 5],
              bezierRightTime: [0.1, 0.1, 0.1],
              bezierRightValue: [5, 5, 5],
              dataPoints: [{ pre: [25, -10, 5] }]
            }
          ]
        }
      ]
    }
    const bezierRes = resetCentralPoseKeyframes({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      clip: bezierClip,
      timeSec: 0.5,
      scope: 'all_central',
      eulerOrder: 'ZYX'
    })
    expect(bezierRes.resetBones).toContain('chest')
    const resetKf = bezierRes.nextClip.tracks[0]?.keyframes.find(
      (k) => Math.abs(k.time - 0.5) < 1e-4
    )
    expect(resetKf?.interpolation).toBe('linear')
    expect(resetKf?.dataPoints[0]?.pre).toEqual([0, 0, 0])
    expect(resetKf?.bezierLeftValue).toBeUndefined()
    expect(resetKf?.bezierRightValue).toBeUndefined()
  })
})
