/** 3D 运动轨迹、洋葱皮、指针叠加层钩子与动作效率工具单元测试。 */
import {
  buildProceduralPlayerRigDocument,
  createEmptyCubeFaces,
  createEmptySceneDocument,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta,
  type AnimationClip,
  type BoneGroupNode,
  type CubeNode,
  type LocatorNode,
  type SceneDocument,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import toolsEnUS from '../../../../../i18n/locales/studio-editor-model-anim-tools.en-US'
import toolsZhCN from '../../../../../i18n/locales/studio-editor-model-anim-tools.zh-CN'
import { DEFAULT_BEND_CONFIG } from '../composables/rig/rig-sidecar-codec'
import { createMotionTrailOverlayHook } from '../composables/pointer/pointer-overlay-hook'
import { buildLimitConeObject, isBoneNearLimit } from './ik/ik-rig-builders'
import { createDraftGhostOverlay } from './draft-ghost-overlay'
import {
  finishPointerSession,
  resolvePointerDragMode,
  type DragSessionState,
  type PointerSessionHost
} from '../composables/pointer/pointer-session-ops'
import { useAnimLayers } from '../composables/timeline/use-anim-layers'
import { createViewportOverlayRuntime } from '../composables/viewport-eval/viewport-overlay-runtime'
import { tryIncrementalScenePatch } from '../composables/viewport-eval/scene-diff-apply'
import { CustomTransformGizmo } from '../gizmo'
import { buildSceneGraphController } from '../rendering'
import { createViewportMaterialFactory } from '../rendering/shaders'
import type { PerTab3DState } from '../rendering/types'
import {
  createIkRigOverlay,
  createMotionTrailOverlay,
  createOnionSkinOverlay,
  MAX_ONION_GHOSTS,
  MAX_TRAIL_BONES,
  sampleBoneTrailPoints,
  solveTrailKeyframeDrag,
  solveTrailTangentDrag,
  StudioOrbitControls,
  type IkRigHandleHit
} from './index'

function makeRigDoc(): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'trail_rig' })
  const rootBone: BoneGroupNode = {
    id: 'bone_arm_l',
    kind: 'group',
    name: 'arm_l',
    parentId: null,
    origin: [4, 12, 0],
    rotation: [0, 30, 0],
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true,
    children: ['bone_forearm_l', 'cube_arm']
  }
  const childBone: BoneGroupNode = {
    id: 'bone_forearm_l',
    kind: 'group',
    name: 'forearm_l',
    parentId: 'bone_arm_l',
    origin: [4, 6, 0],
    rotation: [15, 0, 0],
    mirrorUv: false,
    reset: false,
    colorIndex: 1,
    visible: true,
    locked: false,
    export: true,
    children: ['loc_tip', 'cube_forearm']
  }
  const locator: LocatorNode = {
    id: 'loc_tip',
    kind: 'locator',
    name: 'tip',
    parentId: 'bone_forearm_l',
    position: [4, 2, 0],
    rotation: [0, 0, 0],
    ignoreInheritedScale: false,
    visible: true,
    locked: false,
    export: true
  }
  const cubeArm: CubeNode = {
    id: 'cube_arm',
    kind: 'cube',
    name: 'cube_arm',
    parentId: 'bone_arm_l',
    from: [2, 6, -2],
    to: [6, 12, 2],
    origin: [4, 9, 0],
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
  const cubeForearm: CubeNode = {
    id: 'cube_forearm',
    kind: 'cube',
    name: 'cube_forearm',
    parentId: 'bone_forearm_l',
    from: [2, 0, -2],
    to: [6, 6, 2],
    origin: [4, 3, 0],
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: false,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces(null),
    colorIndex: 1,
    visible: true,
    locked: false,
    export: true
  }
  return {
    ...base,
    rootNodes: ['bone_arm_l'],
    nodes: {
      bone_arm_l: rootBone,
      bone_forearm_l: childBone,
      loc_tip: locator,
      cube_arm: cubeArm,
      cube_forearm: cubeForearm
    }
  }
}

function makeTrailClip(withPosition: boolean): AnimationClip {
  return {
    id: 'clip_swing',
    name: 'swing',
    loop: 'loop',
    override: false,
    length: 1.0,
    snapping: 24,
    tracks: [
      {
        boneName: 'arm_l',
        channel: 'rotation',
        keyframes: [
          {
            id: 'kf_arm_0',
            time: 0,
            interpolation: 'linear',
            uniform: true,
            dataPoints: [{ pre: [0, 20, 0] }]
          },
          {
            id: 'kf_arm_1',
            time: 1.0,
            interpolation: 'linear',
            uniform: true,
            dataPoints: [{ pre: [0, -20, 0] }]
          }
        ]
      },
      ...(withPosition
        ? [
            {
              boneName: 'forearm_l',
              channel: 'position' as const,
              keyframes: [
                {
                  id: 'kf_pos_0',
                  time: 0,
                  interpolation: 'bezier' as const,
                  uniform: false,
                  dataPoints: [{ pre: [0, 0, 0] as Vec3 }],
                  bezierRightTime: [0.3, 0.3, 0.3] as Vec3,
                  bezierRightValue: [0, 2, 0] as Vec3,
                  bezierLeftTime: [-0.3, -0.3, -0.3] as Vec3,
                  bezierLeftValue: [0, -2, 0] as Vec3
                },
                {
                  id: 'kf_pos_1',
                  time: 1.0,
                  interpolation: 'bezier' as const,
                  uniform: false,
                  dataPoints: [{ pre: [4, 2, -2] as Vec3 }],
                  bezierRightTime: [0.3, 0.3, 0.3] as Vec3,
                  bezierRightValue: [0, 0, 0] as Vec3,
                  bezierLeftTime: [-0.3, -0.3, -0.3] as Vec3,
                  bezierLeftValue: [-1, 1, 0] as Vec3
                }
              ]
            }
          ]
        : [
            {
              boneName: 'forearm_l',
              channel: 'rotation' as const,
              keyframes: [
                {
                  id: 'kf_rot_0',
                  time: 0,
                  interpolation: 'linear' as const,
                  uniform: true,
                  dataPoints: [{ pre: [0, 0, 0] as Vec3 }]
                }
              ]
            }
          ])
    ],
    effects: [
      {
        channel: 'particle',
        keyframes: [{ id: 'fx_1', time: 0.5, effect: 'spark', locator: 'tip' }]
      }
    ]
  }
}

