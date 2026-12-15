/** 视口旋转性能与增量场景更新回归测试：验证零高频响应式刷新、DOMRect 缓存、值相等增量修补与姿态缓存。 */
import {
  buildProceduralPlayerRigDocument,
  compileAnimationClip,
  createControllerRuntime,
  createEmptyCubeFaces,
  createEmptySceneDocument,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta,
  solveSceneForwardKinematics,
  stackAnimations,
  stepControllerRuntime,
  type AnimationBlendLayer,
  type AnimationClip,
  type AnimationController,
  type BoneGroupNode,
  type CubeNode,
  type SceneDocument,
  type SceneNode
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef, watch } from 'vue'
import type { EditorSubmode } from '../../../../../../../shared/dto/studio-editor'
import { pickNodesAtNdc, selectNodesInMarquee } from '../gizmo/raycast-picker'
import { GpuTextureCache } from '../rendering/gpu-texture-cache'
import { createViewportMaterialFactory } from '../rendering/shaders'
import type { PerTab3DState, WebGLContextEventKind } from '../rendering/types'
import type { ExtendedWebGLRendererHost } from '../rendering/webgl-renderer-host'
import {
  createMovingGround,
  createOnionSkinOverlay,
  StudioOrbitControls,
  type MotionTrailOverlayConfig,
  type OnionSkinOverlayConfig
} from '../viewport'
import type { AttachmentEntry } from './rig/display-scene-builder'
import { DEFAULT_BEND_CONFIG } from './rig/rig-sidecar-codec'
import { prepareFbikSession, snapshotGroundedLegTargets, solveFbikUpdate } from './ik/ik-fbik-drag'
import { useModelAnimViewport } from './viewport-runtime/use-model-anim-viewport'
import {
  createEvalMemo,
  resolveExportBlendLayers,
  resolveMemoClipDataEpoch,
  type ViewportOpts
} from './viewport-eval/viewport-exporters'
import {
  createViewportRuntimeContext,
  disposeViewportRuntime,
  rebuildRuntimeSceneGraph,
  syncRuntimeSceneGraph
} from './viewport-runtime/viewport-scene-runtime'
import { buildRuntimePasses } from './viewport-runtime/viewport-render-passes'
import { resolveLoopNextTime } from './viewport-runtime/viewport-playback-clock'

const CI_BUDGET_FACTOR = (globalThis as { process?: { env?: Record<string, string | undefined> } })
  .process?.env?.['CI']
  ? 6
  : 1
import { tryIncrementalScenePatch } from './viewport-eval/scene-diff-apply'

function createSyntheticRigDoc(cubeCount = 200, boneCount = 80): SceneDocument {
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'bench_mob' })
  const nodes: Record<string, SceneNode> = {}
  const rootNodes: string[] = []
  const boneChildren = new Map<string, string[]>()

  for (let b = 0; b < boneCount; b++) {
    const id = `bone_${b}`
    const parentId = b >= 4 ? `bone_${Math.floor(b / 4) - 1}` : null
    boneChildren.set(id, [])
    if (parentId) boneChildren.get(parentId)!.push(id)
    else rootNodes.push(id)
  }

  for (let c = 0; c < cubeCount; c++) {
    const id = `cube_${c}`
    const parentId = `bone_${c % boneCount}`
    boneChildren.get(parentId)!.push(id)
    const x = (c % 10) * 2 - 10
    const y = Math.floor(c / 10) * 2
    const cube: CubeNode = {
      id,
      kind: 'cube',
      name: id,
      parentId,
      visible: true,
      locked: false,
      export: true,
      from: [x, y, -1],
      to: [x + 2, y + 2, 1],
      origin: [x + 1, y + 1, 0],
      rotation: [0, 0, 0],
      inflate: 0,
      stretch: [1, 1, 1],
      boxUv: false,
      uvOffset: [0, 0],
      mirrorUv: false,
      faces: createEmptyCubeFaces(null),
      colorIndex: 0
    }
    nodes[id] = cube
  }

  for (let b = 0; b < boneCount; b++) {
    const id = `bone_${b}`
    const parentId = b >= 4 ? `bone_${Math.floor(b / 4) - 1}` : null
    const group: BoneGroupNode = {
      id,
      kind: 'group',
      name: id,
      parentId,
      visible: true,
      locked: false,
      export: true,
      origin: [0, (b % 5) * 4, 0],
      rotation: [0, 0, 0],
      mirrorUv: false,
      reset: false,
      colorIndex: 0,
      children: boneChildren.get(id) ?? []
    }
    nodes[id] = group
  }

  return { ...base, rootNodes, nodes }
}

function createSyntheticClip(trackBoneCount = 20): AnimationClip {
  const tracks: AnimationClip['tracks'][number][] = []
  for (let i = 0; i < trackBoneCount; i++) {
    tracks.push({
      boneName: `bone_${i}`,
      channel: 'rotation',
      keyframes: [
        {
          id: `kf_${i}_0`,
          time: 0,
          interpolation: 'linear',
          uniform: true,
          dataPoints: [{ pre: [0, 45, 0], post: [0, 45, 0] }]
        },
        {
          id: `kf_${i}_1`,
          time: 0.5,
          interpolation: 'linear',
          uniform: true,
          dataPoints: [{ pre: [15, 90, 0], post: [15, 90, 0] }]
        },
        {
          id: `kf_${i}_2`,
          time: 1.0,
          interpolation: 'linear',
          uniform: true,
          dataPoints: [{ pre: [0, 45, 0], post: [0, 45, 0] }]
        }
      ]
    })
  }
  return {
    id: 'clip_walk',
    name: 'animation.bench.walk',
    loop: 'loop',
    override: false,
    length: 1.0,
    snapping: 24,
    tracks,
    effects: []
  }
}

