/** 动画控制器状态机 DAG、Molang 沙箱、控制器编解码桥接与移动地面着色器测试。 */
import { effectScope, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import {
  createEmptySceneDocument,
  getFormatProfile,
  stackAnimations,
  type AnimationClip,
  type AnimationController
} from '@workbench/mc-model-anim-engine'
import type { ModelLoadResult } from '../../../../../../../shared/dto/studio-editor'

const apiMocks = vi.hoisted(() => ({
  modelLoad: vi.fn<() => Promise<ModelLoadResult | null>>(async () => null),
  modelCommit: vi.fn(async (input: { readonly nextText: string }) => ({
    tabId: 'tab_ctrl',
    text: input.nextText,
    selectedPath: null,
    dirty: true,
    externalChanged: false,
    canUndo: true,
    canRedo: false,
    undoCount: 1
  })),
  onExternalChange: vi.fn(() => () => {}),
  onSceneChanged: vi.fn(() => () => {})
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, te: () => true })
}))

vi.mock('../../../../../composables/use-request', () => ({
  useRequest: () => ({
    run: async <T>(call: () => Promise<T>) => call(),
    failureText: () => null
  })
}))

vi.mock('../../../studio-editor-api', () => ({
  studioEditorApi: apiMocks
}))

import controllerZh from '../../../../../i18n/locales/studio-editor-model-anim-controller.zh-CN'
import controllerEn from '../../../../../i18n/locales/studio-editor-model-anim-controller.en-US'
import controllerEnRaw from '../../../../../i18n/locales/studio-editor-model-anim-controller.en-US.ts?raw'
import {
  buildParsedModelSession,
  serializeParsedSession
} from '../composables/session/scene-codec-bridge'
import {
  createDagNodeDrag,
  MAX_CONTROLLER_LOG_ENTRIES,
  useControllerPreview
} from './use-controller-preview'
import { useModelAnimSession } from '../composables/session/use-model-anim-session'
import { GpuTextureCache } from '../rendering'
import {
  createMovingGround,
  MOVING_GROUND_RENDER_ORDER,
  MOVING_GROUND_Y
} from '../viewport/moving-ground'
import {
  applyControllerDraft,
  buildInspectorDraft,
  canDeleteControllerDraft,
  createStarterController,
  deleteControllerDraft,
  formatStateAnimSummary,
  parseStateAnimsInput,
  removeControllerState,
  removeControllerTransition,
  upsertControllerState,
  upsertControllerTransition
} from './controller-crud'
import {
  buildControllerDagEdges,
  computeAutoDagLayout,
  computeDagCanvasBounds,
  computeEdgeGeometry,
  DAG_NODE_HEIGHT,
  DAG_NODE_WIDTH
} from './controller-dag-layout'
import controllerGraphSource from './ControllerGraphCanvas.vue?raw'
import molangSandboxSource from './MolangSandboxPanel.vue?raw'
import stateMachineIndexSource from './index?raw'

function makeSampleClips(): AnimationClip[] {
  const mkClip = (
    name: string,
    degX: number,
    loop: AnimationClip['loop'] = 'loop'
  ): AnimationClip => ({
    id: name,
    name,
    loop,
    override: false,
    length: 0.5,
    snapping: 20,
    tracks: [
      {
        boneName: 'body',
        channel: 'rotation',
        keyframes: [
          {
            id: `${name}_k0`,
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [degX, 0, 0] }]
          }
        ]
      }
    ],
    effects: []
  })
  return [mkClip('idle', 0), mkClip('walk', 20), mkClip('run', 45), mkClip('attack', 90, 'once')]
}

function makeSampleController(): AnimationController {
  return {
    id: 'controller.animation.hero',
    name: 'controller.animation.hero',
    initialState: 'idle',
    states: {
      idle: {
        animations: ['idle'],
        blendTransition: 0.2,
        blendViaShortestPath: true,
        transitions: [{ targetState: 'walk', condition: 'q.is_moving && v.speed > 0.1' }]
      },
      walk: {
        animations: ['walk'],
        blendTransition: 0.2,
        transitions: [
          { targetState: 'run', condition: 'v.speed >= 6' },
          { targetState: 'idle', condition: '!q.is_moving' }
        ]
      },
      run: {
        animations: ['run'],
        blendTransition: 0.15,
        transitions: [{ targetState: 'attack', condition: 'v.trigger_attack > 0' }]
      },
      attack: {
        animations: ['attack'],
        blendTransition: 0.2,
        transitions: [{ targetState: 'idle', condition: 'q.all_animations_finished' }]
      }
    }
  }
}