describe('motion-trail-solve', () => {
  it('solves exact local position keyframe from world delta with < 1e-3 px world error', () => {
    const doc = makeRigDoc()
    const clip = makeTrailClip(true)
    const beforeTrails = sampleBoneTrailPoints({
      doc,
      clip,
      selectedNodeIds: ['bone_forearm_l'],
      sampleSteps: 8
    })
    const kfBefore = beforeTrails[0]!.keyframes[0]!
    const targetWorldPos: Vec3 = [
      kfBefore.worldPos[0] + 3.25,
      kfBefore.worldPos[1] - 1.5,
      kfBefore.worldPos[2] + 2.75
    ]

    const solved = solveTrailKeyframeDrag({
      doc,
      clip,
      nodeId: 'bone_forearm_l',
      timeSec: 0,
      targetWorldPos
    })
    expect(solved.applied).toBe(true)
    expect(solved.mode).toBe('position')
    expect(solved.suggestUnlockPosition).toBe(false)

    const afterTrails = sampleBoneTrailPoints({
      doc,
      clip: solved.clip,
      selectedNodeIds: ['bone_forearm_l'],
      sampleSteps: 8
    })
    const kfAfter = afterTrails[0]!.keyframes[0]!
    const err = Math.hypot(
      kfAfter.worldPos[0] - targetWorldPos[0],
      kfAfter.worldPos[1] - targetWorldPos[1],
      kfAfter.worldPos[2] - targetWorldPos[2]
    )
    expect(err).toBeLessThan(1e-3)
  })

  it('uses single-bone rotation delta on rotation-only bone and emits unlock hint when out of reach', () => {
    const doc = makeRigDoc()
    const clip = makeTrailClip(false)
    const beforeTrails = sampleBoneTrailPoints({
      doc,
      clip,
      selectedNodeIds: ['loc_tip'],
      sampleSteps: 4
    })
    const tipBefore = beforeTrails[0]!.samples[0]!.worldPos
    const parentTrails = sampleBoneTrailPoints({
      doc,
      clip,
      selectedNodeIds: ['bone_forearm_l'],
      sampleSteps: 4
    })
    const pivot = parentTrails[0]!.samples[0]!.worldPos
    const dx = tipBefore[0] - pivot[0]
    const dy = tipBefore[1] - pivot[1]
    const dz = tipBefore[2] - pivot[2]
    const len = Math.hypot(dx, dy, dz)

    // 1) Pure direction change at same radius -> no unlock hint needed
    const swungTarget: Vec3 = [pivot[0] + len, pivot[1], pivot[2]]
    const rotRes = solveTrailKeyframeDrag({
      doc,
      clip,
      nodeId: 'loc_tip',
      timeSec: 0,
      targetWorldPos: swungTarget
    })
    expect(rotRes.applied).toBe(true)
    expect(rotRes.mode).toBe('rotation')
    expect(rotRes.targetBoneName).toBe('forearm_l')
    expect(rotRes.suggestUnlockPosition).toBe(false)
    expect(rotRes.clip.tracks.some((t) => t.channel === 'position')).toBe(false)

    // Verify child locator swung onto target direction
    const afterTrails = sampleBoneTrailPoints({
      doc,
      clip: rotRes.clip,
      selectedNodeIds: ['loc_tip'],
      sampleSteps: 4
    })
    const tipAfter = afterTrails[0]!.samples[0]!.worldPos
    const dirAfter = new THREE.Vector3(
      tipAfter[0] - pivot[0],
      tipAfter[1] - pivot[1],
      tipAfter[2] - pivot[2]
    ).normalize()
    const dirExpected = new THREE.Vector3(1, 0, 0)
    expect(dirAfter.distanceTo(dirExpected)).toBeLessThan(1e-3)

    // 2) Radial stretch target on rotation-only bone -> suggests unlocking position track
    const stretchedTarget: Vec3 = [pivot[0] + len + 5, pivot[1], pivot[2]]
    const stretchRes = solveTrailKeyframeDrag({
      doc,
      clip,
      nodeId: 'loc_tip',
      timeSec: 0,
      targetWorldPos: stretchedTarget
    })
    expect(stretchRes.applied).toBe(true)
    expect(stretchRes.suggestUnlockPosition).toBe(true)

    // 3) Root rotation-only bone cannot move its own pivot -> suggests unlocking
    const rootRes = solveTrailKeyframeDrag({
      doc,
      clip,
      nodeId: 'bone_arm_l',
      timeSec: 0,
      targetWorldPos: [10, 12, 0]
    })
    expect(rootRes.applied).toBe(false)
    expect(rootRes.suggestUnlockPosition).toBe(true)
  })

  it('solves bezier tangent handles from world drag and caps tracked bones at MAX_TRAIL_BONES = 8', () => {
    const doc = makeRigDoc()
    const clip = makeTrailClip(true)
    const updated = solveTrailTangentDrag({
      doc,
      clip,
      nodeId: 'bone_forearm_l',
      keyframeId: 'kf_pos_0',
      side: 'right',
      targetWorldPos: [8, 12, 4],
      locked: true
    })
    const posTrack = updated.tracks.find((t) => t.channel === 'position')!
    const kf0 = posTrack.keyframes[0]!
    expect(kf0.bezierRightValue).not.toEqual([0, 2, 0])
    expect(kf0.bezierLeftValue?.[1]).toBeCloseTo(-(kf0.bezierRightValue?.[1] ?? 0), 4)

    // Cap at 8 bones
    const manyIds: string[] = []
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'many' })
    const nodes: Record<string, BoneGroupNode> = {}
    for (let i = 0; i < 12; i++) {
      const id = `b_${i}`
      manyIds.push(id)
      nodes[id] = {
        id,
        kind: 'group',
        name: id,
        parentId: null,
        origin: [i, 0, 0],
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
    const bigTrails = sampleBoneTrailPoints({
      doc: { ...base, rootNodes: manyIds, nodes },
      clip,
      selectedNodeIds: manyIds,
      sampleSteps: 4
    })
    expect(bigTrails).toHaveLength(MAX_TRAIL_BONES)
  })

  it('clears stale post discontinuity on keyframe drag and samples blended layers at each trail timestamp', () => {
    const doc = makeRigDoc()
    const discClip: AnimationClip = {
      id: 'clip_disc',
      name: 'disc',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'forearm_l',
          channel: 'position',
          keyframes: [
            {
              id: 'kd0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0], post: [12, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const targetWorldPos: Vec3 = [10, 14, 4]
    const solved = solveTrailKeyframeDrag({
      doc,
      clip: discClip,
      nodeId: 'bone_forearm_l',
      timeSec: 0,
      targetWorldPos
    })
    const afterDrag = sampleBoneTrailPoints({
      doc,
      clip: solved.clip,
      selectedNodeIds: ['bone_forearm_l'],
      sampleSteps: 4
    })
    const kfAfter = afterDrag[0]!.keyframes[0]!
    const err = Math.hypot(
      kfAfter.worldPos[0] - targetWorldPos[0],
      kfAfter.worldPos[1] - targetWorldPos[1],
      kfAfter.worldPos[2] - targetWorldPos[2]
    )
    expect(err).toBeLessThan(1e-3)

    const movingClip = makeTrailClip(true)
    const layeredTrails = sampleBoneTrailPoints({
      doc,
      clip: movingClip,
      selectedNodeIds: ['bone_forearm_l'],
      sampleSteps: 4,
      layers: [{ clip: movingClip, timeSec: 0, weight: 1 }]
    })
    const firstPt = layeredTrails[0]!.samples[0]!.worldPos
    const lastPt = layeredTrails[0]!.samples[4]!.worldPos
    const travel = Math.hypot(
      lastPt[0] - firstPt[0],
      lastPt[1] - firstPt[1],
      lastPt[2] - firstPt[2]
    )
    expect(travel).toBeGreaterThan(1)
  })
})

describe('motion-trail-overlay & onion-skin-overlay', () => {
  it('renders non-occluding trail handles and skips recompute during camera orbit', () => {
    const doc = makeRigDoc()
    const clip = makeTrailClip(true)
    const overlay = createMotionTrailOverlay()

    overlay.sync({
      doc,
      clip,
      selectedNodeIds: ['bone_forearm_l'],
      poseEpoch: 1,
      config: { enabled: true, showDots: true, showTangents: true }
    })
    expect(overlay.root.visible).toBe(true)
    expect(overlay.getStats().trailCount).toBe(1)
    expect(overlay.getStats().rebuildCount).toBe(1)

    // Ensure renderOrder is 10..12 and depthTest is true (never 999)
    overlay.root.traverse((obj) => {
      if (obj instanceof THREE.Line || obj instanceof THREE.Points || obj instanceof THREE.Mesh) {
        expect(obj.renderOrder).toBeGreaterThanOrEqual(10)
        expect(obj.renderOrder).toBeLessThanOrEqual(12)
        const mat = obj.material as THREE.Material
        expect(mat.depthTest).toBe(true)
      }
    })

    // 60 orbit ticks with unchanged poseEpoch -> zero rebuilds
    for (let i = 0; i < 60; i++) {
      overlay.sync({
        doc,
        clip,
        selectedNodeIds: ['bone_forearm_l'],
        poseEpoch: 1,
        config: { enabled: true, showDots: true, showTangents: true }
      })
    }
    expect(overlay.getStats().rebuildCount).toBe(1)

    // Pick a keyframe control sphere via raycast
    const kfPos = overlay.getTrails()[0]!.keyframes[0]!.worldPos
    const ray = new THREE.Ray(
      new THREE.Vector3(kfPos[0], kfPos[1], kfPos[2] + 5),
      new THREE.Vector3(0, 0, -1)
    )
    const hit = overlay.pickHandle(ray)
    expect(hit?.kind).toBe('keyframe')
    expect(hit?.keyframeId).toBe('kf_pos_0')

    overlay.dispose()
  })

  it('renders red/blue onion skins pooling materials & sharing cube BufferGeometries with zero orbit eval', () => {
    const doc = makeRigDoc()
    const profile = getFormatProfile('bedrock_entity')
    const graph = buildSceneGraphController(doc, { profile, viewportMode: 'solid' })
    const clip = makeTrailClip(true)
    const onion = createOnionSkinOverlay()
    const createMatSpy = vi.spyOn(graph.materialFactory, 'createMaterial')

    onion.sync({
      graph,
      doc,
      clip,
      currentTime: 0.5,
      poseEpoch: 1,
      config: { enabled: true, preCount: 2, postCount: 2, frameStep: 1, wireframe: false, fps: 30 }
    })
    expect(onion.root.visible).toBe(true)
    expect(onion.getStats().activeGhostCount).toBe(4)
    expect(onion.getStats().evalCount).toBe(4)
    expect(onion.getStats().rebuildCount).toBe(4)
    expect(createMatSpy).toHaveBeenCalledTimes(4)

    // Verify shared BufferGeometries, renderOrder: -1, depthWrite: false, pooled red/blue materials
    let meshCount = 0
    onion.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.visible) {
        meshCount += 1
        expect(obj.renderOrder).toBe(-1)
        const mat = obj.material as THREE.ShaderMaterial
        expect(mat.depthWrite).toBe(false)
        expect(mat.transparent).toBe(true)
        expect(graph.materialFactory.ownsMaterial(mat)).toBe(true)
        const sharedGeo = graph.cubeGeometries.get(obj.name)
        if (sharedGeo) expect(obj.geometry).toBe(sharedGeo)
      }
    })
    expect(meshCount).toBeGreaterThanOrEqual(8)

    // 60 orbit syncs at same frame -> 0 extra evals, 0 material creations
    for (let i = 0; i < 60; i++) {
      onion.sync({
        graph,
        doc,
        clip,
        currentTime: 0.5,
        poseEpoch: 1,
        config: {
          enabled: true,
          preCount: 2,
          postCount: 2,
          frameStep: 1,
          wireframe: false,
          fps: 30
        }
      })
    }
    expect(onion.getStats().evalCount).toBe(4)
    expect(createMatSpy).toHaveBeenCalledTimes(4)

    // Cap total ghosts at <= 6 even if caller passes larger counts
    onion.sync({
      graph,
      doc,
      clip,
      currentTime: 0.5,
      poseEpoch: 1,
      config: { enabled: true, preCount: 5, postCount: 5, frameStep: 2, wireframe: true, fps: 30 }
    })
    expect(onion.getStats().activeGhostCount).toBeLessThanOrEqual(MAX_ONION_GHOSTS)

    onion.dispose()
    graph.dispose()
  })

  it('pools ghostOpacity and depthWrite in ViewportMaterialFactory without duplicate shaders', () => {
    const factory = createViewportMaterialFactory()
    const r1 = factory.createMaterial({
      mode: 'solid',
      ghostTint: [1, 0, 0],
      ghostOpacity: 0.28,
      depthWrite: false
    })
    const r2 = factory.createMaterial({
      mode: 'solid',
      ghostTint: [1, 0, 0],
      ghostOpacity: 0.28,
      depthWrite: false
    })
    const b1 = factory.createMaterial({
      mode: 'solid',
      ghostTint: [0, 0, 1],
      ghostOpacity: 0.28,
      depthWrite: false
    })
    expect(r1).toBe(r2)
    expect(r1).not.toBe(b1)
    expect(r1.depthWrite).toBe(false)
    expect(r1.transparent).toBe(true)
    expect(r1.uniforms.GHOST_OPACITY?.value).toBeCloseTo(0.28, 4)
    factory.dispose()
  })
})

