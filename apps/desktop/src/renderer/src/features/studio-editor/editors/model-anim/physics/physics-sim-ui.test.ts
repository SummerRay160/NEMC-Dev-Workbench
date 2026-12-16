import { describe, expect, it, vi } from 'vitest'
import { createSSRApp, effectScope, h, ref, computed } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { createI18n } from 'vue-i18n'
import * as THREE from 'three'
import {
  createEmptyCubeFaces,
  DEFAULT_MC_GRAVITY_PX_S2,
  encodeBedrockAnimation,
  evaluateClipPose,
  inferRigPhysicsMeta,
  solveSceneForwardKinematics,
  validateRigPhysicsMeta,
  validateRigSidecarDocument,
  type AnimationClip,
  type BoneGroupNode,
  type CubeNode,
  type PhysicsWorldPort,
  type RigCombatFrame,
  type RigSidecarDocument,
  type SceneDocument,
  type SingleSegmentBendConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import zhCN from '../../../../../i18n/locales/studio-editor-model-anim.zh-CN'
import enUS from '../../../../../i18n/locales/studio-editor-model-anim.en-US'
import physicsDrawerRaw from './PhysicsSimDrawer.vue?raw'
import physicsSpaceRaw from './PhysicsSpaceSection.vue?raw'
import physicsTrajRaw from './PhysicsTrajectorySection.vue?raw'
import physicsSpringRaw from './PhysicsSpringSection.vue?raw'
import overlayPopoverRaw from '../components/ModelAnimOverlayPopover.vue?raw'
import actionBarRaw from '../components/ModelActionBar.vue?raw'
import editorOverlaysRaw from '../components/ModelAnimEditorOverlays.vue?raw'
import editorViewRaw from '../ModelAnimEditorView.vue?raw'
import { createDelayedFlag, runSimulatePhysicsRpc } from './physics-space-ops'
import { createPhysicsGhostOverlay } from '../viewport/physics-ghost-overlay'
import type { ViewportMaterialFactory } from '../rendering'
import {
  buildSidecarPayload,
  lookupClipAudioBinding,
  resolveAudioClipStorageKey,
  sanitizeAudioTrackMap
} from '../composables/rig/rig-sidecar-codec'
import {
  flushPendingRigSave,
  loadRigSidecarForSource,
  scheduleRigSidecarSave,
  type RigPhysicsState
} from '../composables/rig/rig-sidecar-io'
import {
  createPhysicsGhostOverlayHook,
  createPhysicsViewportBridge,
  detectSecondarySpringChains,
  registerPhysicsViewportBridge,
  usePhysicsSim
} from './use-physics-sim'
import { buildBoneSelectOptions, renderRigMarqueeLabel } from '../rig/rig-drawer-constants'

const apiMocks = vi.hoisted(() => ({
  load: vi.fn<
    (
      _arg?: unknown
    ) => Promise<{ kind: 'ok'; value: { found: boolean; sidecar: RigSidecarDocument | null } }>
  >(async () => ({
    kind: 'ok' as const,
    value: { found: false, sidecar: null as RigSidecarDocument | null }
  })),
  save: vi.fn<(_arg?: unknown) => Promise<{ kind: 'ok'; value: { saved: boolean } }>>(async () => ({
    kind: 'ok' as const,
    value: { saved: true }
  }))
}))

vi.mock('../../../studio-editor-api', () => ({
  studioEditorApi: {
    loadRigMeta: apiMocks.load,
    saveRigMeta: apiMocks.save,
    exportBendGeo: vi.fn()
  }
}))

vi.mock('../../../../../components/base/MarqueeText.vue', () => ({
  default: (props: { readonly text?: string; readonly title?: string }) =>
    h('span', { class: 'marquee-stub', title: props.title ?? '' }, props.text ?? '')
}))

const LONG_BONE = 'bone_very_long_cape_ornament_shoulder_joint_0123456789_segment'

function makeTestDoc(): SceneDocument {
  const cube = (id: string, parentId: string, name: string, o: Vec3, s: Vec3): CubeNode => ({
    id,
    kind: 'cube',
    name,
    parentId,
    visible: true,
    locked: false,
    export: true,
    from: o,
    to: [o[0] + s[0], o[1] + s[1], o[2] + s[2]],
    origin: o,
    rotation: [0, 0, 0],
    inflate: 0,
    stretch: [1, 1, 1],
    boxUv: true,
    uvOffset: [0, 0],
    mirrorUv: false,
    faces: createEmptyCubeFaces(null, true),
    colorIndex: 0
  })
  const bone = (
    id: string,
    parentId: string | null,
    name: string,
    origin: Vec3,
    children: readonly string[]
  ): BoneGroupNode => ({
    id,
    kind: 'group',
    name,
    parentId,
    visible: true,
    locked: false,
    export: true,
    origin,
    rotation: [0, 0, 0],
    mirrorUv: false,
    reset: false,
    colorIndex: 0,
    children
  })
  return {
    id: 'doc_phys',
    name: 'phys_test',
    formatId: 'bedrock_entity',
    modelIdentifier: 'geometry.phys_test',
    textureWidth: 64,
    textureHeight: 64,
    visibleBox: [32, 32, 32],
    visibleBoxOffset: [0, 16, 0],
    ambientOcclusion: true,
    frontGuiLight: false,
    rootNodes: ['bone:root'],
    textures: [],
    displaySlots: {},
    animations: [],
    controllers: [],
    nodes: {
      'bone:root': bone(
        'bone:root',
        null,
        'root',
        [0, 0, 0],
        ['bone:hand', 'bone:cape_0', 'cube:root']
      ),
      'cube:root': cube('cube:root', 'bone:root', 'root_box', [-4, 0, -4], [8, 8, 8]),
      'bone:hand': bone('bone:hand', 'bone:root', LONG_BONE, [4, 12, 0], ['cube:hand']),
      'cube:hand': cube('cube:hand', 'bone:hand', 'hand_box', [2, 10, -2], [4, 6, 4]),
      'bone:cape_0': bone('bone:cape_0', 'bone:root', 'cape_0', [0, 20, -2], ['bone:cape_1']),
      'bone:cape_1': bone('bone:cape_1', 'bone:cape_0', 'cape_1', [0, 12, -2], [])
    }
  }
}

function makeTestClip(): AnimationClip {
  return {
    id: 'clip_1',
    name: 'throw',
    length: 1,
    loop: 'once',
    override: false,
    snapping: 24,
    effects: [],
    tracks: [
      {
        boneName: 'root',
        channel: 'position',
        keyframes: [
          {
            id: 'r_p0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 0, 0] }]
          },
          {
            id: 'r_p1',
            time: 1,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [12, 4, -6] }]
          }
        ]
      },
      {
        boneName: 'root',
        channel: 'rotation',
        keyframes: [
          {
            id: 'r_r0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 0, 0] }]
          },
          {
            id: 'r_r1',
            time: 1,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 45, 0] }]
          }
        ]
      },
      {
        boneName: LONG_BONE,
        channel: 'position',
        keyframes: [
          {
            id: 'h_p0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [2, 4, 1] }]
          }
        ]
      }
    ]
  }
}