function makeBaseLoadResult(overrides: Partial<ModelLoadResult>): ModelLoadResult {
  return {
    tabId: 'tab_ctrl',
    filePath: '/proj/rp/animation_controllers/hero.animation_controllers.json',
    relativePath: 'rp/animation_controllers/hero.animation_controllers.json',
    assetKind: 'animation_controller',
    submode: 'animation',
    text: '{}',
    dirty: false,
    externalChanged: false,
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    selectedPath: null,
    context: {
      formatFlavor: 'bedrock',
      resolvedModelPath: null,
      resolvedModelText: null,
      textures: [],
      animations: [],
      controllers: [],
      entities: []
    },
    ...overrides
  }
}

describe('scene-codec-bridge & useModelAnimSession controllers', () => {
  beforeEach(() => {
    apiMocks.modelLoad.mockReset()
    apiMocks.modelCommit.mockClear()
  })

  it('decodes & serializes animation_controller while preserving JSONC spans on geo/anim', () => {
    const ctrlJson = JSON.stringify({
      format_version: '1.10.0',
      animation_controllers: {
        'controller.animation.hero': {
          initial_state: 'idle',
          states: {
            idle: {
              animations: ['idle'],
              transitions: [{ walk: 'q.is_moving' }]
            },
            walk: {
              animations: ['walk'],
              transitions: [{ idle: '!q.is_moving' }]
            }
          }
        }
      }
    })
    const parsedCtrl = buildParsedModelSession(makeBaseLoadResult({ text: ctrlJson }))
    expect(parsedCtrl.writableTarget).toBe('controller')
    expect(parsedCtrl.controllers).toHaveLength(1)
    expect(parsedCtrl.doc.controllers).toHaveLength(1)
    const serializedCtrl = serializeParsedSession(parsedCtrl, ctrlJson)
    expect(serializedCtrl).toContain('controller.animation.hero')
    expect(serializedCtrl).toContain('q.is_moving')

    const animJsonc = `{
      // keep user comment
      "format_version": "1.8.0",
      "animations": {
        "animation.hero.idle": {
          "loop": true,
          "animation_length": 1.0,
        },
      },
    }`
    const parsedAnim = buildParsedModelSession(
      makeBaseLoadResult({
        assetKind: 'animation',
        text: animJsonc,
        context: {
          formatFlavor: 'bedrock',
          resolvedModelPath: null,
          resolvedModelText: null,
          textures: [],
          animations: [],
          controllers: [
            {
              kind: 'animation_controller',
              filePath: '/proj/rp/animation_controllers/hero.animation_controllers.json',
              relativePath: 'rp/animation_controllers/hero.animation_controllers.json',
              name: 'hero',
              text: ctrlJson
            }
          ],
          entities: []
        }
      })
    )
    expect(parsedAnim.writableTarget).toBe('animation')
    expect(parsedAnim.controllers).toHaveLength(1)
    const serializedAnim = serializeParsedSession(parsedAnim, animJsonc)
    expect(serializedAnim).toContain('// keep user comment')

    const geoJsonc = `{
      // keep geo comment
      "format_version": "1.12.0",
      "minecraft:geometry": [{
        "description": { "identifier": "geometry.hero", "texture_width": 64, "texture_height": 64 },
        "bones": []
      }]
    }`
    const parsedGeo = buildParsedModelSession(
      makeBaseLoadResult({ assetKind: 'model', text: geoJsonc })
    )
    expect(parsedGeo.writableTarget).toBe('scene')
    const serializedGeo = serializeParsedSession(parsedGeo, geoJsonc)
    expect(serializedGeo).toContain('// keep geo comment')
  })

  it('exposes controllers computed and commitControllers in useModelAnimSession', async () => {
    const ctrlJson = JSON.stringify({
      format_version: '1.10.0',
      animation_controllers: {
        'controller.animation.mob': {
          initial_state: 'idle',
          states: { idle: { animations: ['idle'] } }
        }
      }
    })
    apiMocks.modelLoad.mockResolvedValueOnce(makeBaseLoadResult({ text: ctrlJson }))

    const scope = effectScope()
    let session!: ReturnType<typeof useModelAnimSession>
    const texCache = new GpuTextureCache()
    scope.run(() => {
      session = useModelAnimSession({
        tabId: ref('tab_ctrl'),
        projectId: ref('proj_1'),
        initialSubmode: ref('animation'),
        textureCache: texCache
      })
    })
    await vi.waitFor(() => expect(session.controllers.value).toHaveLength(1))
    const nextCtrl = upsertControllerState(session.controllers.value[0]!, {
      prevName: null,
      nextName: 'walk',
      state: { animations: ['walk'], transitions: [] }
    })
    await session.commitControllers([nextCtrl])
    expect(apiMocks.modelCommit).toHaveBeenCalledTimes(1)
    expect(session.controllers.value[0]?.states['walk']).toBeDefined()
    scope.stop()
    texCache.dispose()
  })
})

