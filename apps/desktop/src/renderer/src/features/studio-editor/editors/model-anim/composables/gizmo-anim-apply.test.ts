import { ok } from '@workbench/shared'
import { computed, effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({
  loadRigMeta: vi.fn(async () => ok({ found: false, sidecar: null })),
  saveRigMeta: vi.fn(async () =>
    ok({
      saved: true,
      storageMode: 'project_sidecar' as const,
      relativePath: '.mcwb/anim/h.rig.json'
    })
  ),
  exportBendGeo: vi.fn()
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (k: string) => k, te: () => true }) }))
vi.mock('naive-ui', () => ({
  useMessage: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() })
}))
vi.mock('../../../../../composables/use-confirm', () => ({
  useConfirm: () => vi.fn(async () => true)
}))
vi.mock('../../../../../composables/use-request', () => ({
  useRequest: () => ({ run: async <T>(c: () => Promise<T>) => c(), failureText: () => 'err' })
}))
vi.mock('../../../studio-editor-api', () => ({ studioEditorApi: apiMocks }))

import {
  buildProceduralPlayerRigDocument,
  createEmptySceneDocument,
  getFormatProfile,
  type AnimationBlendLayer,
  type AnimationClip,
  type BoneGroupNode,
  type SceneDocument,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import { buildSceneGraphController } from '../rendering'
import { evaluateComposedAnimPoses } from './viewport-eval/animation-pose-eval'
import {
  applyAnimationGizmoKeyframe,
  applyAnimationPreviewToGraph,
  computeAnimationBonePoseWithDrag
} from './viewport-eval/gizmo-anim-apply'
import { createRigStanceActions } from './rig/rig-stance-actions'
import { useRigPhysics } from './rig/use-rig-physics'

function makeRigWithArm(rotation: readonly [number, number, number] = [0, 0, 0]): {
  readonly doc: SceneDocument
  readonly bone: BoneGroupNode
} {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'gizmo_rig' })
  const bone: BoneGroupNode = {
    kind: 'group',
    id: 'bone_arm',
    name: 'arm',
    parentId: null,
    visible: true,
    locked: false,
    export: true,
    origin: [0, 12, 0],
    rotation,
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    children: []
  }
  return {
    doc: {
      ...base,
      rootNodes: [bone.id],
      nodes: { [bone.id]: bone }
    },
    bone
  }
}