function createFakePort(): PhysicsWorldPort {
  return {
    simulateObbBody: async ({ body, world, maxDurationSec, dt = 1 / 60 }) => {
      const n = Math.max(4, Math.min(60, Math.round(maxDurationSec / dt)))
      const out = []
      const r = body.restitution
      for (let i = 0; i <= n; i++) {
        const t = Number((i * dt).toFixed(4))
        const py = Math.max(
          world.groundY + body.halfExtents[1],
          body.initialPos[1] + body.initialLinearVel[1] * t + 0.5 * world.gravity[1] * t * t
        )
        const hit = py <= world.groundY + body.halfExtents[1] + 1e-4 ? 1 : 0
        out.push({
          time: t,
          position: [
            body.initialPos[0] + body.initialLinearVel[0] * t,
            py + hit * r * 0.5,
            body.initialPos[2] + body.initialLinearVel[2] * t
          ] as Vec3,
          quaternion: [0, 0, 0, 1] as const,
          linearVel: body.initialLinearVel,
          angularVel: [0, 0, 0] as Vec3,
          contactCount: i >= 12 ? 1 : 0,
          sleeping: false
        })
      }
      return out
    }
  }
}

function createSimHarness(commitFn?: (next: readonly AnimationClip[]) => Promise<void>) {
  const doc = ref<SceneDocument | null>(makeTestDoc())
  const clips = ref<readonly AnimationClip[]>([makeTestClip()])
  const committed: AnimationClip[][] = []
  const commitClips =
    commitFn ??
    (async (next) => {
      committed.push([...next])
      clips.value = next
    })
  const scope = effectScope()
  const sim = scope.run(() =>
    usePhysicsSim({
      doc,
      profile: ref(null),
      clips,
      clipId: computed(() => 'clip_1'),
      currentTime: computed(() => 0.5),
      fps: computed(() => 24),
      selectedNodeIds: computed(() => ['bone:hand']),
      rigMeta: ref(null),
      commitClips,
      portFactory: createFakePort
    })
  )!
  return { doc, clips, committed, sim, dispose: () => scope.stop() }
}