describe('use-anim-layers, pointer-overlay-hook, pointer-session-ops & viewport-overlay-runtime', () => {
  it('isolates tab state and executes interval, tween, additive bake & pose mirror ops', () => {
    const tabId = ref('tab_1')
    const clipA = makeTrailClip(true)
    const clipB: AnimationClip = {
      ...makeTrailClip(true),
      id: 'clip_add',
      name: 'add_bob'
    }
    const scope = effectScope()
    let api!: ReturnType<typeof useAnimLayers>
    scope.run(() => {
      api = useAnimLayers(tabId)
    })

    api.setIntervalEdit({
      enabled: true,
      decayMode: 'cosine',
      startTime: 0,
      endTime: 1,
      delta: [0, 4, 0]
    })
    const intervalRes = api.runIntervalEdit(clipA, {
      boneNames: ['forearm_l'],
      channel: 'position',
      centerTime: 0
    })
    const posAfter = intervalRes.tracks.find((t) => t.channel === 'position')!.keyframes[0]!
      .dataPoints[0]!.pre
    expect(posAfter[1]).toBeCloseTo(4, 4)

    api.setTweenBias(0.5)
    const tweened = api.commitTween(clipA, {
      boneName: 'forearm_l',
      channel: 'position',
      time: 0.5
    })
    expect(api.tweenBias.value).toBe(0)
    expect(tweened.tracks.find((t) => t.channel === 'position')!.keyframes.length).toBe(3)

    const layer = api.addAdditiveLayer(clipB.id)
    expect(api.resolveBlendLayers(clipA, [clipA, clipB], 0.25)).toHaveLength(2)
    const baked = api.bakeLayer(clipA, { layerId: layer.id, allClips: [clipA, clipB] })
    expect(baked).not.toBeNull()
    expect(api.additiveLayers.value).toHaveLength(0)

    const pose = api.capturePose(clipA, 0, { name: 'guard' })
    expect(api.poseLibrary.value).toHaveLength(1)
    const mirrored = api.applyPose(clipA, pose.id, { timeSec: 0.5, mirror: true })
    expect(mirrored.tracks.some((t) => t.boneName === 'arm_r')).toBe(true)

    // Switch tab -> isolated state
    tabId.value = 'tab_2'
    expect(api.additiveLayers.value).toHaveLength(0)
    expect(api.intervalEdit.value.enabled).toBe(false)

    scope.stop()
  })

  it('routes overlay drag between gizmo and orbit, and coordinates ViewportOverlayRuntime hooks', () => {
    const doc = makeRigDoc()
    let curClips: readonly AnimationClip[] = [makeTrailClip(false)]
    const committed: (readonly AnimationClip[])[] = []
    const unlockHints: string[] = []
    const overlay = createMotionTrailOverlay()
    overlay.sync({
      doc,
      clip: curClips[0]!,
      selectedNodeIds: ['loc_tip'],
      poseEpoch: 1,
      config: { enabled: true }
    })

    const hook = createMotionTrailOverlayHook({
      getOverlay: () => overlay,
      getDoc: () => doc,
      getClips: () => curClips,
      getClipId: () => 'clip_swing',
      getVars: () => ({}),
      onPreviewClips: (next) => {
        if (next) curClips = next
      },
      onCommitClips: (next) => {
        committed.push(next)
      },
      onSuggestUnlockPosition: (bone) => unlockHints.push(bone)
    })

    const ctrl = new StudioOrbitControls()
    const gizmo = new CustomTransformGizmo()
    const tabState = {
      tabId: 't_ov',
      camera: {
        projection: 'perspective',
        preset: 'free',
        position: [28, 24, 28],
        target: [0, 8, 0],
        fov: 45,
        orthoZoom: 1
      },
      layoutMode: 'single',
      viewportMode: 'solid',
      gizmoMode: 'move',
      gizmoSpace: 'global',
      gizmoSnap: 1,
      displayModeActive: false,
      activeDisplaySlot: 'thirdperson_righthand',
      showGrid: false,
      showSubGrid: false,
      showBoundsWarning: false,
      timeline: {
        clipId: 'clip_swing',
        playing: false,
        currentTime: 0,
        duration: 1,
        fps: 30,
        playbackRate: 1,
        loopMode: 'loop'
      },
      selectedNodeIds: [] as string[],
      selectedFaceDir: null,
      referenceImages: [],
      referenceVideo: null
    } as PerTab3DState
    const slot = {
      index: 0,
      id: 'main',
      x: 0,
      y: 0,
      cssLeft: 0,
      cssTop: 0,
      width: 800,
      height: 600,
      aspect: 800 / 600,
      defaultPreset: 'free' as const
    }
    const host: PointerSessionHost = {
      getContainer: () => null,
      getSlots: () => [slot],
      getControls: () => ctrl,
      getSceneRoot: () => null,
      getNodeObjects: () => new Map(),
      getGizmo: () => gizmo,
      getOverlayHook: () => hook,
      getTabState: () => tabState,
      getDoc: () => doc,
      onSelectNodes: () => undefined,
      onPreviewDrag: () => undefined,
      onCommitDrag: () => undefined
    }

    // Without hitting handle -> resolves to orbit
    const orbitMode = resolvePointerDragMode(host, {
      slot,
      coords: { x: 10, y: 10 },
      e: { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }
    })
    expect(orbitMode).toBe('orbit')

    // Direct hook drag commit
    const kfWorld = overlay.getTrails()[0]!.keyframes[0]!.worldPos
    const hitRay = new THREE.Ray(
      new THREE.Vector3(kfWorld[0], kfWorld[1], kfWorld[2] + 5),
      new THREE.Vector3(0, 0, -1)
    )
    expect(
      hook.beginDrag({ ray: hitRay, slotIndex: 0, shiftKey: false, ctrlKey: false, altKey: false })
    ).toBe(true)
    const movedRay = new THREE.Ray(
      new THREE.Vector3(kfWorld[0] + 6, kfWorld[1] + 3, kfWorld[2] + 5),
      new THREE.Vector3(0, 0, -1)
    )
    hook.updateDrag({ ray: movedRay, slotIndex: 0, shiftKey: false, ctrlKey: false, altKey: false })
    expect(unlockHints).toEqual(['forearm_l'])
    const session: DragSessionState = {
      mode: 'overlay',
      activeSlot: slot,
      containerRect: null,
      capturedEl: null,
      pointerId: null,
      start: { x: 100, y: 100 },
      last: { x: 120, y: 120 },
      lastClick: { x: 0, y: 0 },
      pendingDrag: null,
      pendingMove: null,
      wheelTimer: null,
      controlsActive: false,
      onMarqueeCb: null
    }
    finishPointerSession(host, session, {
      clientX: 120,
      clientY: 120,
      button: 0,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false
    })
    expect(committed).toHaveLength(1)

    // ViewportOverlayRuntime + optional hooks
    const scene = new THREE.Scene()
    const groundSync = vi.fn()
    const groundDispose = vi.fn()
    const particleBurst = vi.fn()
    const particleStep = vi.fn()
    const particleDispose = vi.fn()
    const rt = createViewportOverlayRuntime(scene, {
      movingGround: { root: new THREE.Group(), sync: groundSync, dispose: groundDispose },
      particlePreview: { triggerBurst: particleBurst, step: particleStep, dispose: particleDispose }
    })
    rt.sync({
      active: true,
      doc,
      profile: getFormatProfile('bedrock_entity'),
      graph: null,
      clips: [makeTrailClip(true)],
      clipId: 'clip_swing',
      currentTime: 0.6,
      prevTime: 0.4,
      poseEpoch: 1,
      vars: {},
      selectedNodeIds: ['bone_forearm_l'],
      playing: true,
      dt: 0.016,
      trailConfig: { enabled: true },
      onionConfig: { enabled: false, preCount: 2, postCount: 2, frameStep: 1, wireframe: false },
      movingGround: { enabled: true, speed: 4, angleDeg: 0 }
    })
    expect(groundSync).toHaveBeenCalledTimes(1)
    expect(particleBurst).toHaveBeenCalledWith(expect.objectContaining({ effectName: 'spark' }))
    expect(particleStep).toHaveBeenCalledWith(0.016)
    rt.dispose()
    expect(groundDispose).toHaveBeenCalledTimes(1)
    expect(particleDispose).toHaveBeenCalledTimes(1)

    overlay.dispose()
    gizmo.dispose()
    ctrl.dispose()
  })

  it('emits crossed particle burst at locator world position rather than local offset', () => {
    const doc = makeRigDoc()
    const profile = getFormatProfile('bedrock_entity')
    const graph = buildSceneGraphController(doc, { profile, viewportMode: 'solid' })
    const clip = makeTrailClip(true)
    const locObj = graph.root.getObjectByName('tip')
    expect(locObj).toBeTruthy()
    const scene = new THREE.Scene()
    const particleBurst = vi.fn()
    const rt = createViewportOverlayRuntime(scene, {
      particlePreview: { triggerBurst: particleBurst, step: vi.fn(), dispose: vi.fn() }
    })
    rt.sync({
      active: true,
      doc,
      profile,
      graph,
      clips: [clip],
      clipId: clip.id,
      currentTime: 0.6,
      prevTime: 0.4,
      poseEpoch: 1,
      vars: {},
      selectedNodeIds: ['loc_tip'],
      playing: true,
      dt: 0.016,
      trailConfig: { enabled: false },
      onionConfig: { enabled: false, preCount: 2, postCount: 2, frameStep: 1, wireframe: false }
    })
    const expectedWorld = new THREE.Vector3()
    locObj?.updateWorldMatrix(true, false)
    locObj?.getWorldPosition(expectedWorld)
    expect(particleBurst).toHaveBeenCalledTimes(1)
    const burstCall = particleBurst.mock.calls[0]?.[0] as {
      effectName: string
      position?: readonly [number, number, number]
    }
    expect(burstCall.effectName).toBe('spark')
    expect(burstCall.position).toBeDefined()
    const [wx, wy, wz] = burstCall.position ?? [0, 0, 0]
    expect(wx).toBeCloseTo(expectedWorld.x, 4)
    expect(wy).toBeCloseTo(expectedWorld.y, 4)
    expect(wz).toBeCloseTo(expectedWorld.z, 4)
    // Verify it is not the local offset inside bone_forearm_l
    const localPos = locObj?.position
    const distToLocal = Math.hypot(
      wx - (localPos?.x ?? 0),
      wy - (localPos?.y ?? 0),
      wz - (localPos?.z ?? 0)
    )
    expect(distToLocal).toBeGreaterThan(1)
    rt.dispose()
    graph.dispose()
  })

  it('keeps zh-CN and en-US tools locale fragments aligned without @ or |', () => {
    const zhKeys = Object.keys(toolsZhCN.tools).sort()
    const enKeys = Object.keys(toolsEnUS.tools).sort()
    expect(enKeys).toEqual(zhKeys)
    for (const val of [...Object.values(toolsZhCN.tools), ...Object.values(toolsEnUS.tools)]) {
      expect(val).not.toContain('@')
      expect(val).not.toContain('|')
    }
  })
})

