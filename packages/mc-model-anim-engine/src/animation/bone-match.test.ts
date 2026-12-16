import { describe, expect, it } from 'vitest'
import {
  autoMatchControllerShortNames,
  buildProceduralPlayerRigDocument,
  createEmptySceneDocument,
  diagnoseClipBoneMatch,
  diagnoseClipExportCompatibility,
  expandSingleSegmentBendRig,
  extractControllerAnimRefs,
  inferRigPhysicsMeta,
  type AnimationClip,
  type AnimationController,
  type SceneDocument
} from '../index'

function makeClip(name: string, boneNames: readonly string[]): AnimationClip {
  return {
    id: name,
    name,
    loop: 'once',
    override: false,
    length: 1,
    snapping: 20,
    tracks: boneNames.map((boneName) => ({
      boneName,
      channel: 'rotation',
      keyframes: []
    })),
    effects: []
  }
}

describe('bone-match & controller short-name matching', () => {
  it('diagnoses exact, case-mismatch, missing with suggestion, and unrelated tracks', () => {
    const rig = buildProceduralPlayerRigDocument('steve')
    const clip: AnimationClip = {
      id: 'slash',
      name: 'animation.player.slash',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 20,
      tracks: [
        { boneName: 'head', channel: 'rotation', keyframes: [] },
        { boneName: 'head', channel: 'position', keyframes: [] },
        { boneName: 'rightarm', channel: 'rotation', keyframes: [] },
        { boneName: 'left_arm', channel: 'rotation', keyframes: [] },
        { boneName: 'completely_unrelated_tail', channel: 'rotation', keyframes: [] }
      ],
      effects: []
    }

    const res = diagnoseClipBoneMatch(rig, clip)
    expect(res.rigBoneCount).toBe(8)
    expect(res.totalTrackBones).toBe(4)
    expect(res.exactCount).toBe(1)
    expect(res.caseMismatchCount).toBe(1)
    expect(res.matchedCount).toBe(2)
    expect(res.missingCount).toBe(2)
    expect(res.missedTracks).toEqual([
      {
        trackBone: 'rightarm',
        kind: 'case_mismatch',
        matchedRigBone: 'rightArm',
        suggestedRigBone: 'rightArm'
      },
      {
        trackBone: 'left_arm',
        kind: 'missing',
        matchedRigBone: null,
        suggestedRigBone: 'leftArm'
      },
      {
        trackBone: 'completely_unrelated_tail',
        kind: 'missing',
        matchedRigBone: null,
        suggestedRigBone: null
      }
    ])
  })

  it('handles null doc/clip and armature_bone nodes cleanly', () => {
    const emptyDoc = createEmptySceneDocument()
    const clip = makeClip('idle', ['spine'])
    expect(diagnoseClipBoneMatch(null, clip)).toEqual({
      totalTrackBones: 1,
      matchedCount: 0,
      exactCount: 0,
      caseMismatchCount: 0,
      missingCount: 1,
      rigBoneCount: 0,
      missedTracks: [
        {
          trackBone: 'spine',
          kind: 'missing',
          matchedRigBone: null,
          suggestedRigBone: null
        }
      ]
    })
    expect(diagnoseClipBoneMatch(emptyDoc, null)).toEqual({
      totalTrackBones: 0,
      matchedCount: 0,
      exactCount: 0,
      caseMismatchCount: 0,
      missingCount: 0,
      rigBoneCount: 0,
      missedTracks: []
    })

    const armatureDoc: SceneDocument = {
      ...emptyDoc,
      rootNodes: ['arm_bone_1'],
      nodes: {
        arm_bone_1: {
          kind: 'armature_bone',
          id: 'arm_bone_1',
          name: 'spine',
          parentId: null,
          origin: [0, 0, 0],
          rotation: [0, 0, 0],
          length: 8,
          width: 2,
          connected: false,
          children: [],
          visible: true,
          locked: false,
          export: true
        }
      }
    }
    const armRes = diagnoseClipBoneMatch(armatureDoc, clip)
    expect(armRes.exactCount).toBe(1)
    expect(armRes.matchedCount).toBe(1)
    expect(armRes.missedTracks).toEqual([])
  })

  it('extracts unique animation refs from controller states and auto-matches short names', () => {
    const controllers: readonly AnimationController[] = [
      {
        id: 'ctrl.hero',
        name: 'controller.animation.hero',
        initialState: 'idle',
        states: {
          idle: {
            animations: ['idle', { breathe: '1.0' }],
            transitions: [{ targetState: 'move', condition: 'q.ground_speed > 0' }]
          },
          move: {
            animations: [{ walk: 'q.ground_speed' }, 'idle', 'missing_ref'],
            transitions: []
          }
        }
      }
    ]
    const refs = extractControllerAnimRefs(controllers)
    expect(refs).toEqual(['idle', 'breathe', 'walk', 'missing_ref'])

    const clips: readonly AnimationClip[] = [
      makeClip('animation.hero.idle_alt', ['body']),
      makeClip('animation.hero.walk', ['rightLeg', 'leftLeg']),
      makeClip('breathe', ['body'])
    ]
    const matched = autoMatchControllerShortNames({
      shortNames: refs,
      clips,
      entityAnimMap: { idle: 'animation.hero.idle_alt' }
    })
    expect(matched).toEqual({
      idle: 'animation.hero.idle_alt',
      breathe: 'breathe',
      walk: 'animation.hero.walk'
    })
  })

  it('reports case-mismatch LeftArm vs leftArm and typo suggestion rghtArm -> rightArm', () => {
    const rig = buildProceduralPlayerRigDocument('steve')
    const clip = makeClip('probe_case_typo', ['LeftArm', 'rghtArm'])
    const res = diagnoseClipBoneMatch(rig, clip)
    expect(res.totalTrackBones).toBe(2)
    expect(res.matchedCount).toBe(1)
    expect(res.exactCount).toBe(0)
    expect(res.caseMismatchCount).toBe(1)
    expect(res.missingCount).toBe(1)
    expect(res.missedTracks).toEqual([
      {
        trackBone: 'LeftArm',
        kind: 'case_mismatch',
        matchedRigBone: 'leftArm',
        suggestedRigBone: 'leftArm'
      },
      {
        trackBone: 'rghtArm',
        kind: 'missing',
        matchedRigBone: null,
        suggestedRigBone: 'rightArm'
      }
    ])
  })

  it('diagnoseClipExportCompatibility 检测欧拉 >180° 跳变、6 骨 Bedrock、PAL 与 GeckoLib 4 兼容问题', () => {
    const mkKf = (id: string, time: number, pre: [number, number, number]) => ({
      id,
      time,
      interpolation: 'linear' as const,
      uniform: false,
      dataPoints: [{ pre }]
    })
    const clip: AnimationClip = {
      id: 'compat_probe',
      name: 'compat_probe',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 20,
      effects: [],
      tracks: [
        { boneName: 'waist', channel: 'rotation', keyframes: [mkKf('w0', 0, [10, 0, 0])] },
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [mkKf('ra0', 0, [175, 0, 0]), mkKf('ra1', 0.5, [-175, 0, 0])]
        },
        { boneName: 'rightArm', channel: 'position', keyframes: [mkKf('rap', 0, [0, 2, 0])] },
        { boneName: 'rightForearm', channel: 'rotation', keyframes: [mkKf('rf0', 0, [60, 20, 0])] }
      ]
    }

    const bedrockDiags = diagnoseClipExportCompatibility(clip, 'bedrock_6')
    expect(bedrockDiags.some((d) => d.code === 'anim_euler_jump_over_180')).toBe(true)
    expect(bedrockDiags.some((d) => d.code === 'bedrock_6_split_torso_unsupported')).toBe(true)
    expect(bedrockDiags.some((d) => d.code === 'bedrock_6_bend_flattened')).toBe(true)

    const palDiags = diagnoseClipExportCompatibility(clip, 'pal')
    expect(palDiags.some((d) => d.code === 'anim_euler_jump_over_180')).toBe(true)
    expect(palDiags.some((d) => d.code === 'pal_unbaked_split_torso')).toBe(true)
    expect(palDiags.some((d) => d.code === 'pal_bend_lossy_axes')).toBe(true)
    expect(palDiags.some((d) => d.code === 'pal_first_person_arm_offset_risk')).toBe(true)

    const rig = buildProceduralPlayerRigDocument('steve')
    const geckoDiags = diagnoseClipExportCompatibility(clip, 'geckolib4', rig)
    expect(
      geckoDiags.some((d) => d.code === 'geckolib4_missing_rig_bone' && d.path === 'waist')
    ).toBe(true)
  })

  it('分段躯干场景识别 virtualTorsoMeta.legacyBodyName 并去重 split_torso 导出诊断', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(steve)
    const expanded = expandSingleSegmentBendRig(steve, meta, { enabled: true, splitTorso: true })
    const legacyClip = makeClip('legacy_match', ['head', 'body', 'rightArm', 'leftArm'])
    const match = diagnoseClipBoneMatch(expanded.doc, legacyClip)
    expect(match.totalTrackBones).toBe(4)
    expect(match.matchedCount).toBe(4)
    expect(match.missingCount).toBe(0)

    const splitClip = makeClip('split_dup', ['waist', 'chest'])
    const bedrockDiags = diagnoseClipExportCompatibility(splitClip, 'bedrock_6')
    expect(bedrockDiags.filter((d) => d.code === 'bedrock_6_split_torso_unsupported')).toHaveLength(
      1
    )
    const palDiags = diagnoseClipExportCompatibility(splitClip, 'pal')
    expect(palDiags.filter((d) => d.code === 'pal_unbaked_split_torso')).toHaveLength(1)
  })
})