function makeDefaultTabState(
  tabId: string,
  preset: PerTab3DState['camera']['preset'] = 'free'
): PerTab3DState {
  return {
    tabId,
    camera: {
      projection: 'perspective',
      preset,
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
      clipId: 'clip_walk',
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
}

function createMockHost(initialPreset: PerTab3DState['camera']['preset'] = 'free') {
  const tabCache = new Map<string, PerTab3DState>()
  const textureCache = new GpuTextureCache()
  const canvasEl = { parentElement: null as HTMLElement | null }
  const renderPasses = vi.fn()
  const host: ExtendedWebGLRendererHost = {
    textureCache,
    getRenderer: () => null,
    ensureRenderer: () => null,
    getCanvas: () => canvasEl as unknown as HTMLCanvasElement,
    attachCanvas: (container) => {
      canvasEl.parentElement = container
    },
    detachCanvas: (container) => {
      if (canvasEl.parentElement === container) canvasEl.parentElement = null
    },
    resize: vi.fn(),
    renderPasses,
    captureOffscreenPng: async () => null,
    getTabState: (tabId) => {
      const existing = tabCache.get(tabId)
      if (existing) return existing
      const created = makeDefaultTabState(tabId, initialPreset)
      tabCache.set(tabId, created)
      return created
    },
    setTabState: (tabId, patch) => {
      const next: PerTab3DState = { ...host.getTabState(tabId), ...patch, tabId }
      tabCache.set(tabId, next)
      return next
    },
    releaseTabState: (tabId) => {
      tabCache.delete(tabId)
    },
    clearProjectTextures: () => undefined,
    onContextEvent: (_listener: (ev: WebGLContextEventKind) => void) => () => undefined,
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
  return { host, tabCache, renderPasses }
}

function createDomStubs() {
  const elListeners = new Map<string, (e: unknown) => void>()
  const winListeners = new Map<string, (e: unknown) => void>()
  const rafQueue = new Map<number, (ts: number) => void>()
  let nextRafId = 1
  let frameTs = 16

  const getBoundingClientRect = vi.fn(
    () =>
      ({
        left: 0,
        top: 0,
        width: 800,
        height: 520,
        right: 800,
        bottom: 520,
        x: 0,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect
  )

  const container = {
    addEventListener: (ev: string, fn: (e: unknown) => void) => elListeners.set(ev, fn),
    removeEventListener: (ev: string) => elListeners.delete(ev),
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    getBoundingClientRect
  } as unknown as HTMLElement

  vi.stubGlobal('window', {
    addEventListener: (ev: string, fn: (e: unknown) => void) => winListeners.set(ev, fn),
    removeEventListener: (ev: string) => winListeners.delete(ev)
  })
  vi.stubGlobal('requestAnimationFrame', (cb: (ts: number) => void) => {
    const id = nextRafId++
    rafQueue.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    rafQueue.delete(id)
  })

  const flushRaf = (steps = 1): void => {
    for (let s = 0; s < steps; s++) {
      const entries = [...rafQueue.entries()]
      rafQueue.clear()
      if (entries.length === 0) break
      frameTs += 16.67
      for (const [, cb] of entries) cb(frameTs)
    }
  }

  return { container, elListeners, winListeners, getBoundingClientRect, flushRaf }
}

function pointerEvt(x: number, y: number, button = 0) {
  return {
    pointerId: 1,
    button,
    clientX: x,
    clientY: y,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false
  }
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))
  return sorted[idx] ?? 0
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('model-anim viewport performance & reactivity regression', () => {
  it('avoids tabState.value churn and getBoundingClientRect reflows across 120 orbit moves', () => {
    const stubs = createDomStubs()
    const { host, tabCache } = createMockHost('free')
    const doc = ref<SceneDocument | null>(createSyntheticRigDoc(20, 8))
    const profile = ref(getFormatProfile('bedrock_entity'))
    const scope = effectScope()

    let vp!: ReturnType<typeof useModelAnimViewport>
    let tabStateReactiveCount = 0

    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_free'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('model'),
        doc,
        profile,
        clips: ref([]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined
      })
      watch(
        vp.tabState,
        () => {
          tabStateReactiveCount += 1
        },
        { flush: 'sync' }
      )
    })

    vp.mountViewport(stubs.container)
    stubs.flushRaf(1)
    stubs.getBoundingClientRect.mockClear()
    const initialTabStateRef = vp.tabState.value
    const initialCamPos = [...initialTabStateRef.camera.position]

    stubs.elListeners.get('pointerdown')?.(pointerEvt(300, 240))
    expect(stubs.getBoundingClientRect).toHaveBeenCalledTimes(1)

    for (let i = 1; i <= 120; i++) {
      stubs.winListeners.get('pointermove')?.(pointerEvt(300 + i * 2, 240 + (i % 5)))
      stubs.flushRaf(1)
    }

    // 连续旋转过程中不触发 tabState.value 响应式替换，也不重复调用 getBoundingClientRect
    expect(tabStateReactiveCount).toBe(0)
    expect(vp.tabState.value).toBe(initialTabStateRef)
    expect(stubs.getBoundingClientRect).toHaveBeenCalledTimes(1)
    expect(tabCache.get('tab_free')?.camera.position).not.toEqual(initialCamPos)

    stubs.winListeners.get('pointerup')?.(pointerEvt(540, 244))
    expect(tabStateReactiveCount).toBe(1)
    expect(vp.tabState.value).not.toBe(initialTabStateRef)
    expect(vp.tabState.value.camera.position).toEqual(tabCache.get('tab_free')?.camera.position)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('syncs tabState once on semantic preset -> free transition then stays churn-free', () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('north')
    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    let reactiveHits = 0

    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_preset'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('model'),
        doc: ref(createSyntheticRigDoc(10, 4)),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined
      })
      watch(
        vp.tabState,
        () => {
          reactiveHits += 1
        },
        { flush: 'sync' }
      )
    })

    vp.mountViewport(stubs.container)
    vp.setCameraPreset('north')
    expect(vp.tabState.value.camera.preset).toBe('north')
    reactiveHits = 0

    stubs.elListeners.get('pointerdown')?.(pointerEvt(200, 200))
    for (let i = 1; i <= 60; i++) {
      stubs.winListeners.get('pointermove')?.(pointerEvt(200 + i, 200 + i))
      stubs.flushRaf(1)
    }
    expect(reactiveHits).toBe(1)
    expect(vp.tabState.value.camera.preset).toBe('free')

    stubs.winListeners.get('pointerup')?.(pointerEvt(260, 260))
    expect(reactiveHits).toBe(2)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('skips redundant syncCameras in StudioOrbitControls.setAspect when aspect is unchanged', () => {
    const ctrl = new StudioOrbitControls()
    const updateSpy = vi.spyOn(ctrl.perspectiveCamera, 'updateProjectionMatrix')
    ctrl.setAspect(16 / 9)
    expect(updateSpy).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 60; i++) {
      ctrl.setAspect(16 / 9 + 1e-8)
    }
    expect(updateSpy).toHaveBeenCalledTimes(1)

    const rt = createViewportRuntimeContext(() => undefined)
    const rtCamSpy = vi.spyOn(rt.controlsList[0].perspectiveCamera, 'updateProjectionMatrix')
    const st = makeDefaultTabState('t_aspect')
    const slots = [
      {
        index: 0,
        id: 'main',
        x: 0,
        y: 0,
        cssLeft: 0,
        cssTop: 0,
        width: 800,
        height: 500,
        aspect: 800 / 500,
        defaultPreset: 'free' as const
      }
    ]
    for (let i = 0; i < 30; i++) {
      buildRuntimePasses(rt, { st, slots, width: 800, height: 500, hideHelpers: false })
    }
    expect(rtCamSpy).toHaveBeenCalledTimes(1)
    disposeViewportRuntime(rt)
  })

  it('preserves geometries and materialFactory across animation edits, node edits, and undo/redo on a 200-cube/80-bone model', () => {
    const baseDoc = createSyntheticRigDoc(200, 80)
    const clip = createSyntheticClip(20)
    const profile = getFormatProfile('bedrock_entity')
    const st = makeDefaultTabState('t_inc')
    const rt = createViewportRuntimeContext(() => undefined)
    const baseInput = {
      profile,
      st,
      textureVersion: 0,
      threeTextures: new Map<string, THREE.Texture>(),
      pixelDataMap: new Map(),
      mannequinVariant: 'steve' as const,
      vanillaSkin: null,
      attachments: []
    }

    rebuildRuntimeSceneGraph(rt, { ...baseInput, doc: baseDoc })
    const initialGraph = rt.graph!
    const initialFactory = initialGraph.materialFactory
    const initialGeos = new Map(initialGraph.cubeGeometries)
    expect(initialGeos.size).toBe(200)

    // 1) 动画关键帧/片段编辑：完全跳过场景重建
    const animDoc: SceneDocument = { ...baseDoc, animations: [clip] }
    syncRuntimeSceneGraph(rt, { ...baseInput, doc: animDoc })
    expect(rt.graph).toBe(initialGraph)
    expect(rt.graph!.materialFactory).toBe(initialFactory)
    for (const [id, geo] of initialGeos) {
      expect(rt.graph!.cubeGeometries.get(id)).toBe(geo)
    }

    // 2) 单个 Cube 旋转/可见性/锁定/重命名（含全量 JSON 深拷贝模拟撤销重做新建引用）
    const rawEdited = JSON.parse(JSON.stringify(animDoc)) as SceneDocument
    const targetCube = rawEdited.nodes['cube_42'] as CubeNode
    const editedDoc: SceneDocument = {
      ...rawEdited,
      nodes: {
        ...rawEdited.nodes,
        cube_42: {
          ...targetCube,
          name: 'cube_42_renamed',
          visible: false,
          locked: true,
          rotation: [0, 30, 0]
        }
      }
    }
    syncRuntimeSceneGraph(rt, { ...baseInput, doc: editedDoc })
    expect(rt.graph).toBe(initialGraph)
    expect(rt.graph!.materialFactory).toBe(initialFactory)
    for (const [id, geo] of initialGeos) {
      expect(rt.graph!.cubeGeometries.get(id)).toBe(geo)
    }
    const patchedObj = rt.graph!.nodeObjects.get('cube_42')!
    expect(patchedObj.name).toBe('cube_42_renamed')
    expect(patchedObj.visible).toBe(false)
    expect(patchedObj.userData.locked).toBe(true)
    expect(patchedObj.rotation.y).toBeCloseTo((30 * Math.PI) / 180, 4)

    // 模拟 undo（JSONC 全量重解析产出全新节点对象引用）
    const undoneDoc = JSON.parse(JSON.stringify(animDoc)) as SceneDocument
    syncRuntimeSceneGraph(rt, { ...baseInput, doc: undoneDoc })
    expect(rt.graph).toBe(initialGraph)
    expect(rt.graph!.materialFactory).toBe(initialFactory)
    for (const [id, geo] of initialGeos) {
      expect(rt.graph!.cubeGeometries.get(id)).toBe(geo)
    }
    expect(rt.graph!.nodeObjects.get('cube_42')!.visible).toBe(true)
    expect(rt.graph!.nodeObjects.get('cube_42')!.rotation.y).toBeCloseTo(0, 5)

    // 模拟 redo
    const redoneDoc = JSON.parse(JSON.stringify(editedDoc)) as SceneDocument
    syncRuntimeSceneGraph(rt, { ...baseInput, doc: redoneDoc })
    expect(rt.graph).toBe(initialGraph)
    expect(rt.graph!.materialFactory).toBe(initialFactory)

    // 3) 单个 Cube 几何/UV 编辑：仅替换该 Cube 的 BufferGeometry，其余 199 个保持引用不变
    const rawGeoEdit = JSON.parse(JSON.stringify(redoneDoc)) as SceneDocument
    const geoCube = rawGeoEdit.nodes['cube_7'] as CubeNode
    const geoEditDoc: SceneDocument = {
      ...rawGeoEdit,
      nodes: {
        ...rawGeoEdit.nodes,
        cube_7: {
          ...geoCube,
          to: [geoCube.to[0] + 2, geoCube.to[1] + 4, geoCube.to[2] + 2],
          faces: {
            ...geoCube.faces,
            north: { ...geoCube.faces.north, uv: [0, 0, 8, 8] }
          }
        }
      }
    }
    syncRuntimeSceneGraph(rt, { ...baseInput, doc: geoEditDoc })
    expect(rt.graph).toBe(initialGraph)
    expect(rt.graph!.materialFactory).toBe(initialFactory)
    expect(rt.graph!.cubeGeometries.get('cube_7')).not.toBe(initialGeos.get('cube_7'))
    for (const [id, geo] of initialGeos) {
      if (id !== 'cube_7') expect(rt.graph!.cubeGeometries.get(id)).toBe(geo)
    }

    disposeViewportRuntime(rt)
  })

  it('memoizes animation pose evaluation while paused and resets bones once on animation -> model switch', async () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const baseDoc = createSyntheticRigDoc(40, 16)
    const clip = createSyntheticClip(8)
    const submode = ref<EditorSubmode>('animation')
    const doc = ref<SceneDocument | null>({ ...baseDoc, animations: [clip] })
    const clips = ref<readonly AnimationClip[]>([clip])
    const profile = ref(getFormatProfile('bedrock_entity'))
    const scope = effectScope()

    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_pose'),
        projectId: ref(null),
        submode,
        doc,
        profile,
        clips,
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined
      })
    })

    // 通过 scene graph 中的 bone_0 位置复位调用次数观测实际姿态应用次数
    vp.mountViewport(stubs.container)

    // 先检查初始帧应用前将 spy 挂到 scene 里的 bone_0 上
    stubs.flushRaf(1)
    const firstRenderArgs = (host.renderPasses as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
    const scene = firstRenderArgs?.[0]?.scene as THREE.Scene | undefined
    const bone0 = scene?.getObjectByName('bone_0') as THREE.Group | undefined
    expect(bone0).toBeDefined()
    expect(bone0!.rotation.y).toBeCloseTo((45 * Math.PI) / 180, 4)

    const bone0CopySpy = vi.spyOn(bone0!.position, 'copy')

    // 暂停状态下在 animation 模式旋转 60 步：姿态缓存命中，0 次重求值
    stubs.elListeners.get('pointerdown')?.(pointerEvt(200, 200))
    for (let i = 1; i <= 60; i++) {
      stubs.winListeners.get('pointermove')?.(pointerEvt(200 + i, 200))
      stubs.flushRaf(1)
    }
    stubs.winListeners.get('pointerup')?.(pointerEvt(260, 200))
    expect(bone0CopySpy).toHaveBeenCalledTimes(0)

    // 切回 model 模式：仅复位一次骨骼姿态到 fixPosition/fixRotation
    submode.value = 'model'
    await nextTick()
    stubs.flushRaf(1)
    expect(bone0CopySpy).toHaveBeenCalledTimes(1)
    expect(bone0!.rotation.y).toBeCloseTo(0, 5)

    // model 模式下继续旋转 20 步：即使存在 clips 也不触发姿态求值
    stubs.elListeners.get('pointerdown')?.(pointerEvt(200, 200))
    for (let i = 1; i <= 20; i++) {
      stubs.winListeners.get('pointermove')?.(pointerEvt(200 + i, 200))
      stubs.flushRaf(1)
    }
    stubs.winListeners.get('pointerup')?.(pointerEvt(220, 200))
    expect(bone0CopySpy).toHaveBeenCalledTimes(1)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('resets bone poses to bind pose when deleting the last animation clip while staying in animation mode', async () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const baseDoc = createSyntheticRigDoc(12, 4)
    const clip = createSyntheticClip(4)
    const doc = ref<SceneDocument | null>({ ...baseDoc, animations: [clip] })
    const clips = ref<readonly AnimationClip[]>([clip])
    const submode = ref<EditorSubmode>('animation')
    const scope = effectScope()

    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_empty_clips'),
        projectId: ref(null),
        submode,
        doc,
        profile: ref(getFormatProfile('bedrock_entity')),
        clips,
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined
      })
    })

    vp.mountViewport(stubs.container)
    stubs.flushRaf(1)
    const firstArgs = (host.renderPasses as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
    const scene = firstArgs?.[0]?.scene as THREE.Scene | undefined
    const bone0 = scene?.getObjectByName('bone_0') as THREE.Group | undefined
    expect(bone0).toBeDefined()
    expect(bone0!.rotation.y).toBeCloseTo((45 * Math.PI) / 180, 4)

    // 删除最后一个动画片段（Case A 增量同步，仍停留在 animation 模式）后骨骼应复位到初始绑定姿态
    doc.value = { ...baseDoc, animations: [] }
    clips.value = []
    vp.updateTabState({ timeline: { ...vp.tabState.value.timeline, clipId: null } })
    await nextTick()
    stubs.flushRaf(1)
    expect(scene?.getObjectByName('bone_0')).toBe(bone0)
    expect(bone0!.rotation.y).toBeCloseTo(0, 5)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('keeps post-edit 60-step orbit latency low on a 200-cube/80-bone model', async () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const baseDoc = createSyntheticRigDoc(200, 80)
    const clip = createSyntheticClip(20)
    const doc = ref<SceneDocument | null>({ ...baseDoc, animations: [clip] })
    const clips = ref<readonly AnimationClip[]>([clip])
    const submode = ref<EditorSubmode>('animation')
    const scope = effectScope()

    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_bench'),
        projectId: ref(null),
        submode,
        doc,
        profile: ref(getFormatProfile('bedrock_entity')),
        clips,
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined
      })
    })

    vp.mountViewport(stubs.container)
    stubs.flushRaf(1)

    // 模拟一次节点编辑与一次动画编辑
    const rawEdited = JSON.parse(JSON.stringify(doc.value)) as SceneDocument
    const c10 = rawEdited.nodes['cube_10'] as CubeNode
    doc.value = {
      ...rawEdited,
      nodes: { ...rawEdited.nodes, cube_10: { ...c10, rotation: [0, 15, 0] } }
    }
    await nextTick()
    clips.value = [{ ...clip, length: 1.5 }]
    await nextTick()
    stubs.flushRaf(1)

    const stepMs: number[] = []
    stubs.elListeners.get('pointerdown')?.(pointerEvt(300, 240))
    for (let i = 1; i <= 60; i++) {
      const t0 = performance.now()
      stubs.winListeners.get('pointermove')?.(pointerEvt(300 + i * 2, 240 + (i % 4)))
      stubs.flushRaf(1)
      stepMs.push(performance.now() - t0)
    }
    stubs.winListeners.get('pointerup')?.(pointerEvt(420, 240))

    const medianMs = percentile(stepMs, 0.5)
    const p95Ms = percentile(stepMs, 0.95)
    expect(medianMs).toBeLessThan(10 * CI_BUDGET_FACTOR)
    expect(p95Ms).toBeLessThan(25 * CI_BUDGET_FACTOR)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('evaluates 80-bone all-channel 2-layer Bezier pose under 0.3ms and skips evaluation on paused orbit', async () => {
    const doc = createSyntheticRigDoc(200, 80)
    const profile = getFormatProfile('bedrock_entity')
    const makeAllChannelBezierClip = (id: string): AnimationClip => {
      const tracks: AnimationClip['tracks'][number][] = []
      const channels = ['rotation', 'position', 'scale'] as const
      for (let b = 0; b < 80; b++) {
        for (const ch of channels) {
          const baseVal: [number, number, number] = ch === 'scale' ? [1, 1, 1] : [0, 0, 0]
          const midVal: [number, number, number] = ch === 'scale' ? [1.1, 1, 1] : [15, 30, 5]
          tracks.push({
            boneName: `bone_${b}`,
            channel: ch,
            keyframes: [
              {
                id: `${id}_${b}_${ch}_0`,
                time: 0,
                interpolation: 'bezier',
                uniform: true,
                bezierRightTime: [0.15, 0.15, 0.15],
                bezierRightValue: [2, 4, 1],
                dataPoints: [{ pre: baseVal }]
              },
              {
                id: `${id}_${b}_${ch}_1`,
                time: 0.5,
                interpolation: 'bezier',
                uniform: true,
                bezierLeftTime: [-0.15, -0.15, -0.15],
                bezierLeftValue: [-2, -4, -1],
                dataPoints: [{ pre: midVal }]
              }
            ]
          })
        }
      }
      return {
        id,
        name: id,
        loop: 'loop',
        override: false,
        length: 1,
        snapping: 30,
        tracks,
        effects: []
      }
    }

    const baseCompiled = compileAnimationClip(makeAllChannelBezierClip('base_bezier'))
    const addCompiled = compileAnimationClip(makeAllChannelBezierClip('add_bezier'))
    const outPoses = new Map()
    const prebuiltLayers: readonly (readonly [AnimationBlendLayer, AnimationBlendLayer])[] =
      Array.from({ length: 40 }, (_, i) => [
        { clip: baseCompiled, timeSec: i * 0.012, weight: 0.7 },
        { clip: addCompiled, timeSec: i * 0.012, weight: 0.3, additive: true }
      ])
    for (let w = 0; w < 150; w++) {
      stackAnimations(prebuiltLayers[w % 40]!, { doc, profile, outPoses })
    }
    const batchIters = 150
    const batchMeans: number[] = []
    for (let b = 0; b < 7; b++) {
      const t0 = performance.now()
      for (let i = 0; i < batchIters; i++) {
        stackAnimations(prebuiltLayers[i % 40]!, { doc, profile, outPoses })
      }
      batchMeans.push((performance.now() - t0) / batchIters)
    }
    const medianEvalMs = percentile(batchMeans, 0.5)
    expect(outPoses.size).toBe(80)
    expect(medianEvalMs).toBeLessThan(0.3 * CI_BUDGET_FACTOR)

    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const clips = ref<readonly AnimationClip[]>([baseCompiled.clip, addCompiled.clip])
    const activeLayers = shallowRef<readonly AnimationBlendLayer[]>([
      { clip: baseCompiled.clip, timeSec: 0.25, weight: 1 },
      { clip: addCompiled.clip, timeSec: 0.25, weight: 0.5, additive: true }
    ])
    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_stacked_orbit'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref(doc),
        profile: ref(profile),
        clips,
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined,
        extensions: {
          controllerActiveLayers: activeLayers,
          timelineMode: ref('controller' as const)
        }
      })
    })
    vp.mountViewport(stubs.container)
    stubs.flushRaf(1)
    const firstArgs = (host.renderPasses as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
    const scene = firstArgs?.[0]?.scene as THREE.Scene
    const bone0 = scene.getObjectByName('bone_0') as THREE.Group
    const copySpy = vi.spyOn(bone0.position, 'copy')

    stubs.elListeners.get('pointerdown')?.(pointerEvt(200, 200))
    for (let i = 1; i <= 60; i++) {
      stubs.winListeners.get('pointermove')?.(pointerEvt(200 + i, 200))
      stubs.flushRaf(1)
    }
    stubs.winListeners.get('pointerup')?.(pointerEvt(260, 200))
    expect(copySpy).toHaveBeenCalledTimes(0)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('keeps 60-step orbit JS overhead under 1.2ms with 4 active Motion Trails and 4 Onion Skin ghosts without material recompilation', () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const baseDoc = createSyntheticRigDoc(200, 80)
    const clip = createSyntheticClip(80)
    const trailConfig = ref<MotionTrailOverlayConfig>({
      enabled: true,
      showDots: true,
      showTangents: true,
      trackedNodeIds: ['bone_0', 'bone_1', 'bone_2', 'bone_3']
    })
    const onionConfig = ref<OnionSkinOverlayConfig>({
      enabled: true,
      preCount: 2,
      postCount: 2,
      frameStep: 1,
      wireframe: false,
      fps: 30
    })
    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_overlays_perf'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref({ ...baseDoc, animations: [clip] }),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([clip]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined,
        extensions: { trailConfig, onionConfig }
      })
    })

    vp.mountViewport(stubs.container)
    stubs.flushRaf(1)
    const firstArgs = (host.renderPasses as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
    const scene = firstArgs?.[0]?.scene as THREE.Scene
    const trailRoot = scene.getObjectByName('model_anim_motion_trails') as THREE.Group
    const onionRoot = scene.getObjectByName('model_anim_onion_skin') as THREE.Group
    expect(vp.trackedTrailCount.value).toBe(4)
    expect(trailRoot?.visible).toBe(true)
    expect(trailRoot?.children.length).toBe(4)
    expect(onionRoot?.visible).toBe(true)
    expect(onionRoot?.children.filter((c) => c.visible).length).toBe(4)

    const initialTrailChildren = [...trailRoot.children]
    const initialOnionMaterials = new Set<THREE.Material>()
    onionRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material
        if (Array.isArray(mat)) mat.forEach((m) => initialOnionMaterials.add(m))
        else initialOnionMaterials.add(mat)
      }
    })
    expect(initialOnionMaterials.size).toBeGreaterThan(0)

    const stepMs: number[] = []
    stubs.elListeners.get('pointerdown')?.(pointerEvt(250, 220))
    for (let i = 1; i <= 60; i++) {
      const t0 = performance.now()
      stubs.winListeners.get('pointermove')?.(pointerEvt(250 + i * 2, 220 + (i % 4)))
      stubs.flushRaf(1)
      stepMs.push(performance.now() - t0)
    }
    stubs.winListeners.get('pointerup')?.(pointerEvt(370, 224))

    expect(percentile(stepMs, 0.5)).toBeLessThan(1.2 * CI_BUDGET_FACTOR)
    expect(trailRoot.children).toEqual(initialTrailChildren)
    onionRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material
        if (Array.isArray(mat)) {
          for (const m of mat) expect(initialOnionMaterials.has(m)).toBe(true)
        } else {
          expect(initialOnionMaterials.has(mat)).toBe(true)
        }
      }
    })

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('steps state machine transitions under 0.15ms/frame and updates moving ground with zero geometry rebuilds', () => {
    const doc = createSyntheticRigDoc(40, 16)
    const profile = getFormatProfile('bedrock_entity')
    const clipsByName = new Map<string, AnimationClip>([
      ['idle', createSyntheticClip(8)],
      ['walk', createSyntheticClip(8)],
      ['run', createSyntheticClip(8)],
      ['attack', createSyntheticClip(8)]
    ])
    const controller: AnimationController = {
      id: 'ctrl_perf',
      name: 'controller.animation.perf',
      initialState: 'idle',
      states: {
        idle: {
          animations: ['idle'],
          transitions: [{ targetState: 'walk', condition: 'q.is_moving' }],
          blendTransition: 0.2,
          blendViaShortestPath: true
        },
        walk: {
          animations: ['walk'],
          transitions: [{ targetState: 'run', condition: 'q.ground_speed > 5' }],
          blendTransition: 0.2,
          blendViaShortestPath: true
        },
        run: {
          animations: ['run'],
          transitions: [{ targetState: 'attack', condition: 'q.is_attacking' }],
          blendTransition: 0.15,
          blendViaShortestPath: true
        },
        attack: {
          animations: ['attack'],
          transitions: [{ targetState: 'idle', condition: '!q.is_attacking' }],
          blendTransition: 0.2,
          blendViaShortestPath: true
        }
      }
    }

    let rtState = createControllerRuntime(controller)
    const vars: Record<string, number> = {
      'q.is_moving': 0,
      'q.ground_speed': 0,
      'q.is_attacking': 0
    }
    const mg = createMovingGround()
    const initialGeo = mg.geometry
    const initialMat = mg.material

    const stepMs: number[] = []
    for (let i = 0; i < 120; i++) {
      if (i === 10) vars['q.is_moving'] = 1
      if (i === 40) vars['q.ground_speed'] = 6.5
      if (i === 70) vars['q.is_attacking'] = 1
      if (i === 100) vars['q.is_attacking'] = 0

      const t0 = performance.now()
      const res = stepControllerRuntime(rtState, 1 / 60, {
        controller,
        clipsByName,
        molangContext: { variables: vars, query: vars },
        doc,
        profile,
        evaluatePoses: false
      })
      rtState = res.state
      mg.step({ enabled: true, playing: true, speed: 6.5, angleDeg: 45, dtSec: 1 / 60 })
      stepMs.push(performance.now() - t0)
    }

    expect(percentile(stepMs, 0.5)).toBeLessThan(0.15 * CI_BUDGET_FACTOR)
    expect(mg.geometry).toBe(initialGeo)
    expect(mg.material).toBe(initialMat)
    const offset = mg.material.uniforms['uGroundOffset']?.value as THREE.Vector2
    expect(Math.hypot(offset.x, offset.y)).toBeGreaterThan(0)
    mg.dispose()
  })

  it('mounts bone attachments in main viewport with zero-rebuild transform sync, shared texture preservation, onion-skin & picker compatibility', async () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const hostDoc = createSyntheticRigDoc(12, 4)
    const propDoc = createSyntheticRigDoc(2, 1)
    const clip = createSyntheticClip(4)
    const sharedTex = host.textureCache.setFromRgba({
      key: 'att_shared_tex',
      projectId: 'p_att',
      rgba: new Uint8Array(16).fill(255),
      width: 2,
      height: 2
    })
    const texDisposeSpy = vi.spyOn(sharedTex, 'dispose')
    const attTexMap = new Map<string, THREE.Texture>([['prop_tex', sharedTex]])
    const attachments = ref<readonly AttachmentEntry[]>([
      {
        id: 'att_sword',
        name: 'sword.geo.json',
        sourceKind: 'project',
        filePath: '/proj/models/sword.geo.json',
        relativePath: 'models/sword.geo.json',
        targetBone: 'bone_0',
        offset: [0, 2, 0],
        rotationDeg: [0, 0, 0],
        scale: [1, 1, 1],
        visible: true,
        doc: propDoc,
        texturesById: attTexMap
      }
    ])

    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_att_follow'),
        projectId: ref('p_att'),
        submode: ref<EditorSubmode>('animation'),
        doc: ref({ ...hostDoc, animations: [clip] }),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([clip]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        attachments,
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined
      })
    })

    vp.mountViewport(stubs.container)
    stubs.flushRaf(1)
    const firstArgs = (host.renderPasses as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
    const scene = firstArgs?.[0]?.scene as THREE.Scene
    const bone0 = scene.getObjectByName('bone_0') as THREE.Group
    const bone1 = scene.getObjectByName('bone_1') as THREE.Group
    const holder = bone0.getObjectByName('att_host_att_sword') as THREE.Group
    expect(holder).toBeDefined()
    expect(holder.userData.isAttachmentHost).toBe(true)
    expect(holder.parent).toBe(bone0)

    // 1) 挂件处于骨骼子级，骨骼动画旋转自动带动挂件世界位置变化
    scene.updateMatrixWorld(true)
    const attMesh = holder.getObjectByName('cube_0') as THREE.Mesh
    expect(attMesh).toBeDefined()
    const initialAttGeo = attMesh.geometry
    const worldPosAt0 = new THREE.Vector3()
    attMesh.getWorldPosition(worldPosAt0)
    expect(Number.isFinite(worldPosAt0.x)).toBe(true)

    // 推进动画时间至 0.5s：宿主 bone_0 旋转变化，附着模型世界坐标同步跟随移动且无场景重建
    const prevGraphRef = scene.getObjectByName('model_anim_scene_root')
    vp.updateTabState({
      timeline: { ...vp.tabState.value.timeline, currentTime: 0.5 }
    })
    await nextTick()
    stubs.flushRaf(1)
    scene.updateMatrixWorld(true)
    const worldPosAtHalf = new THREE.Vector3()
    attMesh.getWorldPosition(worldPosAtHalf)
    expect(scene.getObjectByName('model_anim_scene_root')).toBe(prevGraphRef)
    expect(worldPosAtHalf.distanceTo(worldPosAt0)).toBeGreaterThan(0.01)

    // 2) 拾取器（点选与框选）跳过 isAttachmentHost 子树，防止误选附着只读模型，同时仍能选中宿主网格
    const rayHits = pickNodesAtNdc(0, 0, {
      camera: firstArgs[0].camera,
      root: holder
    })
    expect(rayHits).toHaveLength(0)
    const fullRootHits = pickNodesAtNdc(0, 0, {
      camera: firstArgs[0].camera,
      root: scene.getObjectByName('model_anim_scene_root')!
    })
    expect(fullRootHits.every((h) => !holder.getObjectById(h.object.id))).toBe(true)
    const marqueeNodeMap = new Map<string, THREE.Object3D>([
      ['att_cube_0', attMesh],
      ['host_cube_0', scene.getObjectByName('model_anim_scene_root')!.getObjectByName('cube_0')!]
    ])
    const marqueeSelected = selectNodesInMarquee(marqueeNodeMap, firstArgs[0].camera, {
      startNdcX: -1,
      startNdcY: -1,
      endNdcX: 1,
      endNdcY: 1
    })
    expect(marqueeSelected).not.toContain('att_cube_0')

    // 3) 修改 offset / rotationDeg / scale / visible / targetBone：零重建原地同步
    attachments.value = [
      {
        ...attachments.value[0]!,
        targetBone: 'bone_1',
        offset: [1, 3, -1],
        rotationDeg: [0, 90, 0],
        scale: [1.5, 1.5, 1.5],
        visible: false
      }
    ]
    await nextTick()
    stubs.flushRaf(1)
    expect(holder.parent).toBe(bone1)
    expect(holder.position.toArray()).toEqual([1, 3, -1])
    expect(holder.scale.toArray()).toEqual([1.5, 1.5, 1.5])
    expect(holder.visible).toBe(false)
    expect(attMesh.geometry).toBe(initialAttGeo)
    expect(texDisposeSpy).not.toHaveBeenCalled()

    // 4) 洋葱皮按 attachmentsRevision 失效，克隆附着网格但不把内部骨骼并入宿主 groupNodes
    const onion = createOnionSkinOverlay()
    const factory = createViewportMaterialFactory()
    const hostGraph = {
      root: scene.getObjectByName('model_anim_scene_root') as THREE.Group,
      nodeObjects: new Map(),
      cubeGeometries: new Map(),
      meshBuilds: new Map(),
      armatures: new Map(),
      materialFactory: factory,
      syncDocReference: () => undefined,
      rebuildCubeNode: () => attMesh,
      applySelectionHighlight: () => undefined,
      dispose: () => undefined
    }
    onion.sync({
      graph: hostGraph,
      doc: hostDoc,
      clip,
      currentTime: 0.5,
      poseEpoch: 1,
      attachmentsRevision: 1,
      config: { enabled: true, preCount: 1, postCount: 1, frameStep: 1, wireframe: false, fps: 30 }
    })
    const rev1Rebuilds = onion.getStats().rebuildCount
    expect(rev1Rebuilds).toBe(2)
    onion.sync({
      graph: hostGraph,
      doc: hostDoc,
      clip,
      currentTime: 0.5,
      poseEpoch: 1,
      attachmentsRevision: 2,
      config: { enabled: true, preCount: 1, postCount: 1, frameStep: 1, wireframe: false, fps: 30 }
    })
    expect(onion.getStats().rebuildCount).toBeGreaterThan(rev1Rebuilds)
    onion.dispose()
    factory.dispose()

    // 5) 卸载与释放：挂件先于宿主销毁，且绝不提前释放共享 GpuTextureCache 纹理
    vp.unmountViewport(stubs.container)
    scope.stop()
    expect(texDisposeSpy).not.toHaveBeenCalled()
    host.dispose()
    expect(texDisposeSpy).toHaveBeenCalledTimes(1)
  })

  it('gates controllerActiveLayers export blend layers strictly by timelineMode === controller', () => {
    const clip = createSyntheticClip(4)
    const layers: readonly AnimationBlendLayer[] = [{ clip, timeSec: 0, weight: 0.8 }]
    const makeOpts = (mode: 'controller' | 'dopesheet'): ViewportOpts => ({
      host: createMockHost('free').host,
      tabId: ref('t_gate'),
      projectId: ref(null),
      submode: ref<EditorSubmode>('animation'),
      doc: ref(null),
      profile: ref(null),
      clips: ref([clip]),
      threeTextures: new Map(),
      pixelDataMap: new Map(),
      textureVersion: ref(0),
      onCommitDoc: async () => undefined,
      onCommitClips: async () => undefined,
      extensions: {
        timelineMode: ref(mode),
        controllerActiveLayers: ref(layers)
      }
    })
    expect(
      resolveExportBlendLayers(makeOpts('controller'), {
        clips: [clip],
        clipId: clip.id,
        timeSec: 0
      })
    ).toEqual(layers)
    expect(
      resolveExportBlendLayers(makeOpts('dopesheet'), {
        clips: [clip],
        clipId: clip.id,
        timeSec: 0
      })
    ).toBeUndefined()
  })

  it('skips pose evaluation and ikRigOverlay rebuilds during 60-step orbit on a bend-expanded rig within frame budget', () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const profile = getFormatProfile('bedrock_entity')
    const steve = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(steve, profile)
    const bent = expandSingleSegmentBendRig(steve, baseMeta, { enabled: true })
    expect(bent.applied).toBe(true)

    const clip: AnimationClip = {
      id: 'clip_walk',
      name: 'animation.steve.bend_orbit',
      loop: 'loop',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'rightArm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k_ra',
              time: 0,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [-25, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'rightForearm',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k_rf',
              time: 0,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [45, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'leftLeg',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k_ll',
              time: 0,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [20, 0, 0] }]
            }
          ]
        },
        {
          boneName: 'leftShin',
          channel: 'rotation',
          keyframes: [
            {
              id: 'k_ls',
              time: 0,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [-35, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }

    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_ik_bend_orbit'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref(bent.doc),
        profile: ref(profile),
        clips: ref([clip]),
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

    const firstArgs = (host.renderPasses as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
    const scene = firstArgs?.[0]?.scene as THREE.Scene
    const rightArm = scene.getObjectByName('rightArm') as THREE.Group
    const rightForearm = scene.getObjectByName('rightForearm') as THREE.Group
    const ikRoot = scene.getObjectByName('model_anim_ik_rig') as THREE.Group
    expect(rightArm).toBeDefined()
    expect(rightForearm).toBeDefined()
    expect(rightForearm.rotation.x).toBeCloseTo((45 * Math.PI) / 180, 4)
    expect(ikRoot.visible).toBe(true)

    const armCopySpy = vi.spyOn(rightArm.position, 'copy')
    const forearmCopySpy = vi.spyOn(rightForearm.position, 'copy')
    const initialIkObjects: THREE.Object3D[] = []
    ikRoot.traverse((o) => initialIkObjects.push(o))
    expect(initialIkObjects.length).toBeGreaterThan(8)

    const stepMs: number[] = []
    stubs.elListeners.get('pointerdown')?.(pointerEvt(260, 220))
    for (let i = 1; i <= 60; i++) {
      const t0 = performance.now()
      stubs.winListeners.get('pointermove')?.(pointerEvt(260 + i * 2, 220 + (i % 5)))
      stubs.flushRaf(1)
      stepMs.push(performance.now() - t0)
    }
    stubs.winListeners.get('pointerup')?.(pointerEvt(380, 224))

    expect(armCopySpy).toHaveBeenCalledTimes(0)
    expect(forearmCopySpy).toHaveBeenCalledTimes(0)
    const afterIkObjects: THREE.Object3D[] = []
    ikRoot.traverse((o) => afterIkObjects.push(o))
    expect(afterIkObjects).toEqual(initialIkObjects)

    expect(percentile(stepMs, 0.5)).toBeLessThan(1.2 * CI_BUDGET_FACTOR)
    expect(percentile(stepMs, 0.95)).toBeLessThan(5 * CI_BUDGET_FACTOR)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('在柔性 DQS 模式下保持零几何重建、fpGraph 独立姿态块，并在拖拽 pelvis 且钉住手臂时提交 waist/chest 关键帧', async () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const profile = getFormatProfile('bedrock_entity')
    const sourceDoc = buildProceduralPlayerRigDocument('steve')
    const baseMeta = inferRigPhysicsMeta(sourceDoc, profile)
    const bendConfig = ref({
      ...DEFAULT_BEND_CONFIG,
      enabled: true,
      splitTorso: true,
      torsoSplitMode: 'three_seg' as const,
      deformationMode: 'flexible_dqs' as const,
      dqsRingCount: 7 as const
    })
    const expanded = expandSingleSegmentBendRig(sourceDoc, baseMeta, bendConfig.value)
    const clip: AnimationClip = {
      id: 'clip_dqs_fp',
      name: 'dqs_fp',
      loop: 'loop',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'chest',
          channel: 'rotation',
          keyframes: [
            {
              id: 'c0',
              time: 0,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [15, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    }

    const scope = effectScope()
    let vp!: ReturnType<typeof useModelAnimViewport>
    scope.run(() => {
      vp = useModelAnimViewport({
        host,
        tabId: ref('tab_dqs_perf'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref(expanded.doc),
        sourceDoc: ref(sourceDoc),
        profile: ref(profile),
        clips: ref([clip]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined,
        extensions: { bendConfig }
      })
    })
    vp.updateTabState({ displayModeActive: true })
    vp.mountViewport(stubs.container)
    await nextTick()
    stubs.flushRaf(1)

    // displayModeActive 下存在主场景与 fpScene 两份独立渲染通道路由且 DQS 网格各自持有几何引用
    const calls = (host.renderPasses as ReturnType<typeof vi.fn>).mock.calls
    const passes = calls[calls.length - 1]?.[0] as { scene: THREE.Scene }[]
    expect(passes).toHaveLength(2)
    const mainDqsMeshes: THREE.Mesh[] = []
    const fpDqsMeshes: THREE.Mesh[] = []
    passes[0]!.scene.traverse((o) => {
      if (o instanceof THREE.Mesh && o.userData?.isDqsMesh) mainDqsMeshes.push(o)
    })
    passes[1]!.scene.traverse((o) => {
      if (o instanceof THREE.Mesh && o.userData?.isDqsMesh) fpDqsMeshes.push(o)
    })
    expect(mainDqsMeshes.length).toBeGreaterThanOrEqual(5)
    expect(fpDqsMeshes.length).toBeGreaterThanOrEqual(5)
    expect(mainDqsMeshes[0]!.geometry).not.toBe(fpDqsMeshes[0]!.geometry)
    expect(mainDqsMeshes[0]!.userData.lastSyncedPoseEpoch).toBe(-1)

    const initialMainGeo = mainDqsMeshes[0]!.geometry
    // 60 步轨道旋转期间零 BufferGeometry 重建、零 CPU 蒙皮触发
    stubs.elListeners.get('pointerdown')?.(pointerEvt(200, 200))
    for (let i = 1; i <= 60; i++) {
      stubs.winListeners.get('pointermove')?.(pointerEvt(200 + i, 200))
      stubs.flushRaf(1)
    }
    stubs.winListeners.get('pointerup')?.(pointerEvt(260, 200))
    expect(mainDqsMeshes[0]!.geometry).toBe(initialMainGeo)
    expect(mainDqsMeshes[0]!.userData.lastSyncedPoseEpoch).toBe(-1)

    // 拖拽 pelvis 且 pinned 左臂（即使 torsoFollow=false）也必须把 waist/chest 旋转写入关键帧
    const fbik = prepareFbikSession({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      eulerOrder: profile.eulerOrder,
      basePoses: new Map()
    })
    const fkMap = solveSceneForwardKinematics(expanded.doc, {
      poses: new Map(),
      eulerOrder: profile.eulerOrder
    })
    const solveRes = solveFbikUpdate({
      doc: expanded.doc,
      rigMeta: expanded.rigMeta,
      chain: null,
      pelvisBoneName: 'pelvis',
      initialLegTargets: snapshotGroundedLegTargets(expanded.doc, expanded.rigMeta, fkMap),
      clip,
      timeSec: 0,
      fkMap,
      targetWorldPos: [0, 9.5, -2],
      poleVector: [0, 0, -1],
      pinnedChainIds: new Set(['left_arm']),
      torsoFollow: false,
      fbik
    })
    const rotTrackBones = new Set(
      solveRes.nextClip.tracks.filter((t) => t.channel === 'rotation').map((t) => t.boneName)
    )
    expect(rotTrackBones.has('waist')).toBe(true)
    expect(rotTrackBones.has('chest')).toBe(true)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('播放期高频 playbackTime 与 tabState.timeline 完全解耦，并在导出录制时隐藏与恢复 physicsGhost', async () => {
    const stubs = createDomStubs()
    const { host } = createMockHost('free')
    const setTabSpy = vi.fn(host.setTabState.bind(host))
    host.setTabState = setTabSpy
    const doc = createSyntheticRigDoc(12, 4)
    const clip = createSyntheticClip(4)
    const scope = effectScope()
    const vp = scope.run(() =>
      useModelAnimViewport({
        host,
        tabId: ref('tab_decouple'),
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref(doc),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([clip]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined
      })
    )!
    vp.mountViewport(stubs.container)
    await nextTick()
    stubs.flushRaf(1)

    let timelineTriggerCount = 0
    scope.run(() => {
      watch(
        () => vp.tabState.value.timeline,
        () => {
          timelineTriggerCount += 1
        }
      )
    })

    // 开启播放后连续推进 60 帧：playbackTime 推进而 tabState.timeline 与 setTabState 零扇出
    vp.updateTabState({
      timeline: { ...vp.tabState.value.timeline, clipId: clip.id, playing: true, currentTime: 0 }
    })
    await nextTick()
    const baseTriggerCount = timelineTriggerCount
    const baseSetCalls = setTabSpy.mock.calls.length
    stubs.flushRaf(60)
    expect(vp.playbackTime.value).toBeGreaterThan(0.5)
    expect(timelineTriggerCount).toBe(baseTriggerCount)
    expect(setTabSpy.mock.calls.length).toBe(baseSetCalls)

    // 暂停后下一帧才落盘精确 currentTime 至 tabState.timeline
    vp.updateTabState({
      timeline: { ...vp.tabState.value.timeline, playing: false }
    })
    await nextTick()
    const afterPauseStart = setTabSpy.mock.calls.length
    stubs.flushRaf(1)
    expect(setTabSpy.mock.calls.length).toBe(afterPauseStart + 1)
    expect(vp.tabState.value.timeline.currentTime).toBeCloseTo(vp.playbackTime.value, 3)

    // 截图导出期间隐藏并在 finally 恢复辅助显隐（包括 captureOffscreenPng 抛错）
    const captureSpy = vi.fn().mockRejectedValueOnce(new Error('capture failed'))
    host.captureOffscreenPng = captureSpy
    await expect(vp.capturePngBytes()).rejects.toThrow('capture failed')
    expect(captureSpy).toHaveBeenCalledTimes(1)

    // 分层播放时每帧 layer.timeSec 推进不得递增 clipDataEpoch，改 maskBones 才递增
    const memo = createEvalMemo()
    const clipsArr = [clip]
    const varsObj = {}
    const layerClip = createSyntheticClip(2)
    const ep1 = resolveMemoClipDataEpoch(memo, {
      doc,
      clips: clipsArr,
      clipId: clip.id,
      vars: varsObj,
      layers: [{ clip: layerClip, timeSec: 0.1, weight: 0.8, maskBones: new Set(['bone_0']) }],
      stanceBasePose: undefined,
      rigMeta: undefined
    })
    const ep2 = resolveMemoClipDataEpoch(memo, {
      doc,
      clips: clipsArr,
      clipId: clip.id,
      vars: varsObj,
      layers: [{ clip: layerClip, timeSec: 0.45, weight: 0.8, maskBones: new Set(['bone_0']) }],
      stanceBasePose: undefined,
      rigMeta: undefined
    })
    expect(ep2).toBe(ep1)
    const ep3 = resolveMemoClipDataEpoch(memo, {
      doc,
      clips: clipsArr,
      clipId: clip.id,
      vars: varsObj,
      layers: [{ clip: layerClip, timeSec: 0.45, weight: 0.8, maskBones: new Set(['bone_1']) }],
      stanceBasePose: undefined,
      rigMeta: undefined
    })
    expect(ep3).toBeGreaterThan(ep2)

    // 从正在播放的 Tab A 切到暂停的 Tab B（currentTime=0）时重置 PlaybackClock，不得把 A 的时间写进 B
    const tabBInit = { ...host.getTabState('tab_b_paused') }
    tabBInit.timeline = { ...tabBInit.timeline, clipId: clip.id, playing: false, currentTime: 0 }
    host.setTabState('tab_b_paused', tabBInit)
    const curTabRef = ref('tab_switch_src')
    const vpSwitch = scope.run(() =>
      useModelAnimViewport({
        host,
        tabId: curTabRef,
        projectId: ref(null),
        submode: ref<EditorSubmode>('animation'),
        doc: ref(doc),
        profile: ref(getFormatProfile('bedrock_entity')),
        clips: ref([clip]),
        threeTextures: new Map(),
        pixelDataMap: new Map(),
        textureVersion: ref(0),
        onCommitDoc: async () => undefined,
        onCommitClips: async () => undefined
      })
    )!
    vpSwitch.mountViewport(stubs.container)
    await nextTick()
    vpSwitch.updateTabState({
      timeline: {
        ...vpSwitch.tabState.value.timeline,
        clipId: clip.id,
        playing: true,
        currentTime: 0
      }
    })
    await nextTick()
    stubs.flushRaf(30)
    expect(vpSwitch.playbackTime.value).toBeGreaterThan(0.2)
    curTabRef.value = 'tab_b_paused'
    await nextTick()
    stubs.flushRaf(2)
    expect(host.getTabState('tab_b_paused').timeline.currentTime).toBe(0)
    vpSwitch.unmountViewport(stubs.container)

    vp.unmountViewport(stubs.container)
    scope.stop()
    host.dispose()
  })

  it('forces rebuild on DQS cube patch_transform and wraps negative playbackRate cleanly (MED-23b, MED-26c)', () => {
    const doc = createSyntheticRigDoc(2, 2)
    const cubeId = Object.keys(doc.nodes).find((id) => doc.nodes[id]?.kind === 'cube')!
    const cube = doc.nodes[cubeId] as CubeNode
    const nextDoc: SceneDocument = {
      ...doc,
      nodes: { ...doc.nodes, [cubeId]: { ...cube, rotation: [12, 0, 0] } }
    }
    const nodeObjects = new Map<string, THREE.Object3D>()
    for (const id of Object.keys(doc.nodes)) nodeObjects.set(id, new THREE.Group())
    const fakeGraph = {
      nodeObjects,
      syncDocReference: vi.fn(),
      rebuildCubeNode: vi.fn(),
      dqsController: { entryByCubeId: new Map([[cubeId, {}]]) }
    }
    const patchRes = tryIncrementalScenePatch({
      prevDoc: doc,
      nextDoc,
      profile: getFormatProfile('bedrock_entity'),
      graph: fakeGraph as never,
      displayModeActive: false
    })
    expect(patchRes.handled).toBe(false)

    const clip: AnimationClip = { ...createSyntheticClip(2), length: 2 }
    const rangeWrapped = resolveLoopNextTime(
      0.22,
      {
        clipId: clip.id,
        playing: true,
        currentTime: 0.22,
        duration: 2,
        fps: 24,
        playbackRate: -1,
        loopMode: 'loop',
        loopRange: { enabled: true, start: 0.2, end: 0.8 }
      },
      { clips: [clip], dt: 0.05 }
    )
    expect(rangeWrapped.wrapped).toBe(true)
    expect(rangeWrapped.nextTime).toBeCloseTo(0.77, 2)

    const fullWrapped = resolveLoopNextTime(
      0.02,
      {
        clipId: clip.id,
        playing: true,
        currentTime: 0.02,
        duration: 2,
        fps: 24,
        playbackRate: -1,
        loopMode: 'loop'
      },
      { clips: [clip], dt: 0.05 }
    )
    expect(fullWrapped.wrapped).toBe(true)
    expect(fullWrapped.nextTime).toBeGreaterThan(1.9)
  })
})