describe('controller-graph-layout & immutable CRUD', () => {
  it('computes BFS DAG layers, preserves manual positions, and separates reverse/self edges', () => {
    const ctrl = makeSampleController()
    const pos = computeAutoDagLayout(ctrl, { idle: { x: 40, y: 80 } })
    expect(pos['idle']).toEqual({ x: 40, y: 80 })
    expect(pos['walk']!.x).toBeGreaterThan(pos['idle']!.x)
    expect(pos['run']!.x).toBeGreaterThan(pos['walk']!.x)
    const bounds = computeDagCanvasBounds(pos)
    expect(bounds.width).toBeGreaterThanOrEqual(440)
    expect(bounds.height).toBeGreaterThanOrEqual(180)
    expect(DAG_NODE_WIDTH).toBe(144)
    expect(DAG_NODE_HEIGHT).toBe(48)

    const ctrlWithSelf = upsertControllerTransition(ctrl, {
      fromState: 'attack',
      index: null,
      transition: { targetState: 'attack', condition: 'v.combo > 0' }
    })
    const edges = buildControllerDagEdges(ctrlWithSelf, pos)
    const fwd = edges.find((e) => e.fromState === 'idle' && e.toState === 'walk')
    const rev = edges.find((e) => e.fromState === 'walk' && e.toState === 'idle')
    const selfLoop = edges.find((e) => e.fromState === 'attack' && e.toState === 'attack')
    expect(fwd).toBeDefined()
    expect(rev).toBeDefined()
    expect(
      Math.hypot(
        fwd!.geometry.labelX - rev!.geometry.labelX,
        fwd!.geometry.labelY - rev!.geometry.labelY
      )
    ).toBeGreaterThan(5)
    expect(selfLoop?.geometry.labelY).toBeLessThan(pos['attack']!.y)

    const customGeo = computeEdgeGeometry({
      fromPos: { x: 0, y: 0 },
      toPos: { x: 200, y: 0 },
      pairIndex: 0,
      pairTotal: 1,
      isSelfLoop: false
    })
    expect(customGeo.pathD).toContain('M ')
    expect(customGeo.arrowPoints.split(' ')).toHaveLength(3)
  })

  it('supports starter controller, state rename/delete, transition CRUD, and summary helpers', () => {
    let ctrl = createStarterController(1)
    const stDraft = buildInspectorDraft(ctrl, { kind: 'state', name: 'default' })
    if (stDraft.kind === 'state') {
      stDraft.name = 'idle'
      stDraft.anims = 'idle, breath'
      stDraft.makeInitial = true
    }
    expect(canDeleteControllerDraft(ctrl, stDraft)).toBe(false)
    ctrl = applyControllerDraft(ctrl, stDraft)
    expect(ctrl.initialState).toBe('idle')
    expect(formatStateAnimSummary(ctrl.states['idle']!)).toBe('idle, breath')
    expect(parseStateAnimsInput('a, b')).toEqual(['a', 'b'])

    ctrl = upsertControllerState(ctrl, {
      prevName: null,
      nextName: 'walk',
      state: { animations: ['walk'], transitions: [] }
    })
    const trDraft = buildInspectorDraft(ctrl, { kind: 'transition', edge: null })
    if (trDraft.kind === 'transition') {
      trDraft.fromState = 'idle'
      trDraft.toState = 'walk'
      trDraft.condition = 'q.is_moving'
    }
    ctrl = applyControllerDraft(ctrl, trDraft)
    expect(ctrl.states['idle']?.transitions).toHaveLength(1)

    ctrl = deleteControllerDraft(ctrl, {
      kind: 'transition',
      index: 0,
      fromState: 'idle',
      toState: 'walk',
      condition: 'q.is_moving'
    })
    expect(ctrl.states['idle']?.transitions).toHaveLength(0)

    ctrl = removeControllerTransition(ctrl, 'idle', 0)
    ctrl = removeControllerState(ctrl, 'walk')
    expect(ctrl.states['walk']).toBeUndefined()
  })
})