function findPelvisOverlayState(root: THREE.Group): {
  readonly hit: IkRigHandleHit | null
  readonly torusMesh: THREE.Mesh | null
} {
  let hit: IkRigHandleHit | null = null
  let torusMesh: THREE.Mesh | null = null
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const h = obj.userData?.ikHit as IkRigHandleHit | undefined
    if (h?.kind === 'pelvis') {
      hit = h
      if (obj.geometry instanceof THREE.TorusGeometry) torusMesh = obj
    }
  })
  return { hit, torusMesh }
}

describe('ik-rig-overlay pelvis handle', () => {
  it('generates pelvis hip-ring handle, picks via raycast, invalidates sync sig on role change, and disposes assets', () => {
    const profile = getFormatProfile('bedrock_entity')
    const baseDoc = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(baseDoc, profile)
    const split = expandSingleSegmentBendRig(baseDoc, baseMeta, {
      enabled: true,
      splitTorso: true
    })
    expect(split.applied).toBe(true)

    const splitGraph = buildSceneGraphController(split.doc, { profile, viewportMode: 'solid' })
    const overlay = createIkRigOverlay()
    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: split.doc,
      rigMeta: split.rigMeta,
      graph: splitGraph,
      poseEpoch: 1,
      config: { ikEnabled: true, showPoleVectors: true, showJointLimits: true }
    })

    const { hit: pelvisHit, torusMesh } = findPelvisOverlayState(overlay.root)
    expect(pelvisHit).not.toBeNull()
    expect(pelvisHit!.chainId).toBe('__pelvis__')
    expect(pelvisHit!.effectorBone).toBe('pelvis')
    expect(torusMesh).not.toBeNull()
    expect((torusMesh!.geometry as THREE.TorusGeometry).parameters.radius).toBeCloseTo(4.6, 4)

    const rimRay = new THREE.Ray(
      new THREE.Vector3(
        pelvisHit!.worldPos[0] + 4.6,
        pelvisHit!.worldPos[1] + 4,
        pelvisHit!.worldPos[2]
      ),
      new THREE.Vector3(0, -1, 0)
    )
    const rimPick = overlay.pickHandle(rimRay)
    expect(rimPick).toMatchObject({
      kind: 'pelvis',
      chainId: '__pelvis__',
      effectorBone: 'pelvis'
    })

    const centerRay = new THREE.Ray(
      new THREE.Vector3(pelvisHit!.worldPos[0], pelvisHit!.worldPos[1], pelvisHit!.worldPos[2] + 6),
      new THREE.Vector3(0, 0, -1)
    )
    const centerPick = overlay.pickHandle(centerRay)
    expect(centerPick?.chainId).toBe('__pelvis__')
    overlay.dispose()
    splitGraph.dispose()

    // 验证相同 poseEpoch 下切换 pelvis 骨骼角色会立即失效缓存并重建手柄，且释放所有共享资产
    const graph = buildSceneGraphController(baseDoc, { profile, viewportMode: 'solid' })
    const roleOverlay = createIkRigOverlay()
    const cfg = { ikEnabled: true, showPoleVectors: true, showJointLimits: true }
    roleOverlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: baseDoc,
      rigMeta: baseMeta,
      graph,
      poseEpoch: 1,
      config: cfg
    })
    const countPelvisHits = () => {
      let count = 0
      roleOverlay.root.traverse((obj) => {
        if ((obj.userData?.ikHit as IkRigHandleHit | undefined)?.kind === 'pelvis') count += 1
      })
      return count
    }
    expect(countPelvisHits()).toBe(0)

    const bodyAsPelvisMeta = {
      ...baseMeta,
      boneRoles: { ...baseMeta.boneRoles, body: 'pelvis' as const }
    }
    roleOverlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: baseDoc,
      rigMeta: bodyAsPelvisMeta,
      graph,
      poseEpoch: 1,
      config: cfg
    })
    expect(countPelvisHits()).toBeGreaterThan(0)

    const idleMat = findPelvisOverlayState(roleOverlay.root).torusMesh?.material as
      THREE.Material | undefined
    roleOverlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: baseDoc,
      rigMeta: bodyAsPelvisMeta,
      graph,
      poseEpoch: 1,
      activeHandleKey: 'pelvis:__pelvis__',
      config: cfg
    })
    const activeState = findPelvisOverlayState(roleOverlay.root)
    const activeMat = activeState.torusMesh?.material as THREE.Material | undefined
    const bodyPelvisHit = activeState.hit
    expect(idleMat).toBeDefined()
    expect(activeMat).toBeDefined()
    expect(activeMat).not.toBe(idleMat)
    expect(bodyPelvisHit?.effectorBone).toBe('body')
    const pickedBody = roleOverlay.pickHandle(
      new THREE.Ray(
        new THREE.Vector3(
          bodyPelvisHit!.worldPos[0] + 4.6,
          bodyPelvisHit!.worldPos[1] + 3,
          bodyPelvisHit!.worldPos[2]
        ),
        new THREE.Vector3(0, -1, 0)
      )
    )
    expect(pickedBody?.chainId).toBe('__pelvis__')

    roleOverlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: baseDoc,
      rigMeta: baseMeta,
      graph,
      poseEpoch: 1,
      config: cfg
    })
    expect(countPelvisHits()).toBe(0)

    const disposedGeos = new Set<THREE.BufferGeometry>()
    const disposedMats = new Set<THREE.Material>()
    const geoDisposeSpy = vi
      .spyOn(THREE.BufferGeometry.prototype, 'dispose')
      .mockImplementation(function (this: THREE.BufferGeometry) {
        disposedGeos.add(this)
      })
    const matDisposeSpy = vi
      .spyOn(THREE.Material.prototype, 'dispose')
      .mockImplementation(function (this: THREE.Material) {
        disposedMats.add(this)
      })
    try {
      roleOverlay.dispose()
      expect(roleOverlay.root.children).toHaveLength(3)
      expect(roleOverlay.root.children.every((g) => g.children.length === 0)).toBe(true)
      expect(disposedGeos.size).toBeGreaterThanOrEqual(5)
      expect(
        [...disposedGeos].some(
          (g) => g instanceof THREE.TorusGeometry && Math.abs(g.parameters.radius - 4.6) < 1e-4
        )
      ).toBe(true)
      expect(disposedMats.has(idleMat!)).toBe(true)
      expect(disposedMats.has(activeMat!)).toBe(true)
      expect(disposedMats.size).toBeGreaterThanOrEqual(14)
    } finally {
      geoDisposeSpy.mockRestore()
      matDisposeSpy.mockRestore()
      graph.dispose()
    }
  })

  it('在柔性 DQS 模式下为洋葱皮各残影槽位隔离独立姿态块并对齐三段限位锥阈值', () => {
    const profile = getFormatProfile('bedrock_entity')
    const sourceDoc = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(sourceDoc, profile)
    const bendConfig = {
      ...DEFAULT_BEND_CONFIG,
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg' as const,
      deformationMode: 'flexible_dqs' as const
    }
    const split = expandSingleSegmentBendRig(sourceDoc, baseMeta, bendConfig)
    expect(split.applied).toBe(true)

    const graph = buildSceneGraphController(split.doc, {
      profile,
      viewportMode: 'solid',
      sourceDoc,
      bendConfig
    })
    const animClip: AnimationClip = {
      id: 'clip_torso_twist',
      name: 'twist',
      loop: 'once',
      override: false,
      length: 1.0,
      snapping: 24,
      tracks: [
        {
          boneName: 'waist',
          channel: 'rotation',
          keyframes: [
            {
              id: 'w0',
              time: 0,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [0, -20, 0] }]
            },
            {
              id: 'w1',
              time: 1,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [0, 20, 0] }]
            }
          ]
        }
      ],
      effects: []
    }

    const onion = createOnionSkinOverlay()
    onion.sync({
      graph,
      doc: split.doc,
      clip: animClip,
      currentTime: 0.5,
      poseEpoch: 1,
      config: { enabled: true, preCount: 1, postCount: 1, frameStep: 5, wireframe: false, fps: 30 }
    })
    expect(onion.getStats().activeGhostCount).toBe(2)

    // 前/后两帧残影各自持有独立 onBeforeRender 姿态块，写入不同 uDqsReal 旋转四元数
    const ghostSlots = onion.root.children.filter((c) => c.visible)
    expect(ghostSlots).toHaveLength(2)
    const sampleGhostFirstDqsReal = (slotObj: THREE.Object3D): number => {
      let val = 0
      slotObj.traverse((o) => {
        if (
          val !== 0 ||
          !(o instanceof THREE.Mesh) ||
          o.geometry.getAttribute('skinIndex') === undefined
        ) {
          return
        }
        const mat = o.material as THREE.ShaderMaterial
        o.onBeforeRender(
          {} as THREE.WebGLRenderer,
          new THREE.Scene(),
          new THREE.Camera(),
          o.geometry,
          mat,
          new THREE.Group()
        )
        val = (mat.uniforms.uDqsReal?.value as Float32Array)[1] ?? 0
      })
      return val
    }
    const preY = sampleGhostFirstDqsReal(ghostSlots[0]!)
    const postY = sampleGhostFirstDqsReal(ghostSlots[1]!)
    expect(Math.abs(preY - postY)).toBeGreaterThan(0.05)

    // 限位锥对齐三段模式 waist/chest 的收紧 TORSO_LIMIT（±18° Roll / [-25°, 30°] Pitch）
    const waistObj = graph.nodeObjects.get('bone:waist') as THREE.Group
    const waistLimit = split.rigMeta.jointLimits['waist']!
    waistObj.rotation.z = (17.5 * Math.PI) / 180
    expect(isBoneNearLimit(waistObj, waistLimit)).toBe(true)
    const cone = buildLimitConeObject({
      obj: waistObj,
      limit: waistLimit,
      clamped: true,
      assets: {
        coneIdle: new THREE.LineBasicMaterial(),
        coneClamped: new THREE.LineBasicMaterial()
      } as unknown as Parameters<typeof buildLimitConeObject>[0]['assets'],
      root: graph.root,
      poseEpoch: 2
    })
    expect(cone.geometry.getAttribute('position').count).toBeGreaterThan(0)
    cone.geometry.dispose()
    ;(cone.material as THREE.Material).dispose()

    onion.dispose()
    graph.dispose()
  })

  it('同步洋葱皮战斗站姿叠加、图重建后 IK 叠加层刷新以及 DQS 增量补丁回退全量重建', () => {
    const profile = getFormatProfile('bedrock_entity')
    const sourceDoc = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(sourceDoc, profile)
    const bendConfig = {
      ...DEFAULT_BEND_CONFIG,
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg' as const,
      deformationMode: 'flexible_dqs' as const
    }
    const split = expandSingleSegmentBendRig(sourceDoc, baseMeta, bendConfig)
    const graphA = buildSceneGraphController(split.doc, {
      profile,
      viewportMode: 'solid',
      sourceDoc,
      bendConfig
    })
    const graphB = buildSceneGraphController(split.doc, {
      profile,
      viewportMode: 'solid',
      sourceDoc,
      bendConfig
    })

    // 1. 同 poseEpoch 下切换 graph 实例时，IK 叠加层仍需重新采样新图
    const ikOverlay = createIkRigOverlay()
    const cfg = { ikEnabled: true, showPoleVectors: true, showJointLimits: false }
    ikOverlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      graph: graphA,
      doc: split.doc,
      rigMeta: split.rigMeta,
      poseEpoch: 3,
      config: cfg
    })
    const firstHandlePosA = ikOverlay.root.children[0]!.children[0]!.position.clone()
    graphB.root.position.y += 6
    graphB.root.updateMatrixWorld(true)
    ikOverlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      graph: graphB,
      doc: split.doc,
      rigMeta: split.rigMeta,
      poseEpoch: 3,
      config: cfg
    })
    const firstHandlePosB = ikOverlay.root.children[0]!.children[0]!.position.clone()
    expect(firstHandlePosB.distanceTo(firstHandlePosA)).toBeGreaterThan(1)

    // 2. 洋葱皮在启用 stanceBasePose 时必须与战斗站姿叠加一致
    const onion = createOnionSkinOverlay()
    const emptyClip: AnimationClip = {
      id: 'clip_idle',
      name: 'idle',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [],
      effects: []
    }
    const onionCfg = {
      enabled: true,
      preCount: 1,
      postCount: 0,
      frameStep: 5,
      wireframe: false,
      fps: 30
    }
    onion.sync({
      graph: graphA,
      doc: split.doc,
      clip: emptyClip,
      currentTime: 0.5,
      poseEpoch: 1,
      stanceBasePose: { enabled: false, squatDepth: 0, armBend: 0, boneOffsets: {} },
      config: onionCfg
    })
    const evalWithoutStance = onion.getStats().evalCount
    onion.sync({
      graph: graphA,
      doc: split.doc,
      clip: emptyClip,
      currentTime: 0.5,
      poseEpoch: 1,
      stanceBasePose: {
        enabled: true,
        squatDepth: 0.5,
        armBend: 0.2,
        boneOffsets: { waist: { position: [0, -3, 0], rotation: [12, 0, 0] } }
      },
      config: onionCfg
    })
    expect(onion.getStats().evalCount).toBeGreaterThan(evalWithoutStance)

    // 3. DQS 场景启用时，修改 Cube 几何属性不得走增量补丁以免重显刚性分段 Cube
    const firstCubeId = Object.keys(split.doc.nodes).find(
      (id) => split.doc.nodes[id]?.kind === 'cube'
    )!
    const origCube = split.doc.nodes[firstCubeId] as CubeNode
    const mutatedDoc: SceneDocument = {
      ...split.doc,
      nodes: {
        ...split.doc.nodes,
        [firstCubeId]: { ...origCube, inflate: origCube.inflate + 0.2 }
      }
    }
    const patchRes = tryIncrementalScenePatch({
      graph: graphA,
      prevDoc: split.doc,
      nextDoc: mutatedDoc,
      profile,
      displayModeActive: false
    })
    expect(patchRes.handled).toBe(false)

    // 4. IK 叠层暴露 chest_aim（前向导向柄与琥珀扭转环）、head_aim 紫准星与 pelvis_aim 前向锥柄且均可拾取
    const hits: string[] = []
    ikOverlay.root.traverse((o) => {
      const h = o.userData?.ikHit as IkRigHandleHit | undefined
      if (h) hits.push(`${h.kind}:${h.twistMode ? 'twist' : 'aim'}`)
    })
    expect(hits).toContain('pelvis:aim')
    expect(hits).toContain('pelvis_aim:aim')
    expect(hits).toContain('chest_aim:aim')
    expect(hits).toContain('chest_aim:twist')
    expect(hits).toContain('head_aim:aim')

    ikOverlay.dispose()
    onion.dispose()
    graphA.dispose()
    graphB.dispose()
  })

  it('DraftGhost 关闭时不调用 getComputedStyle、播放仅原地更新姿态且支持 MutationObserver 与 clipDataEpoch 缓存', () => {
    const doc = makeRigDoc()
    const profile = getFormatProfile('bedrock_entity')
    const graph = buildSceneGraphController(doc, {
      profile,
      viewportMode: 'textured',
      texturesById: new Map(),
      pixelDataByTextureId: new Map(),
      flipbookTime: 0
    })
    const draftClip: AnimationClip = {
      id: 'draft_1',
      name: 'draft_1',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'arm_l',
          channel: 'rotation',
          keyframes: [
            {
              id: 'd0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 0, 0] }]
            },
            {
              id: 'd1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [45, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const origDoc = globalThis.document
    const origGetComputedStyle = globalThis.getComputedStyle
    const getComputedSpy = vi.fn(
      () => ({ getPropertyValue: () => '#38bdf8' }) as unknown as CSSStyleDeclaration
    )
    vi.stubGlobal('document', { documentElement: {} })
    vi.stubGlobal('getComputedStyle', getComputedSpy)
    const draft = createDraftGhostOverlay()
    try {
      draft.sync({
        enabled: false,
        graph,
        doc,
        draftClip,
        currentTime: 0,
        poseEpoch: 1,
        clipDataEpoch: 1
      })
      expect(getComputedSpy).not.toHaveBeenCalled()

      draft.sync({
        enabled: true,
        graph,
        doc,
        draftClip,
        currentTime: 0.2,
        poseEpoch: 1,
        clipDataEpoch: 1,
        stanceBasePose: {
          enabled: true,
          squatDepth: 0.1,
          armBend: 0,
          boneOffsets: { forearm_l: { rotation: [5, 0, 0] }, arm_l: { rotation: [10, 0, 0] } }
        }
      })
      const firstStats = draft.getStats()
      expect(firstStats.rebuildCount).toBe(1)
      expect(getComputedSpy).toHaveBeenCalledTimes(1)

      // 播放推进 currentTime + poseEpoch 且 stanceBasePose 键序等价时原地更新姿态、不重建几何且不重复调 getComputedStyle
      draft.sync({
        enabled: true,
        graph,
        doc,
        draftClip,
        currentTime: 0.6,
        poseEpoch: 2,
        clipDataEpoch: 1,
        stanceBasePose: {
          enabled: true,
          squatDepth: 0.1,
          armBend: 0,
          boneOffsets: { arm_l: { rotation: [10, 0, 0] }, forearm_l: { rotation: [5, 0, 0] } }
        }
      })
      expect(draft.getStats().rebuildCount).toBe(1)
      expect(getComputedSpy).toHaveBeenCalledTimes(1)

      // attachmentsRevision 变化时才重建草稿挂件拓扑
      draft.setAttachmentsRevision?.(2)
      draft.sync({
        enabled: true,
        graph,
        doc,
        draftClip,
        currentTime: 0.6,
        poseEpoch: 2,
        clipDataEpoch: 1,
        attachmentsRevision: 2
      })
      expect(draft.getStats().rebuildCount).toBe(2)
    } finally {
      vi.stubGlobal('document', origDoc)
      vi.stubGlobal('getComputedStyle', origGetComputedStyle)
      draft.dispose()
      graph.dispose()
    }
  })

  it('MotionTrail 播放推进不重建 BufferGeometry、响应 blend/stance 且 OnionSkin 响应 layer 标志变化', () => {
    const doc = makeRigDoc()
    const profile = getFormatProfile('bedrock_entity')
    const graph = buildSceneGraphController(doc, {
      profile,
      viewportMode: 'textured',
      texturesById: new Map(),
      pixelDataByTextureId: new Map(),
      flipbookTime: 0
    })
    const clip = makeTrailClip(true)
    const addLayerClip: AnimationClip = {
      id: 'add_layer',
      name: 'add_layer',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'arm_l',
          channel: 'position',
          keyframes: [
            {
              id: 'al0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [4, 0, 0] }]
            },
            {
              id: 'al1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [4, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const trail = createMotionTrailOverlay()
    trail.sync({
      doc,
      clip,
      selectedNodeIds: ['bone_arm_l'],
      poseEpoch: 1,
      clipDataEpoch: 1,
      currentTime: 0.2,
      config: { enabled: true, sampleSteps: 8 },
      vars: {},
      profile,
      layers: [{ clip: addLayerClip, timeSec: 0, weight: 1, additive: true, override: false }],
      stanceBasePose: {
        enabled: true,
        squatDepth: 0,
        armBend: 0,
        boneOffsets: { arm_l: { position: [0, 3, 0] } }
      }
    })
    expect(trail.getStats().rebuildCount).toBe(1)
    const sampleBefore = trail.getTrails()[0]!.samples[0]!.worldPos
    // 播放推进 poseEpoch 与 currentTime 时零几何重建，仅原地更新播放头小球
    trail.sync({
      doc,
      clip,
      selectedNodeIds: ['bone_arm_l'],
      poseEpoch: 9,
      clipDataEpoch: 1,
      currentTime: 0.7,
      config: { enabled: true, sampleSteps: 8 },
      vars: {},
      profile,
      layers: [{ clip: addLayerClip, timeSec: 0, weight: 1, additive: true, override: false }],
      stanceBasePose: {
        enabled: true,
        squatDepth: 0,
        armBend: 0,
        boneOffsets: { arm_l: { position: [0, 3, 0] } }
      }
    })
    expect(trail.getStats().rebuildCount).toBe(1)

    // 修改 stanceBasePose 后轨迹样本世界坐标随基准姿态位移而变化
    trail.sync({
      doc,
      clip,
      selectedNodeIds: ['bone_arm_l'],
      poseEpoch: 9,
      clipDataEpoch: 2,
      currentTime: 0.7,
      config: { enabled: true, sampleSteps: 8 },
      vars: {},
      profile,
      layers: [{ clip: addLayerClip, timeSec: 0, weight: 1, additive: true, override: false }],
      stanceBasePose: { enabled: false, squatDepth: 0, armBend: 0, boneOffsets: {} }
    })
    expect(trail.getStats().rebuildCount).toBe(2)
    expect(trail.getTrails()[0]!.samples[0]!.worldPos[1]).not.toBeCloseTo(sampleBefore[1], 2)
    trail.dispose()

    // OnionSkin 签名感知 layer.timeSec / override / additive / maskBones
    const onion = createOnionSkinOverlay()
    onion.sync({
      graph,
      doc,
      clip,
      currentTime: 0.5,
      poseEpoch: 1,
      config: { enabled: true, preCount: 1, postCount: 0, frameStep: 5, wireframe: false, fps: 30 },
      layers: [
        {
          clip: addLayerClip,
          timeSec: 0,
          weight: 1,
          additive: false,
          override: false,
          maskBones: new Set(['arm_l'])
        }
      ]
    })
    const eval1 = onion.getStats().evalCount
    onion.sync({
      graph,
      doc,
      clip,
      currentTime: 0.5,
      poseEpoch: 1,
      config: { enabled: true, preCount: 1, postCount: 0, frameStep: 5, wireframe: false, fps: 30 },
      layers: [
        {
          clip: addLayerClip,
          timeSec: 0.5,
          weight: 1,
          additive: true,
          override: true,
          maskBones: new Set(['forearm_l'])
        }
      ]
    })
    expect(onion.getStats().evalCount).toBeGreaterThan(eval1)
    onion.dispose()
    graph.dispose()
  })

  it('IkRigOverlay 在播放期间原地同步手柄并跳过隐藏限位锥，且 runtime 透传 currentTime 与 attachmentsRevision', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const meta = inferRigPhysicsMeta(steve, profile)
    const graph = buildSceneGraphController(steve, {
      profile,
      viewportMode: 'textured',
      texturesById: new Map(),
      pixelDataByTextureId: new Map(),
      flipbookTime: 0
    })
    const ik = createIkRigOverlay()
    ik.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: steve,
      rigMeta: meta,
      graph,
      poseEpoch: 1,
      config: { ikEnabled: true, showPoleVectors: false, showJointLimits: false }
    })
    const effectorsGroup = ik.root.children[0] as THREE.Group | undefined
    const limitsGroup = ik.root.children[2] as THREE.Group | undefined
    const firstEffChild = effectorsGroup?.children[0]
    expect(limitsGroup?.children.length ?? 0).toBe(0)
    expect(firstEffChild).toBeDefined()
    ik.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: steve,
      rigMeta: meta,
      graph,
      poseEpoch: 2,
      config: { ikEnabled: true, showPoleVectors: false, showJointLimits: false }
    })
    expect(effectorsGroup?.children[0]).toBe(firstEffChild)
    ik.dispose()

    const scene = new THREE.Scene()
    const rt = createViewportOverlayRuntime(scene)
    const pgSpy = vi.spyOn(rt.physicsGhost, 'sync')
    const dgSpy = vi.spyOn(rt.draftGhost, 'sync')
    const osRevSpy = vi.spyOn(rt.onionSkin, 'setAttachmentsRevision')
    const dgRevSpy = vi.spyOn(rt.draftGhost, 'setAttachmentsRevision')
    rt.sync({
      active: true,
      doc: steve,
      profile,
      graph,
      clips: [],
      clipId: null,
      currentTime: 0.75,
      poseEpoch: 3,
      clipDataEpoch: 2,
      attachmentsRevision: 5,
      vars: {},
      selectedNodeIds: [],
      playing: false,
      dt: 0,
      trailConfig: { enabled: false },
      onionConfig: { enabled: false, preCount: 1, postCount: 1, frameStep: 5, wireframe: false }
    })
    expect(osRevSpy).toHaveBeenCalledWith(5)
    expect(dgRevSpy).toHaveBeenCalledWith(5)
    expect(
      (pgSpy.mock.calls[0]?.[0] as unknown as { readonly currentTime?: number })?.currentTime
    ).toBe(0.75)
    expect(dgSpy.mock.calls[0]?.[0]?.attachmentsRevision).toBe(5)
    rt.dispose()
    graph.dispose()
  })
})