describe('ModelAnim physics simulation & UI integration', () => {
  it('preserves world pose within 1e-4 on Space Switch and supports world/parent range bake', async () => {
    const { doc, clips, committed, sim, dispose } = createSimHarness()
    const d = doc.value as SceneDocument
    const beforeFk = solveSceneForwardKinematics(d, {
      poses: evaluateClipPose(clips.value[0]!, 0.5, { doc: d })
    })
    const beforeWorld = beforeFk.get('bone:hand')!.worldPos

    sim.patchConfig({ targetSpace: 'world' })
    expect(sim.config.value.targetSpace).toBe('world')
    expect(sim.config.value.activeSpace).toBe('local')
    expect(committed).toHaveLength(0)

    await sim.switchSpace('world')
    expect(sim.config.value.activeSpace).toBe('world')
    expect(sim.lastSpaceResult.value).not.toBeNull()
    expect(committed).toHaveLength(1)

    await sim.switchSpace('local')
    expect(sim.config.value.activeSpace).toBe('local')
    expect(committed).toHaveLength(2)
    const rtFk = solveSceneForwardKinematics(d, {
      poses: evaluateClipPose(committed[1]![0]!, 0.5, { doc: d })
    })
    const rtWorld = rtFk.get('bone:hand')!.worldPos
    expect(
      Math.hypot(
        rtWorld[0] - beforeWorld[0],
        rtWorld[1] - beforeWorld[1],
        rtWorld[2] - beforeWorld[2]
      )
    ).toBeLessThan(1e-4)

    await sim.switchSpace('world')
    expect(sim.config.value.activeSpace).toBe('world')
    expect(committed).toHaveLength(3)
    await sim.bakeSpaceRange()
    expect(committed).toHaveLength(4)
    expect(sim.config.value.activeSpace).toBe('local')
    const bakedFk = solveSceneForwardKinematics(d, {
      poses: evaluateClipPose(committed[3]![0]!, 0.75, { doc: d })
    })
    const pinnedWorld = bakedFk.get('bone:hand')!.worldPos
    expect(
      Math.hypot(
        pinnedWorld[0] - beforeWorld[0],
        pinnedWorld[1] - beforeWorld[1],
        pinnedWorld[2] - beforeWorld[2]
      )
    ).toBeLessThan(1e-4)

    sim.patchConfig({ targetSpace: 'parent_override', parentOverrideBone: 'root' })
    await sim.switchSpace('parent_override')
    expect(sim.config.value.activeSpace).toBe('parent_override')
    await sim.bakeSpaceRange()
    expect(committed).toHaveLength(6)
    expect(sim.config.value.activeSpace).toBe('local')
    dispose()
  })

  it('updates parabolic aim, syncs PhysicsGhostOverlay handles/bounces, and cleans up on dispose', () => {
    const { doc, clips, sim, dispose } = createSimHarness()
    sim.setAimTargetPos([28, 0, 10], true)
    expect(sim.config.value.launchMode).toBe('target_aim')
    expect(sim.config.value.ghostEnabled).toBe(true)
    expect(sim.config.value.aimPickMode).toBe(false)
    expect(sim.arcSolution.value?.previewPoints.length).toBeGreaterThan(4)

    sim.setArcHeightFromWorldY(26)
    expect(sim.arcSolution.value?.apexPos[1]).toBeGreaterThan(20)

    const rootGroup = new THREE.Group()
    const boneGroup = new THREE.Group()
    boneGroup.name = LONG_BONE
    boneGroup.userData = { nodeKind: 'group' }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2))
    boneGroup.add(mesh)
    rootGroup.add(boneGroup)
    const graph = {
      root: rootGroup,
      nodeObjects: new Map([['bone:hand', boneGroup]]),
      cubeMeshes: new Map(),
      materialFactory: {
        createMaterial: () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 })
      } as unknown as ViewportMaterialFactory,
      dispose: vi.fn()
    }
    const overlay = createPhysicsGhostOverlay()
    overlay.sync({
      enabled: true,
      graph: graph as never,
      doc: doc.value,
      clip: clips.value[0]!,
      poseEpoch: 1,
      boneName: LONG_BONE,
      ghostSamples: [
        {
          time: 0,
          position: [4, 12, 0],
          quaternion: [0, 0, 0, 1],
          linearVel: [8, 12, 0],
          angularVel: [0, 0, 0],
          contactCount: 0,
          sleeping: false
        },
        {
          time: 0.3,
          position: [12, 16, 4],
          quaternion: [0, 0, 0, 1],
          linearVel: [8, 4, 0],
          angularVel: [0, 0, 0],
          contactCount: 0,
          sleeping: false
        },
        {
          time: 0.6,
          position: [28, 0, 10],
          quaternion: [0, 0, 0, 1],
          linearVel: [8, -10, 0],
          angularVel: [0, 0, 0],
          contactCount: 1,
          sleeping: false
        }
      ],
      arcSolution: sim.arcSolution.value,
      targetPos: [28, 0, 10],
      aimPickMode: false
    })
    expect(overlay.getStats().ghostCount).toBeGreaterThanOrEqual(2)
    expect(overlay.getStats().bounceCount).toBe(1)
    expect(overlay.getStats().handleCount).toBe(2)

    const hitTarget = overlay.pickHandle(
      new THREE.Ray(new THREE.Vector3(28, 5, 10), new THREE.Vector3(0, -1, 0))
    )
    expect(hitTarget?.kind).toBe('target')
    expect(
      overlay.pickHandle(
        new THREE.Ray(new THREE.Vector3(999, 999, 999), new THREE.Vector3(0, 1, 0))
      )
    ).toBeNull()

    const bridge = createPhysicsViewportBridge()
    bridge.bind(sim)
    const extObj = {}
    registerPhysicsViewportBridge(extObj, bridge)
    sim.patchConfig({ aimPickMode: true })
    const hook = createPhysicsGhostOverlayHook(
      { graph: null, requestRender: vi.fn(), overlayRuntime: { physicsGhost: overlay } } as never,
      { submode: ref('animation'), extensions: extObj } as never,
      {} as never
    )
    const ray = new THREE.Ray(
      new THREE.Vector3(15, 10, -5),
      new THREE.Vector3(0, -1, 0).normalize()
    )
    expect(hook.beginDrag({ ray, ndc: { x: 0, y: 0 }, shiftKey: false } as never)).toBe(true)
    hook.commitDrag({} as never)
    expect(sim.config.value.aimPickMode).toBe(false)

    overlay.dispose()
    expect(overlay.getStats().handleCount).toBe(0)
    dispose()
  })

  it('keeps clip unmutated during Ghost preview, commits single undoable snapshot, and allows re-tune after undo', async () => {
    const { clips, committed, sim, dispose } = createSimHarness()
    const origClip = clips.value[0]!
    sim.patchConfig({ ghostEnabled: true, restitution: 0.45, friction: 0.65, posTolerance: 0.25 })
    await new Promise((r) => setTimeout(r, 90))
    expect(sim.ghostSamples.value.length).toBeGreaterThan(2)
    expect(clips.value[0]).toBe(origClip)

    await sim.bakeRigidBody()
    expect(committed).toHaveLength(1)
    expect(sim.lastBakeCount.value).toBeGreaterThan(0)
    expect(sim.config.value.restitution).toBe(0.45)

    clips.value = [origClip]
    sim.patchConfig({
      restitution: 0.85,
      friction: 0.2,
      posTolerance: 0.1,
      gravityY: DEFAULT_MC_GRAVITY_PX_S2
    })
    await sim.bakeRigidBody()
    expect(committed).toHaveLength(2)
    expect(sim.config.value.restitution).toBe(0.85)
    expect(sim.config.value.posTolerance).toBe(0.1)
    dispose()
  })

  it('previews and bakes secondary spring chains', async () => {
    const { doc, committed, sim, dispose } = createSimHarness()
    const chains = detectSecondarySpringChains(doc.value, null, LONG_BONE)
    const capeChain = chains.find(
      (c) => c.boneNames.includes('cape_0') && c.boneNames.includes('cape_1')
    )
    expect(capeChain).toBeDefined()
    sim.patchConfig({
      springGhostEnabled: true,
      selectedChainId: capeChain!.id,
      stiffness: 0.6,
      damping: 0.25,
      windVec: [4, 0, -2]
    })
    expect(sim.secondaryFrames.value.length).toBeGreaterThan(0)
    await sim.bakeSecondarySpring()
    expect(committed).toHaveLength(1)
    expect(
      committed[0]![0]!.tracks.some((tr) => tr.boneName === 'cape_1' && tr.channel === 'rotation')
    ).toBe(true)
    dispose()
  })

  it('compiles physics Vue SFCs cleanly, renders bone marquee options & i18n copy, and obeys --nw-* CSS rules', async () => {
    const { doc, dispose } = createSimHarness()
    const sfcEntries = [
      ['PhysicsSimDrawer.vue', physicsDrawerRaw],
      ['PhysicsSpaceSection.vue', physicsSpaceRaw],
      ['PhysicsTrajectorySection.vue', physicsTrajRaw],
      ['PhysicsSpringSection.vue', physicsSpringRaw]
    ] as const
    for (const [f, src] of sfcEntries) {
      expect(src).not.toMatch(/NCollapse/u)
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}|rgb\(|rgba\(/u)
      expect(src).toMatch(/var\(--nw-/u)
      const { descriptor, errors } = parse(src, { filename: f })
      expect(errors).toHaveLength(0)
      const sc = compileScript(descriptor, { id: f })
      expect(sc.content).toBeTruthy()
      const tpl = compileTemplate({
        source: descriptor.template!.content,
        filename: f,
        id: f,
        compilerOptions: { bindingMetadata: sc.bindings }
      })
      expect(tpl.errors).toHaveLength(0)
      for (const m of src.matchAll(/tp\('([A-Za-z0-9_]+)'/gu)) {
        const k = m[1] as keyof typeof zhCN.physics
        expect(zhCN.physics[k]).toBeTruthy()
        expect(enUS.physics[k]).toBeTruthy()
      }
    }
    expect(physicsSpaceRaw).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))')
    expect(physicsSpaceRaw).toContain('targetSpace')

    const opts = buildBoneSelectOptions(doc.value)
    expect(opts.some((o) => o.value === LONG_BONE)).toBe(true)
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const i18n = createI18n({
        legacy: false,
        locale,
        messages: {
          'zh-CN': { studioEditor: { modelAnim: zhCN } },
          'en-US': { studioEditor: { modelAnim: enUS } }
        }
      })
      const app = createSSRApp({
        render() {
          return h('aside', { class: 'phys-drawer' }, [
            h('span', i18n.global.t('studioEditor.modelAnim.physics.drawerTitle')),
            h('span', i18n.global.t('studioEditor.modelAnim.physics.spaceSectionTitle')),
            h('span', i18n.global.t('studioEditor.modelAnim.physics.trajSectionTitle')),
            h('span', i18n.global.t('studioEditor.modelAnim.physics.springSectionTitle')),
            ...opts.map((o) => renderRigMarqueeLabel(o))
          ])
        }
      })
      app.use(i18n)
      const html = await renderToString(app)
      expect(html).not.toContain('undefined')
      expect(html).toContain(LONG_BONE)
    }

    expect(overlayPopoverRaw).toContain('physicsGhostEnabled')
    expect(actionBarRaw).toContain('openPhysicsSim')
    expect(editorOverlaysRaw).toContain('PhysicsSimDrawer')
    expect(editorViewRaw).toContain('ModelAnimEditorOverlays')
    dispose()
  })

  it('locks launchTimeSec during playback, cleans up ghost/aim after bake, isolates baking from simulating, and debounces simulatingTag > 200ms', async () => {
    let simResolve:
      ((rows: Awaited<ReturnType<PhysicsWorldPort['simulateObbBody']>>) => void) | null = null
    const simulateSpy = vi.fn<PhysicsWorldPort['simulateObbBody']>(async () => {
      return [
        {
          time: 0,
          position: [4, 12, 0] as Vec3,
          quaternion: [0, 0, 0, 1] as const,
          linearVel: [8, 10, 0] as Vec3,
          angularVel: [0, 0, 0] as Vec3,
          contactCount: 0,
          sleeping: false
        },
        {
          time: 0.25,
          position: [12, 8, 0] as Vec3,
          quaternion: [0, 0, 0, 1] as const,
          linearVel: [8, 2, 0] as Vec3,
          angularVel: [0, 0, 0] as Vec3,
          contactCount: 0,
          sleeping: false
        }
      ]
    })
    const doc = ref<SceneDocument | null>(makeTestDoc())
    const clips = ref<readonly AnimationClip[]>([makeTestClip()])
    const timeRef = ref(0.25)
    const scope = effectScope()
    const sim = scope.run(() =>
      usePhysicsSim({
        doc,
        profile: ref(null),
        clips,
        clipId: computed(() => 'clip_1'),
        currentTime: computed(() => timeRef.value),
        fps: computed(() => 24),
        selectedNodeIds: computed(() => ['bone:hand']),
        rigMeta: ref(null),
        commitClips: async (next) => {
          clips.value = next
        },
        portFactory: () => ({ simulateObbBody: simulateSpy })
      })
    )!

    // 开启虚影时自动捕获当前播放头 0.25s 为 launchTimeSec
    sim.patchConfig({ ghostEnabled: true, aimPickMode: true })
    expect(sim.config.value.launchTimeSec).toBe(0.25)
    expect(sim.drawerProps.value.baking).toBe(false)
    await new Promise((r) => setTimeout(r, 80))
    const callsAfterInit = simulateSpy.mock.calls.length
    const arcBeforePlayback = sim.arcSolution.value

    // 播放推进 currentTime 不得触发刚体模拟或漂移起点
    timeRef.value = 0.5
    await new Promise((r) => setTimeout(r, 80))
    timeRef.value = 0.9
    await new Promise((r) => setTimeout(r, 80))
    expect(simulateSpy.mock.calls.length).toBe(callsAfterInit)
    expect(sim.config.value.launchTimeSec).toBe(0.25)
    expect(sim.arcSolution.value).toBe(arcBeforePlayback)

    // 手动设为当前帧会刷新 launchTimeSec
    sim.setLaunchTimeToCurrent()
    expect(sim.config.value.launchTimeSec).toBe(0.9)
    await new Promise((r) => setTimeout(r, 80))

    // 烘焙期间 baking=true 独立于 simulating，烘焙结束后关闭虚影与瞄准拾取
    simulateSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          simResolve = resolve
        })
    )
    const bakePromise = sim.bakeRigidBody()
    expect(sim.baking.value).toBe(true)
    expect(sim.drawerProps.value.baking).toBe(true)
    expect(sim.simulating.value).toBe(false)
    simResolve!([
      {
        time: 0,
        position: [4, 12, 0] as Vec3,
        quaternion: [0, 0, 0, 1] as const,
        linearVel: [8, 10, 0] as Vec3,
        angularVel: [0, 0, 0] as Vec3,
        contactCount: 0,
        sleeping: false
      }
    ])
    await bakePromise
    expect(sim.baking.value).toBe(false)
    expect(sim.config.value.ghostEnabled).toBe(false)
    expect(sim.config.value.aimPickMode).toBe(false)

    // UI 源码不变量：烘焙按钮绑定 :loading="baking"，状态条固定最小高度且 > 200ms 防抖
    expect(physicsTrajRaw).toContain(':loading="baking"')
    expect(physicsTrajRaw).not.toContain(':loading="simulating"')
    expect(physicsDrawerRaw).toContain('createDelayedFlag(200')
    expect(physicsDrawerRaw).toContain('min-height: var(--nw-h-sm)')

    vi.useFakeTimers()
    try {
      const states: boolean[] = []
      const flag = createDelayedFlag(200, (v) => states.push(v))
      flag.sync(true)
      vi.advanceTimersByTime(50)
      flag.sync(false)
      expect(states).toEqual([false])

      flag.sync(true)
      vi.advanceTimersByTime(210)
      expect(states).toEqual([false, true])
      flag.dispose()
    } finally {
      vi.useRealTimers()
    }
    scope.stop()
  })

  it('persists per-clip audio bindings through RigSidecarDocument & sidecar I/O', async () => {
    const clip = makeTestClip()
    const key = resolveAudioClipStorageKey(clip.id, [clip])
    expect(key).toBe('throw')
    const map = sanitizeAudioTrackMap(
      { [clip.id]: { filePath: 'sounds/hit.ogg', offsetSec: 0.25, volume: 0.8, muted: false } },
      [clip]
    )
    expect(map.throw?.filePath).toBe('sounds/hit.ogg')
    expect(lookupClipAudioBinding(map, clip)?.offsetSec).toBe(0.25)

    const bendConfig: SingleSegmentBendConfig = {
      enabled: false,
      deformationMode: 'flexible_dqs',
      splitRatio: 0.5,
      seamOverlap: 0.25,
      adaptiveSeamOverlap: true,
      dqsRingCount: 7,
      coreInflateDelta: -0.012,
      outerInflateDelta: -0.015,
      includeJointHelpers: false,
      splitTorso: false,
      torsoSplitMode: 'three_seg',
      torsoSplitRatio: 0.5
    }
    const sourceKey = { kind: 'project' as const, relativePath: 'models/entity/hero.geo.json' }
    const doc = makeTestDoc()
    const baseRigMeta = inferRigPhysicsMeta(doc)
    const payload = buildSidecarPayload({
      sourceKey,
      rigMeta: baseRigMeta,
      bendConfig,
      combatFramesByClip: {},
      audioTrackByClip: map
    })
    expect(payload.audioTrackByClip?.throw?.offsetSec).toBe(0.25)

    apiMocks.load.mockResolvedValueOnce({
      kind: 'ok' as const,
      value: { found: true, sidecar: payload }
    })
    const state: RigPhysicsState = {
      opts: {
        projectId: ref('proj_1'),
        submode: ref('animation'),
        sourceDoc: computed(() => doc),
        profile: computed(() => null),
        clips: computed(() => [clip]),
        canEditModel: computed(() => true),
        activeRelativePath: computed(() => 'models/entity/hero.geo.json'),
        resolvedModelRelativePath: computed(() => 'models/entity/hero.geo.json'),
        rigSource: computed(() => ({ kind: 'none' as const })),
        externalModelText: computed(() => null),
        getSelectedNodeIds: () => [],
        onSelectNodes: vi.fn(),
        combatFramesByClip: computed(() => ({})),
        hydrateCombatFrames: vi.fn(),
        exportCombatFramesMap: () => ({})
      },
      baseRigMeta: ref(baseRigMeta),
      bendConfig: ref(bendConfig),
      stanceBasePose: ref({ enabled: false, squatDepth: 0, armBend: 0, boneOffsets: {} }),
      ikConfig: ref({ ikEnabled: false, showPoleVectors: true, showJointLimits: true }),
      pinnedChainIds: ref(new Set()),
      fbikMode: ref(false),
      clampedBones: ref(new Set()),
      activeIkHandleKey: ref(null),
      storageMode: ref('project_sidecar'),
      loadingSidecar: ref(false),
      exportingBendGeo: ref(false),
      audioTrackByClip: ref({}),
      loadSeq: 0,
      hydrating: false,
      loadedCompositeKey: '',
      saveTimer: null,
      pendingSave: null
    }
    await loadRigSidecarForSource(state, { pid: 'proj_1', sourceKey, doc })
    expect(lookupClipAudioBinding(state.audioTrackByClip.value, clip)?.filePath).toBe(
      'sounds/hit.ogg'
    )

    apiMocks.save.mockClear()
    state.audioTrackByClip.value = {
      throw: { filePath: 'sounds/slash.ogg', offsetSec: 0.5, volume: 1.2, muted: false }
    }
    scheduleRigSidecarSave(state, () => sourceKey)
    flushPendingRigSave(state)
    await new Promise((r) => setTimeout(r, 15))
    expect(apiMocks.save).toHaveBeenCalledTimes(1)
    const savedArg = apiMocks.save.mock.calls[0]?.[0] as unknown as {
      readonly sidecar: RigSidecarDocument
    }
    expect(savedArg.sidecar.audioTrackByClip?.throw?.filePath).toBe('sounds/slash.ogg')
  })

  it('validates RigSidecarDocument physics/spring/audio boundaries and rejects invalid payloads', () => {
    const doc = makeTestDoc()
    const inferred = inferRigPhysicsMeta(doc)
    const bendConfig: SingleSegmentBendConfig = {
      enabled: false,
      deformationMode: 'flexible_dqs',
      splitRatio: 0.5,
      seamOverlap: 0.25,
      adaptiveSeamOverlap: true,
      dqsRingCount: 7,
      coreInflateDelta: -0.012,
      outerInflateDelta: -0.015,
      includeJointHelpers: false,
      splitTorso: false,
      torsoSplitMode: 'three_seg',
      torsoSplitRatio: 0.5
    }
    const validSidecar: RigSidecarDocument = {
      version: 1,
      sourceKind: 'project',
      modelKey: 'project:models/entity/hero.geo.json',
      rigMeta: {
        ...inferred,
        physicsCollider: {
          halfExtents: [4, 6, 4],
          offset: [0, 2, 0],
          density: 1.2,
          restitution: 0.5,
          friction: 0.6,
          linearDamping: 0.05,
          angularDamping: 0.08
        },
        secondaryChains: [
          {
            id: 'c0',
            rootBoneName: 'cape_0',
            boneNames: ['cape_0', 'cape_1'],
            stiffness: 0.45,
            damping: 0.35,
            gravityScale: 1,
            windVec: [1, 0, 0],
            dragFactor: 0.2,
            maxAngleDeg: 45
          }
        ]
      },
      bendConfig,
      audioTrackByClip: {
        throw: { filePath: 'audio/slash.ogg', offsetSec: 0.1, volume: 1, muted: false }
      }
    }

    expect(validateRigSidecarDocument(validSidecar).valid).toBe(true)
    expect(validateRigPhysicsMeta(validSidecar.rigMeta).valid).toBe(true)
    expect(validateRigSidecarDocument({ ...validSidecar, filePath: '/abs/leak.json' }).valid).toBe(
      false
    )
    expect(
      validateRigSidecarDocument(JSON.parse('{"version":1,"__proto__":{"polluted":true}}')).valid
    ).toBe(false)

    const badRanges = {
      ...validSidecar,
      rigMeta: {
        ...validSidecar.rigMeta,
        secondaryChains: [{ ...validSidecar.rigMeta.secondaryChains![0]!, maxAngleDeg: 240 }]
      },
      audioTrackByClip: {
        throw: { filePath: 'audio/slash.ogg', offsetSec: 0, volume: 5, muted: false }
      }
    }
    expect(validateRigSidecarDocument(badRanges).valid).toBe(false)
  })

  it('disables ghostEnabled & aimPickMode and resets baking even when bakeRigidBody throws', async () => {
    const doc = ref<SceneDocument | null>(makeTestDoc())
    const clips = ref<readonly AnimationClip[]>([makeTestClip()])
    const scope = effectScope()
    const sim = scope.run(() =>
      usePhysicsSim({
        doc,
        profile: ref(null),
        clips,
        clipId: computed(() => 'clip_1'),
        currentTime: computed(() => 0.4),
        fps: computed(() => 24),
        selectedNodeIds: computed(() => ['bone:hand']),
        rigMeta: ref(null),
        commitClips: async (next) => {
          clips.value = next
        },
        portFactory: () => ({
          simulateObbBody: async () => {
            throw new Error('simulated rapier failure')
          }
        })
      })
    )!

    sim.patchConfig({ ghostEnabled: true, aimPickMode: true })
    expect(sim.config.value.ghostEnabled).toBe(true)
    expect(sim.config.value.aimPickMode).toBe(true)

    await expect(sim.bakeRigidBody()).rejects.toThrow('simulated rapier failure')
    expect(sim.baking.value).toBe(false)
    expect(sim.simulating.value).toBe(false)
    expect(sim.config.value.ghostEnabled).toBe(false)
    expect(sim.config.value.aimPickMode).toBe(false)
    scope.stop()
  })

  it('keeps pre-launch keyframes when launchTimeSec > 0 and applies launchTimeSec in overlay (P0-3, P0-6, P1-2)', async () => {
    const { clips, committed, sim, dispose } = createSimHarness()
    sim.patchConfig({ launchTimeSec: 0.5, ghostEnabled: true })
    await new Promise((r) => setTimeout(r, 90))
    await sim.bakeRigidBody()
    expect(committed).toHaveLength(1)
    const bakedTrack = clips.value[0]?.tracks.find(
      (t) => t.boneName === LONG_BONE && t.channel === 'position'
    )
    expect(bakedTrack?.keyframes.some((kf) => Math.abs(kf.time - 0) < 1e-4)).toBe(true)
    expect(bakedTrack?.keyframes.some((kf) => kf.time >= 0.5)).toBe(true)

    const rootGroup = new THREE.Group()
    const boneGroup = new THREE.Group()
    boneGroup.name = LONG_BONE
    boneGroup.userData = { nodeKind: 'group' }
    boneGroup.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2)))
    rootGroup.add(boneGroup)
    const graph = {
      root: rootGroup,
      nodeObjects: new Map([['bone:hand', boneGroup]]),
      cubeMeshes: new Map(),
      materialFactory: {
        createMaterial: () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 })
      } as unknown as ViewportMaterialFactory,
      dispose: vi.fn()
    }
    const overlay = createPhysicsGhostOverlay()
    const samples = [
      {
        time: 0,
        position: [0, 10, 0] as Vec3,
        quaternion: [0, 0, 0, 1] as const,
        linearVel: [4, 5, 0] as Vec3,
        angularVel: [0, 0, 0] as Vec3,
        contactCount: 0,
        sleeping: false
      },
      {
        time: 0.4,
        position: [12, 6, 0] as Vec3,
        quaternion: [0, 0, 0, 1] as const,
        linearVel: [4, -5, 0] as Vec3,
        angularVel: [0, 0, 0] as Vec3,
        contactCount: 0,
        sleeping: false
      }
    ]
    const testDoc = makeTestDoc()
    overlay.sync({
      enabled: true,
      graph: graph as never,
      doc: testDoc,
      clip: clips.value[0]!,
      poseEpoch: 1,
      boneName: LONG_BONE,
      launchTimeSec: 0.5,
      currentTime: 0.2,
      ghostSamples: samples,
      arcSolution: null,
      targetPos: [12, 6, 0],
      aimPickMode: false,
      showHandles: true
    })
    const dynRoot = overlay.root.children[1] as THREE.Group
    const initialLineChild = dynRoot.children[0]
    expect(overlay.getStats().handleCount).toBe(1)

    // P0-6: 仅 poseEpoch 变化不触发重建
    overlay.sync({
      enabled: true,
      graph: graph as never,
      doc: testDoc,
      clip: clips.value[0]!,
      poseEpoch: 99,
      boneName: LONG_BONE,
      launchTimeSec: 0.5,
      currentTime: 0.2,
      ghostSamples: samples,
      arcSolution: null,
      targetPos: [12, 6, 0],
      aimPickMode: false,
      showHandles: true
    })
    expect(dynRoot.children[0]).toBe(initialLineChild)

    // §3.2: currentTime < launchTimeSec 时不显示 r_cur；推进到 >= launchTimeSec 原地更新 r_cur 且不重建 dynRoot 几何
    const slotsRoot = overlay.root.children[0] as THREE.Group
    expect(slotsRoot.children).toHaveLength(1)
    overlay.sync({
      enabled: true,
      graph: graph as never,
      doc: testDoc,
      clip: clips.value[0]!,
      poseEpoch: 99,
      boneName: LONG_BONE,
      launchTimeSec: 0.5,
      currentTime: 0.7,
      ghostSamples: samples,
      arcSolution: null,
      targetPos: [12, 6, 0],
      aimPickMode: false,
      showHandles: true
    })
    expect(dynRoot.children[0]).toBe(initialLineChild)
    expect(slotsRoot.children).toHaveLength(2)
    const playheadSlot = slotsRoot.children[1]!
    expect(playheadSlot.visible).toBe(true)

    overlay.sync({
      enabled: true,
      graph: graph as never,
      doc: testDoc,
      clip: clips.value[0]!,
      poseEpoch: 99,
      boneName: LONG_BONE,
      launchTimeSec: 0.5,
      currentTime: 0.2,
      ghostSamples: samples,
      arcSolution: null,
      targetPos: [12, 6, 0],
      aimPickMode: false,
      showHandles: true
    })
    expect(dynRoot.children[0]).toBe(initialLineChild)
    expect(playheadSlot.visible).toBe(false)

    // P1-2: showHandles=false 必须立即失效重建并清除手柄
    overlay.sync({
      enabled: true,
      graph: graph as never,
      doc: testDoc,
      clip: clips.value[0]!,
      poseEpoch: 99,
      boneName: LONG_BONE,
      launchTimeSec: 0.5,
      currentTime: 0.7,
      ghostSamples: samples,
      arcSolution: null,
      targetPos: [12, 6, 0],
      aimPickMode: false,
      showHandles: false
    })
    expect(overlay.getStats().handleCount).toBe(0)
    overlay.dispose()
    dispose()
  })

  it('binds root-mounted DQS ghost meshes in two passes even before sibling bone groups (P0-5)', () => {
    const rootGroup = new THREE.Group()
    const dqsMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2))
    dqsMesh.userData = {
      isDqsMesh: true,
      dqsEntry: {
        skinnedData: {
          boneNames: ['root', LONG_BONE],
          bindWorldMatricesInv: [
            [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
            [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
          ],
          vertexBoneIndices: new Uint16Array(24),
          vertexBoneWeights: new Float32Array(24)
        }
      }
    }
    const lateBone = new THREE.Group()
    lateBone.name = LONG_BONE
    lateBone.userData = { nodeKind: 'group' }
    rootGroup.add(dqsMesh, lateBone)
    const graph = {
      root: rootGroup,
      nodeObjects: new Map([['bone:hand', lateBone]]),
      cubeMeshes: new Map(),
      materialFactory: {
        createMaterial: () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 })
      } as unknown as ViewportMaterialFactory,
      dispose: vi.fn()
    }
    const overlay = createPhysicsGhostOverlay()
    overlay.sync({
      enabled: true,
      graph: graph as never,
      doc: makeTestDoc(),
      clip: makeTestClip(),
      boneName: LONG_BONE,
      ghostSamples: [
        {
          time: 0,
          position: [4, 12, 0],
          quaternion: [0, 0, 0, 1],
          linearVel: [0, 0, 0],
          angularVel: [0, 0, 0],
          contactCount: 0,
          sleeping: false
        },
        {
          time: 0.2,
          position: [8, 12, 0],
          quaternion: [0, 0, 0, 1],
          linearVel: [0, 0, 0],
          angularVel: [0, 0, 0],
          contactCount: 0,
          sleeping: false
        }
      ],
      arcSolution: null,
      targetPos: null,
      aimPickMode: false
    })
    const slotsRoot = overlay.root.children[0] as THREE.Group
    const clonedSlot = slotsRoot.children[0] as THREE.Group
    let clonedDqsMesh: THREE.Mesh | null = null
    clonedSlot.traverse((o) => {
      if (o instanceof THREE.Mesh) clonedDqsMesh = o
    })
    expect(clonedDqsMesh).not.toBeNull()
    expect(clonedDqsMesh!.visible).toBe(true)
    expect(clonedDqsMesh!.userData.bonePath).toEqual(['root', LONG_BONE.toLowerCase()])
    overlay.dispose()
  })

  it('writes local tracks on world space switch, resets on external undo, decouples playback from spring, and guards spring bake (P0-8, P1-3, P1-9, P1-10)', async () => {
    const doc = ref<SceneDocument | null>(makeTestDoc())
    const clips = ref<readonly AnimationClip[]>([makeTestClip()])
    const timeRef = ref(0.25)
    const simSpy = vi.fn<PhysicsWorldPort['simulateObbBody']>(async () => [
      {
        time: 0,
        position: [4, 12, 0] as Vec3,
        quaternion: [0, 0, 0, 1] as const,
        linearVel: [0, 0, 0] as Vec3,
        angularVel: [0, 0, 0] as Vec3,
        contactCount: 0,
        sleeping: false
      }
    ])
    const scope = effectScope()
    const sim = scope.run(() =>
      usePhysicsSim({
        doc,
        profile: ref(null),
        clips,
        clipId: computed(() => 'clip_1'),
        currentTime: computed(() => timeRef.value),
        fps: computed(() => 24),
        selectedNodeIds: computed(() => ['bone:hand']),
        rigMeta: ref({
          ...inferRigPhysicsMeta(doc.value!),
          secondaryChains: [
            {
              id: 'chain_a',
              rootBoneName: 'cape_0',
              boneNames: ['cape_0', 'cape_1'],
              stiffness: 0.85,
              damping: 0.15,
              gravityScale: 1.5,
              windVec: [4, 0, 0],
              dragFactor: 0.4,
              maxAngleDeg: 65
            }
          ]
        }),
        commitClips: async (next) => {
          clips.value = next
        },
        portFactory: () => ({ simulateObbBody: simSpy })
      })
    )!

    // P0-8: 切换到 world 空间后，写回 clip.tracks 的仍必须是局部坐标，且外部撤消时重置 activeSpace
    const d = doc.value!
    const beforeWorld = solveSceneForwardKinematics(d, {
      poses: evaluateClipPose(clips.value[0]!, 0.25, { doc: d })
    }).get('bone:hand')!.worldPos
    await sim.switchSpace('world')
    expect(sim.config.value.activeSpace).toBe('world')
    const afterWorld = solveSceneForwardKinematics(d, {
      poses: evaluateClipPose(clips.value[0]!, 0.25, { doc: d })
    }).get('bone:hand')!.worldPos
    expect(
      Math.hypot(
        afterWorld[0] - beforeWorld[0],
        afterWorld[1] - beforeWorld[1],
        afterWorld[2] - beforeWorld[2]
      )
    ).toBeLessThan(1e-3)

    // 外部撤消：直接替换 clips.value
    clips.value = [{ ...makeTestClip(), length: 2.1 }]
    await new Promise((r) => setTimeout(r, 10))
    expect(sim.config.value.activeSpace).toBe('local')

    // P1-10: 切换 selectedChainId 水合链参数
    sim.patchConfig({ selectedChainId: 'chain_a', springGhostEnabled: true })
    expect(sim.config.value.stiffness).toBe(0.85)
    expect(sim.config.value.damping).toBe(0.15)
    expect(sim.config.value.maxAngleDeg).toBe(65)
    const framesBeforeScrub = sim.secondaryFrames.value
    expect(framesBeforeScrub.length).toBeGreaterThan(0)

    // P1-3: currentTime 推进不得重跑弹簧，且修改 spring 参数不触发刚体模拟
    const simCallsBefore = simSpy.mock.calls.length
    timeRef.value = 0.8
    await new Promise((r) => setTimeout(r, 80))
    expect(sim.secondaryFrames.value).toBe(framesBeforeScrub)
    sim.patchConfig({ stiffness: 0.7 })
    await new Promise((r) => setTimeout(r, 80))
    expect(simSpy.mock.calls.length).toBe(simCallsBefore)

    // P1-9: 弹簧烘焙重置 springGhostEnabled 且写入 lastBakeCount；模板含 :loading="baking"
    await sim.bakeSecondarySpring()
    expect(sim.config.value.springGhostEnabled).toBe(false)
    expect(sim.lastBakeCount.value).toBeGreaterThan(0)
    expect(physicsSpringRaw).toContain(':loading="baking"')

    // P1-9: 切换骨骼时重置 customCollider 并重算 OBB
    sim.patchConfig({ customCollider: true, halfExtents: [99, 99, 99] })
    sim.patchConfig({ selectedBoneName: 'root' })
    expect(sim.config.value.customCollider).toBe(false)
    expect(sim.config.value.halfExtents[0]).not.toBe(99)
    scope.stop()
  })

  it('honors clipName, arcHeightOffset, animText=null, sidecarJson, and restitution=0 in runSimulatePhysicsRpc (P1-8, §3.9)', async () => {
    const doc = makeTestDoc()
    const clipA: AnimationClip = makeTestClip()
    const clipB: AnimationClip = {
      ...makeTestClip(),
      id: 'clip_b',
      name: 'high_throw',
      tracks: [
        {
          boneName: LONG_BONE,
          channel: 'position',
          keyframes: [
            {
              id: 'kb0',
              time: 0,
              interpolation: 'linear',
              uniform: false,
              dataPoints: [{ pre: [0, 20, 0] }]
            }
          ]
        }
      ]
    }
    const animText = encodeBedrockAnimation([clipA, clipB]).text
    const resNull = await runSimulatePhysicsRpc(doc, {
      tabId: 't1',
      mode: 'obb_bounce',
      boneName: LONG_BONE,
      startTimeSec: 0.5,
      endTimeSec: 1.0,
      gravityY: DEFAULT_MC_GRAVITY_PX_S2,
      groundY: 0,
      restitution: 0,
      animText: null,
      sidecarJson: null,
      previewModel: null
    })
    expect(resNull.samples.length).toBeGreaterThan(2)
    expect(resNull.samples[0]?.timeSec).toBe(0.5)
    if (resNull.apexTimeSec !== null) {
      expect(resNull.apexTimeSec).toBeLessThanOrEqual(1.05)
    }

    const resClipB = await runSimulatePhysicsRpc(doc, {
      tabId: 't1',
      mode: 'throw_catch',
      boneName: LONG_BONE,
      clipName: 'high_throw',
      startTimeSec: 0,
      endTimeSec: 0.6,
      targetPos: [20, 4, 0],
      arcHeightOffset: 24,
      gravityY: DEFAULT_MC_GRAVITY_PX_S2,
      groundY: 0,
      restitution: 0,
      animText,
      sidecarJson: JSON.stringify({
        version: 1,
        sourceKind: 'project',
        modelKey: 'k',
        rigMeta: {
          ...inferRigPhysicsMeta(doc),
          physicsCollider: {
            halfExtents: [3, 3, 3],
            offset: [0, 0, 0],
            restitution: 0.2,
            friction: 0.8,
            linearDamping: 0,
            angularDamping: 0,
            density: 1
          }
        }
      }),
      previewModel: null
    })
    expect(resClipB.samples[0]?.position[1]).toBeCloseTo(32, 1)
    expect(resClipB.apexPos?.[1]).toBeGreaterThan(36)
  })

  it('forwards stanceBasePose into physics simulation and isolates tabId state (HIGH-05, MED-19)', async () => {
    const doc = ref<SceneDocument | null>(makeTestDoc())
    const clips = ref<readonly AnimationClip[]>([makeTestClip()])
    const tabId = ref('tab_a')
    const stanceBasePose = computed(() => ({
      enabled: true,
      squatDepth: 0,
      boneOffsets: { root: { position: [0, 10, 0] as Vec3 } }
    }))
    const simSpy = vi.fn<PhysicsWorldPort['simulateObbBody']>(async (input) => [
      {
        time: 0,
        position: input.body.initialPos,
        quaternion: input.body.initialQuat,
        linearVel: [0, 0, 0] as Vec3,
        angularVel: [0, 0, 0] as Vec3,
        contactCount: 0,
        sleeping: false
      }
    ])
    const scope = effectScope()
    const sim = scope.run(() =>
      usePhysicsSim({
        tabId,
        doc,
        profile: ref(null),
        clips,
        clipId: computed(() => 'clip_1'),
        currentTime: computed(() => 0),
        fps: computed(() => 24),
        selectedNodeIds: computed(() => ['bone:hand']),
        rigMeta: ref(inferRigPhysicsMeta(doc.value!)),
        stanceBasePose,
        commitClips: async (next) => {
          clips.value = next
        },
        portFactory: () => ({ simulateObbBody: simSpy })
      })
    )!

    await sim.bakeRigidBody()
    expect(simSpy).toHaveBeenCalled()
    expect(sim.overlayInput.value.stanceBasePose?.enabled).toBe(true)
    const callInput = simSpy.mock.calls[0]?.[0]
    expect(callInput?.body.initialPos[1]).toBeCloseTo(26, 1)

    sim.patchConfig({ ghostEnabled: true, customCollider: true, launchTimeSec: 0.75 })
    tabId.value = 'tab_b'
    await new Promise((r) => setTimeout(r, 10))
    expect(sim.config.value.ghostEnabled).toBe(false)
    expect(sim.config.value.customCollider).toBe(false)
    expect(sim.config.value.launchTimeSec).toBe(0)

    tabId.value = 'tab_a'
    await new Promise((r) => setTimeout(r, 10))
    expect(sim.config.value.ghostEnabled).toBe(true)
    expect(sim.config.value.customCollider).toBe(true)
    expect(sim.config.value.launchTimeSec).toBe(0.75)
    scope.stop()
  })

  it('snapshots combatFramesByClip & audioTrackByClip at scheduleRigSidecarSave time (HIGH-08)', async () => {
    apiMocks.save.mockClear()
    const doc = ref<SceneDocument | null>(makeTestDoc())
    const clips = ref<readonly AnimationClip[]>([makeTestClip()])
    const combatMap = ref<Record<string, readonly RigCombatFrame[]>>({
      [makeTestClip().name]: [
        { id: 'cf1', kind: 'active', startTime: 0.1, endTime: 0.2, label: 'hit' }
      ]
    })
    const audioTrackByClip = ref<
      Record<string, { filePath: string; offsetSec: number; volume: number; muted: boolean }>
    >({
      [makeTestClip().name]: { filePath: 'sounds/hit.ogg', offsetSec: 0, volume: 1, muted: false }
    })
    const st: RigPhysicsState = {
      opts: {
        projectId: ref('proj_1'),
        submode: ref('animation'),
        sourceDoc: computed(() => doc.value),
        profile: computed(() => null),
        clips: computed(() => clips.value),
        canEditModel: computed(() => true),
        activeRelativePath: computed(() => 'models/a.geo.json'),
        resolvedModelRelativePath: computed(() => null),
        rigSource: computed(() => ({ kind: 'none' })),
        externalModelText: computed(() => null),
        getSelectedNodeIds: () => [],
        onSelectNodes: () => undefined,
        combatFramesByClip: computed(() => combatMap.value),
        hydrateCombatFrames: () => undefined,
        exportCombatFramesMap: () => combatMap.value
      },
      baseRigMeta: ref(inferRigPhysicsMeta(doc.value!)),
      bendConfig: ref({ enabled: false }),
      stanceBasePose: ref({ enabled: false, squatDepth: 0, armBend: 0, boneOffsets: {} }),
      ikConfig: ref({ ikEnabled: false, showPoleVectors: true, showJointLimits: true }),
      pinnedChainIds: ref(new Set()),
      fbikMode: ref(false),
      clampedBones: ref(new Set()),
      activeIkHandleKey: ref(null),
      storageMode: ref('project_sidecar'),
      loadingSidecar: ref(false),
      exportingBendGeo: ref(false),
      audioTrackByClip,
      loadSeq: 0,
      hydrating: false,
      loadedCompositeKey: 'proj_1::project:models/a.geo.json',
      saveTimer: null,
      pendingSave: null
    }
    const keyA = { kind: 'project' as const, relativePath: 'models/a.geo.json' }
    scheduleRigSidecarSave(st, () => keyA)
    combatMap.value = {}
    audioTrackByClip.value = {}
    await flushPendingRigSave(st)
    expect(apiMocks.save).toHaveBeenCalledTimes(1)
    const sent = apiMocks.save.mock.calls[0]?.[0] as { sidecar?: RigSidecarDocument }
    expect(sent?.sidecar?.combatFramesByClip?.[makeTestClip().name]?.length).toBe(1)
    expect(sent?.sidecar?.audioTrackByClip?.[makeTestClip().name]?.filePath).toBe('sounds/hit.ogg')
  })
})