describe('useControllerPreview & moving-ground', () => {
  it('auto-discovers Molang vars, steps state machine, caps ring log <= 50, and feeds stackAnimations', () => {
    const controllers = ref<readonly AnimationController[]>([makeSampleController()])
    const clips = ref<readonly AnimationClip[]>(makeSampleClips())
    const scope = effectScope()
    let preview!: ReturnType<typeof useControllerPreview>
    scope.run(() => {
      preview = useControllerPreview({ controllers, clips })
    })

    expect(
      preview.sandboxVarEntries.value.some((v) => v.name === 'q.is_moving' && v.kind === 'boolean')
    ).toBe(true)
    expect(
      preview.sandboxVarEntries.value.some((v) => v.name === 'v.speed' && v.kind === 'number')
    ).toBe(true)

    preview.setSandboxVar('q.is_moving', true)
    preview.setSandboxVar('v.speed', 4)
    preview.stepTick(0.05, true)
    expect(preview.runtime.value?.currentState).toBe('walk')
    expect(preview.lastTransitionFlash.value?.toState).toBe('walk')
    expect(preview.activeLayers.value.length).toBeGreaterThan(0)

    // Advance mid-transition (0.1s of 0.2s -> Hermite weight 0.5 -> 10 deg)
    preview.stepTick(0.1, true)
    const doc = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'hero' })
    const stacked = stackAnimations(preview.activeLayers.value, {
      doc,
      profile: getFormatProfile('bedrock_entity'),
      variables: preview.numericMolangVars.value
    })
    expect(stacked.get('body')?.rotationDeg?.[0]).toBeCloseTo(10, 1)

    preview.setMovingGround({ enabled: true, speed: 6, angleDeg: 90 })
    preview.stepTick(0.1, true)
    expect(preview.distanceMoved.value).toBeCloseTo(0.6, 5)
    expect(preview.sandboxVars.value['q.modified_distance_moved']).toBeCloseTo(0.6, 5)
    expect(preview.sandboxVars.value['q.ground_speed']).toBe(6)

    // Verify ring buffer cap <= 50 across 80 transitions
    preview.setSandboxVar('v.speed', 8)
    preview.setSandboxVar('v.trigger_attack', 1)
    for (let i = 0; i < 80; i++) {
      preview.setSandboxVar('q.is_moving', i % 2 === 0)
      preview.stepTick(0.6, true)
    }
    expect(preview.transitionLog.value.length).toBeLessThanOrEqual(MAX_CONTROLLER_LOG_ENTRIES)

    preview.resetRuntime()
    expect(preview.runtime.value?.currentState).toBe('idle')
    expect(preview.transitionLog.value).toHaveLength(0)
    expect(preview.distanceMoved.value).toBe(0)

    // Verify circuit breaker flag on cyclic unconditional transitions
    const loopCtrl: AnimationController = {
      id: 'loop_ctrl',
      name: 'loop_ctrl',
      initialState: 'a',
      states: {
        a: { animations: [], transitions: [{ targetState: 'b', condition: '1' }] },
        b: { animations: [], transitions: [{ targetState: 'a', condition: '1' }] }
      }
    }
    controllers.value = [loopCtrl]
    preview.stepTick(0.016, true)
    expect(preview.runtime.value?.circuitBroken).toBe(true)

    // Verify DAG node drag vs click discrimination
    const clicked: string[] = []
    const pos = ref({ idle: { x: 20, y: 30 } })
    const dragCtrl = createDagNodeDrag(pos, (n) => clicked.push(n))
    dragCtrl.start('idle', { clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent)
    dragCtrl.end('idle')
    expect(clicked).toEqual(['idle'])
    dragCtrl.start('idle', { clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent)
    dragCtrl.move({ clientX: 30, clientY: 45 } as PointerEvent)
    dragCtrl.end('idle')
    expect(pos.value.idle).toEqual({ x: 40, y: 65 })
    expect(clicked).toEqual(['idle'])
    scope.stop()
  })

  it('updates moving-ground shader uniform in O(1) with zero geometry rebuilds', () => {
    const mg = createMovingGround({ planeSize: 128, tileSize: 16 })
    expect(mg.mesh.position.y).toBe(MOVING_GROUND_Y)
    expect(mg.mesh.renderOrder).toBe(MOVING_GROUND_RENDER_ORDER)
    expect(mg.material.glslVersion).toBe(THREE.GLSL3)

    const initialGeo = mg.mesh.geometry
    const initialPosAttr = initialGeo.getAttribute('position')
    const disposeSpy = vi.spyOn(initialGeo, 'dispose')

    // Disabled or paused: uniform stays unchanged
    mg.step({ enabled: false, playing: true, speed: 5, angleDeg: 0, dtSec: 0.1 })
    expect(mg.mesh.visible).toBe(false)
    const offset = mg.material.uniforms['uGroundOffset']?.value as THREE.Vector2
    expect(offset.x).toBe(0)

    mg.step({ enabled: true, playing: false, speed: 5, angleDeg: 0, dtSec: 0.1 })
    expect(mg.mesh.visible).toBe(true)
    expect(offset.x).toBe(0)

    for (let i = 0; i < 120; i++) {
      mg.step({ enabled: true, playing: true, speed: 4, angleDeg: 0, dtSec: 1 / 60 })
    }
    expect(offset.x).toBeGreaterThan(0)
    expect(mg.mesh.geometry).toBe(initialGeo)
    expect(mg.mesh.geometry.getAttribute('position')).toBe(initialPosAttr)
    expect(disposeSpy).not.toHaveBeenCalled()

    mg.setTileSize(32)
    expect(mg.material.uniforms['uTileSize']?.value).toBe(32)
    mg.resetOffset()
    expect(offset.x).toBe(0)
    expect(offset.y).toBe(0)

    mg.dispose()
    expect(disposeSpy).toHaveBeenCalledTimes(1)
  })
})

