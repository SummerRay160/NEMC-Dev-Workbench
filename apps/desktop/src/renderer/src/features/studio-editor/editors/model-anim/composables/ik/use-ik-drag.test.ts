/** 3D 视口 IK 拖拽、Three.js 实时 FK 精度对齐、useRigPhysics 双文档隔离与撤消合并测试。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref, watch } from 'vue'
import * as THREE from 'three'
import { fail, ok } from '@workbench/shared'

const rigApiMocks = vi.hoisted(() => ({
  loadRigMeta: vi.fn(),
  saveRigMeta: vi.fn(),
  exportBendGeo: vi.fn(),
  confirm: vi.fn(async () => true),
  msgSuccess: vi.fn(),
  msgError: vi.fn()
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, te: () => true })
}))

vi.mock('naive-ui', () => ({
  useMessage: () => ({
    success: rigApiMocks.msgSuccess,
    error: rigApiMocks.msgError,
    info: vi.fn()
  })
}))

vi.mock('../../../../../../composables/use-confirm', () => ({
  useConfirm: () => rigApiMocks.confirm
}))

vi.mock('../../../../../../composables/use-request', () => ({
  useRequest: () => ({
    run: async <T>(call: () => Promise<T>) => call(),
    failureText: (r: { readonly message?: string }) => r.message ?? 'error'
  })
}))

vi.mock('../../../../studio-editor-api', () => ({
  studioEditorApi: {
    loadRigMeta: rigApiMocks.loadRigMeta,
    saveRigMeta: rigApiMocks.saveRigMeta,
    exportBendGeo: rigApiMocks.exportBendGeo
  }
}))

import {
  buildProceduralPlayerRigDocument,
  createEmptyCubeFaces,
  createEmptySceneDocument,
  createFbikRigContext,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  solveFullBodyIk,
  solveSceneForwardKinematics,
  vec3Dot,
  vec3Normalize,
  type AnimationBlendLayer,
  type AnimationClip,
  type BoneGroupNode,
  type CubeNode,
  type LocatorNode,
  type RigCombatFrame,
  type RigPhysicsMeta,
  type RigSidecarDocument,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import type { EditorSubmode } from '../../../../../../../../shared/dto/studio-editor'
import { buildSceneGraphController } from '../../rendering'
import { compensateLocatorInheritedScale } from '../../rendering/nodes/helper-node-controllers'
import { GpuTextureCache } from '../../rendering/gpu-texture-cache'
import type { DisplaySlotTransform, PerTab3DState } from '../../rendering/types'
import type { ExtendedWebGLRendererHost } from '../../rendering/webgl-renderer-host'
import { createIkRigOverlay, type IkRigHandleHit } from '../../viewport'
import { resolveEffectorWorldPos } from '../../viewport/ik/ik-rig-builders'
import {
  applyEvaluatedPosesToGraph,
  evaluateClipPoses,
  evaluateComposedAnimPoses
} from '../viewport-eval/animation-pose-eval'
import type { PreviewRigSourceLike } from '../rig/rig-sidecar-codec'
import { createRigStanceActions } from '../rig/rig-stance-actions'
import {
  buildRigUiBindings,
  createViewportExtensionsInput
} from '../viewport-runtime/rig-ui-bindings'
import { useAnimLayers } from '../timeline/use-anim-layers'
import {
  computeRelativeForwardLookTarget,
  resolveChainDistalEndPos,
  upsertBoneRotationKeyframe
} from './ik-keyframe-ops'
import { buildBaseFkState } from './ik-two-bone-ops'
import { prepareFbikSession, snapshotGroundedLegTargets, solveFbikUpdate } from './ik-fbik-drag'
import { commitPelvisPositionDelta } from './ik-fbik-drag-commit'
import {
  collectClipExportDiagnostics,
  prepareClipForTargetExport,
  resolveExportDiagnosticMessage
} from '../timeline/export-flat-bake'
import { createIkDragOverlayHook } from './use-ik-drag'
import { resetCentralPoseKeyframes } from './ik-pose-reset'
import { resolvePointerDragMode } from '../pointer/pointer-session-ops'
import { useModelAnimViewport } from '../viewport-runtime/use-model-anim-viewport'
import { useRigPhysics } from '../rig/use-rig-physics'
import {
  createViewportRuntimeContext,
  disposeViewportRuntime,
  rebuildRuntimeGrid
} from '../viewport-runtime/viewport-scene-runtime'
import { hideRuntimeHelpers } from '../viewport-runtime/viewport-render-passes'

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

function makeCube(id: string, parentId: string, from: Vec3, to: Vec3): CubeNode {
  return {
    kind: 'cube',
    id,
    name: id,
    parentId,
    from,
    to,
    origin: from,
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: false,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces(),
    colorIndex: 0,
    visible: true,
    locked: false,
    export: true
  }
}

function makeLocator(
  id: string,
  name: string,
  opts: {
    readonly parentId: string
    readonly position: Vec3
    readonly rotation?: Vec3
    readonly ignoreInheritedScale?: boolean
  }
): LocatorNode {
  return {
    kind: 'locator',
    id,
    name,
    parentId: opts.parentId,
    position: opts.position,
    rotation: opts.rotation ?? [0, 0, 0],
    ignoreInheritedScale: opts.ignoreInheritedScale ?? false,
    visible: true,
    locked: false,
    export: true
  }
}

function makeHumanoid14Doc(): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'hero_14' })
  return {
    ...base,
    rootNodes: ['bone:pelvis'],
    nodes: {
      'bone:pelvis': makeGroup('bone:pelvis', 'pelvis', {
        origin: [0, 12, 0],
        children: ['bone:chest', 'bone:rightLeg', 'bone:leftLeg']
      }),
      'bone:chest': makeGroup('bone:chest', 'chest', {
        parentId: 'bone:pelvis',
        origin: [0, 18, 0],
        children: ['bone:head', 'bone:rightArm', 'bone:leftArm']
      }),
      'bone:head': makeGroup('bone:head', 'head', {
        parentId: 'bone:chest',
        origin: [0, 24, 0],
        children: ['cube:head']
      }),
      'cube:head': makeCube('cube:head', 'bone:head', [-4, 24, -4], [4, 32, 4]),
      'bone:rightArm': makeGroup('bone:rightArm', 'rightArm', {
        parentId: 'bone:chest',
        origin: [-5, 22, 0],
        children: ['cube:r_up', 'bone:rightForearm']
      }),
      'cube:r_up': makeCube('cube:r_up', 'bone:rightArm', [-8, 16, -2], [-4, 24, 2]),
      'bone:rightForearm': makeGroup('bone:rightForearm', 'rightForearm', {
        parentId: 'bone:rightArm',
        origin: [-5, 16, 2],
        children: ['cube:r_lo', 'bone:rightHand']
      }),
      'cube:r_lo': makeCube('cube:r_lo', 'bone:rightForearm', [-8, 10, -2], [-4, 16, 2]),
      'bone:rightHand': makeGroup('bone:rightHand', 'rightHand', {
        parentId: 'bone:rightForearm',
        origin: [-5, 10, 0]
      }),
      'bone:leftArm': makeGroup('bone:leftArm', 'leftArm', {
        parentId: 'bone:chest',
        origin: [5, 22, 0],
        children: ['cube:l_up', 'bone:leftForearm']
      }),
      'cube:l_up': makeCube('cube:l_up', 'bone:leftArm', [4, 16, -2], [8, 24, 2]),
      'bone:leftForearm': makeGroup('bone:leftForearm', 'leftForearm', {
        parentId: 'bone:leftArm',
        origin: [5, 16, 2],
        children: ['cube:l_lo', 'bone:leftHand']
      }),
      'cube:l_lo': makeCube('cube:l_lo', 'bone:leftForearm', [4, 10, -2], [8, 16, 2]),
      'bone:leftHand': makeGroup('bone:leftHand', 'leftHand', {
        parentId: 'bone:leftForearm',
        origin: [5, 10, 0]
      }),
      'bone:rightLeg': makeGroup('bone:rightLeg', 'rightLeg', {
        parentId: 'bone:pelvis',
        origin: [-2, 12, 0],
        children: ['bone:rightShin']
      }),
      'bone:rightShin': makeGroup('bone:rightShin', 'rightShin', {
        parentId: 'bone:rightLeg',
        origin: [-2, 6, -2],
        children: ['bone:rightFoot']
      }),
      'bone:rightFoot': makeGroup('bone:rightFoot', 'rightFoot', {
        parentId: 'bone:rightShin',
        origin: [-2, 0, 0]
      }),
      'bone:leftLeg': makeGroup('bone:leftLeg', 'leftLeg', {
        parentId: 'bone:pelvis',
        origin: [2, 12, 0],
        children: ['bone:leftShin']
      }),
      'bone:leftShin': makeGroup('bone:leftShin', 'leftShin', {
        parentId: 'bone:leftLeg',
        origin: [2, 6, -2],
        children: ['bone:leftFoot']
      }),
      'bone:leftFoot': makeGroup('bone:leftFoot', 'leftFoot', {
        parentId: 'bone:leftShin',
        origin: [2, 0, 0]
      })
    }
  }
}

function makeEmptyClip(id = 'clip_1', name = 'animation.hero.pose'): AnimationClip {
  return {
    id,
    name,
    loop: 'loop',
    override: false,
    length: 1,
    snapping: 24,
    tracks: [],
    effects: []
  }
}

function findHitInOverlay(
  overlay: ReturnType<typeof createIkRigOverlay>,
  kind: 'effector' | 'pole',
  chainId: string
): IkRigHandleHit {
  let found: IkRigHandleHit | null = null
  overlay.root.traverse((obj) => {
    const hit = obj.userData?.ikHit as IkRigHandleHit | undefined
    if (!found && hit && hit.kind === kind && hit.chainId === chainId) found = hit
  })
  if (!found) throw new Error(`Missing ${kind} handle for ${chainId}`)
  return found
}

function makeHitRay(pos: Vec3): THREE.Ray {
  return new THREE.Ray(new THREE.Vector3(pos[0], pos[1], pos[2] + 6), new THREE.Vector3(0, 0, -1))
}

function makeDragCtx(ray: THREE.Ray) {
  return { ray, slotIndex: 0, shiftKey: false, ctrlKey: false, altKey: false }
}

function createViewportStubs() {
  const elListeners = new Map<string, (e: unknown) => void>()
  const winListeners = new Map<string, (e: unknown) => void>()
  const rafQueue = new Map<number, (ts: number) => void>()
  let nextRaf = 1
  let frameTs = 16
  const container = {
    addEventListener: (ev: string, fn: (e: unknown) => void) => elListeners.set(ev, fn),
    removeEventListener: (ev: string) => elListeners.delete(ev),
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 800,
      height: 520,
      right: 800,
      bottom: 520,
      x: 0,
      y: 0,
      toJSON: () => ({})
    })
  } as unknown as HTMLElement

  vi.stubGlobal('window', {
    addEventListener: (ev: string, fn: (e: unknown) => void) => winListeners.set(ev, fn),
    removeEventListener: (ev: string) => winListeners.delete(ev)
  })
  vi.stubGlobal('requestAnimationFrame', (cb: (ts: number) => void) => {
    const id = nextRaf++
    rafQueue.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => rafQueue.delete(id))

  const flushRaf = (steps = 1) => {
    for (let s = 0; s < steps; s++) {
      const entries = [...rafQueue.entries()]
      rafQueue.clear()
      if (entries.length === 0) break
      frameTs += 16.67
      for (const [, cb] of entries) cb(frameTs)
    }
  }
  return { container, elListeners, winListeners, flushRaf }
}

function createMockWebglHost() {
  const tabCache = new Map<string, PerTab3DState>()
  const textureCache = new GpuTextureCache()
  const canvasEl = { parentElement: null as HTMLElement | null }
  const renderPasses = vi.fn()
  const host: ExtendedWebGLRendererHost = {
    textureCache,
    getRenderer: () => null,
    ensureRenderer: () => null,
    getCanvas: () => canvasEl as unknown as HTMLCanvasElement,
    attachCanvas: (c) => (canvasEl.parentElement = c),
    detachCanvas: (c) => {
      if (canvasEl.parentElement === c) canvasEl.parentElement = null
    },
    resize: vi.fn(),
    renderPasses,
    captureOffscreenPng: async () => null,
    getTabState: (tabId) => {
      const cur = tabCache.get(tabId)
      if (cur) return cur
      const init: PerTab3DState = {
        tabId,
        camera: {
          projection: 'perspective',
          preset: 'free',
          position: [0, 18, 42],
          target: [0, 14, 0],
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
          clipId: 'clip_ik',
          playing: false,
          currentTime: 0,
          duration: 1,
          fps: 30,
          playbackRate: 1,
          loopMode: 'loop'
        },
        selectedNodeIds: [],
        selectedFaceDir: null,
        referenceImages: [],
        referenceVideo: null
      }
      tabCache.set(tabId, init)
      return init
    },
    setTabState: (tabId, patch) => {
      const next: PerTab3DState = { ...host.getTabState(tabId), ...patch, tabId }
      tabCache.set(tabId, next)
      return next
    },
    releaseTabState: (tabId) => tabCache.delete(tabId),
    clearProjectTextures: () => undefined,
    onContextEvent: () => () => undefined,
    getStats: () => ({
      rendererCreated: false,
      contextLost: false,
      cachedTabs: tabCache.size,
      gpuTextureCount: 0,
      gpuTextureBytes: 0
    }),
    dispose: () => {
      textureCache.dispose()
      tabCache.clear()
    }
  }
  return { host, renderPasses }
}

beforeEach(() => {
  rigApiMocks.loadRigMeta.mockReset()
  rigApiMocks.saveRigMeta.mockReset()
  rigApiMocks.exportBendGeo.mockReset()
  rigApiMocks.confirm.mockReset()
  rigApiMocks.confirm.mockResolvedValue(true)
  rigApiMocks.loadRigMeta.mockResolvedValue(ok({ found: false, sidecar: null }))
  rigApiMocks.saveRigMeta.mockResolvedValue(
    ok({ saved: true, storageMode: 'project_sidecar', relativePath: '.mcwb/anim/hash.rig.json' })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Three.js live scene FK parity', () => {
  it.each(['bedrock_entity', 'java_block'] as const)(
    'matches buildSceneGraphController + applyEvaluatedPosesToGraph matrixWorld within 1e-5 (%s)',
    (formatId) => {
      const profile = getFormatProfile(formatId)
      const base = createEmptySceneDocument({ formatId, name: 'fk_parity' })
      const doc: SceneDocument = {
        ...base,
        rootNodes: ['bone:root'],
        nodes: {
          'bone:root': makeGroup('bone:root', 'rootBone', {
            origin: [2, 10, -4],
            rotation: [15, -35, 10],
            children: ['bone:mid']
          }),
          'bone:mid': makeGroup('bone:mid', 'midBone', {
            parentId: 'bone:root',
            origin: [6, 16, -2],
            rotation: [-25, 40, 5],
            children: ['bone:tip', 'loc:inherited']
          }),
          'bone:tip': makeGroup('bone:tip', 'tipBone', {
            parentId: 'bone:mid',
            origin: [6, 22, 3],
            rotation: [30, -15, -20],
            children: ['loc:unscaled']
          }),
          'loc:inherited': makeLocator('loc:inherited', 'locInherited', {
            parentId: 'bone:mid',
            position: [8, 17, 1],
            rotation: [12, 24, -8],
            ignoreInheritedScale: false
          }),
          'loc:unscaled': makeLocator('loc:unscaled', 'locUnscaled', {
            parentId: 'bone:tip',
            position: [7, 25, 5],
            rotation: [-18, 9, 22],
            ignoreInheritedScale: true
          })
        }
      }

      const clip: AnimationClip = {
        id: 'clip_fk',
        name: 'animation.fk.parity',
        loop: 'once',
        override: false,
        length: 1,
        snapping: 24,
        tracks: [
          {
            boneName: 'rootBone',
            channel: 'position',
            keyframes: [
              {
                id: 'p0',
                time: 0,
                interpolation: 'linear',
                uniform: true,
                dataPoints: [{ pre: [1.5, -2, 3] }]
              }
            ]
          },
          {
            boneName: 'rootBone',
            channel: 'rotation',
            keyframes: [
              {
                id: 'r0',
                time: 0,
                interpolation: 'linear',
                uniform: true,
                dataPoints: [{ pre: [10, 25, -12] }]
              }
            ]
          },
          {
            boneName: 'midBone',
            channel: 'rotation',
            rotationGlobal: true,
            keyframes: [
              {
                id: 'rg0',
                time: 0,
                interpolation: 'linear',
                uniform: true,
                dataPoints: [{ pre: [40, -55, 18] }]
              }
            ]
          },
          {
            boneName: 'midBone',
            channel: 'scale',
            keyframes: [
              {
                id: 's0',
                time: 0,
                interpolation: 'linear',
                uniform: false,
                dataPoints: [{ pre: [1.5, 0.75, 1.25] }]
              }
            ]
          },
          {
            boneName: 'tipBone',
            channel: 'rotation',
            rotationGlobal: true,
            keyframes: [
              {
                id: 'rg1',
                time: 0,
                interpolation: 'linear',
                uniform: true,
                dataPoints: [{ pre: [-20, 35, 60] }]
              }
            ]
          }
        ],
        effects: []
      }

      const poses = evaluateClipPoses(clip, 0, { doc, profile })
      expect(poses.get('midBone')?.rotationQuat).toBeDefined()
      expect(poses.get('tipBone')?.rotationQuat).toBeDefined()

      const graph = buildSceneGraphController(doc, { profile, viewportMode: 'solid' })
      applyEvaluatedPosesToGraph(graph, poses)
      for (const obj of graph.nodeObjects.values()) {
        if (obj instanceof THREE.Group && obj.userData?.nodeKind === 'locator') {
          compensateLocatorInheritedScale(obj)
        }
      }
      graph.root.updateMatrixWorld(true)

      const fkMap = solveSceneForwardKinematics(doc, {
        poses,
        eulerOrder: profile.eulerOrder,
        includeLocators: true
      })

      const wp = new THREE.Vector3()
      for (const [nodeId, fk] of fkMap.entries()) {
        const obj = graph.nodeObjects.get(nodeId)
        expect(obj, `missing node ${nodeId}`).toBeDefined()
        obj!.getWorldPosition(wp)
        expect(wp.x).toBeCloseTo(fk.worldPos[0], 5)
        expect(wp.y).toBeCloseTo(fk.worldPos[1], 5)
        expect(wp.z).toBeCloseTo(fk.worldPos[2], 5)
        for (let i = 0; i < 16; i++) {
          expect(obj!.matrixWorld.elements[i]).toBeCloseTo(fk.worldMat[i]!, 5)
        }
      }

      graph.dispose()
    }
  )
})

describe('use-ik-drag & ikRigOverlay', () => {
  function setupOverlayEnv(
    doc: SceneDocument,
    meta = inferRigPhysicsMeta(doc, getFormatProfile('bedrock_entity')),
    opts?: {
      readonly clips?: readonly AnimationClip[]
      readonly ikEnabled?: boolean
      readonly torsoFollow?: boolean
      readonly torsoFollowStiffness?: number
      readonly headLookAt?: boolean
      readonly stanceBasePose?: StanceBasePoseConfig
    }
  ) {
    const profile = getFormatProfile('bedrock_entity')
    const graph = buildSceneGraphController(doc, { profile, viewportMode: 'solid' })
    const overlay = createIkRigOverlay()
    const clip = opts?.clips?.[0] ?? makeEmptyClip()
    const clips = opts?.clips ?? [clip]
    const poses = evaluateClipPoses(clip, 0, { doc, profile })
    applyEvaluatedPosesToGraph(graph, poses)
    graph.root.updateMatrixWorld(true)

    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc,
      rigMeta: meta,
      graph,
      poseEpoch: 1,
      config: { ikEnabled: opts?.ikEnabled ?? true, showPoleVectors: true, showJointLimits: true }
    })

    const onPreviewClips = vi.fn()
    const onCommitClips = vi.fn()
    const onPreviewPoleVector = vi.fn()
    const onCommitPoleVector = vi.fn()
    const onActiveHandleChange = vi.fn()
    const onClampedBonesChange = vi.fn()
    let fbikMode = false
    let torsoFollow = opts?.torsoFollow ?? false
    let torsoFollowStiffness = opts?.torsoFollowStiffness ?? 0.5
    let headLookAt = opts?.headLookAt ?? false
    const pinnedChainIds = new Set<string>()
    let ikEnabled = opts?.ikEnabled ?? true

    const hook = createIkDragOverlayHook({
      getOverlay: () => overlay,
      getDoc: () => doc,
      getRigMeta: () => meta,
      getProfile: () => profile,
      getClips: () => clips,
      getClipId: () => clips[0]?.id ?? null,
      getCurrentTime: () => 0.25,
      getVars: () => ({}),
      getStanceBasePose: () => opts?.stanceBasePose,
      getIkEnabled: () => ikEnabled,
      getFbikMode: () => fbikMode,
      getTorsoFollow: () => torsoFollow,
      getTorsoFollowStiffness: () => torsoFollowStiffness,
      getHeadLookAt: () => headLookAt,
      getPinnedChainIds: () => pinnedChainIds,
      onActiveHandleChange,
      onClampedBonesChange,
      onPreviewPoleVector,
      onCommitPoleVector,
      onPreviewClips,
      onCommitClips
    })

    return {
      graph,
      overlay,
      hook,
      meta,
      setIkEnabled: (v: boolean) => {
        ikEnabled = v
      },
      setFbikMode: (v: boolean) => {
        fbikMode = v
      },
      setTorsoFollow: (v: boolean) => {
        torsoFollow = v
      },
      setTorsoFollowStiffness: (v: number) => {
        torsoFollowStiffness = v
      },
      setHeadLookAt: (v: boolean) => {
        headLookAt = v
      },
      pinnedChainIds,
      onPreviewClips,
      onCommitClips,
      onPreviewPoleVector,
      onCommitPoleVector,
      onActiveHandleChange,
      onClampedBonesChange,
      dispose: () => {
        overlay.dispose()
        graph.dispose()
      }
    }
  }

  it('hides ikRigOverlay and returns null from pickHandle when displayModeActive, hideHelpers, or !ikEnabled', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(doc, getFormatProfile('bedrock_entity'))
    const graph = buildSceneGraphController(doc, {
      profile: getFormatProfile('bedrock_entity'),
      viewportMode: 'solid'
    })
    const overlay = createIkRigOverlay()

    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc,
      rigMeta: meta,
      graph,
      poseEpoch: 1,
      config: { ikEnabled: true, showPoleVectors: true, showJointLimits: true }
    })
    expect(overlay.root.visible).toBe(true)
    const hit = findHitInOverlay(overlay, 'effector', 'right_arm')
    expect(overlay.pickHandle(makeHitRay(hit.worldPos))?.chainId).toBe('right_arm')

    for (const flags of [
      { displayModeActive: true, hideHelpers: false, ikEnabled: true },
      { displayModeActive: false, hideHelpers: true, ikEnabled: true },
      { displayModeActive: false, hideHelpers: false, ikEnabled: false }
    ]) {
      overlay.sync({
        active: true,
        displayModeActive: flags.displayModeActive,
        hideHelpers: flags.hideHelpers,
        doc,
        rigMeta: meta,
        graph,
        poseEpoch: 2,
        config: {
          ikEnabled: flags.ikEnabled,
          showPoleVectors: true,
          showJointLimits: true
        }
      })
      expect(overlay.root.visible).toBe(false)
      expect(overlay.pickHandle(makeHitRay(hit.worldPos))).toBeNull()
    }

    overlay.dispose()
    graph.dispose()
  })

  it('returns false on beginDrag when activeClip is null or !ikEnabled', () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(doc, getFormatProfile('bedrock_entity'))
    const noClipEnv = setupOverlayEnv(doc, meta, { clips: [], ikEnabled: true })
    const effHit = findHitInOverlay(noClipEnv.overlay, 'effector', 'right_arm')
    expect(noClipEnv.hook.beginDrag(makeDragCtx(makeHitRay(effHit.worldPos)))).toBe(false)
    noClipEnv.dispose()

    const disabledEnv = setupOverlayEnv(doc, meta, { ikEnabled: false })
    expect(disabledEnv.hook.beginDrag(makeDragCtx(makeHitRay(effHit.worldPos)))).toBe(false)
    disabledEnv.dispose()
  })

  it('drives 2-Bone IK on virtual-bend humanoid_6 and explicit humanoid_14 with single commit on commitDrag', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const steveMeta = inferRigPhysicsMeta(steve, getFormatProfile('bedrock_entity'))
    const bent = expandSingleSegmentBendRig(steve, steveMeta, { enabled: true })
    expect(bent.applied).toBe(true)
    expect(bent.rigMeta.skeletonKind).toBe('humanoid_14')

    for (const [doc, meta] of [
      [bent.doc, bent.rigMeta],
      [makeHumanoid14Doc(), inferRigPhysicsMeta(makeHumanoid14Doc())]
    ] as const) {
      const env = setupOverlayEnv(doc, meta)
      const effHit = findHitInOverlay(env.overlay, 'effector', 'right_arm')
      expect(env.hook.beginDrag(makeDragCtx(makeHitRay(effHit.worldPos)))).toBe(true)
      expect(env.onActiveHandleChange).toHaveBeenCalledWith('effector:right_arm')

      const target: Vec3 = [
        effHit.worldPos[0] - 1.5,
        effHit.worldPos[1] + 5,
        effHit.worldPos[2] - 4
      ]
      expect(env.hook.updateDrag(makeDragCtx(makeHitRay(target)))).toBe(true)
      expect(env.onPreviewClips).toHaveBeenCalledTimes(1)
      expect(env.onCommitClips).not.toHaveBeenCalled()

      const previewClip = env.onPreviewClips.mock.calls[0]![0]![0] as AnimationClip
      expect(previewClip.tracks.some((t) => t.boneName === 'rightArm')).toBe(true)
      expect(previewClip.tracks.some((t) => t.boneName === 'rightForearm')).toBe(true)

      env.hook.commitDrag(makeDragCtx(makeHitRay(target)))
      expect(env.onCommitClips).toHaveBeenCalledTimes(1)
      expect(env.onActiveHandleChange).toHaveBeenLastCalledWith(null)
      env.dispose()
    }
  })

  it('falls back to 1-bone Aim-IK on unsplit humanoid_6 and supports FBIK pinned drag', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const env = setupOverlayEnv(steve)
    const effHit = findHitInOverlay(env.overlay, 'effector', 'right_arm')

    expect(env.hook.beginDrag(makeDragCtx(makeHitRay(effHit.worldPos)))).toBe(true)
    const aimTarget: Vec3 = [effHit.worldPos[0] - 2, effHit.worldPos[1] + 6, effHit.worldPos[2] - 5]
    env.hook.updateDrag(makeDragCtx(makeHitRay(aimTarget)))
    const aimClip = env.onPreviewClips.mock.calls[0]![0]![0] as AnimationClip
    expect(aimClip.tracks.map((t) => t.boneName)).toEqual(['rightArm'])
    env.hook.commitDrag(makeDragCtx(makeHitRay(aimTarget)))
    expect(env.onCommitClips).toHaveBeenCalledTimes(1)
    env.dispose()

    // FBIK pinned drag on expanded 14-bone rig
    const bent = expandSingleSegmentBendRig(
      steve,
      inferRigPhysicsMeta(steve, getFormatProfile('bedrock_entity')),
      { enabled: true }
    )
    const fbikEnv = setupOverlayEnv(bent.doc, bent.rigMeta)
    fbikEnv.setFbikMode(true)
    fbikEnv.pinnedChainIds.add('left_arm')
    const rightHit = findHitInOverlay(fbikEnv.overlay, 'effector', 'right_arm')
    expect(fbikEnv.hook.beginDrag(makeDragCtx(makeHitRay(rightHit.worldPos)))).toBe(true)
    const fbikTarget: Vec3 = [
      rightHit.worldPos[0],
      rightHit.worldPos[1] + 4,
      rightHit.worldPos[2] - 3
    ]
    fbikEnv.hook.updateDrag(makeDragCtx(makeHitRay(fbikTarget)))
    expect(fbikEnv.onPreviewClips).toHaveBeenCalledTimes(1)
    const fbikClip = fbikEnv.onPreviewClips.mock.calls[0]![0]![0] as AnimationClip
    expect(fbikClip.tracks.some((t) => t.boneName === 'rightArm')).toBe(true)
    fbikEnv.hook.commitDrag(makeDragCtx(makeHitRay(fbikTarget)))
    expect(fbikEnv.onCommitClips).toHaveBeenCalledTimes(1)
    fbikEnv.dispose()
  })

  it('updates poleVector live on pole diamond drag and reverts both pose and poleVector on cancelDrag', () => {
    const doc = makeHumanoid14Doc()
    const env = setupOverlayEnv(doc)
    const basePole = env.meta.ikChains.find((c) => c.id === 'right_arm')!.poleVector!
    const poleHit = findHitInOverlay(env.overlay, 'pole', 'right_arm')

    expect(env.hook.beginDrag(makeDragCtx(makeHitRay(poleHit.worldPos)))).toBe(true)
    expect(env.onActiveHandleChange).toHaveBeenCalledWith('pole:right_arm')

    const draggedPos: Vec3 = [
      poleHit.worldPos[0] - 4,
      poleHit.worldPos[1] + 2,
      poleHit.worldPos[2] + 3
    ]
    expect(env.hook.updateDrag(makeDragCtx(makeHitRay(draggedPos)))).toBe(true)
    expect(env.onPreviewPoleVector).toHaveBeenCalledTimes(1)
    const previewedPole = env.onPreviewPoleVector.mock.calls[0]![1] as Vec3
    expect(previewedPole).not.toEqual(basePole)
    expect(env.onPreviewClips).toHaveBeenCalledTimes(1)
    expect(env.onCommitClips).not.toHaveBeenCalled()
    expect(env.onCommitPoleVector).not.toHaveBeenCalled()

    env.hook.cancelDrag()
    expect(env.onPreviewPoleVector).toHaveBeenLastCalledWith('right_arm', basePole)
    expect(env.onPreviewClips).toHaveBeenLastCalledWith(null)
    expect(env.onCommitClips).not.toHaveBeenCalled()
    expect(env.onCommitPoleVector).not.toHaveBeenCalled()

    // Second drag committed on pointerup
    expect(env.hook.beginDrag(makeDragCtx(makeHitRay(poleHit.worldPos)))).toBe(true)
    env.hook.updateDrag(makeDragCtx(makeHitRay(draggedPos)))
    env.hook.commitDrag(makeDragCtx(makeHitRay(draggedPos)))
    expect(env.onCommitPoleVector).toHaveBeenCalledTimes(1)
    expect(env.onCommitClips).toHaveBeenCalledTimes(1)
    env.dispose()
  })

  it('produces zero tabState reactivity churn during IK viewport drag and single undo-coalesced commit on pointerup', async () => {
    const stubs = createViewportStubs()
    const { host, renderPasses } = createMockWebglHost()
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve, getFormatProfile('bedrock_entity'))
    const bent = expandSingleSegmentBendRig(steve, baseMeta, { enabled: true })
    const clip = makeEmptyClip('clip_ik', 'animation.ik.drag')

    const onCommitClips = vi.fn(async () => undefined)
    const activeHandle = ref<string | null>(null)
    const clampedBones = ref<Set<string>>(new Set())
    const rigMeta = ref(bent.rigMeta)
    const ikConfig = ref({ ikEnabled: true, showPoleVectors: true, showJointLimits: true })

    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    let tabStateChurn = 0

    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_ik_drag'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref(bent.doc),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([clip]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips,
        extensions: {
          rigMeta,
          ikConfig,
          ikActiveHandleKey: activeHandle,
          ikClampedBones: clampedBones,
          onSetIkActiveHandle: (k) => (activeHandle.value = k),
          onSetIkClampedBones: (b) => (clampedBones.value = new Set(b))
        }
      })
      watch(
        vp.tabState,
        () => {
          tabStateChurn += 1
        },
        { flush: 'sync' }
      )
    })

    vp.mountViewport(stubs.container)
    stubs.flushRaf(1)

    const pass = renderPasses.mock.calls.at(-1)?.[0]?.[0] as
      { readonly scene: THREE.Scene; readonly camera: THREE.Camera } | undefined
    expect(pass).toBeDefined()
    const ikRoot = pass!.scene.getObjectByName('model_anim_ik_rig') as THREE.Group
    expect(ikRoot.visible).toBe(true)

    let effPos: Vec3 | null = null
    ikRoot.traverse((o) => {
      const h = o.userData?.ikHit as IkRigHandleHit | undefined
      if (!effPos && h?.kind === 'effector' && h.chainId === 'right_arm') effPos = h.worldPos
    })
    expect(effPos).not.toBeNull()

    pass!.camera.updateMatrixWorld(true)
    const proj = new THREE.Vector3(...effPos!).project(pass!.camera)
    const startX = (proj.x * 0.5 + 0.5) * 800
    const startY = (-proj.y * 0.5 + 0.5) * 520

    tabStateChurn = 0
    stubs.elListeners.get('pointerdown')?.({
      pointerId: 1,
      button: 0,
      clientX: startX,
      clientY: startY,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false
    })
    expect(activeHandle.value).toBe('effector:right_arm')

    for (let i = 1; i <= 10; i++) {
      stubs.winListeners.get('pointermove')?.({
        pointerId: 1,
        button: 0,
        clientX: startX + i * 4,
        clientY: startY - i * 3,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false
      })
      stubs.flushRaf(1)
    }

    expect(tabStateChurn).toBe(0)
    expect(onCommitClips).not.toHaveBeenCalled()
    expect(vp.previewClips.value).not.toBeNull()

    stubs.winListeners.get('pointerup')?.({
      pointerId: 1,
      button: 0,
      clientX: startX + 40,
      clientY: startY - 30,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false
    })
    expect(tabStateChurn).toBe(0)
    expect(onCommitClips).toHaveBeenCalledTimes(1)
    expect(activeHandle.value).toBeNull()

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })
})

describe('useRigPhysics effectiveDoc vs effectiveRenderDoc & combatFrames sync', () => {
  it('keeps sourceDoc unmodified, expands effectiveRenderDoc only in animation submode, remaps selection, and syncs combatFrames by clip.name', async () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve, getFormatProfile('bedrock_entity'))
    const clipV1 = makeEmptyClip('clip_id_old', 'animation.steve.slash')
    const combatFrame: RigCombatFrame = {
      id: 'cf_1',
      kind: 'active',
      startTime: 0.2,
      endTime: 0.35,
      label: 'slash_hit'
    }
    const sidecar: RigSidecarDocument = {
      version: 1,
      sourceKind: 'project',
      modelKey: 'project:rp/models/entity/steve.geo.json',
      rigMeta: baseMeta,
      bendConfig: { enabled: false, splitRatio: 0.5, seamOverlap: 0.25 },
      combatFramesByClip: { 'animation.steve.slash': [combatFrame] }
    }
    rigApiMocks.loadRigMeta.mockResolvedValueOnce(ok({ found: true, sidecar }))

    const projectId = ref<string | null>('proj_1')
    const submode = ref<EditorSubmode>('model')
    const sourceDoc = ref<SceneDocument | null>(steve)
    const clips = ref<readonly AnimationClip[]>([clipV1])
    const selectedNodeIds = ref<readonly string[]>([])

    const scope = effectScope()
    let layers!: ReturnType<typeof useAnimLayers>
    let rig!: ReturnType<typeof useRigPhysics>

    scope.run(() => {
      layers = useAnimLayers(ref('tab_rig_1'))
      rig = useRigPhysics({
        projectId,
        submode,
        sourceDoc: computed(() => sourceDoc.value),
        profile: computed(() => getFormatProfile('bedrock_entity')),
        clips: computed(() => clips.value),
        canEditModel: computed(() => true),
        activeRelativePath: computed(() => 'rp/models/entity/steve.geo.json'),
        resolvedModelRelativePath: computed(() => null),
        rigSource: computed<PreviewRigSourceLike>(() => ({ kind: 'none' })),
        externalModelText: computed(() => null),
        getSelectedNodeIds: () => selectedNodeIds.value,
        onSelectNodes: (ids) => (selectedNodeIds.value = ids),
        combatFramesByClip: layers.combatFramesByClip,
        hydrateCombatFrames: layers.hydrateCombatFrames,
        exportCombatFramesMap: layers.exportCombatFramesMap
      })
    })

    await vi.waitFor(() => expect(rig.loadingSidecar.value).toBe(false))
    expect(rig.storageMode.value).toBe('project_sidecar')
    expect(layers.getCombatFrames('animation.steve.slash')).toEqual([combatFrame])

    // Reloading clip with a different clip.id still exports combatFrames keyed by clip.name
    const clipV2 = makeEmptyClip('clip_id_new', 'animation.steve.slash')
    clips.value = [clipV2]
    expect(layers.exportCombatFramesMap(clips.value)).toEqual({
      'animation.steve.slash': [combatFrame]
    })

    // In model submode, bendConfig.enabled does NOT expand effectiveRenderDoc
    rig.setBendConfig({ enabled: true })
    await nextTick()
    expect(rig.bendApplied.value).toBe(false)
    expect(rig.effectiveRenderDoc.value).toBe(sourceDoc.value)
    expect(sourceDoc.value?.nodes['bone:rightForearm']).toBeUndefined()

    // In animation submode, effectiveRenderDoc expands non-destructively while sourceDoc stays clean
    submode.value = 'animation'
    await nextTick()
    expect(rig.bendApplied.value).toBe(true)
    expect(rig.effectiveRenderDoc.value).not.toBe(sourceDoc.value)
    expect(rig.effectiveRenderDoc.value?.nodes['bone:rightForearm']).toBeDefined()
    expect(sourceDoc.value?.nodes['bone:rightForearm']).toBeUndefined()

    // Selecting virtual lower bone/cube and toggling bend off remaps selection to parent limb
    selectedNodeIds.value = ['bone:rightForearm', 'cube:leftArm__bend_lower']
    rig.setBendConfig({ enabled: false })
    await nextTick()
    expect(rig.bendApplied.value).toBe(false)
    expect(selectedNodeIds.value).toEqual(['bone:rightArm', 'cube:leftArm'])

    // Verify debounce save only persists baseRigMeta without virtual bend bones
    vi.useFakeTimers()
    rig.setBoneRole('head', 'head')
    vi.advanceTimersByTime(350)
    await vi.waitFor(() => expect(rigApiMocks.saveRigMeta).toHaveBeenCalledTimes(1))
    const savedSidecar = rigApiMocks.saveRigMeta.mock.calls[0]![0].sidecar as RigSidecarDocument
    expect(savedSidecar.rigMeta.boneRoles['rightForearm']).toBeUndefined()
    expect(savedSidecar.combatFramesByClip).toEqual({ 'animation.steve.slash': [combatFrame] })

    // Verify exportBendGeo error path doesn't leak state
    rigApiMocks.exportBendGeo.mockResolvedValueOnce(fail('invalid', 'bad path'))
    expect(await rig.exportBendGeo('models/bad.json')).toBeNull()
    expect(rig.exportingBendGeo.value).toBe(false)

    scope.stop()
  })

  it('preserves FBIK target reachability on bones with non-zero rest rotation and returns empty array for prototype-named clips', () => {
    const layers = useAnimLayers(ref('tab_proto_check'))
    expect(layers.getCombatFrames('constructor')).toEqual([])

    const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'rest_rot' })
    const doc: SceneDocument = {
      ...base,
      rootNodes: ['bone:pelvis'],
      nodes: {
        'bone:pelvis': makeGroup('bone:pelvis', 'pelvis', {
          origin: [0, 12, 0],
          children: ['bone:rightArm']
        }),
        'bone:rightArm': makeGroup('bone:rightArm', 'rightArm', {
          parentId: 'bone:pelvis',
          origin: [5, 22, 0],
          rotation: [25, -40, 15],
          children: ['bone:rightForearm']
        }),
        'bone:rightForearm': makeGroup('bone:rightForearm', 'rightForearm', {
          parentId: 'bone:rightArm',
          origin: [5, 17, 0],
          rotation: [15, 20, -10],
          children: ['bone:rightHand']
        }),
        'bone:rightHand': makeGroup('bone:rightHand', 'rightHand', {
          parentId: 'bone:rightForearm',
          origin: [5, 12, 0]
        })
      }
    }
    const baseMeta = inferRigPhysicsMeta(doc)
    const chain = {
      id: 'right_arm',
      name: 'Right Arm',
      bones: ['rightArm', 'rightForearm'],
      effector: 'rightHand',
      poleVector: [0, 0, 1] as Vec3
    }
    const wideMeta = {
      ...baseMeta,
      ikChains: [chain],
      jointLimits: {
        rightArm: { min: [-180, -89, -180] as Vec3, max: [180, 89, 180] as Vec3, stiffness: 0.1 },
        rightForearm: {
          min: [-180, -89, -180] as Vec3,
          max: [180, 89, 180] as Vec3,
          stiffness: 0.1
        }
      }
    }
    const clip = makeEmptyClip('clip_rest', 'rest')
    const basePoses = evaluateClipPoses(clip, 0, { doc })
    const { eulerOrder, fkMap } = buildBaseFkState({ doc, clip, timeSec: 0, vars: {}, basePoses })
    const fbik = prepareFbikSession({ doc, rigMeta: wideMeta, eulerOrder, basePoses })
    const target: Vec3 = [5, 16, -4]
    const updated = solveFbikUpdate({
      doc,
      rigMeta: wideMeta,
      chain,
      clip,
      timeSec: 0,
      fkMap,
      targetWorldPos: target,
      poleVector: [0, 0, 1],
      pinnedChainIds: new Set(),
      fbik
    })
    const afterPoses = evaluateClipPoses(updated.nextClip, 0, { doc })
    const afterFk = solveSceneForwardKinematics(doc, { poses: afterPoses, eulerOrder })
    const handAfter = [...afterFk.values()].find((b) => b.boneName === 'rightHand')!
    const err = Math.hypot(
      handAfter.worldPos[0] - target[0],
      handAfter.worldPos[1] - target[1],
      handAfter.worldPos[2] - target[2]
    )
    expect(err).toBeLessThan(1e-2)
  })
})

describe('viewport sourceDoc preservation & capture helper hiding', () => {
  it('commits updateDisplaySlot onto sourceDoc without leaking virtual bend bones or cubes', () => {
    const { host } = createMockWebglHost()
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve, getFormatProfile('bedrock_entity'))
    const bent = expandSingleSegmentBendRig(steve, baseMeta, { enabled: true })
    expect(bent.applied).toBe(true)
    expect(bent.doc.nodes['bone:rightForearm']).toBeDefined()
    expect(bent.doc.nodes['bone:leftForearm']).toBeDefined()
    expect(bent.doc.nodes['bone:rightShin']).toBeDefined()
    expect(bent.doc.nodes['bone:leftShin']).toBeDefined()
    expect(Object.keys(bent.doc.nodes).some((id) => id.endsWith('__bend_lower'))).toBe(true)
    expect(steve.nodes['bone:rightForearm']).toBeUndefined()

    const onCommitDoc = vi.fn(async (_nextDoc: SceneDocument) => undefined)
    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_display_slot'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref(bent.doc),
        sourceDoc: ref(steve),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc,
        onCommitClips: async () => undefined
      })
    })

    const nextTransform: DisplaySlotTransform = {
      rotation: [15, -30, 5],
      translation: [1, 2, -1],
      scale: [0.85, 0.85, 0.85]
    }
    vp.updateDisplaySlot('thirdperson_righthand', nextTransform)

    expect(onCommitDoc).toHaveBeenCalledTimes(1)
    const committed = onCommitDoc.mock.calls[0]![0]
    expect(committed.displaySlots.thirdperson_righthand).toEqual(nextTransform)
    expect(committed.rootNodes).toEqual(steve.rootNodes)
    expect(Object.keys(committed.nodes)).toEqual(Object.keys(steve.nodes))
    for (const virtualBone of [
      'bone:rightForearm',
      'bone:leftForearm',
      'bone:rightShin',
      'bone:leftShin'
    ]) {
      expect(committed.nodes[virtualBone]).toBeUndefined()
    }
    expect(Object.keys(committed.nodes).some((id) => id.endsWith('__bend_lower'))).toBe(false)

    scope.stop()
    host.dispose()
  })

  it('hides ikRig, grid, and gizmo during capturePngBytes and restores visibility in finally even on throw', async () => {
    // Direct runtime check: preserves mixed prior visibility on restore
    const rt = createViewportRuntimeContext(() => undefined)
    const { host, renderPasses } = createMockWebglHost()
    const baseState = host.getTabState('tab_rt_hide')
    rebuildRuntimeGrid(rt, { ...baseState, showGrid: true }, true)
    rt.gizmo.root.visible = true
    rt.overlayRuntime.ikRig.root.visible = true
    rt.overlayRuntime.motionTrail.root.visible = false

    const restore = hideRuntimeHelpers(rt)
    expect(rt.gridBuild?.group.visible).toBe(false)
    expect(rt.gizmo.root.visible).toBe(false)
    expect(rt.overlayRuntime.ikRig.root.visible).toBe(false)
    expect(rt.overlayRuntime.motionTrail.root.visible).toBe(false)
    restore()
    expect(rt.gridBuild?.group.visible).toBe(true)
    expect(rt.gizmo.root.visible).toBe(true)
    expect(rt.overlayRuntime.ikRig.root.visible).toBe(true)
    expect(rt.overlayRuntime.motionTrail.root.visible).toBe(false)
    disposeViewportRuntime(rt)

    // Viewport capturePngBytes check: hides helpers inside capture callback and restores on resolve/reject
    const stubs = createViewportStubs()
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve, getFormatProfile('bedrock_entity'))
    const bent = expandSingleSegmentBendRig(steve, baseMeta, { enabled: true })
    const tabId = ref('tab_capture_hide')
    host.setTabState(tabId.value, {
      showGrid: true,
      selectedNodeIds: ['bone:rightArm']
    })

    const observedDuringCapture: Array<{
      readonly ikRig: boolean
      readonly grid: boolean
      readonly gizmo: boolean
    }> = []
    let shouldThrow = false
    host.captureOffscreenPng = vi.fn(async (passes) => {
      const scene = passes[0]?.scene
      observedDuringCapture.push({
        ikRig: scene?.getObjectByName('model_anim_ik_rig')?.visible ?? true,
        grid: scene?.getObjectByName('mc_reference_grids')?.visible ?? true,
        gizmo: scene?.getObjectByName('custom_transform_gizmo')?.visible ?? true
      })
      if (shouldThrow) throw new Error('capture failed')
      return new Uint8Array([137, 80, 78, 71])
    })

    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId,
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref(bent.doc),
        sourceDoc: ref(steve),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([makeEmptyClip('clip_ik', 'animation.ik.capture')]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined,
        extensions: {
          rigMeta: ref(bent.rigMeta),
          ikConfig: ref({ ikEnabled: true, showPoleVectors: true, showJointLimits: true })
        }
      })
    })

    vp.mountViewport(stubs.container)
    stubs.flushRaf(1)

    const livePass = renderPasses.mock.calls.at(-1)?.[0]?.[0] as
      { readonly scene: THREE.Scene } | undefined
    expect(livePass).toBeDefined()
    const liveScene = livePass!.scene
    expect(liveScene.getObjectByName('model_anim_ik_rig')?.visible).toBe(true)
    expect(liveScene.getObjectByName('mc_reference_grids')?.visible).toBe(true)
    expect(liveScene.getObjectByName('custom_transform_gizmo')?.visible).toBe(true)

    const bytes = await vp.capturePngBytes(1)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(observedDuringCapture[0]).toEqual({ ikRig: false, grid: false, gizmo: false })
    expect(liveScene.getObjectByName('model_anim_ik_rig')?.visible).toBe(true)
    expect(liveScene.getObjectByName('mc_reference_grids')?.visible).toBe(true)
    expect(liveScene.getObjectByName('custom_transform_gizmo')?.visible).toBe(true)

    shouldThrow = true
    await expect(vp.capturePngBytes(1)).rejects.toThrow('capture failed')
    expect(observedDuringCapture[1]).toEqual({ ikRig: false, grid: false, gizmo: false })
    expect(liveScene.getObjectByName('model_anim_ik_rig')?.visible).toBe(true)
    expect(liveScene.getObjectByName('mc_reference_grids')?.visible).toBe(true)
    expect(liveScene.getObjectByName('custom_transform_gizmo')?.visible).toBe(true)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('旋转手臂后 IK 末端手柄跟随旋转后的远端手腕，且 FBIK 模式驱动双段弯折骨协同求解', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve)
    const bent = expandSingleSegmentBendRig(steve, baseMeta, { enabled: true })
    const armChain = bent.rigMeta.ikChains.find((c) => c.bones.includes('rightForearm'))
    expect(armChain).toBeDefined()

    const clip: AnimationClip = {
      id: 'clip_raised',
      name: 'animation.raised',
      loop: 'once',
      length: 1,
      override: false,
      snapping: 24,
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'kf_r1',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [-90, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }
    const graph = buildSceneGraphController(bent.doc, {
      profile: getFormatProfile('bedrock_entity'),
      viewportMode: 'solid'
    })
    const poses = evaluateClipPoses(clip, 0, {
      doc: bent.doc,
      profile: getFormatProfile('bedrock_entity')
    })
    applyEvaluatedPosesToGraph(graph, poses)
    graph.root.updateMatrixWorld(true)

    const resolved = resolveEffectorWorldPos(graph, armChain!, new THREE.Vector3())
    expect(resolved).not.toBeNull()
    // 手臂绕 X 轴旋转 -90° 后，手腕 Y 高度应接近肘部 Y（~22），绝不能下垂至 elbowY - 6
    expect(Math.abs(resolved!.effPos[1] - resolved!.midPos[1])).toBeLessThan(1.5)
    expect(Math.abs(resolved!.effPos[2] - resolved!.midPos[2])).toBeGreaterThan(4.5)
    graph.dispose()

    // 验证 FBIK 模式下拖动无子手骨的弯折链末端时，上臂与前臂均产生有效求解旋转
    const { eulerOrder, fkMap } = buildBaseFkState({
      doc: bent.doc,
      clip,
      timeSec: 0,
      vars: {},
      profile: getFormatProfile('bedrock_entity'),
      basePoses: poses
    })
    const fbik = prepareFbikSession({
      doc: bent.doc,
      rigMeta: bent.rigMeta,
      eulerOrder,
      basePoses: poses
    })
    const target: Vec3 = [resolved!.effPos[0] + 2, resolved!.effPos[1] + 3, resolved!.effPos[2] + 3]
    const updated = solveFbikUpdate({
      doc: bent.doc,
      rigMeta: bent.rigMeta,
      chain: armChain!,
      clip,
      timeSec: 0,
      fkMap,
      targetWorldPos: target,
      poleVector: armChain!.poleVector ?? [0, 0, 1],
      pinnedChainIds: new Set<string>(),
      fbik
    })
    const forearmTrack = updated.nextClip.tracks.find((t) => t.boneName === 'rightForearm')
    expect(forearmTrack).toBeDefined()
    const forearmRot = forearmTrack!.keyframes[0]?.dataPoints[0]?.pre as Vec3
    expect(Math.hypot(forearmRot[0], forearmRot[1], forearmRot[2])).toBeGreaterThan(2)
  })

  it('unwraps IK Euler keyframes continuously across ±180° boundary without sudden flips', () => {
    const baseClip = makeEmptyClip('clip_unwrap', 'animation.unwrap')
    const withPrev = upsertBoneRotationKeyframe(baseClip, 'rightArm', {
      timeSec: 0,
      deg: [0, 170, 0],
      order: 'ZYX'
    })
    const withNext = upsertBoneRotationKeyframe(withPrev, 'rightArm', {
      timeSec: 1.0,
      deg: [0, 200, 0],
      order: 'ZYX'
    })
    // 插入 t=0.5 且原始增量落入 -172°（等效 +188°），解缠后应连续保持在 ~188° 而非 -172°
    const inserted = upsertBoneRotationKeyframe(withNext, 'rightArm', {
      timeSec: 0.5,
      deg: [0, -172, 0],
      order: 'ZYX'
    })
    const tr = inserted.tracks.find((t) => t.boneName === 'rightArm' && t.channel === 'rotation')!
    expect(tr.keyframes).toHaveLength(3)
    const midY = (tr.keyframes[1]!.dataPoints[0]!.pre as Vec3)[1]
    expect(midY).toBeCloseTo(188, 3)
    const endY = (tr.keyframes[2]!.dataPoints[0]!.pre as Vec3)[1]
    expect(Math.abs(endY - midY)).toBeLessThan(20)
  })

  it('supports pelvis squat drag with grounded 2-bone legs, 1-bone fallback, and single-step undo commit', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve, getFormatProfile('bedrock_entity'))
    const bent = expandSingleSegmentBendRig(steve, baseMeta, { enabled: true, splitTorso: true })
    expect(bent.applied).toBe(true)
    expect(bent.doc.nodes['bone:pelvis']).toBeDefined()

    const clip = makeEmptyClip('clip_pelvis', 'animation.squat')
    const pelvisNode = bent.doc.nodes['bone:pelvis'] as BoneGroupNode
    const pelvisHit = {
      kind: 'pelvis',
      chainId: '__pelvis__',
      effectorBone: 'pelvis',
      worldPos: [...pelvisNode.origin] as Vec3
    } as unknown as IkRigHandleHit

    const onPreviewClips = vi.fn()
    const onCommitClips = vi.fn()
    const onActiveHandleChange = vi.fn()
    const fakeOverlay = {
      root: new THREE.Group(),
      sync: vi.fn(),
      pickHandle: () => pelvisHit,
      dispose: vi.fn()
    }

    const hook = createIkDragOverlayHook({
      getOverlay: () => fakeOverlay,
      getDoc: () => bent.doc,
      getRigMeta: () => bent.rigMeta,
      getProfile: () => getFormatProfile('bedrock_entity'),
      getClips: () => [clip],
      getClipId: () => clip.id,
      getCurrentTime: () => 0.25,
      getVars: () => ({}),
      getIkEnabled: () => true,
      onActiveHandleChange,
      onPreviewClips,
      onCommitClips
    })

    expect(hook.beginDrag(makeDragCtx(makeHitRay(pelvisNode.origin)))).toBe(true)
    expect(onActiveHandleChange).toHaveBeenCalledWith('pelvis:__pelvis__')

    const squatTarget: Vec3 = [
      pelvisNode.origin[0],
      pelvisNode.origin[1] - 3.5,
      pelvisNode.origin[2]
    ]
    expect(hook.updateDrag(makeDragCtx(makeHitRay(squatTarget)))).toBe(true)
    expect(onPreviewClips).toHaveBeenCalledTimes(1)
    expect(onCommitClips).not.toHaveBeenCalled()

    const previewClip = onPreviewClips.mock.calls[0]![0]![0] as AnimationClip
    const pelvisPosTrack = previewClip.tracks.find(
      (t) => t.boneName === 'pelvis' && t.channel === 'position'
    )
    expect(pelvisPosTrack).toBeDefined()
    expect((pelvisPosTrack!.keyframes[0]!.dataPoints[0]!.pre as Vec3)[1]).toBeLessThan(-1.5)
    expect(
      previewClip.tracks.some((t) => t.boneName === 'rightLeg' && t.channel === 'rotation')
    ).toBe(true)
    expect(
      previewClip.tracks.some((t) => t.boneName === 'rightShin' && t.channel === 'rotation')
    ).toBe(true)

    // 校验地面约束：双脚远端维持在 Y >= -0.25 附近不穿地
    const solvedPoses = evaluateClipPoses(previewClip, 0.25, { doc: bent.doc })
    const solvedFk = solveSceneForwardKinematics(bent.doc, { poses: solvedPoses })
    const rightFootEnd = resolveChainDistalEndPos(
      bent.doc,
      solvedFk,
      bent.rigMeta.ikChains.find((c) => c.id === 'right_leg')!
    )!
    expect(rightFootEnd[1]).toBeGreaterThan(-0.3)

    hook.commitDrag(makeDragCtx(makeHitRay(squatTarget)))
    expect(onCommitClips).toHaveBeenCalledTimes(1)
    expect(onActiveHandleChange).toHaveBeenLastCalledWith(null)

    // 1-bone 腿部回退路径（仅拆分躯干而未拆分四肢，拥有 pelvis 与单段腿）
    const base1 = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'one_bone_leg' })
    const doc1: SceneDocument = {
      ...base1,
      rootNodes: ['bone:pelvis'],
      nodes: {
        'bone:pelvis': makeGroup('bone:pelvis', 'pelvis', {
          origin: [0, 12, 0],
          children: ['bone:chest', 'bone:rightLeg', 'bone:leftLeg']
        }),
        'bone:chest': makeGroup('bone:chest', 'chest', {
          parentId: 'bone:pelvis',
          origin: [0, 18, 0],
          children: ['bone:rightArm', 'bone:leftArm']
        }),
        'bone:rightArm': makeGroup('bone:rightArm', 'rightArm', {
          parentId: 'bone:chest',
          origin: [-5, 22, 0]
        }),
        'bone:leftArm': makeGroup('bone:leftArm', 'leftArm', {
          parentId: 'bone:chest',
          origin: [5, 22, 0]
        }),
        'bone:rightLeg': makeGroup('bone:rightLeg', 'rightLeg', {
          parentId: 'bone:pelvis',
          origin: [-2, 12, 0],
          children: ['cube:rl']
        }),
        'cube:rl': makeCube('cube:rl', 'bone:rightLeg', [-4, 0, -2], [0, 12, 2]),
        'bone:leftLeg': makeGroup('bone:leftLeg', 'leftLeg', {
          parentId: 'bone:pelvis',
          origin: [2, 12, 0],
          children: ['cube:ll']
        }),
        'cube:ll': makeCube('cube:ll', 'bone:leftLeg', [0, 0, -2], [4, 12, 2])
      }
    }
    const meta1 = inferRigPhysicsMeta(doc1)
    const poses1 = evaluateClipPoses(clip, 0, { doc: doc1 })
    const fk1 = buildBaseFkState({ doc: doc1, clip, timeSec: 0, vars: {}, basePoses: poses1 })
    const fbik1 = prepareFbikSession({
      doc: doc1,
      rigMeta: meta1,
      eulerOrder: 'ZYX',
      basePoses: poses1
    })
    const legTgts1 = snapshotGroundedLegTargets(doc1, meta1, fk1.fkMap)
    const res1 = solveFbikUpdate({
      doc: doc1,
      rigMeta: meta1,
      chain: null,
      pelvisBoneName: 'pelvis',
      initialLegTargets: legTgts1,
      clip,
      timeSec: 0,
      fkMap: fk1.fkMap,
      targetWorldPos: [0, 9, 0],
      poleVector: [0, 0, -1],
      pinnedChainIds: new Set(),
      fbik: fbik1
    })
    expect(
      res1.nextClip.tracks.some((t) => t.boneName === 'pelvis' && t.channel === 'position')
    ).toBe(true)
    expect(
      res1.nextClip.tracks.some((t) => t.boneName === 'rightLeg' && t.channel === 'rotation')
    ).toBe(true)
  })

  it('supports splitTorso selection remap, stanceBasePose sidecar persistence, IK subtraction, and bake-disable', async () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const projectId = ref<string | null>('proj_stance')
    const submode = ref<EditorSubmode>('animation')
    const sourceDoc = ref<SceneDocument | null>(steve)
    const clip = makeEmptyClip('clip_stance', 'animation.steve.stance')
    const clips = ref<readonly AnimationClip[]>([clip])
    const selectedNodeIds = ref<readonly string[]>([])
    const currentTime = ref(0)

    const scope = effectScope()
    let layers!: ReturnType<typeof useAnimLayers>
    let rig!: ReturnType<typeof useRigPhysics>

    scope.run(() => {
      layers = useAnimLayers(ref('tab_stance_1'))
      rig = useRigPhysics({
        projectId,
        submode,
        sourceDoc: computed(() => sourceDoc.value),
        profile: computed(() => getFormatProfile('bedrock_entity')),
        clips: computed(() => clips.value),
        canEditModel: computed(() => true),
        activeRelativePath: computed(() => 'rp/models/entity/steve.geo.json'),
        resolvedModelRelativePath: computed(() => null),
        rigSource: computed<PreviewRigSourceLike>(() => ({ kind: 'none' })),
        externalModelText: computed(() => null),
        getSelectedNodeIds: () => selectedNodeIds.value,
        onSelectNodes: (ids) => (selectedNodeIds.value = ids),
        combatFramesByClip: layers.combatFramesByClip,
        hydrateCombatFrames: layers.hydrateCombatFrames,
        exportCombatFramesMap: layers.exportCombatFramesMap
      })
    })

    await vi.waitFor(() => expect(rig.loadingSidecar.value).toBe(false))
    expect(rig.canSplitTorso.value).toBe(true)

    rig.setBendConfig({ enabled: true, splitTorso: true, torsoSplitRatio: 0.5 })
    await nextTick()
    expect(rig.effectiveRenderDoc.value?.nodes['bone:pelvis']).toBeDefined()
    expect(rig.effectiveRenderDoc.value?.nodes['bone:waist']).toBeDefined()
    expect(rig.effectiveRenderDoc.value?.nodes['bone:chest']).toBeDefined()
    expect(sourceDoc.value?.nodes['bone:pelvis']).toBeUndefined()

    // 选区从虚拟躯干段回退至原版 body
    selectedNodeIds.value = ['bone:chest', 'bone:pelvis']
    rig.setBendConfig({ splitTorso: false })
    await nextTick()
    expect(selectedNodeIds.value).toEqual(['bone:body'])

    // 开启 stanceBasePose 滑块计算下蹲与屈臂偏移并保存到 Sidecar
    rig.setStanceBasePose({ enabled: true, squatDepth: 0.6, armBend: 0.4, boneOffsets: {} })
    await nextTick()
    expect(rig.stanceBasePose.value.enabled).toBe(true)
    expect(Object.keys(rig.stanceBasePose.value.boneOffsets).length).toBeGreaterThan(0)

    // 统一合成在 weight=1 的叠加层下仍保留 stanceBasePose，IK 提交会扣除 stanceBasePose
    const composed = evaluateComposedAnimPoses({
      clip,
      timeSec: 0,
      vars: {},
      doc: rig.effectiveRenderDoc.value ?? steve,
      layers: [{ clip, timeSec: 0, weight: 1 }],
      stanceBasePose: rig.stanceBasePose.value
    })
    expect(composed.get('rightArm')?.rotationDeg?.[0]).toBeLessThan(-5)

    // IK 在 stanceBasePose 上拖拽并扣除基准后再合成应无双重叠加
    const docEff = rig.effectiveRenderDoc.value!
    const metaEff = rig.effectiveRenderMeta.value!
    const { eulerOrder, fkMap } = buildBaseFkState({
      doc: docEff,
      clip,
      timeSec: 0,
      vars: {},
      basePoses: composed
    })
    const armChain = metaEff.ikChains.find((c) => c.id === 'right_arm')!
    const armEnd = resolveChainDistalEndPos(docEff, fkMap, armChain)!
    const target: Vec3 = [armEnd[0] - 1, armEnd[1] + 2, armEnd[2] - 3]
    const fbik = prepareFbikSession({
      doc: docEff,
      rigMeta: metaEff,
      eulerOrder,
      basePoses: composed
    })
    const solvedWithStance = solveFbikUpdate({
      doc: docEff,
      rigMeta: metaEff,
      chain: armChain,
      clip,
      timeSec: 0,
      fkMap,
      targetWorldPos: target,
      poleVector: armChain.poleVector ?? [0, 0, 1],
      pinnedChainIds: new Set(),
      stanceBasePose: rig.stanceBasePose.value,
      fbik
    })
    const reEvaluated = evaluateComposedAnimPoses({
      clip: solvedWithStance.nextClip,
      timeSec: 0,
      vars: {},
      doc: docEff,
      stanceBasePose: rig.stanceBasePose.value
    })
    const reFk = solveSceneForwardKinematics(docEff, { poses: reEvaluated, eulerOrder })
    const reEnd = resolveChainDistalEndPos(docEff, reFk, armChain)!
    expect(
      Math.hypot(reEnd[0] - target[0], reEnd[1] - target[1], reEnd[2] - target[2])
    ).toBeLessThan(0.25)

    // 测试 captureStancePose / bakeStanceToClip / clearStancePose
    const commitClips = vi.fn(async (next: readonly AnimationClip[]) => {
      clips.value = next
    })
    const actions = createRigStanceActions({
      getDoc: () => rig.effectiveRenderDoc.value,
      getProfile: () => getFormatProfile('bedrock_entity'),
      getClips: () => clips.value,
      getClipId: () => clips.value[0]?.id ?? null,
      getCurrentTime: () => currentTime.value,
      getVars: () => ({}),
      rigPhysics: rig,
      commitClips
    })
    await actions.bakeStanceToClip()
    expect(commitClips).toHaveBeenCalledTimes(1)
    expect(rig.stanceBasePose.value.enabled).toBe(false)
    expect(rig.stanceBasePose.value.squatDepth).toBe(0)
    expect(Object.keys(rig.stanceBasePose.value.boneOffsets)).toEqual([])

    actions.captureStancePose()
    expect(rig.stanceBasePose.value.enabled).toBe(true)
    expect(Object.keys(rig.stanceBasePose.value.boneOffsets).length).toBeGreaterThan(0)

    actions.clearStancePose()
    expect(rig.stanceBasePose.value.enabled).toBe(false)
    expect(Object.keys(rig.stanceBasePose.value.boneOffsets)).toEqual([])

    // 验证 useRigPhysics 暴露 Torso Follow 与 Head LookAt 状态及钳制复位逻辑
    expect(rig.torsoFollow.value).toBe(false)
    expect(rig.torsoFollowStiffness.value).toBe(0.5)
    expect(rig.headLookAt.value).toBe(false)
    rig.setTorsoFollow(true)
    rig.setTorsoFollowStiffness(1.8)
    rig.setHeadLookAt(true)
    expect(rig.torsoFollow.value).toBe(true)
    expect(rig.torsoFollowStiffness.value).toBe(1)
    expect(rig.headLookAt.value).toBe(true)
    rig.setTorsoFollowStiffness(-0.5)
    expect(rig.torsoFollowStiffness.value).toBe(0)
    rig.resetRigMeta()
    expect(rig.torsoFollow.value).toBe(false)
    expect(rig.torsoFollowStiffness.value).toBe(0.5)
    expect(rig.headLookAt.value).toBe(false)

    // 验证 rigUiBindings 双向透传 torsoFollow / torsoFollowStiffness / headLookAt
    const mockVp = {
      tabState: ref({
        selectedNodeIds: [],
        timeline: { clipId: clip.id, currentTime: 0 }
      }),
      molangVars: ref({})
    } as unknown as Parameters<typeof buildRigUiBindings>[0]['vp']
    const bindings = buildRigUiBindings({
      props: { projectId: 'proj_stance', projectFiles: [] },
      session: {
        doc: ref(steve),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([clip]),
        commitClips: vi.fn()
      } as unknown as Parameters<typeof buildRigUiBindings>[0]['session'],
      vp: mockVp,
      rigPhysics: rig
    })
    bindings.updateRigOverlay({ torsoFollow: true, torsoFollowStiffness: 0.72, headLookAt: true })
    expect(bindings.rigOverlay.value.torsoFollow).toBe(true)
    expect(bindings.rigOverlay.value.torsoFollowStiffness).toBe(0.72)
    expect(bindings.rigOverlay.value.headLookAt).toBe(true)
    expect(bindings.rigDrawerProps.value.torsoFollow).toBe(true)
    expect(bindings.rigDrawerProps.value.torsoFollowStiffness).toBe(0.72)
    expect(bindings.rigDrawerProps.value.headLookAt).toBe(true)
    bindings.rigDrawerEvents['update:torsoFollow'](false)
    bindings.rigDrawerEvents['update:torsoFollowStiffness'](0.35)
    bindings.rigDrawerEvents['update:headLookAt'](false)
    expect(rig.torsoFollow.value).toBe(false)
    expect(rig.torsoFollowStiffness.value).toBe(0.35)
    expect(rig.headLookAt.value).toBe(false)

    scope.stop()
  })
})

describe('Torso Follow, Head LookAt, & export-flat-bake integration', () => {
  function setupSplitTorsoEnv(opts?: {
    readonly clip?: AnimationClip
    readonly torsoFollow?: boolean
    readonly torsoFollowStiffness?: number
    readonly headLookAt?: boolean
  }) {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const clip = opts?.clip ?? makeEmptyClip('clip_tf', 'animation.torso.follow')
    const profile = getFormatProfile('bedrock_entity')
    const graph = buildSceneGraphController(expanded.doc, { profile, viewportMode: 'solid' })
    const poses = evaluateClipPoses(clip, 0, { doc: expanded.doc, profile })
    applyEvaluatedPosesToGraph(graph, poses)
    graph.root.updateMatrixWorld(true)

    const overlay = createIkRigOverlay()
    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      graph,
      poseEpoch: 1,
      config: { ikEnabled: true, showPoleVectors: true, showJointLimits: true }
    })

    const onPreviewClips = vi.fn()
    const onCommitClips = vi.fn()
    let torsoFollow = opts?.torsoFollow ?? false
    let torsoFollowStiffness = opts?.torsoFollowStiffness ?? 0.25
    let headLookAt = opts?.headLookAt ?? false

    const hook = createIkDragOverlayHook({
      getOverlay: () => overlay,
      getDoc: () => expanded.doc,
      getRigMeta: () => expanded.rigMeta,
      getProfile: () => profile,
      getClips: () => [clip],
      getClipId: () => clip.id,
      getCurrentTime: () => 0.25,
      getVars: () => ({}),
      getIkEnabled: () => true,
      getFbikMode: () => false,
      getTorsoFollow: () => torsoFollow,
      getTorsoFollowStiffness: () => torsoFollowStiffness,
      getHeadLookAt: () => headLookAt,
      onPreviewClips,
      onCommitClips
    })

    return {
      doc: expanded.doc,
      meta: expanded.rigMeta,
      overlay,
      hook,
      onPreviewClips,
      onCommitClips,
      setTorsoFollow: (v: boolean) => (torsoFollow = v),
      setTorsoFollowStiffness: (v: number) => (torsoFollowStiffness = v),
      setHeadLookAt: (v: boolean) => (headLookAt = v),
      dispose: () => {
        overlay.dispose()
        graph.dispose()
      }
    }
  }

  it('keeps chest/waist untouched when torsoFollow=false and smoothly commits unwrapped chest/waist keyframes with single-step undo when torsoFollow=true', () => {
    const envOff = setupSplitTorsoEnv({ torsoFollow: false })
    const effHit = findHitInOverlay(envOff.overlay, 'effector', 'right_arm')
    const farTarget: Vec3 = [effHit.worldPos[0] - 14, effHit.worldPos[1] + 8, effHit.worldPos[2]]
    expect(envOff.hook.beginDrag(makeDragCtx(makeHitRay(effHit.worldPos)))).toBe(true)
    envOff.hook.updateDrag(makeDragCtx(makeHitRay(farTarget)))
    envOff.hook.commitDrag(makeDragCtx(makeHitRay(farTarget)))
    expect(envOff.onCommitClips).toHaveBeenCalledTimes(1)
    const committedOff = envOff.onCommitClips.mock.calls[0]![0]![0] as AnimationClip
    expect(committedOff.tracks.some((t) => t.boneName === 'chest')).toBe(false)
    expect(committedOff.tracks.some((t) => t.boneName === 'waist')).toBe(false)
    envOff.dispose()

    // 开启 torsoFollow 并关闭 fbikMode：低于 88% 伸展阈值时 chest/waist 保持零旋转，超出 88% 阈值后平滑跟转并单步撤销提交
    const envOn = setupSplitTorsoEnv({ torsoFollow: true, torsoFollowStiffness: 0.15 })
    const hitOn = findHitInOverlay(envOn.overlay, 'effector', 'right_arm')
    const nearTarget: Vec3 = [hitOn.worldPos[0] - 1, hitOn.worldPos[1] + 7, hitOn.worldPos[2]]
    expect(envOn.hook.beginDrag(makeDragCtx(makeHitRay(hitOn.worldPos)))).toBe(true)
    envOn.hook.updateDrag(makeDragCtx(makeHitRay(nearTarget)))
    const nearClip = envOn.onPreviewClips.mock.calls[0]![0]![0] as AnimationClip
    const nearChestRot = nearClip.tracks.find((t) => t.boneName === 'chest')?.keyframes[0]
      ?.dataPoints[0]?.pre as Vec3 | undefined
    expect(nearChestRot ?? [0, 0, 0]).toEqual([0, 0, 0])

    const reachTarget: Vec3 = [hitOn.worldPos[0] - 16, hitOn.worldPos[1] + 14, hitOn.worldPos[2]]
    envOn.hook.updateDrag(makeDragCtx(makeHitRay(reachTarget)))
    expect(envOn.onCommitClips).not.toHaveBeenCalled()
    envOn.hook.commitDrag(makeDragCtx(makeHitRay(reachTarget)))
    expect(envOn.onCommitClips).toHaveBeenCalledTimes(1)

    const committedOn = envOn.onCommitClips.mock.calls[0]![0]![0] as AnimationClip
    const chestTrack = committedOn.tracks.find((t) => t.boneName === 'chest')
    const waistTrack = committedOn.tracks.find((t) => t.boneName === 'waist')
    expect(chestTrack).toBeDefined()
    expect(waistTrack).toBeDefined()
    expect(committedOn.tracks.some((t) => t.boneName === 'pelvis')).toBe(false)
    const chestRot = chestTrack!.keyframes[0]!.dataPoints[0]!.pre as Vec3
    const waistRot = waistTrack!.keyframes[0]!.dataPoints[0]!.pre as Vec3
    expect(Math.hypot(chestRot[0], chestRot[1], chestRot[2])).toBeGreaterThan(5)
    expect(Math.hypot(waistRot[0], waistRot[1], waistRot[2])).toBeGreaterThan(2)

    // 更高跟随刚度产生更克制的 chest 转动角度
    const envStiff = setupSplitTorsoEnv({ torsoFollow: true, torsoFollowStiffness: 0.9 })
    const hitStiff = findHitInOverlay(envStiff.overlay, 'effector', 'right_arm')
    expect(envStiff.hook.beginDrag(makeDragCtx(makeHitRay(hitStiff.worldPos)))).toBe(true)
    envStiff.hook.updateDrag(makeDragCtx(makeHitRay(reachTarget)))
    envStiff.hook.commitDrag(makeDragCtx(makeHitRay(reachTarget)))
    const stiffChestRot = (
      envStiff.onCommitClips.mock.calls[0]![0]![0] as AnimationClip
    ).tracks.find((t) => t.boneName === 'chest')!.keyframes[0]!.dataPoints[0]!.pre as Vec3
    expect(Math.hypot(stiffChestRot[0], stiffChestRot[1], stiffChestRot[2])).toBeLessThan(
      Math.hypot(chestRot[0], chestRot[1], chestRot[2])
    )
    envStiff.dispose()
    envOn.dispose()

    // 验证跨越 ±180° 边界时 chest 旋转关键帧连续解缠不跳变
    const wideClip: AnimationClip = {
      ...makeEmptyClip('clip_tf_unwrap', 'animation.tf.unwrap'),
      tracks: [
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'c0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 172, 0] }]
            },
            {
              id: 'c1',
              time: 1,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 195, 0] }]
            }
          ]
        }
      ]
    }
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const { chest: _omitChestLim, ...restLimits } = expanded.rigMeta.jointLimits
    const wideMeta = {
      ...expanded.rigMeta,
      jointLimits: restLimits
    }
    const profile = getFormatProfile('bedrock_entity')
    const basePoses = evaluateClipPoses(wideClip, 0.25, { doc: expanded.doc, profile })
    const { eulerOrder, fkMap } = buildBaseFkState({
      doc: expanded.doc,
      clip: wideClip,
      timeSec: 0.25,
      vars: {},
      profile,
      basePoses
    })
    const fbik = prepareFbikSession({
      doc: expanded.doc,
      rigMeta: wideMeta,
      eulerOrder,
      basePoses
    })
    const armChain = wideMeta.ikChains.find((c) => c.id === 'right_arm')!
    const armEnd = resolveChainDistalEndPos(expanded.doc, fkMap, armChain)!
    const solvedWide = solveFbikUpdate({
      doc: expanded.doc,
      rigMeta: wideMeta,
      chain: armChain,
      clip: wideClip,
      timeSec: 0.25,
      fkMap,
      targetWorldPos: [armEnd[0] + 9, armEnd[1] + 10, armEnd[2] + 6],
      poleVector: armChain.poleVector ?? [0, 0, 1],
      pinnedChainIds: new Set(),
      torsoFollow: true,
      torsoFollowStiffness: 0.1,
      fbik
    })
    const wideChest = solvedWide.nextClip.tracks.find((t) => t.boneName === 'chest')!
    expect(wideChest.keyframes).toHaveLength(3)
    const midChestY = (wideChest.keyframes[1]!.dataPoints[0]!.pre as Vec3)[1]
    expect(midChestY).toBeGreaterThan(165)
    expect(
      Math.abs((wideChest.keyframes[2]!.dataPoints[0]!.pre as Vec3)[1] - midChestY)
    ).toBeLessThan(35)
  })

  it('keeps head facing pelvis-relative forward when headLookAt=true (even rotated pelvis and decoupled from torsoFollow) with single-step undo', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const rotatedPelvisClip: AnimationClip = {
      ...makeEmptyClip('clip_look', 'animation.head.lookat'),
      tracks: [
        {
          boneName: 'pelvis',
          channel: 'rotation',
          keyframes: [
            {
              id: 'p0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 55, 0] }]
            }
          ]
        }
      ]
    }

    // 1. 验证 computeRelativeForwardLookTarget 沿旋转后的骨盆局部 -Z 投射注视点
    const profile = getFormatProfile('bedrock_entity')
    const basePoses = evaluateClipPoses(rotatedPelvisClip, 0.25, { doc: expanded.doc, profile })
    const { eulerOrder, fkMap } = buildBaseFkState({
      doc: expanded.doc,
      clip: rotatedPelvisClip,
      timeSec: 0.25,
      vars: {},
      profile,
      basePoses
    })
    const pelvisFk = [...fkMap.values()].find((b) => b.boneName === 'pelvis')!
    const headFk = [...fkMap.values()].find((b) => b.boneName === 'head')!
    const lookTarget = computeRelativeForwardLookTarget(fkMap, expanded.doc, expanded.rigMeta)!
    expect(lookTarget).not.toBeNull()
    const pelvisFwd = vec3Normalize(quatRotateVec3(pelvisFk.worldQuat, [0, 0, -1]))
    const targetDir = vec3Normalize([
      lookTarget[0] - headFk.worldPos[0],
      lookTarget[1] - headFk.worldPos[1],
      lookTarget[2] - headFk.worldPos[2]
    ])
    expect(vec3Dot(pelvisFwd, targetDir)).toBeGreaterThan(0.999)

    // 2. headLookAt=true 且 torsoFollow=false 时，拖拽手臂仍触发 FBIK 并仅写入 head 与手臂关键帧
    const envDecoupled = setupSplitTorsoEnv({
      clip: rotatedPelvisClip,
      torsoFollow: false,
      headLookAt: true
    })
    const armHit = findHitInOverlay(envDecoupled.overlay, 'effector', 'right_arm')
    const armTarget: Vec3 = [armHit.worldPos[0] - 6, armHit.worldPos[1] + 4, armHit.worldPos[2]]
    expect(envDecoupled.hook.beginDrag(makeDragCtx(makeHitRay(armHit.worldPos)))).toBe(true)
    envDecoupled.hook.updateDrag(makeDragCtx(makeHitRay(armTarget)))
    envDecoupled.hook.commitDrag(makeDragCtx(makeHitRay(armTarget)))
    expect(envDecoupled.onCommitClips).toHaveBeenCalledTimes(1)
    const decoupledClip = envDecoupled.onCommitClips.mock.calls[0]![0]![0] as AnimationClip
    expect(
      decoupledClip.tracks.some((t) => t.boneName === 'head' && t.channel === 'rotation')
    ).toBe(true)
    expect(decoupledClip.tracks.some((t) => t.boneName === 'chest')).toBe(false)
    envDecoupled.dispose()

    // 3. torsoFollow=true 且 headLookAt=true 在骨盆旋转 55° 且躯干大幅转体时，头部仍稳健朝向骨盆前方
    const fbik = prepareFbikSession({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      eulerOrder,
      basePoses
    })
    const armChain = expanded.rigMeta.ikChains.find((c) => c.id === 'right_arm')!
    const farArmTarget: Vec3 = [
      armHit.worldPos[0] + 10,
      armHit.worldPos[1] + 2,
      armHit.worldPos[2] - 12
    ]
    const solved = solveFbikUpdate({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      chain: armChain,
      clip: rotatedPelvisClip,
      timeSec: 0.25,
      fkMap,
      targetWorldPos: farArmTarget,
      poleVector: armChain.poleVector ?? [0, 0, 1],
      pinnedChainIds: new Set(),
      torsoFollow: true,
      torsoFollowStiffness: 0.1,
      headLookAt: true,
      fbik
    })
    const headTrack = solved.nextClip.tracks.find((t) => t.boneName === 'head')
    expect(headTrack).toBeDefined()
    const afterPoses = evaluateClipPoses(solved.nextClip, 0.25, { doc: expanded.doc, profile })
    const afterFk = solveSceneForwardKinematics(expanded.doc, { poses: afterPoses, eulerOrder })
    const headAfter = [...afterFk.values()].find((b) => b.boneName === 'head')!
    const headFwdAfter = vec3Normalize(quatRotateVec3(headAfter.worldQuat, [0, 0, -1]))
    expect(vec3Dot(headFwdAfter, pelvisFwd)).toBeGreaterThan(0.95)
    // 验证 pelvisFwd 确实偏离固定世界 [0,0,-1]
    expect(Math.abs(pelvisFwd[0])).toBeGreaterThan(0.5)
    expect(quatFromEuler([0, 55, 0], eulerOrder)).toBeDefined()

    // 4. 骨盆下蹲拖拽（torsoFollow=false, headLookAt=true）同时保持头部注视与双腿贴地，并正确扣除 stanceBasePose
    const stance: StanceBasePoseConfig = {
      enabled: true,
      squatDepth: 0.3,
      armBend: 0.2,
      boneOffsets: {
        head: { rotation: [12, 0, 0] },
        chest: { rotation: [5, 0, 0] }
      }
    }
    const pelvisNode = expanded.doc.nodes['bone:pelvis'] as BoneGroupNode
    const squatComposed = evaluateComposedAnimPoses({
      clip: rotatedPelvisClip,
      timeSec: 0.25,
      vars: {},
      doc: expanded.doc,
      profile,
      stanceBasePose: stance
    })
    const squatState = buildBaseFkState({
      doc: expanded.doc,
      clip: rotatedPelvisClip,
      timeSec: 0.25,
      vars: {},
      profile,
      basePoses: squatComposed
    })
    const squatFbik = prepareFbikSession({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      eulerOrder: squatState.eulerOrder,
      basePoses: squatComposed
    })
    const squatSolved = solveFbikUpdate({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      chain: null,
      pelvisBoneName: 'pelvis',
      initialLegTargets: snapshotGroundedLegTargets(
        expanded.doc,
        expanded.rigMeta,
        squatState.fkMap
      ),
      clip: rotatedPelvisClip,
      timeSec: 0.25,
      fkMap: squatState.fkMap,
      targetWorldPos: [pelvisNode.origin[0], pelvisNode.origin[1] - 3, pelvisNode.origin[2]],
      poleVector: [0, 0, -1],
      pinnedChainIds: new Set(),
      torsoFollow: false,
      headLookAt: true,
      stanceBasePose: stance,
      fbik: squatFbik
    })
    expect(
      squatSolved.nextClip.tracks.some((t) => t.boneName === 'head' && t.channel === 'rotation')
    ).toBe(true)
    const reEvalSquat = evaluateComposedAnimPoses({
      clip: squatSolved.nextClip,
      timeSec: 0.25,
      vars: {},
      doc: expanded.doc,
      profile,
      stanceBasePose: stance
    })
    const reSquatFk = solveSceneForwardKinematics(expanded.doc, {
      poses: reEvalSquat,
      eulerOrder: squatState.eulerOrder
    })
    const reHead = [...reSquatFk.values()].find((b) => b.boneName === 'head')!
    const reHeadFwd = vec3Normalize(quatRotateVec3(reHead.worldQuat, [0, 0, -1]))
    expect(vec3Dot(reHeadFwd, pelvisFwd)).toBeGreaterThan(0.95)
  })

  it('prepares target flat-bake exports and diagnostics for pal, bedrock_6, and geckolib4', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true
    })
    const stance: StanceBasePoseConfig = {
      enabled: true,
      squatDepth: 0.5,
      armBend: 0.3,
      boneOffsets: {
        pelvis: { position: [0, -2.2, 0] },
        rightArm: { position: [0, -1, 0], rotation: [-15, 0, 0] }
      }
    }
    const splitClip: AnimationClip = {
      ...makeEmptyClip('clip_export', 'animation.hero.slash'),
      length: 0.5,
      tracks: [
        {
          boneName: 'waist',
          channel: 'rotation',
          keyframes: [
            {
              id: 'w0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [10, 20, 0] }]
            }
          ]
        },
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'c0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [5, 15, 0] }]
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
              dataPoints: [{ pre: [-35, 10, 0] }]
            }
          ]
        },
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'rf0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [-40, 0, 0] }]
            }
          ]
        }
      ]
    }

    // 1. 原生未烘焙诊断提示
    const rawPalDiags = collectClipExportDiagnostics(splitClip, 'pal', expanded.doc)
    expect(rawPalDiags.some((d) => d.code === 'pal_unbaked_split_torso')).toBe(true)
    const rawBedrockDiags = collectClipExportDiagnostics(splitClip, 'bedrock_6', expanded.doc)
    expect(rawBedrockDiags.some((d) => d.code === 'bedrock_6_split_torso_unsupported')).toBe(true)
    expect(rawBedrockDiags.some((d) => d.code === 'bedrock_6_bend_flattened')).toBe(true)

    // 2. Java PAL 导出：平级烘焙 + 第一人称手臂位移隔离告警 + bend 映射
    const palRes = prepareClipForTargetExport(splitClip, {
      target: 'pal',
      sourceDoc: expanded.doc,
      stanceBasePose: stance
    })
    expect(palRes.target).toBe('pal')
    const palJson = JSON.parse(palRes.text) as {
      moves: Array<Record<string, Record<string, number>>>
    }
    expect(palJson.moves.length).toBeGreaterThan(0)
    expect(palJson.moves[0]!['body']).toBeDefined()
    expect(palJson.moves[0]!['rightArm']?.['bend']).toBeDefined()
    expect(palJson.moves[0]!['rightArm']?.['x']).toBeUndefined()
    expect(
      palRes.diagnostics.some((d) => d.code === 'pal_first_person_arm_translation_isolated')
    ).toBe(true)

    // 3. 原版 6 骨 Bedrock 导出：仅含 6 骨并报告虚拟弯折扁平化告警
    const b6Res = prepareClipForTargetExport(splitClip, {
      target: 'bedrock_6',
      sourceDoc: expanded.doc,
      stanceBasePose: stance
    })
    const b6Json = JSON.parse(b6Res.text) as {
      animations: Record<string, { bones?: Record<string, unknown> }>
    }
    const b6Bones = Object.keys(b6Json.animations['animation.hero.slash']?.bones ?? {})
    expect(b6Bones).not.toContain('waist')
    expect(b6Bones).not.toContain('chest')
    expect(b6Bones).not.toContain('rightForearm')
    expect(b6Bones).toContain('body')
    expect(b6Res.diagnostics.some((d) => d.code === 'bedrock_6_bend_flattened')).toBe(true)

    // 4. GeckoLib 4 导出：保留双段躯干与前臂弯折轨道，并能诊断旧版 body 轨道兼容提示
    const geckoRes = prepareClipForTargetExport(splitClip, {
      target: 'geckolib4',
      sourceDoc: expanded.doc
    })
    const geckoJson = JSON.parse(geckoRes.text) as {
      animations: Record<string, { bones?: Record<string, unknown> }>
    }
    const geckoBones = Object.keys(geckoJson.animations['animation.hero.slash']?.bones ?? {})
    expect(geckoBones).toContain('waist')
    expect(geckoBones).toContain('chest')
    expect(geckoBones).toContain('rightForearm')
    expect(geckoRes.diagnostics).toEqual([])

    const legacyFlatClip: AnimationClip = {
      ...makeEmptyClip('clip_legacy', 'animation.legacy'),
      tracks: [
        {
          boneName: 'body',
          channel: 'rotation',
          keyframes: [
            {
              id: 'b0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [10, 0, 0] }]
            }
          ]
        }
      ]
    }
    const geckoLegacyDiags = collectClipExportDiagnostics(legacyFlatClip, 'geckolib4', expanded.doc)
    expect(geckoLegacyDiags.some((d) => d.code === 'geckolib4_legacy_flat_clip_on_split_rig')).toBe(
      true
    )
  })

  it('strips both stanceBasePose and additive animLayers on 2-bone IK and FBIK pelvis commit without double-application', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve, profile), {
      enabled: true,
      splitTorso: true
    })
    const stance: StanceBasePoseConfig = {
      enabled: true,
      squatDepth: 0.4,
      armBend: 0.35,
      boneOffsets: {
        pelvis: { position: [0, -1.8, 0] },
        rightArm: { rotation: [-18, 12, 0] },
        rightForearm: { rotation: [22, 0, 0] },
        rightLeg: { rotation: [-24, 0, 0] },
        rightShin: { rotation: [42, 0, 0] }
      }
    }
    const baseClip = makeEmptyClip('clip_base', 'animation.combo.base')
    const additiveClip: AnimationClip = {
      ...makeEmptyClip('clip_add', 'animation.combo.add'),
      tracks: [
        {
          boneName: 'pelvis',
          channel: 'position',
          keyframes: [
            {
              id: 'ap0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0.5, -1.2, 0.3] }]
            }
          ]
        },
        {
          boneName: 'pelvis',
          channel: 'rotation',
          keyframes: [
            {
              id: 'apr0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [4, -15, 2] }]
            }
          ]
        },
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'aa0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [-20, 15, -10] }]
            }
          ]
        },
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'af0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [25, 0, 0] }]
            }
          ]
        }
      ]
    }
    const addLayer: AnimationBlendLayer = {
      clip: additiveClip,
      timeSec: 0.25,
      weight: 0.85,
      additive: true
    }

    // 1. 2-Bone IK（fbikMode=false）同时开启 stanceBasePose 与 additive animLayer，提交后再合成须精确落回目标（< 1e-3 px）
    const startPoses = evaluateComposedAnimPoses({
      clip: baseClip,
      timeSec: 0.25,
      vars: {},
      doc: expanded.doc,
      profile,
      layers: [{ clip: baseClip, timeSec: 0.25, weight: 1 }, addLayer],
      stanceBasePose: stance
    })
    const graph = buildSceneGraphController(expanded.doc, { profile, viewportMode: 'solid' })
    applyEvaluatedPosesToGraph(graph, startPoses)
    graph.root.updateMatrixWorld(true)

    const overlay = createIkRigOverlay()
    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      graph,
      poseEpoch: 1,
      config: { ikEnabled: true, showPoleVectors: true, showJointLimits: true }
    })

    let currentClip = baseClip
    const onPreviewClips = vi.fn()
    const onCommitClips = vi.fn((next: readonly AnimationClip[]) => {
      currentClip = next[0]!
    })
    const hook = createIkDragOverlayHook({
      getOverlay: () => overlay,
      getDoc: () => expanded.doc,
      getRigMeta: () => expanded.rigMeta,
      getProfile: () => profile,
      getClips: () => [currentClip],
      getClipId: () => currentClip.id,
      getCurrentTime: () => 0.25,
      getVars: () => ({}),
      getLayers: () => [{ clip: currentClip, timeSec: 0.25, weight: 1 }, addLayer],
      getStanceBasePose: () => stance,
      getIkEnabled: () => true,
      getFbikMode: () => false,
      onPreviewClips,
      onCommitClips
    })

    const armHit = findHitInOverlay(overlay, 'effector', 'right_arm')
    const armTarget: Vec3 = [armHit.worldPos[0] - 2.5, armHit.worldPos[1] + 3, armHit.worldPos[2]]
    expect(hook.beginDrag(makeDragCtx(makeHitRay(armHit.worldPos)))).toBe(true)
    hook.updateDrag(makeDragCtx(makeHitRay(armTarget)))
    hook.commitDrag(makeDragCtx(makeHitRay(armTarget)))
    expect(onCommitClips).toHaveBeenCalledTimes(1)

    const rePosesArm = evaluateComposedAnimPoses({
      clip: currentClip,
      timeSec: 0.25,
      vars: {},
      doc: expanded.doc,
      profile,
      layers: [{ clip: currentClip, timeSec: 0.25, weight: 1 }, addLayer],
      stanceBasePose: stance
    })
    const reFkArm = solveSceneForwardKinematics(expanded.doc, {
      poses: rePosesArm,
      eulerOrder: profile.eulerOrder
    })
    const armEndAfter = resolveChainDistalEndPos(
      expanded.doc,
      reFkArm,
      expanded.rigMeta.ikChains.find((c) => c.id === 'right_arm')!
    )!
    expect(
      Math.hypot(
        armEndAfter[0] - armTarget[0],
        armEndAfter[1] - armTarget[1],
        armEndAfter[2] - armTarget[2]
      )
    ).toBeLessThan(1e-3)

    // 2. FBIK 骨盆下蹲拖拽同时开启 stanceBasePose 与 additive animLayer（含 position + rotation 增量）
    const pelvisStart = evaluateComposedAnimPoses({
      clip: baseClip,
      timeSec: 0.25,
      vars: {},
      doc: expanded.doc,
      profile,
      layers: [{ clip: baseClip, timeSec: 0.25, weight: 1 }, addLayer],
      stanceBasePose: stance
    })
    applyEvaluatedPosesToGraph(graph, pelvisStart)
    graph.root.updateMatrixWorld(true)
    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      graph,
      poseEpoch: 2,
      config: { ikEnabled: true, showPoleVectors: true, showJointLimits: true }
    })

    let pelvisHitPos: Vec3 = [0, 12, 0]
    overlay.root.traverse((o) => {
      const h = o.userData?.ikHit as IkRigHandleHit | undefined
      if (h?.kind === 'pelvis') pelvisHitPos = h.worldPos
    })
    const pelvisOverlay = {
      root: overlay.root,
      sync: overlay.sync,
      dispose: overlay.dispose,
      pickHandle: () =>
        ({
          kind: 'pelvis',
          chainId: '__pelvis__',
          effectorBone: 'pelvis',
          worldPos: pelvisHitPos
        }) as unknown as IkRigHandleHit
    }
    let pelvisClip = baseClip
    const pelvisCommit = vi.fn((next: readonly AnimationClip[]) => {
      pelvisClip = next[0]!
    })
    const pelvisHook = createIkDragOverlayHook({
      getOverlay: () => pelvisOverlay,
      getDoc: () => expanded.doc,
      getRigMeta: () => expanded.rigMeta,
      getProfile: () => profile,
      getClips: () => [pelvisClip],
      getClipId: () => pelvisClip.id,
      getCurrentTime: () => 0.25,
      getVars: () => ({}),
      getLayers: () => [{ clip: pelvisClip, timeSec: 0.25, weight: 1 }, addLayer],
      getStanceBasePose: () => stance,
      getIkEnabled: () => true,
      onPreviewClips: vi.fn(),
      onCommitClips: pelvisCommit
    })
    const pelvisTarget: Vec3 = [pelvisHitPos[0] + 0.8, pelvisHitPos[1] - 2.0, pelvisHitPos[2]]
    expect(pelvisHook.beginDrag(makeDragCtx(makeHitRay(pelvisHitPos)))).toBe(true)
    pelvisHook.updateDrag(makeDragCtx(makeHitRay(pelvisTarget)))
    pelvisHook.commitDrag(makeDragCtx(makeHitRay(pelvisTarget)))
    expect(pelvisCommit).toHaveBeenCalledTimes(1)

    const rePosesPelvis = evaluateComposedAnimPoses({
      clip: pelvisClip,
      timeSec: 0.25,
      vars: {},
      doc: expanded.doc,
      profile,
      layers: [{ clip: pelvisClip, timeSec: 0.25, weight: 1 }, addLayer],
      stanceBasePose: stance
    })
    const reFkPelvis = solveSceneForwardKinematics(expanded.doc, {
      poses: rePosesPelvis,
      eulerOrder: profile.eulerOrder
    })
    const pelvisAfter = [...reFkPelvis.values()].find((b) => b.boneName === 'pelvis')!
    const directFk = buildBaseFkState({
      doc: expanded.doc,
      clip: baseClip,
      timeSec: 0.25,
      vars: {},
      profile,
      basePoses: pelvisStart
    })
    const legSnap = snapshotGroundedLegTargets(expanded.doc, expanded.rigMeta, directFk.fkMap)
    const directFbik = prepareFbikSession({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      eulerOrder: directFk.eulerOrder,
      basePoses: pelvisStart
    })
    const directRes = solveFullBodyIk(
      directFbik.rigCtx,
      [
        {
          boneName: 'pelvis',
          targetPos: pelvisTarget,
          pinTranslation: true,
          chainLength: 0,
          weight: 1
        },
        {
          boneName: '__ik_tip_left_leg',
          targetPos: legSnap.get('left_leg')!,
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          floorY: 0,
          pinRotation: true,
          weight: 1
        },
        {
          boneName: '__ik_tip_right_leg',
          targetPos: legSnap.get('right_leg')!,
          solverMode: 'two_bone',
          chainLength: 2,
          poleVector: [0, 0, -1],
          floorY: 0,
          pinRotation: true,
          weight: 1
        }
      ],
      { workspace: directFbik.workspace, maxIterations: 32, tolerance: 1e-3, groundY: 0 }
    )
    const pIdx = directFbik.rigCtx.pelvisBoneIndex
    expect(
      Math.hypot(
        pelvisAfter.worldPos[0] - directRes.worldPos[pIdx * 3]!,
        pelvisAfter.worldPos[1] - directRes.worldPos[pIdx * 3 + 1]!,
        pelvisAfter.worldPos[2] - directRes.worldPos[pIdx * 3 + 2]!
      )
    ).toBeLessThan(1e-3)

    overlay.dispose()
    graph.dispose()
  })

  it('preserves stanceBasePose.boneOffsets across deformation mode switches, enforces submode canBend, prompts DQS->rigid on .bend.geo.json export, and surfaces flat_bake_torso_step_diff', async () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const projectId = ref<string | null>('proj_state_guard')
    const submode = ref<EditorSubmode>('model')
    const activeRel = ref<string | null>('rp/models/entity/steve.geo.json')
    const sourceDoc = ref<SceneDocument | null>(steve)
    const clip: AnimationClip = {
      ...makeEmptyClip('clip_guard', 'animation.steve.guard'),
      tracks: [
        {
          boneName: 'waist',
          channel: 'rotation',
          keyframes: [
            {
              id: 'w0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [12, 18, 0] }]
            }
          ]
        },
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'c0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [10, 15, 0] }]
            }
          ]
        }
      ]
    }
    const clips = ref<readonly AnimationClip[]>([clip])

    const scope = effectScope()
    let layers!: ReturnType<typeof useAnimLayers>
    let rig!: ReturnType<typeof useRigPhysics>
    scope.run(() => {
      layers = useAnimLayers(ref('tab_guard_1'))
      rig = useRigPhysics({
        projectId,
        submode,
        sourceDoc: computed(() => sourceDoc.value),
        profile: computed(() => getFormatProfile('bedrock_entity')),
        clips: computed(() => clips.value),
        canEditModel: computed(() => true),
        activeRelativePath: computed(() => activeRel.value),
        resolvedModelRelativePath: computed(() => null),
        rigSource: computed<PreviewRigSourceLike>(() => ({ kind: 'none' })),
        externalModelText: computed(() => null),
        getSelectedNodeIds: () => [],
        onSelectNodes: () => {},
        combatFramesByClip: layers.combatFramesByClip,
        hydrateCombatFrames: layers.hydrateCombatFrames,
        exportCombatFramesMap: layers.exportCombatFramesMap
      })
    })
    await vi.waitFor(() => expect(rig.loadingSidecar.value).toBe(false))

    // 1. model 子模式下 canBend === false，并给出切换动画模式提示与一键切换能力
    expect(rig.canBend.value).toBe(false)
    expect(rig.bendRequiresAnimMode.value).toBe(true)
    expect(rig.bendAvailableReason.value).toContain('rigBendAnimModeOnly')
    rig.switchToAnimationMode()
    await nextTick()
    expect(submode.value).toBe('animation')
    expect(rig.canBend.value).toBe(true)
    expect(rig.bendRequiresAnimMode.value).toBe(false)
    expect(rig.bendAvailableReason.value).toBe('')

    // 2. 捕获并保留 stanceBasePose.boneOffsets：切换形变模式/躯干拆分/环数/重叠均不得清空偏移
    rig.setBendConfig({
      enabled: true,
      deformationMode: 'flexible_dqs',
      splitTorso: true,
      torsoSplitMode: 'three_seg',
      dqsRingCount: 7
    })
    await nextTick()
    const customOffsets = {
      head: { rotation: [8, -12, 0] as Vec3 },
      chest: { rotation: [5, 10, 0] as Vec3 }
    }
    rig.setStanceBasePose(
      { enabled: true, squatDepth: 0.45, armBend: 0.3, boneOffsets: customOffsets },
      { recomputeFromDepth: false }
    )
    await nextTick()

    for (const patch of [
      { deformationMode: 'rigid_approx' as const },
      { torsoSplitMode: 'two_seg_legacy' as const },
      { torsoSplitMode: 'three_seg' as const },
      { adaptiveSeamOverlap: true, seamOverlap: 2.6 },
      { deformationMode: 'flexible_dqs' as const, dqsRingCount: 8 as const }
    ]) {
      rig.setBendConfig(patch)
      await nextTick()
      expect(rig.stanceBasePose.value.boneOffsets).toEqual(customOffsets)
    }

    // 3. 真正切换模型资产时，activeAssetIdentity 变化并加载/重置新资产状态
    const prevIdentity = rig.activeAssetIdentity.value
    activeRel.value = 'rp/models/entity/alex.geo.json'
    sourceDoc.value = buildProceduralPlayerRigDocument('alex')
    await nextTick()
    await vi.waitFor(() => expect(rig.loadingSidecar.value).toBe(false))
    expect(rig.activeAssetIdentity.value).not.toBe(prevIdentity)
    expect(rig.stanceBasePose.value.boneOffsets).toEqual({})

    // 4. flexible_dqs 下导出 .bend.geo.json：取消时维持 DQS 不导出；确认后切为 rigid_approx 并导出
    rig.setBendConfig({
      enabled: true,
      deformationMode: 'flexible_dqs',
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    await nextTick()
    rigApiMocks.confirm.mockResolvedValueOnce(false)
    expect(await rig.exportBendGeo()).toBeNull()
    expect(rigApiMocks.exportBendGeo).not.toHaveBeenCalled()
    expect(rig.bendConfig.value.deformationMode).toBe('flexible_dqs')

    rigApiMocks.confirm.mockResolvedValueOnce(true)
    rigApiMocks.exportBendGeo.mockResolvedValueOnce(
      ok({ relativePath: 'rp/models/entity/alex.bend.geo.json', byteLength: 512 })
    )
    const exportedPath = await rig.exportBendGeo()
    expect(exportedPath).toBe('rp/models/entity/alex.bend.geo.json')
    expect(rigApiMocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tone: 'warning',
        title: 'studioEditor.modelAnim.tools.bendExportDqsSwitchTitle',
        content: 'studioEditor.modelAnim.tools.bendExportDqsSwitchDesc',
        positiveText: 'studioEditor.modelAnim.tools.bendExportDqsSwitchConfirm'
      })
    )
    expect(rig.bendConfig.value.deformationMode).toBe('rigid_approx')

    // 5. flat_bake_torso_step_diff 非阻断告警与 GeckoLib4 诊断键映射
    const palFlat = prepareClipForTargetExport(clip, {
      target: 'pal',
      sourceDoc: rig.effectiveRenderDoc.value
    })
    expect(
      palFlat.diagnostics.some(
        (d) => d.code === 'flat_bake_torso_step_diff' && d.severity === 'warning'
      )
    ).toBe(true)
    const b6Unbaked = prepareClipForTargetExport(clip, {
      target: 'bedrock_6',
      sourceDoc: rig.effectiveRenderDoc.value,
      bakeHierarchyToFlat: false
    })
    expect(b6Unbaked.diagnostics.some((d) => d.code === 'flat_bake_torso_step_diff')).toBe(true)
    expect(
      resolveExportDiagnosticMessage(
        { severity: 'warning', code: 'flat_bake_torso_step_diff', message: 'raw' },
        (k) => k
      )
    ).toBe('exportWarnFlatTorsoStepDiff')
    expect(
      resolveExportDiagnosticMessage(
        { severity: 'warning', code: 'geckolib_uv_rotation_unsupported', message: 'raw' },
        (k) => k
      )
    ).toBe('exportWarnGeckolibUvRotation')
    expect(
      resolveExportDiagnosticMessage(
        { severity: 'warning', code: 'geckolib_display_slots_not_in_geo', message: 'raw' },
        (k) => k
      )
    ).toBe('exportWarnGeckolibDisplaySlots')

    // 6. rig-ui-bindings 透传 bendConfig、deformationMode 与 switchToAnimMode
    const extInput = createViewportExtensionsInput({
      animLayers: layers,
      controllerPreview: {
        movingGround: ref({ enabled: false, speed: 4, angleDeg: 0 }),
        numericMolangVars: ref({}),
        activeLayers: ref([]),
        stepTick: vi.fn()
      } as unknown as Parameters<typeof createViewportExtensionsInput>[0]['controllerPreview'],
      rigPhysics: rig,
      onSuggestUnlockPosition: vi.fn()
    })
    expect(extInput.bendConfig).toBe(rig.bendConfig)

    const mockVp = {
      tabState: ref({ selectedNodeIds: [], timeline: { clipId: clip.id, currentTime: 0 } }),
      molangVars: ref({})
    } as unknown as Parameters<typeof buildRigUiBindings>[0]['vp']
    const uiBindings = buildRigUiBindings({
      props: { projectId: 'proj_state_guard', projectFiles: [] },
      session: {
        doc: ref(steve),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([clip]),
        commitClips: vi.fn()
      } as unknown as Parameters<typeof buildRigUiBindings>[0]['session'],
      vp: mockVp,
      rigPhysics: rig
    })
    uiBindings.updateRigOverlay({ deformationMode: 'flexible_dqs' })
    expect(uiBindings.rigOverlay.value.deformationMode).toBe('flexible_dqs')
    submode.value = 'model'
    await nextTick()
    expect(uiBindings.rigDrawerProps.value.canBend).toBe(false)
    expect(uiBindings.rigDrawerProps.value.canSwitchToAnimMode).toBe(true)
    uiBindings.rigDrawerEvents.switchToAnimMode()
    await nextTick()
    expect(submode.value).toBe('animation')
    expect(uiBindings.rigDrawerProps.value.canBend).toBe(true)

    // 7. 程序化滑块生成的战斗站姿在 6 骨 -> 14 骨拓扑扩展时自动重算（不残留旧单段偏移），而自定义捕获姿态仍保持不变
    rig.setBendConfig({ enabled: false, splitTorso: false })
    await nextTick()
    rig.setStanceBasePose({ enabled: true, squatDepth: 0.5, armBend: 0.3, boneOffsets: {} })
    await nextTick()
    const beforeExpandKeys = Object.keys(rig.stanceBasePose.value.boneOffsets)
    expect(beforeExpandKeys.length).toBeGreaterThan(0)
    expect(beforeExpandKeys).not.toContain('pelvis')
    rig.setBendConfig({ enabled: true, splitTorso: true, torsoSplitMode: 'three_seg' })
    await nextTick()
    const afterExpandKeys = Object.keys(rig.stanceBasePose.value.boneOffsets)
    expect(afterExpandKeys).toContain('pelvis')
    expect(afterExpandKeys.length).toBeGreaterThan(beforeExpandKeys.length)

    scope.stop()
  })

  it('支持通过视口叠加层直接拖拽 chest_aim、head_aim 与 pelvis_aim 并同步写入腰/胸/头/骨盆关键帧', () => {
    const alex = buildProceduralPlayerRigDocument('alex')
    const profile = getFormatProfile('bedrock_entity')
    const expanded = expandSingleSegmentBendRig(alex, inferRigPhysicsMeta(alex, profile), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const graph = buildSceneGraphController(expanded.doc, { profile, viewportMode: 'solid' })
    const overlay = createIkRigOverlay()
    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      graph,
      poseEpoch: 1,
      config: { ikEnabled: true, showPoleVectors: true, showJointLimits: false }
    })

    const baseClip: AnimationClip = {
      id: 'clip_direct_handles',
      name: 'direct_handles',
      loop: 'once',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [],
      effects: []
    }
    let committedClips: readonly AnimationClip[] = [baseClip]
    const hook = createIkDragOverlayHook({
      getOverlay: () => overlay,
      getDoc: () => expanded.doc,
      getRigMeta: () => expanded.rigMeta,
      getProfile: () => profile,
      getClips: () => committedClips,
      getClipId: () => baseClip.id,
      getCurrentTime: () => 0.25,
      getVars: () => ({}),
      getIkEnabled: () => true,
      onPreviewClips: (next) => {
        if (next) committedClips = next
      },
      onCommitClips: (next) => {
        committedClips = next
      }
    })

    const findHandlePos = (kind: string, twistMode = false): Vec3 => {
      let found: Vec3 | null = null
      overlay.root.traverse((o) => {
        const h = o.userData?.ikHit as
          { kind?: string; twistMode?: boolean; worldPos?: Vec3 } | undefined
        if (!found && h?.kind === kind && Boolean(h.twistMode) === twistMode && h.worldPos) {
          found = h.worldPos
        }
      })
      expect(found, `handle ${kind} (twist=${twistMode})`).not.toBeNull()
      return found!
    }

    const dragHandle = (pos: Vec3, delta: Vec3, shiftKey = false) => {
      const startRay = new THREE.Ray(
        new THREE.Vector3(pos[0], pos[1], pos[2] - 20),
        new THREE.Vector3(0, 0, 1)
      )
      const moveRay = new THREE.Ray(
        new THREE.Vector3(pos[0] + delta[0], pos[1] + delta[1], pos[2] + delta[2] - 20),
        new THREE.Vector3(0, 0, 1)
      )
      expect(
        hook.beginDrag({ ray: startRay, slotIndex: 0, shiftKey, ctrlKey: false, altKey: false })
      ).toBe(true)
      hook.updateDrag({ ray: moveRay, slotIndex: 0, shiftKey, ctrlKey: false, altKey: false })
      hook.commitDrag({ ray: moveRay, slotIndex: 0, shiftKey, ctrlKey: false, altKey: false })
    }

    // 1. 拖拽胸口琥珀导向柄 -> 写入 waist 与 chest 旋转关键帧
    dragHandle(findHandlePos('chest_aim', false), [5, 1, 0])
    const afterChest = committedClips[0]!
    expect(afterChest.tracks.some((t) => t.boneName === 'chest' && t.channel === 'rotation')).toBe(
      true
    )
    expect(afterChest.tracks.some((t) => t.boneName === 'waist' && t.channel === 'rotation')).toBe(
      true
    )

    // 2. 拖拽头部紫准星 -> 写入 head 旋转关键帧
    committedClips = [baseClip]
    dragHandle(findHandlePos('head_aim', false), [6, 2, 0])
    const afterHead = committedClips[0]!
    expect(afterHead.tracks.some((t) => t.boneName === 'head' && t.channel === 'rotation')).toBe(
      true
    )

    // 3. 拖拽骨盆前向扭胯柄 -> 写入 pelvis 旋转关键帧且不漂移 pelvis 位移
    committedClips = [baseClip]
    dragHandle(findHandlePos('pelvis_aim', false), [4, 0, 0])
    const afterPelvisAim = committedClips[0]!
    expect(
      afterPelvisAim.tracks.some((t) => t.boneName === 'pelvis' && t.channel === 'rotation')
    ).toBe(true)
    expect(
      afterPelvisAim.tracks.some((t) => t.boneName === 'pelvis' && t.channel === 'position')
    ).toBe(false)

    overlay.dispose()
    graph.dispose()
  })
})

describe('桌面端 FBIK 隔离边界、180° 局部极向量、直腿激活与弹性回正验收', () => {
  function setupOverlayDragHarness(opts: {
    readonly clip?: AnimationClip
    readonly fbikMode?: boolean
    readonly torsoFollow?: boolean
    readonly torsoFollowStiffness?: number
    readonly headLookAt?: boolean
    readonly pinnedChainIds?: ReadonlySet<string>
  }) {
    const steve = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve, profile), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const initialClip = opts.clip ?? makeEmptyClip('clip_accept', 'animation.accept')
    let committedClips: readonly AnimationClip[] = [initialClip]
    let previewClips: readonly AnimationClip[] | null = null
    let committedPole: { readonly chainId: string; readonly pole: Vec3 } | null = null

    const graph = buildSceneGraphController(expanded.doc, { profile, viewportMode: 'solid' })
    const poses = evaluateClipPoses(initialClip, 0.25, { doc: expanded.doc, profile })
    applyEvaluatedPosesToGraph(graph, poses)
    graph.root.updateMatrixWorld(true)

    const overlay = createIkRigOverlay()
    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      graph,
      poseEpoch: 1,
      config: { ikEnabled: true, showPoleVectors: true, showJointLimits: false },
      pinnedChainIds: opts.pinnedChainIds
    })

    const hook = createIkDragOverlayHook({
      getOverlay: () => overlay,
      getDoc: () => expanded.doc,
      getRigMeta: () => expanded.rigMeta,
      getProfile: () => profile,
      getClips: () => previewClips ?? committedClips,
      getClipId: () => initialClip.id,
      getCurrentTime: () => 0.25,
      getVars: () => ({}),
      getIkEnabled: () => true,
      getFbikMode: () => opts.fbikMode ?? false,
      getTorsoFollow: () => opts.torsoFollow ?? false,
      getTorsoFollowStiffness: () => opts.torsoFollowStiffness ?? 0.2,
      getHeadLookAt: () => opts.headLookAt ?? false,
      getPinnedChainIds: () => opts.pinnedChainIds ?? new Set<string>(),
      onPreviewClips: (next) => {
        previewClips = next
      },
      onCommitClips: (next) => {
        committedClips = next
        previewClips = null
      },
      onCommitPoleVector: (chainId, pole) => {
        committedPole = { chainId, pole }
      }
    })

    const findPosByKind = (kind: string, chainId?: string): Vec3 => {
      let found: Vec3 | null = null
      overlay.root.traverse((o) => {
        const h = o.userData?.ikHit as
          { kind?: string; chainId?: string; twistMode?: boolean; worldPos?: Vec3 } | undefined
        if (
          !found &&
          h?.kind === kind &&
          !h.twistMode &&
          (!chainId || h.chainId === chainId) &&
          h.worldPos
        ) {
          found = h.worldPos
        }
      })
      expect(found, `missing handle ${kind}:${chainId ?? ''}`).not.toBeNull()
      return found!
    }

    return {
      doc: expanded.doc,
      meta: expanded.rigMeta,
      profile,
      graph,
      overlay,
      hook,
      findPosByKind,
      getCommittedClip: () => committedClips[0]!,
      getPreviewClip: () => (previewClips ?? committedClips)[0]!,
      getCommittedPole: () => committedPole,
      dispose: () => {
        overlay.dispose()
        graph.dispose()
      }
    }
  }

  it('严格隔离 head_aim、chest_aim 与单肢体拖拽（零跨区关键帧污染）', () => {
    const posedArmClip: AnimationClip = {
      ...makeEmptyClip('clip_iso', 'animation.iso'),
      tracks: [
        {
          boneName: 'leftArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'la0',
              time: 0.25,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [-30, 15, 0] }]
            }
          ]
        }
      ]
    }

    // 1. head_aim：仅写入 head 轨道，不修改 waist / chest / pelvis / 四肢
    const hHead = setupOverlayDragHarness({ clip: posedArmClip, fbikMode: true })
    const headPos = hHead.findPosByKind('head_aim')
    const headRay0 = new THREE.Ray(
      new THREE.Vector3(headPos[0], headPos[1], headPos[2] - 20),
      new THREE.Vector3(0, 0, 1)
    )
    const headRay1 = new THREE.Ray(
      new THREE.Vector3(headPos[0] + 6, headPos[1] + 2, headPos[2] - 20),
      new THREE.Vector3(0, 0, 1)
    )
    expect(hHead.hook.beginDrag(makeDragCtx(headRay0))).toBe(true)
    hHead.hook.updateDrag(makeDragCtx(headRay1))
    hHead.hook.commitDrag(makeDragCtx(headRay1))
    const afterHead = hHead.getCommittedClip()
    expect(afterHead.tracks.map((t) => t.boneName).sort()).toEqual(['head', 'leftArm'])
    hHead.dispose()

    // 2. chest_aim：仅写入 waist + chest，不写入 pelvis 或未锁定的双腿
    const hChest = setupOverlayDragHarness({ clip: posedArmClip, fbikMode: true })
    const chestPos = hChest.findPosByKind('chest_aim')
    const chestRay0 = new THREE.Ray(
      new THREE.Vector3(chestPos[0], chestPos[1], chestPos[2] - 20),
      new THREE.Vector3(0, 0, 1)
    )
    const chestRay1 = new THREE.Ray(
      new THREE.Vector3(chestPos[0] + 5, chestPos[1] + 1, chestPos[2] - 20),
      new THREE.Vector3(0, 0, 1)
    )
    expect(hChest.hook.beginDrag(makeDragCtx(chestRay0))).toBe(true)
    hChest.hook.updateDrag(makeDragCtx(chestRay1))
    hChest.hook.commitDrag(makeDragCtx(chestRay1))
    const afterChest = hChest.getCommittedClip()
    const chestBones = new Set(afterChest.tracks.map((t) => t.boneName))
    expect(chestBones.has('chest')).toBe(true)
    expect(chestBones.has('waist')).toBe(true)
    expect(chestBones.has('pelvis')).toBe(false)
    expect(chestBones.has('leftLeg')).toBe(false)
    expect(chestBones.has('rightLeg')).toBe(false)
    hChest.dispose()

    // 3. 单臂拖拽（fbikMode=true, torsoFollow=false）：仅写入右臂 2 骨，不动左臂或脊柱/骨盆/双腿
    const hArm = setupOverlayDragHarness({
      clip: posedArmClip,
      fbikMode: true,
      torsoFollow: false
    })
    const armPos = hArm.findPosByKind('effector', 'right_arm')
    expect(hArm.hook.beginDrag(makeDragCtx(makeHitRay(armPos)))).toBe(true)
    hArm.hook.updateDrag(makeDragCtx(makeHitRay([armPos[0] - 4, armPos[1] + 5, armPos[2] - 4])))
    hArm.hook.commitDrag(makeDragCtx(makeHitRay([armPos[0] - 4, armPos[1] + 5, armPos[2] - 4])))
    const afterArm = hArm.getCommittedClip()
    expect(new Set(afterArm.tracks.map((t) => t.boneName))).toEqual(
      new Set(['leftArm', 'rightArm', 'rightForearm'])
    )
    hArm.dispose()
  })

  it('直腿站姿点击激活 pelvis（零位移）产生 0 屈膝与 0 骨盆跳变', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve, profile), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const graph = buildSceneGraphController(expanded.doc, { profile, viewportMode: 'solid' })
    const overlay = createIkRigOverlay()
    const clip = makeEmptyClip('clip_stand', 'animation.stand')
    overlay.sync({
      active: true,
      displayModeActive: false,
      hideHelpers: false,
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      graph,
      poseEpoch: 1,
      config: { ikEnabled: true, showPoleVectors: true, showJointLimits: false }
    })

    let pelvisPos: Vec3 = [0, 12, 0]
    overlay.root.traverse((o) => {
      const h = o.userData?.ikHit as { kind?: string; worldPos?: Vec3 } | undefined
      if (h?.kind === 'pelvis' && h.worldPos) pelvisPos = h.worldPos
    })
    const directOverlay = {
      root: overlay.root,
      sync: overlay.sync,
      dispose: overlay.dispose,
      pickHandle: () =>
        ({
          kind: 'pelvis',
          chainId: '__pelvis__',
          effectorBone: 'pelvis',
          worldPos: pelvisPos
        }) as unknown as IkRigHandleHit
    }
    let preview: readonly AnimationClip[] | null = null
    let committed: readonly AnimationClip[] = [clip]
    const hook = createIkDragOverlayHook({
      getOverlay: () => directOverlay,
      getDoc: () => expanded.doc,
      getRigMeta: () => expanded.rigMeta,
      getProfile: () => profile,
      getClips: () => preview ?? committed,
      getClipId: () => clip.id,
      getCurrentTime: () => 0,
      getVars: () => ({}),
      getIkEnabled: () => true,
      onPreviewClips: (next) => {
        preview = next
      },
      onCommitClips: (next) => {
        committed = next
        preview = null
      }
    })

    expect(hook.beginDrag(makeDragCtx(makeHitRay(pelvisPos)))).toBe(true)
    hook.updateDrag(makeDragCtx(makeHitRay(pelvisPos)))
    hook.commitDrag(makeDragCtx(makeHitRay(pelvisPos)))
    const out = committed[0]!
    const pelvisPosTrack = out.tracks.find(
      (t) => t.boneName === 'pelvis' && t.channel === 'position'
    )
    const pelvisDelta = (pelvisPosTrack?.keyframes[0]?.dataPoints[0]?.pre as Vec3) ?? [0, 0, 0]
    expect(Math.hypot(pelvisDelta[0], pelvisDelta[1], pelvisDelta[2])).toBeLessThan(1e-3)
    for (const legBone of ['leftLeg', 'leftShin', 'rightLeg', 'rightShin']) {
      const tr = out.tracks.find((t) => t.boneName === legBone && t.channel === 'rotation')
      const rot = (tr?.keyframes[0]?.dataPoints[0]?.pre as Vec3) ?? [0, 0, 0]
      expect(Math.hypot(rot[0], rot[1], rot[2])).toBeLessThan(1e-2)
    }

    overlay.dispose()
    graph.dispose()
  })

  it('躯干与骨盆旋转 180° 后极向量保持局部解剖朝向，拖动极向量柄回写至局部空间', () => {
    const rot180Clip: AnimationClip = {
      ...makeEmptyClip('clip_rot180', 'animation.rot180'),
      tracks: [
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'c180',
              time: 0.25,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 180, 0] }]
            }
          ]
        },
        {
          boneName: 'pelvis',
          channel: 'rotation',
          keyframes: [
            {
              id: 'p180',
              time: 0.25,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 180, 0] }]
            }
          ]
        }
      ]
    }
    const h = setupOverlayDragHarness({ clip: rot180Clip, fbikMode: false })
    // 1. chest 旋转 180° 后，右臂极向量句柄应位于角色当前胸口后方（此时 world +Z，因为 pelvis*chest 累计 360° -> 注意测试骨盆与胸共转或单独转）
    // 单独检查拖拽极向量柄：在参考系下拖拽后写入的 poleVector 应是局部坐标
    const armPolePos = h.findPosByKind('pole', 'right_arm')
    expect(h.hook.beginDrag(makeDragCtx(makeHitRay(armPolePos)))).toBe(true)
    const draggedPolePos: Vec3 = [armPolePos[0] + 2, armPolePos[1], armPolePos[2]]
    h.hook.updateDrag(makeDragCtx(makeHitRay(draggedPolePos)))
    h.hook.commitDrag(makeDragCtx(makeHitRay(draggedPolePos)))
    const committedPole = h.getCommittedPole()
    expect(committedPole?.chainId).toBe('right_arm')
    expect(Math.hypot(...committedPole!.pole)).toBeCloseTo(1, 3)
    h.dispose()

    // 仅 chest 旋转 180°（骨盆 0°）：右臂世界极向量（肘朝向）落向 world -Z
    const chestOnly180: AnimationClip = {
      ...makeEmptyClip('clip_c180', 'animation.c180'),
      tracks: [
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'co180',
              time: 0.25,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 180, 0] }]
            }
          ]
        }
      ]
    }
    const hChest180 = setupOverlayDragHarness({ clip: chestOnly180, fbikMode: false })
    const effHit = hChest180.findPosByKind('effector', 'right_arm')
    expect(hChest180.hook.beginDrag(makeDragCtx(makeHitRay(effHit)))).toBe(true)
    hChest180.hook.updateDrag(makeDragCtx(makeHitRay([effHit[0], effHit[1] + 5, effHit[2] + 3])))
    hChest180.hook.commitDrag(makeDragCtx(makeHitRay([effHit[0], effHit[1] + 5, effHit[2] + 3])))
    const resPoses = evaluateClipPoses(hChest180.getCommittedClip(), 0.25, {
      doc: hChest180.doc,
      profile: hChest180.profile
    })
    const resFk = solveSceneForwardKinematics(hChest180.doc, {
      poses: resPoses,
      eulerOrder: hChest180.profile.eulerOrder
    })
    const elbow = [...resFk.values()].find((b) => b.boneName === 'rightForearm')!
    expect(elbow.worldPos[2]).toBeLessThan(-0.3)
    hChest180.dispose()
  })

  it('开启 torsoFollow 拖拽超出 88% 触发脊柱跟转，同次拖拽回缩手臂自动回正脊柱且大范围扫掠无翻转', () => {
    const h = setupOverlayDragHarness({
      fbikMode: true,
      torsoFollow: true,
      torsoFollowStiffness: 0.2
    })
    const armHit = h.findPosByKind('effector', 'right_arm')
    expect(h.hook.beginDrag(makeDragCtx(makeHitRay(armHit)))).toBe(true)

    // 1. 远拉触发躯干随动
    const farTarget: Vec3 = [armHit[0] - 18, armHit[1] + 10, armHit[2]]
    h.hook.updateDrag(makeDragCtx(makeHitRay(farTarget)))
    const pulledClip = h.getPreviewClip()
    const pulledChest = pulledClip.tracks.find((t) => t.boneName === 'chest')?.keyframes[0]
      ?.dataPoints[0]?.pre as Vec3
    expect(Math.hypot(pulledChest[0], pulledChest[1], pulledChest[2])).toBeGreaterThan(8)

    // 2. 同次拖拽中大范围弧线扫掠后缩回 88% 死区内（[armHit.x, armHit.y + 4, armHit.z]），验证连续帧物理姿态无 180° 翻转且脊柱自动弹性回正
    const retractTarget: Vec3 = [armHit[0], armHit[1] + 4, armHit[2]]
    let prevArmEuler: Vec3 | null = null
    for (let s = 1; s <= 24; s++) {
      const t = s / 24
      const pt: Vec3 = [
        farTarget[0] * (1 - t) + retractTarget[0] * t,
        farTarget[1] * (1 - t) + retractTarget[1] * t + Math.sin(t * Math.PI) * 6,
        farTarget[2] * (1 - t) + retractTarget[2] * t
      ]
      h.hook.updateDrag(makeDragCtx(makeHitRay(pt)))
      const curArm = h.getPreviewClip().tracks.find((tr) => tr.boneName === 'rightArm')
        ?.keyframes[0]?.dataPoints[0]?.pre as Vec3
      if (prevArmEuler) {
        const qCur = quatFromEuler(curArm, h.profile.eulerOrder)
        const qPrev = quatFromEuler(prevArmEuler, h.profile.eulerOrder)
        const qDelta = quatNormalize(
          quatMultiply(qCur, [-qPrev[0], -qPrev[1], -qPrev[2], qPrev[3]])
        )
        const degDelta = (2 * Math.acos(Math.min(1, Math.abs(qDelta[3]))) * 180) / Math.PI
        expect(degDelta).toBeLessThan(60)
        expect(
          Math.max(
            Math.abs(curArm[0] - prevArmEuler[0]),
            Math.abs(curArm[1] - prevArmEuler[1]),
            Math.abs(curArm[2] - prevArmEuler[2])
          )
        ).toBeLessThan(180)
      }
      prevArmEuler = curArm
    }
    h.hook.commitDrag(makeDragCtx(makeHitRay(retractTarget)))

    const recovered = h.getCommittedClip()
    const recChest = recovered.tracks.find((t) => t.boneName === 'chest')?.keyframes[0]
      ?.dataPoints[0]?.pre as Vec3
    const recWaist = recovered.tracks.find((t) => t.boneName === 'waist')?.keyframes[0]
      ?.dataPoints[0]?.pre as Vec3
    expect(Math.hypot(recChest[0], recChest[1], recChest[2])).toBeLessThan(1.0)
    expect(Math.hypot(recWaist[0], recWaist[1], recWaist[2])).toBeLessThan(1.0)
    h.dispose()
  })

  it('chest_move 居中琥珀球零跳变激活、Alt+Left 不被平移劫持、默认协同骨盆双腿/钉手隔离与 Alt 锁骨盆双腿及 Alt+R 仅回正中轴', () => {
    const h = setupOverlayDragHarness({ fbikMode: true, pinnedChainIds: new Set(['left_arm']) })
    let chestMoveMesh: THREE.Mesh | null = null
    let chestMoveHit: IkRigHandleHit | null = null
    h.overlay.root.traverse((o) => {
      const hit = o.userData?.ikHit as IkRigHandleHit | undefined
      if (hit?.kind === 'chest_move' && o instanceof THREE.Mesh) {
        chestMoveMesh = o
        chestMoveHit = hit
      }
    })
    expect(chestMoveMesh).not.toBeNull()
    expect(chestMoveMesh!.geometry).toBeInstanceOf(THREE.SphereGeometry)
    expect(chestMoveHit!.chainId).toBe('__chest_move__')
    expect(chestMoveHit!.aimOffset).toBeDefined()

    const anchorPos = chestMoveHit!.worldPos
    let chestRingWorldPos: Vec3 | null = null
    h.overlay.root.traverse((o) => {
      const hit = o.userData?.ikHit as IkRigHandleHit | undefined
      if (hit?.kind === 'chest_aim' && hit.twistMode && o instanceof THREE.Mesh) {
        chestRingWorldPos = [o.position.x, o.position.y, o.position.z]
      }
    })
    expect(chestRingWorldPos).not.toBeNull()
    expect(
      Math.hypot(
        anchorPos[0] - chestRingWorldPos![0],
        anchorPos[1] - chestRingWorldPos![1],
        anchorPos[2] - chestRingWorldPos![2]
      )
    ).toBeLessThan(1e-4)

    // 1. resolvePointerDragMode：Alt+Left 命中 IK 手柄时走 overlay 并透传 altKey，空白处才走 pan
    const beginDragSpy = vi.fn((ctx: { readonly altKey?: boolean }) => Boolean(ctx.altKey))
    const mkHost = (beginDrag: (ctx: { readonly altKey?: boolean }) => boolean) =>
      ({
        getTabState: () => ({ selectedNodeIds: [] }),
        getControls: () => ({ activeCamera: new THREE.PerspectiveCamera(45, 1, 0.1, 100) }),
        getGizmo: () => ({ pickAxis: () => null, beginDrag: () => false }),
        getOverlayHook: () => ({
          beginDrag,
          updateDrag: () => true,
          commitDrag: () => {},
          cancelDrag: () => {}
        })
      }) as unknown as Parameters<typeof resolvePointerDragMode>[0]
    const slotRect = {
      id: 'main',
      index: 0,
      x: 0,
      y: 0,
      cssLeft: 0,
      cssTop: 0,
      width: 400,
      height: 300,
      aspect: 4 / 3,
      defaultPreset: 'free' as const
    }
    expect(
      resolvePointerDragMode(mkHost(beginDragSpy), {
        slot: slotRect,
        coords: { x: 200, y: 150 },
        e: { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: true }
      })
    ).toBe('overlay')
    expect(beginDragSpy).toHaveBeenCalledWith(expect.objectContaining({ altKey: true }))
    expect(
      resolvePointerDragMode(
        mkHost(() => false),
        {
          slot: slotRect,
          coords: { x: 200, y: 150 },
          e: { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: true }
        }
      )
    ).toBe('pan')

    // 2. 零位移激活 chest_move（斜上方射线命中居中琥珀球）：全骨增量 < 1e-4（零跳变）
    const makeCoreRay = (pos: Vec3): THREE.Ray => {
      const origin = new THREE.Vector3(pos[0], pos[1] + 2.5, pos[2] + 6)
      const dir = new THREE.Vector3(pos[0], pos[1], pos[2]).sub(origin).normalize()
      return new THREE.Ray(origin, dir)
    }
    const makeDragRay = (pos: Vec3): THREE.Ray =>
      new THREE.Ray(
        new THREE.Vector3(pos[0], pos[1], anchorPos[2] + 12),
        new THREE.Vector3(0, 0, -1)
      )
    expect(h.overlay.pickHandle(makeCoreRay(anchorPos))?.kind).toBe('chest_move')

    const hZero = setupOverlayDragHarness({ fbikMode: true })
    expect(hZero.hook.beginDrag(makeDragCtx(makeCoreRay(anchorPos)))).toBe(true)
    hZero.hook.updateDrag(makeDragCtx(makeCoreRay(anchorPos)))
    for (const tr of hZero.getPreviewClip().tracks) {
      const v = (tr.keyframes[0]?.dataPoints[0]?.pre ?? [0, 0, 0]) as Vec3
      expect(Math.hypot(v[0], v[1], v[2])).toBeLessThan(1e-4)
    }
    hZero.dispose()

    // 3. Alt 模式拖拽：仅胸腰弯曲，pelvis 与所有腿部轨道绝对不动，未钉右臂不写入轨道
    expect(h.hook.beginDrag({ ...makeDragCtx(makeCoreRay(anchorPos)), altKey: true })).toBe(true)
    const pullTarget: Vec3 = [anchorPos[0] + 6, anchorPos[1] - 4, anchorPos[2] - 8]
    h.hook.updateDrag({ ...makeDragCtx(makeDragRay(pullTarget)), altKey: true })
    const altClip = h.getPreviewClip()
    expect(altClip.tracks.find((t) => t.boneName === 'pelvis')).toBeUndefined()
    for (const legName of [
      'leftLeg',
      'leftShin',
      'leftFoot',
      'rightLeg',
      'rightShin',
      'rightFoot'
    ]) {
      expect(altClip.tracks.find((t) => t.boneName === legName)).toBeUndefined()
    }
    for (const rArmName of ['rightArm', 'rightForearm', 'rightHand']) {
      expect(altClip.tracks.find((t) => t.boneName === rArmName)).toBeUndefined()
    }
    const altChest = altClip.tracks.find((t) => t.boneName === 'chest' && t.channel === 'rotation')
      ?.keyframes[0]?.dataPoints[0]?.pre as Vec3 | undefined
    expect(altChest).toBeDefined()
    expect(Math.hypot(altChest![0], altChest![1], altChest![2])).toBeGreaterThan(1)

    // 4. 默认模式大位移牵引：溢出到 pelvis 位移、带动未钉双腿屈曲，同时钉住左手腕保持世界锚点、未钉右臂不写入轨道
    const leftArmChain = h.meta.ikChains.find((c) => c.id === 'left_arm')!
    const initPoses = evaluateClipPoses(makeEmptyClip('c0', 'c0'), 0.25, {
      doc: h.doc,
      profile: h.profile
    })
    const initFk = solveSceneForwardKinematics(h.doc, {
      poses: initPoses,
      eulerOrder: h.profile.eulerOrder
    })
    const initLeftHand = resolveChainDistalEndPos(h.doc, initFk, leftArmChain)!
    const bigPull: Vec3 = [anchorPos[0] + 4, anchorPos[1] - 8, anchorPos[2] - 7]
    h.hook.updateDrag({ ...makeDragCtx(makeDragRay(bigPull)), altKey: false })
    h.hook.commitDrag({ ...makeDragCtx(makeDragRay(bigPull)), altKey: false })

    const committed = h.getCommittedClip()
    const pelvisPosTr = committed.tracks.find(
      (t) => t.boneName === 'pelvis' && t.channel === 'position'
    )
    expect(pelvisPosTr).toBeDefined()
    const pv = pelvisPosTr!.keyframes[0]!.dataPoints[0]!.pre as Vec3
    expect(Math.hypot(pv[0], pv[1], pv[2])).toBeGreaterThan(0.5)
    expect(
      committed.tracks.some(
        (t) => (t.boneName === 'leftLeg' || t.boneName === 'rightLeg') && t.channel === 'rotation'
      )
    ).toBe(true)
    for (const rArmName of ['rightArm', 'rightForearm', 'rightHand']) {
      expect(committed.tracks.find((t) => t.boneName === rArmName)).toBeUndefined()
    }
    const solvedPoses = evaluateClipPoses(committed, 0.25, { doc: h.doc, profile: h.profile })
    const solvedFk = solveSceneForwardKinematics(h.doc, {
      poses: solvedPoses,
      eulerOrder: h.profile.eulerOrder
    })
    const solvedLeftHand = resolveChainDistalEndPos(h.doc, solvedFk, leftArmChain)!
    expect(
      Math.hypot(
        solvedLeftHand[0] - initLeftHand[0],
        solvedLeftHand[1] - initLeftHand[1],
        solvedLeftHand[2] - initLeftHand[2]
      )
    ).toBeLessThan(0.25)

    // 5. Alt+R 一键回正仅重置中轴（pelvis/waist/chest/head），不改动四肢关键帧
    const withArmKey = upsertBoneRotationKeyframe(committed, 'rightArm', {
      timeSec: 0.25,
      deg: [15, -20, 10],
      order: h.profile.eulerOrder
    })
    const { nextClip: afterReset } = resetCentralPoseKeyframes({
      doc: h.doc,
      rigMeta: h.meta,
      clip: withArmKey,
      timeSec: 0.25,
      scope: 'all_central',
      eulerOrder: h.profile.eulerOrder
    })
    expect(
      afterReset.tracks.find((t) => t.boneName === 'pelvis' && t.channel === 'position')
    ).toBeUndefined()
    expect(
      afterReset.tracks.find((t) => t.boneName === 'chest' && t.channel === 'rotation')
    ).toBeUndefined()
    expect(
      afterReset.tracks.find((t) => t.boneName === 'waist' && t.channel === 'rotation')
    ).toBeUndefined()
    expect(
      afterReset.tracks.find((t) => t.boneName === 'rightArm')?.keyframes[0]?.dataPoints[0]?.pre
    ).toEqual([15, -20, 10])
    expect(afterReset.tracks.find((t) => t.boneName === 'leftLeg')).toBeDefined()
    h.dispose()
  })

  it('chest_move 水平正视射线命中居中琥珀球时不被外围 chest_aim 环遮挡劫持', () => {
    const h = setupOverlayDragHarness({ fbikMode: true })
    let chestMoveHit: IkRigHandleHit | null = null
    h.overlay.root.traverse((o) => {
      const hit = o.userData?.ikHit as IkRigHandleHit | undefined
      if (hit?.kind === 'chest_move') chestMoveHit = hit
    })
    expect(chestMoveHit).not.toBeNull()
    const anchor = chestMoveHit!.worldPos
    const levelFrontRay = new THREE.Ray(
      new THREE.Vector3(anchor[0], anchor[1], anchor[2] + 10),
      new THREE.Vector3(0, 0, -1)
    )
    expect(h.overlay.pickHandle(levelFrontRay)?.kind).toBe('chest_move')
    h.dispose()
  })

  it('commits pelvis delta vs baseLocalPos when chest_move returns pelvis from squat to rest, and populates clampedBones on joint limits (P0-10, P1-12)', () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const expanded = expandSingleSegmentBendRig(steve, inferRigPhysicsMeta(steve), {
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    })
    const doc = expanded.doc
    const rigMeta = expanded.rigMeta
    const pelvisNode = Object.values(doc.nodes).find(
      (n): n is BoneGroupNode => n.kind === 'group' && n.name === 'pelvis'
    )!
    const restPoses = new Map([['pelvis', { position: [0, -4, 0] as Vec3 }]])
    const rigCtx = createFbikRigContext(doc, rigMeta, {
      eulerOrder: 'ZYX',
      initialPoses: restPoses
    })
    const pelvisIdx = rigCtx.hierarchy.indexByNameLower.get('pelvis')!
    const movedLocalPos = new Float64Array(rigCtx.restLocalPos)
    movedLocalPos[pelvisIdx * 3 + 1] = rigCtx.hierarchy.baseLocalPos[pelvisIdx * 3 + 1]!
    const initialClip: AnimationClip = {
      id: 'c_pelvis',
      name: 'c_pelvis',
      loop: 'hold_on_last_frame',
      override: false,
      length: 1,
      snapping: 24,
      effects: [],
      tracks: [
        {
          boneName: pelvisNode.name,
          channel: 'position',
          keyframes: [
            {
              id: 'k0',
              time: 0.25,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, -4, 0] }]
            }
          ]
        }
      ]
    }
    const committed = commitPelvisPositionDelta({
      clip: initialClip,
      pelvisBoneName: pelvisNode.name,
      handleKind: 'chest_move',
      timeSec: 0.25,
      rigCtx,
      localPos: movedLocalPos
    })
    const kfPos = committed.tracks[0]?.keyframes[0]?.dataPoints[0]?.pre
    expect(kfPos?.[1]).toBeCloseTo(0, 4)

    const limitedMeta: RigPhysicsMeta = {
      ...rigMeta,
      ikChains: [
        {
          id: 'left_arm_3',
          name: 'left_arm_3',
          bones: ['chest', 'leftArm', 'leftForearm'],
          effector: 'leftForearm',
          poleVector: [0, 0, -1]
        }
      ],
      jointLimits: {
        ...rigMeta.jointLimits,
        leftForearm: { min: [-35, -5, -5], max: [35, 5, 5] }
      }
    }
    const fbik = prepareFbikSession({
      doc,
      rigMeta: limitedMeta,
      eulerOrder: 'ZYX',
      basePoses: new Map()
    })
    const fkMap = solveSceneForwardKinematics(doc, { eulerOrder: 'ZYX' })
    const res = solveFbikUpdate({
      doc,
      rigMeta: limitedMeta,
      clip: initialClip,
      timeSec: 0,
      fkMap,
      fbik,
      chain: limitedMeta.ikChains[0]!,
      handleKind: 'effector',
      targetWorldPos: [8, 40, -12],
      poleVector: [0, 0, -1],
      pinnedChainIds: new Set()
    })
    expect(res.clampedBones.has('leftForearm')).toBe(true)
  })
})