describe('gizmo-anim-apply', () => {
  it('clears stale rotationQuat during live rotation drag preview on quaternion-interpolated tracks', () => {
    const profile = getFormatProfile('bedrock_entity')
    const { doc, bone } = makeRigWithArm([0, 0, 0])
    const graph = buildSceneGraphController(doc, { profile, viewportMode: 'solid' })

    const clip: AnimationClip = {
      id: 'quat_clip',
      name: 'quat_clip',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'arm',
          channel: 'rotation',
          quaternionInterpolation: true,
          keyframes: [
            {
              id: 'k0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 30, 0] }]
            }
          ]
        }
      ],
      effects: []
    }

    applyAnimationPreviewToGraph({
      graph,
      bone,
      clip,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      drag: {
        mode: 'rotate',
        axis: 'y',
        deltaVector: [0, 45, 0],
        deltaScalar: 45,
        handleSign: 1
      }
    })

    const grp = graph.nodeObjects.get(bone.id) as THREE.Group
    expect(grp.rotation.y).toBeCloseTo((75 * Math.PI) / 180, 4)
    graph.dispose()
  })

  it('composes stanceBasePose + animLayers during Gizmo preview and subtracts stanceBasePose on keyframe commit', () => {
    const profile = getFormatProfile('bedrock_entity')
    const { doc, bone } = makeRigWithArm([0, 0, 0])
    const baseClip: AnimationClip = {
      id: 'base_clip',
      name: 'base',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [],
      effects: []
    }
    const layerClip: AnimationClip = {
      id: 'layer_clip',
      name: 'layer',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'arm',
          channel: 'position',
          keyframes: [
            {
              id: 'lp0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [1, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const stance: StanceBasePoseConfig = {
      enabled: true,
      squatDepth: 0.5,
      armBend: 0,
      boneOffsets: {
        arm: {
          position: [0, -3, 0],
          rotation: [-20, 0, 0]
        }
      }
    }

    // 1. 预览时应同时叠加 stanceBasePose 与 weight=1 的 animLayers
    const previewMove = computeAnimationBonePoseWithDrag({
      clip: baseClip,
      boneName: 'arm',
      timeSec: 0,
      vars: {},
      doc,
      profile,
      layers: [{ clip: layerClip, timeSec: 0, weight: 1 }],
      stanceBasePose: stance,
      drag: { mode: 'move', axis: 'y', deltaVector: [0, -1, 0], deltaScalar: -1, handleSign: 1 }
    })
    expect(previewMove?.nextVec).toEqual([1, -4, 0])

    // 2. 提交位移关键帧时应扣除 stanceBasePose.position，再次求值不双重叠加
    const committedMoveClips = applyAnimationGizmoKeyframe({
      clips: [baseClip],
      clipId: baseClip.id,
      bone,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      stanceBasePose: stance,
      drag: { mode: 'move', axis: 'y', deltaVector: [0, -1, 0], deltaScalar: -1, handleSign: 1 }
    })!
    const posKf = committedMoveClips[0]!.tracks.find(
      (t) => t.boneName === 'arm' && t.channel === 'position'
    )!.keyframes[0]!.dataPoints[0]!.pre
    expect(posKf).toEqual([0, -1, 0])
    const reEvalPos = evaluateComposedAnimPoses({
      clip: committedMoveClips[0]!,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      stanceBasePose: stance
    })
    expect(reEvalPos.get('arm')?.position).toEqual([0, -4, 0])

    // 3. 提交旋转关键帧时应扣除 stanceBasePose.rotation，再次求值与预览旋转一致
    const committedRotClips = applyAnimationGizmoKeyframe({
      clips: [baseClip],
      clipId: baseClip.id,
      bone,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      stanceBasePose: stance,
      drag: { mode: 'rotate', axis: 'x', deltaVector: [-15, 0, 0], deltaScalar: -15, handleSign: 1 }
    })!
    const rotKf = committedRotClips[0]!.tracks.find(
      (t) => t.boneName === 'arm' && t.channel === 'rotation'
    )!.keyframes[0]!.dataPoints[0]!.pre as readonly [number, number, number]
    expect(rotKf[0]).toBeCloseTo(-15, 3)
    const reEvalRot = evaluateComposedAnimPoses({
      clip: committedRotClips[0]!,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      stanceBasePose: stance
    })
    expect(reEvalRot.get('arm')?.rotationDeg?.[0]).toBeCloseTo(-35, 3)
  })

  it('strips both stanceBasePose and additive animLayers on Gizmo commit with round-trip parity', () => {
    const profile = getFormatProfile('bedrock_entity')
    const { doc, bone } = makeRigWithArm([0, 0, 0])
    const baseClip: AnimationClip = {
      id: 'base_clip',
      name: 'base',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [],
      effects: []
    }
    const addClip: AnimationClip = {
      id: 'add_clip',
      name: 'add',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'arm',
          channel: 'position',
          keyframes: [
            {
              id: 'ap0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [1, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'arm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'ar0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 25, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const stance: StanceBasePoseConfig = {
      enabled: true,
      squatDepth: 0,
      armBend: 0,
      boneOffsets: {
        arm: {
          position: [0, -3, 0],
          rotation: [-20, 0, 0]
        }
      }
    }
    const layersFor = (clip: AnimationClip): readonly AnimationBlendLayer[] => [
      { clip, timeSec: 0, weight: 1 },
      { clip: addClip, timeSec: 0, weight: 1, additive: true }
    ]

    // 位移拖拽：stance([0,-3,0]) + addClip([1,0,0]) + drag([0,-2,0]) => 预览 [1,-5,0]，写入 baseClip [0,-2,0]
    const moveLayers = layersFor(baseClip)
    const previewMove = computeAnimationBonePoseWithDrag({
      clip: baseClip,
      boneName: 'arm',
      timeSec: 0,
      vars: {},
      doc,
      profile,
      layers: moveLayers,
      stanceBasePose: stance,
      drag: { mode: 'move', axis: 'y', deltaVector: [0, -2, 0], deltaScalar: -2, handleSign: 1 }
    })!
    expect(previewMove.nextVec).toEqual([1, -5, 0])

    const committedMove = applyAnimationGizmoKeyframe({
      clips: [baseClip, addClip],
      clipId: baseClip.id,
      bone,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      layers: moveLayers,
      stanceBasePose: stance,
      drag: { mode: 'move', axis: 'y', deltaVector: [0, -2, 0], deltaScalar: -2, handleSign: 1 }
    })!
    const updatedBaseMove = committedMove[0]!
    const moveKf = updatedBaseMove.tracks.find(
      (t) => t.boneName === 'arm' && t.channel === 'position'
    )!.keyframes[0]!.dataPoints[0]!.pre
    expect(moveKf).toEqual([0, -2, 0])
    const reEvalMove = evaluateComposedAnimPoses({
      clip: updatedBaseMove,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      layers: layersFor(updatedBaseMove),
      stanceBasePose: stance
    })
    expect(reEvalMove.get('arm')?.position).toEqual([1, -5, 0])

    // 旋转拖拽：扣除 stance 与 additive 旋转后，再次叠播求值应与预览旋转一致
    const previewRot = computeAnimationBonePoseWithDrag({
      clip: baseClip,
      boneName: 'arm',
      timeSec: 0,
      vars: {},
      doc,
      profile,
      layers: moveLayers,
      stanceBasePose: stance,
      drag: { mode: 'rotate', axis: 'z', deltaVector: [0, 0, 10], deltaScalar: 10, handleSign: 1 }
    })!
    const committedRot = applyAnimationGizmoKeyframe({
      clips: [baseClip, addClip],
      clipId: baseClip.id,
      bone,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      layers: moveLayers,
      stanceBasePose: stance,
      drag: { mode: 'rotate', axis: 'z', deltaVector: [0, 0, 10], deltaScalar: 10, handleSign: 1 }
    })!
    const updatedBaseRot = committedRot[0]!
    const reEvalRot = evaluateComposedAnimPoses({
      clip: updatedBaseRot,
      timeSec: 0,
      vars: {},
      doc,
      profile,
      layers: layersFor(updatedBaseRot),
      stanceBasePose: stance
    })
    const finalDeg = reEvalRot.get('arm')?.rotationDeg
    expect(finalDeg?.[0]).toBeCloseTo(previewRot.nextVec[0], 2)
    expect(finalDeg?.[1]).toBeCloseTo(previewRot.nextVec[1], 2)
    expect(finalDeg?.[2]).toBeCloseTo(previewRot.nextVec[2], 2)
  })

  it('preserves captured stance boneOffsets when previous squatDepth or armBend was non-zero', async () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const clip: AnimationClip = {
      id: 'clip_cap',
      name: 'animation.capture',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'ra0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [-45, 15, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const scope = effectScope()
    let rig!: ReturnType<typeof useRigPhysics>
    scope.run(() => {
      rig = useRigPhysics({
        projectId: ref('proj_cap'),
        submode: ref('animation'),
        sourceDoc: computed(() => steve),
        profile: computed(() => getFormatProfile('bedrock_entity')),
        clips: computed(() => [clip]),
        canEditModel: computed(() => true),
        activeRelativePath: computed(() => 'rp/models/entity/steve.geo.json'),
        resolvedModelRelativePath: computed(() => null),
        rigSource: computed(() => ({ kind: 'none' as const })),
        externalModelText: computed(() => null),
        getSelectedNodeIds: () => [],
        onSelectNodes: () => undefined,
        combatFramesByClip: computed(() => ({})),
        hydrateCombatFrames: () => undefined,
        exportCombatFramesMap: () => ({})
      })
    })
    await vi.waitFor(() => expect(rig.loadingSidecar.value).toBe(false))

    // 先通过滑块启用非零 squatDepth 与 armBend
    rig.setStanceBasePose({ enabled: true, squatDepth: 0.6, armBend: 0.5, boneOffsets: {} })
    expect(rig.stanceBasePose.value.squatDepth).toBe(0.6)
    expect(Object.keys(rig.stanceBasePose.value.boneOffsets).length).toBeGreaterThan(0)

    const actions = createRigStanceActions({
      getDoc: () => rig.effectiveRenderDoc.value,
      getProfile: () => getFormatProfile('bedrock_entity'),
      getClips: () => [clip],
      getClipId: () => clip.id,
      getCurrentTime: () => 0,
      getVars: () => ({}),
      rigPhysics: rig,
      commitClips: async () => undefined
    })
    actions.captureStancePose()

    expect(rig.stanceBasePose.value.enabled).toBe(true)
    expect(rig.stanceBasePose.value.squatDepth).toBe(0)
    expect(rig.stanceBasePose.value.armBend).toBe(0)
    expect(Object.keys(rig.stanceBasePose.value.boneOffsets).length).toBeGreaterThan(0)
    expect(rig.stanceBasePose.value.boneOffsets['rightArm']?.rotation).toBeDefined()
    scope.stop()
  })
})