describe('UI compliance & controller locale parity', () => {
  it('enforces no NCollapse*, no #hex, no eval, no animated NTabs, and locale schema parity', () => {
    expect(stateMachineIndexSource).toContain('ControllerGraphCanvas')
    expect(stateMachineIndexSource).toContain('MolangSandboxPanel')
    for (const src of [controllerGraphSource, molangSandboxSource]) {
      expect(src).not.toMatch(/NCollapse/)
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(src).not.toMatch(/\beval\s*\(|new\s+Function/)
      expect(src).not.toMatch(/<NTabs[^>]*\banimated\b/)
    }

    const zhKeys = Object.keys(controllerZh.controller).sort()
    const enKeys = Object.keys(controllerEn.controller).sort()
    expect(enKeys).toEqual(zhKeys)
    for (const k of zhKeys) {
      const zv = controllerZh.controller[k as keyof typeof controllerZh.controller]
      const ev = controllerEn.controller[k as keyof typeof controllerEn.controller]
      expect(zv.trim()).not.toBe('')
      expect(ev.trim()).not.toBe('')
      expect(zv).not.toMatch(/[@|]/)
      expect(ev).not.toMatch(/[@|]/)
    }
    expect(controllerEnRaw.split(/\r?\n/, 1)[0]).toMatch(
      /^\/\*\* .+：机器翻译，未经人工复审，不确定准确性。 \*\/$/
    )
  })
})
