/** model_anim Agent 适配器、草稿叠影、草稿横幅、保存确认弹窗、空快照差异弹窗与极端文本 UI 测试。 */
import { createSSRApp, h, type Component } from 'vue'
import * as vueRuntime from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { transformWithOxc } from 'vite'
import * as naiveUiRuntime from 'naive-ui'
import * as lucideRuntime from 'lucide-vue-next'
import * as engineRuntime from '@workbench/mc-model-anim-engine'
import { createI18n } from 'vue-i18n'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  buildProceduralPlayerRigDocument,
  inferRigPhysicsMeta,
  type AnimationClip,
  type SingleSegmentBendConfig
} from '@workbench/mc-model-anim-engine'
import type {
  AnimValidateSaveResult,
  ModelAnimDraftComparison,
  ProjectAssetEntry
} from '../../../../../../shared/dto/studio-editor'
import { isRunning } from '../../../../../../shared/dto/testing'
import agentEnUS from '../../../../i18n/locales/studio-editor-agent.en-US'
import agentZhCN from '../../../../i18n/locales/studio-editor-agent.zh-CN'
import maEnUS from '../../../../i18n/locales/studio-editor-model-anim.en-US'
import maZhCN from '../../../../i18n/locales/studio-editor-model-anim.zh-CN'
import diffModalRaw from '../../agent/modals/AgentCanvasDiffModal.vue?raw'
import diffStageRaw from '../../agent/modals/AgentCanvasDiffVisualStage.vue?raw'
import actionBarEndRaw from './components/popovers/ModelActionBarEndActions.vue?raw'
import draftBannerRaw from './components/ModelAnimDraftBanner.vue?raw'
import editorOverlaysRaw from './components/ModelAnimEditorOverlays.vue?raw'
import saveConfirmRaw from './components/AnimSaveConfirmDialog.vue?raw'

const apiMocks = vi.hoisted(() => ({
  animDraftPreview: vi.fn(async () => ({
    kind: 'ok' as const,
    value: {
      tabId: 'tab_ma',
      hasDraft: true,
      draftId: 'anim_dr_1',
      draftLabel: 'PoseIK',
      createdAt: 1000,
      baseChanged: false,
      targetSource: 'mounted_anim' as const,
      mountedFilePath: 'animations/hero_combo.animation.json',
      baseAnimText: '{}',
      draftAnimText: '{}',
      baseSidecarJson: null,
      draftSidecarJson: null,
      summary: {
        affectedClips: ['animation.hero.very_long_combat_combo_sequence_alpha_0123456789'],
        affectedBones: ['rightArm'],
        keyframeDelta: 4,
        trackDelta: 1,
        hasSidecarChanges: false
      },
      diffs: [
        {
          clipName: 'animation.hero.very_long_combat_combo_sequence_alpha_0123456789',
          boneName: 'rightArm',
          kind: 'modified' as const,
          liveKeyframes: 2,
          draftKeyframes: 6,
          details: ['keyframes: 2 -> 6']
        }
      ]
    }
  })),
  animDraftApply: vi.fn(async () => ({ kind: 'ok' as const, value: { applied: true } })),
  animDraftDiscard: vi.fn(async () => ({ kind: 'ok' as const, value: { discarded: true } })),
  testingOverview: vi.fn(async () => ({ kind: 'ok' as const, value: { saves: [] } })),
  animValidateSave: vi.fn(),
  syncMountedAnim: vi.fn(async () => ({ kind: 'ok' as const, value: { synced: true } })),
  modelLoad: vi.fn(),
  loadPreviewRig: vi.fn(),
  vanillaPlayerAssets: vi.fn(async () => ({
    kind: 'fail' as const,
    code: 'not_found',
    message: 'mock'
  })),
  loadRigMeta: vi.fn(async () => ({
    kind: 'ok' as const,
    value: { sidecar: null, storageMode: 'memory_only' as const }
  })),
  saveRigMeta: vi.fn(async () => ({
    kind: 'ok' as const,
    value: { storageMode: 'memory_only' as const }
  })),
  readProjectText: vi.fn(async () => ({
    kind: 'ok' as const,
    value: {
      filePath: 'C:/proj/animations/hero.animation.json',
      relativePath: 'animations/hero.animation.json',
      text: JSON.stringify({
        format_version: '1.8.0',
        animations: { 'animation.hero.idle': { animation_length: 1, bones: {} } }
      })
    }
  })),
  onRendererRpcRequest: vi.fn((cb: (req: unknown) => void) => {
    apiMocks.rpcListener = cb
    return () => {
      if (apiMocks.rpcListener === cb) apiMocks.rpcListener = null
    }
  }),
  replyRendererRpc: vi.fn(async () => ({ kind: 'ok' as const, value: { accepted: true } })),
  syncAnimMeta: vi.fn(async () => ({
    kind: 'ok' as const,
    value: { tabId: 'tab_ma_1', previewModel: null, attachments: [] }
  })),
  animInspect: vi.fn(async () => ({ kind: 'ok' as const, value: {} as never })),
  rpcListener: null as ((req: unknown) => void) | null
}))

vi.mock('../../studio-editor-api', () => ({
  studioEditorApi: {
    animDraftPreview: apiMocks.animDraftPreview,
    animDraftApply: apiMocks.animDraftApply,
    animDraftDiscard: apiMocks.animDraftDiscard,
    testingOverview: apiMocks.testingOverview,
    testingReload: vi.fn(async () => ({ kind: 'ok' as const, value: { reloaded: true } })),
    animValidateSave: apiMocks.animValidateSave,
    syncMountedAnim: apiMocks.syncMountedAnim,
    syncAnimMeta: apiMocks.syncAnimMeta,
    animInspect: apiMocks.animInspect,
    modelLoad: apiMocks.modelLoad,
    loadPreviewRig: apiMocks.loadPreviewRig,
    vanillaPlayerAssets: apiMocks.vanillaPlayerAssets,
    loadRigMeta: apiMocks.loadRigMeta,
    saveRigMeta: apiMocks.saveRigMeta,
    readProjectText: apiMocks.readProjectText,
    onSceneChanged: vi.fn(() => () => undefined),
    onExternalChange: vi.fn(() => () => undefined),
    onRendererRpcRequest: apiMocks.onRendererRpcRequest,
    replyRendererRpc: apiMocks.replyRendererRpc
  }
}))

import {
  createModelAnimAgentAdapter,
  openModelAnimAgent,
  pngBytesToAttachment
} from './model-anim-agent-adapter'
import { bindWindowRendererRpc } from '../../views/editor-window-rpc'
import { createWindowAgentAdapter } from '../../agent/adapter'
import { applyDraftTurnOp } from '../../agent/session/agent-chat-draft'
import { makeTurnMessage } from '../../agent/session/agent-chat-state'
import {
  scheduleSyncMainBuffer,
  syncMainBufferIfChanged,
  type MountedSyncTargetState
} from './composables/session/mounted-animation-sync'
import { useModelAnimContext } from './composables/session/use-model-anim-context'
import { useModelAnimSession } from './composables/session/use-model-anim-session'
import { useMountedAnimation } from './composables/session/use-mounted-animation'
import { GpuTextureCache, type AssembledSceneGraph } from './rendering'
import {
  createDraftGhostOverlay,
  DRAFT_GHOST_OPACITY,
  resolveDraftGhostRgb
} from './viewport/draft-ghost-overlay'
import { studioEditorApi } from '../../studio-editor-api'

const LONG_CLIP =
  'animation.netease.super_long_combat_combo_finisher_slash_with_unbroken_identifier_0123456789'
const LONG_PATH =
  'resource_pack/animations/characters/bosses/very_deep_nested_directory_without_spaces/hero_ultimate_slash_pack.animation.json'

function makeTestClip(): AnimationClip {
  return {
    id: 'clip_slash',
    name: LONG_CLIP,
    length: 1,
    loop: 'once',
    override: false,
    snapping: 24,
    effects: [],
    tracks: [
      {
        boneName: 'rightArm',
        channel: 'rotation',
        keyframes: [
          {
            id: 'k0',
            time: 0,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [0, 0, 0] }]
          },
          {
            id: 'k1',
            time: 0.5,
            interpolation: 'linear',
            uniform: false,
            dataPoints: [{ pre: [-75, 10, 0] }]
          }
        ]
      }
    ]
  }
}

async function compileTestSfc(
  source: string,
  filename: string,
  extraModules: Record<string, unknown> = {}
): Promise<Component> {
  const { descriptor } = parse(source, { filename })
  const compiled = compileScript(descriptor, { id: `test_${filename}`, inlineTemplate: true })
  const js = await transformWithOxc(compiled.content, `${filename}.ts`, {
    lang: 'ts',
    jsx: 'preserve'
  })
  const transformed = js.code
    .replace(
      /import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]+)['"]\s*;?/g,
      (_, name: string, mod: string) => `const ${name} = __req(${JSON.stringify(mod)});`
    )
    .replace(
      /import\s+\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"]\s*;?/g,
      (_, names: string, mod: string) =>
        `const {${names.replace(/\s+as\s+/g, ': ')}} = __req(${JSON.stringify(mod)});`
    )
    .replace(
      /import\s+(\w+)\s+from\s+['"]([^'"]+)['"]\s*;?/g,
      (_, name: string, mod: string) =>
        `const ${name} = (__req(${JSON.stringify(mod)}).default ?? __req(${JSON.stringify(mod)}));`
    )
    .replace(/export\s+default\s+/, 'return ')

  const appDialogStub: Component = {
    name: 'AppDialog',
    props: { show: Boolean, title: String },
    setup(props, { slots }) {
      return () =>
        props.show
          ? h('div', { class: 'app-dialog-stub', 'data-title': props.title }, [
              slots.default?.(),
              slots.action?.()
            ])
          : null
    }
  }
  const emptyStateStub: Component = {
    name: 'EmptyState',
    props: { title: String, description: String },
    setup(props) {
      return () =>
        h('div', { class: 'empty-state-stub' }, [props.title ?? '', props.description ?? ''])
    }
  }
  const marqueeStub: Component = {
    name: 'MarqueeText',
    props: { text: String, title: String },
    setup(props) {
      return () => h('span', { class: 'marquee-stub', title: props.title ?? '' }, props.text ?? '')
    }
  }
  const diffBlockStub: Component = {
    name: 'AgentDiffBlock',
    props: { diffs: Array, maxHeight: Number },
    setup(props) {
      return () =>
        h(
          'div',
          { class: 'agent-diff-block-stub' },
          ((props.diffs ?? []) as readonly { path: string }[]).map((d) => h('span', d.path))
        )
    }
  }

  const makeStub = (name: string, tag: string): Component => ({
    name,
    inheritAttrs: false,
    setup(props: Record<string, unknown>, { attrs, slots }) {
      return () =>
        h(tag, { 'data-naive': name, ...attrs, title: props.title as string | undefined }, [
          slots.icon?.(),
          slots.trigger?.(),
          slots.default?.()
        ])
    }
  })

  const naiveStubs = {
    ...naiveUiRuntime,
    NTooltip: makeStub('NTooltip', 'span'),
    NButton: makeStub('NButton', 'button'),
    NTag: makeStub('NTag', 'span'),
    NAlert: makeStub('NAlert', 'div'),
    NSwitch: makeStub('NSwitch', 'input')
  }

  const modules: Record<string, unknown> = {
    vue: vueRuntime,
    'naive-ui': naiveStubs,
    'lucide-vue-next': lucideRuntime,
    '@workbench/mc-model-anim-engine': engineRuntime,
    '../../../../../../../shared/dto/testing': { isRunning },
    '../../../studio-editor-api': { studioEditorApi },
    '../../../../../components/base/AppDialog.vue': appDialogStub,
    '../../../../../components/base/MarqueeText.vue': marqueeStub,
    '../../../../components/base/AppDialog.vue': appDialogStub,
    '../../../../components/base/EmptyState.vue': emptyStateStub,
    '../components': { AgentDiffBlock: diffBlockStub },
    './AgentCanvasDiffVisualStage.vue': {
      name: 'AgentCanvasDiffVisualStage',
      setup: () => () => h('div', { class: 'visual-stage-stub' })
    },
    ...extraModules
  }
  const factory = new Function('__req', transformed) as (req: (id: string) => unknown) => Component
  return factory((id) => {
    if (!(id in modules)) throw new Error(`Missing test SFC module: ${id}`)
    return modules[id]
  })
}

function makeTestI18n(locale: 'zh-CN' | 'en-US') {
  return createI18n({
    legacy: false,
    locale,
    messages: {
      'zh-CN': {
        common: { cancel: '取消', close: '关闭' },
        studioEditor: { agentChat: agentZhCN, modelAnim: maZhCN }
      },
      'en-US': {
        common: { cancel: 'Cancel', close: 'Close' },
        studioEditor: { agentChat: agentEnUS, modelAnim: maEnUS }
      }
    }
  })
}

describe('ModelAnimAgentAdapter & openModelAnimAgent', () => {
  it('暴露完整上下文摘要、语义骨骼/剪辑引用、诊断与视觉草稿对比', async () => {
    const doc = buildProceduralPlayerRigDocument('steve')
    const meta = inferRigPhysicsMeta(doc)
    const clip = makeTestClip()
    const bend: SingleSegmentBendConfig = {
      enabled: true,
      deformationMode: 'flexible_dqs',
      splitTorso: true,
      torsoSplitMode: 'three_seg'
    }
    const files: readonly ProjectAssetEntry[] = [
      {
        name: 'hero.geo.json',
        dir: 'models/entity',
        relativePath: 'models/entity/hero.geo.json',
        filePath: '/rp/models/entity/hero.geo.json',
        category: 'json',
        packKind: 'resource',
        packRoot: '/rp',
        packName: 'RP',
        assetKind: 'model',
        openableInStudio: true
      }
    ]
    const onApply = vi.fn(async () => true)
    const onDiscard = vi.fn(async () => true)

    const adapter = createModelAnimAgentAdapter({
      projectId: () => 'proj_1',
      tabId: () => 'tab_ma',
      activeFilePath: () => 'models/entity/hero.geo.json',
      submode: () => 'animation',
      doc: () => doc,
      selectedNodeIds: () => [Object.keys(doc.nodes)[0]!],
      projectFiles: () => files,
      dirty: () => true,
      mountedAnimPath: () => LONG_PATH,
      clips: () => [clip],
      activeClipId: () => clip.id,
      currentTime: () => 0.5,
      fps: () => 24,
      rigMeta: () => meta,
      bendConfig: () => bend,
      stanceBasePose: () => ({ enabled: true, squatDepth: 0.25, boneOffsets: {} }),
      attachmentsCount: () => 2,
      combatFramesByClip: () => ({
        [LONG_CLIP]: [{ id: 'cf1', kind: 'windup', startTime: 0.6, endTime: 0.2, label: 'bad' }]
      }),
      hasDraft: () => true,
      onApplyDraft: onApply,
      onDiscardDraft: onDiscard,
      getLatestCanvasShot: () => null,
      onSelectNode: () => true,
      onOpenFile: () => undefined,
      onRevealFile: () => undefined
    })

    expect(adapter.domain).toBe('model_anim')
    expect(adapter.supportsCheckpoint).toBe(true)
    expect(adapter.supportsCapture).toBe(true)
    expect(adapter.supportsDraft).toBe(true)
    expect(adapter.supportsVisualDiff).toBe(true)

    const summary = adapter.buildContextSummary()
    expect(summary).toContain(`mountedAnim: ${LONG_PATH}`)
    expect(summary).toContain(`activeClip: ${LONG_CLIP}`)
    expect(summary).toContain('dqsBend=on(three_seg)')
    expect(summary).toContain('stance=on, attachments=2')
    expect(summary).toContain('hasDraft: true')

    const mentions = adapter.mentionItems()
    expect(mentions.some((m) => m.kind === 'node' && m.insertText === `@clip:${LONG_CLIP}`)).toBe(
      true
    )
    expect(mentions.some((m) => m.kind === 'file' && m.label === 'hero.geo.json')).toBe(true)

    const diags = adapter.diagnostics()
    expect(diags.length).toBeGreaterThan(0)

    const cmp = await adapter.fetchDraftComparison?.()
    expect(cmp).not.toBeNull()
    expect(cmp?.before.dataUrl).toBe('')
    expect(cmp?.after.dataUrl).toBe('')
    expect(cmp?.diffs[0]?.path).toContain('rightArm')

    expect(await adapter.applyDraft?.(undefined, true)).toBe(true)
    expect(await adapter.discardDraft?.()).toBe(true)
    expect(onApply).toHaveBeenCalledWith(true)
    expect(onDiscard).toHaveBeenCalledTimes(1)

    const sendShot = vi.fn(async () => undefined)
    const sendFile = vi.fn()
    await openModelAnimAgent({
      ctx: { hasModel: { value: true } },
      session: { submode: { value: 'animation' } },
      activeFilePath: LONG_PATH,
      handleSendShotToAgent: sendShot,
      sendToAgent: sendFile
    })
    expect(sendShot).toHaveBeenCalledTimes(1)

    await openModelAnimAgent({
      ctx: { hasModel: { value: false } },
      session: { submode: { value: 'texture_inspector' } },
      activeFilePath: LONG_PATH,
      handleSendShotToAgent: sendShot,
      sendToAgent: sendFile
    })
    expect(sendFile).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'file', relativePath: LONG_PATH })
    )
  })

  it('fetchDraftComparison 在离屏快照渲染抛错时仍优雅降级返回空 dataUrl 与结构差异', async () => {
    const adapter = createModelAnimAgentAdapter({
      projectId: () => 'proj_1',
      tabId: () => 'tab_ma',
      activeFilePath: () => LONG_PATH,
      submode: () => 'animation',
      doc: () => null,
      selectedNodeIds: () => [],
      projectFiles: () => [],
      dirty: () => false,
      renderDraftSnapshots: async () => {
        throw new Error('WebGL context lost')
      },
      getLatestCanvasShot: () => null,
      onSelectNode: () => false,
      onOpenFile: () => undefined,
      onRevealFile: () => undefined
    })
    const cmp = await adapter.fetchDraftComparison?.()
    expect(cmp).not.toBeNull()
    expect(cmp?.before.dataUrl).toBe('')
    expect(cmp?.after.dataUrl).toBe('')
    expect(cmp?.diffs.length).toBeGreaterThan(0)
  })
})

describe('draft-ghost-overlay controller', () => {
  it('复用着色虚影骨骼、隔离挂件节点、空闲零重算并支持释放清理', () => {
    expect(resolveDraftGhostRgb()).toHaveLength(3)
    expect(DRAFT_GHOST_OPACITY).toBeCloseTo(0.42, 2)

    const root = new THREE.Group()
    const rightArm = new THREE.Group()
    rightArm.name = 'rightArm'
    rightArm.userData = { nodeKind: 'group', fixPosition: [0, 22, 0], fixRotation: [0, 0, 0] }
    rightArm.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    const attachHost = new THREE.Group()
    attachHost.name = 'prop_host'
    attachHost.userData = { isAttachmentHost: true }
    const innerPropBone = new THREE.Group()
    innerPropBone.name = 'rightArm'
    innerPropBone.userData = { nodeKind: 'group' }
    attachHost.add(innerPropBone)
    rightArm.add(attachHost)
    root.add(rightArm)

    const createMaterial = vi.fn(() => new THREE.MeshBasicMaterial({ transparent: true }))
    const graph = {
      root,
      nodeObjects: new Map([['bone:rightArm', rightArm]]),
      cubeMeshes: new Map(),
      materialFactory: { createMaterial },
      dispose: vi.fn()
    } as unknown as AssembledSceneGraph

    const overlay = createDraftGhostOverlay()
    const clip = makeTestClip()

    overlay.sync({
      enabled: true,
      graph,
      doc: null,
      draftClip: clip,
      currentTime: 0.5,
      poseEpoch: 1
    })
    expect(overlay.root.visible).toBe(true)
    expect(overlay.getStats()).toEqual({ active: true, evalCount: 1, rebuildCount: 1 })
    expect(createMaterial).toHaveBeenCalledWith(
      expect.objectContaining({ ghostOpacity: DRAFT_GHOST_OPACITY, depthWrite: false })
    )

    overlay.sync({
      enabled: true,
      graph,
      doc: null,
      draftClip: clip,
      currentTime: 0.5,
      poseEpoch: 1
    })
    expect(overlay.getStats()).toEqual({ active: true, evalCount: 1, rebuildCount: 1 })

    overlay.sync({
      enabled: true,
      graph,
      doc: null,
      draftClip: clip,
      currentTime: 0.25,
      poseEpoch: 1
    })
    expect(overlay.getStats()).toEqual({ active: true, evalCount: 2, rebuildCount: 1 })

    overlay.sync({
      enabled: false,
      graph,
      doc: null,
      draftClip: clip,
      currentTime: 0.25,
      poseEpoch: 1
    })
    expect(overlay.root.visible).toBe(false)
    expect(overlay.getStats().active).toBe(false)

    overlay.dispose()
    expect(overlay.root.children).toHaveLength(0)
  })
})

describe('ModelAnim 草稿/确认弹窗/差异弹窗 Vue SFC 规范、极端文案与 SSR 渲染', () => {
  it('所有新拆分 Vue SFC 通过编译校验、禁用 NCollapse* 与硬编码色值，并仅使用 --nw-* token', () => {
    const sfcs = [
      ['ModelAnimDraftBanner.vue', draftBannerRaw],
      ['AnimSaveConfirmDialog.vue', saveConfirmRaw],
      ['ModelActionBarEndActions.vue', actionBarEndRaw],
      ['ModelAnimEditorOverlays.vue', editorOverlaysRaw],
      ['AgentCanvasDiffModal.vue', diffModalRaw],
      ['AgentCanvasDiffVisualStage.vue', diffStageRaw]
    ] as const
    for (const [name, src] of sfcs) {
      expect(src, name).not.toMatch(/NCollapse/u)
      expect(src, name).not.toMatch(/#[0-9a-fA-F]{3,8}|rgb\(|rgba\(/u)
      if (src.includes('<style')) expect(src, name).toMatch(/var\(--nw-/u)
      const { descriptor, errors } = parse(src, { filename: name })
      expect(errors, name).toHaveLength(0)
      const sc = compileScript(descriptor, { id: name })
      const tpl = compileTemplate({
        source: descriptor.template!.content,
        filename: name,
        id: name,
        compilerOptions: { bindingMetadata: sc.bindings }
      })
      expect(tpl.errors, name).toHaveLength(0)
    }
  })

  it('zh-CN 与 en-US 下正确渲染超长剪辑名草稿横幅、保存确认弹窗与空快照差异弹窗', async () => {
    const comparison: ModelAnimDraftComparison = {
      tabId: 'tab_ma',
      hasDraft: true,
      draftId: 'dr_long',
      draftLabel: 'PoseIK',
      createdAt: 1,
      baseChanged: true,
      targetSource: 'mounted_anim',
      mountedFilePath: LONG_PATH,
      baseAnimText: '{}',
      draftAnimText: '{}',
      baseSidecarJson: null,
      draftSidecarJson: null,
      summary: {
        affectedClips: [LONG_CLIP],
        affectedBones: ['rightArm'],
        keyframeDelta: 12,
        trackDelta: 1,
        hasSidecarChanges: true
      },
      diffs: [
        {
          clipName: LONG_CLIP,
          boneName: 'rightArm',
          kind: 'modified',
          liveKeyframes: 2,
          draftKeyframes: 14,
          details: ['keyframes: 2 -> 14']
        }
      ]
    }
    const validation: AnimValidateSaveResult = {
      tabId: 'tab_ma',
      validated: true,
      readyToSave: true,
      saved: false,
      pendingDraft: true,
      filesToWrite: [LONG_PATH, '.mcwb/anim/0123456789abcdef.rig.json'],
      issues: [
        {
          severity: 'warning',
          code: 'anim_missing_rig_bones',
          message: 'missing bone cape',
          clipName: LONG_CLIP
        }
      ],
      mcdkReloadTriggered: false
    }

    for (const locale of ['zh-CN', 'en-US'] as const) {
      const i18n = makeTestI18n(locale)
      const i18nMod = {
        useI18n: () => ({
          t: (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})
        })
      }
      const bannerComp = await compileTestSfc(draftBannerRaw, 'ModelAnimDraftBanner.vue', {
        'vue-i18n': i18nMod
      })
      const bannerHtml = await renderToString(
        createSSRApp(bannerComp, { comparison, overlayVisible: true })
      )
      expect(bannerHtml).toContain(LONG_CLIP)
      expect(bannerHtml).toContain(
        locale === 'zh-CN' ? maZhCN.draftBanner.baseChanged : maEnUS.draftBanner.baseChanged
      )

      const saveComp = await compileTestSfc(saveConfirmRaw, 'AnimSaveConfirmDialog.vue', {
        'vue-i18n': i18nMod
      })
      const saveHtml = await renderToString(
        createSSRApp(saveComp, { show: true, validation, projectId: 'proj_1' })
      )
      expect(saveHtml).toContain(LONG_PATH)
      expect(saveHtml).toContain('.mcwb/anim/0123456789abcdef.rig.json')
      expect(saveHtml).not.toContain('undefined')

      const diffComp = await compileTestSfc(diffModalRaw, 'AgentCanvasDiffModal.vue', {
        'vue-i18n': i18nMod
      })
      const diffHtml = await renderToString(
        createSSRApp(diffComp, {
          show: true,
          before: { dataUrl: '', width: 0, height: 0, propsByPath: {} },
          after: { dataUrl: '', width: 0, height: 0, propsByPath: {} },
          diffs: [
            {
              path: `${LONG_CLIP}/rightArm`,
              kind: 'modified',
              changes: [{ key: 'keyframes', before: '2', after: '14' }]
            }
          ],
          canRollback: false,
          draftPending: true
        })
      )
      expect(diffHtml).toContain(i18n.global.t('studioEditor.agentChat.diffNoVisualSnapshot'))
      expect(diffHtml).toContain('rightArm')
      expect(diffHtml).not.toContain('<img')
    }
  })

  it('回归: mountedAnim 多次编辑同步与 tabId 捕获、applyExternalClips undo 压栈及单次 PNG Base64 编码', async () => {
    apiMocks.syncMountedAnim.mockClear()
    const tabId = vueRuntime.ref('tab_m1')
    const hasTarget = vueRuntime.ref(true)
    const targetFilePath = vueRuntime.ref('C:/proj/animations/hero.animation.json')
    const targetRelativePath = vueRuntime.ref('animations/hero.animation.json')
    const savedText = vueRuntime.ref('v1')
    const currentText = vueRuntime.ref('v1')
    const syncState: MountedSyncTargetState = {
      opts: { tabId },
      hasTarget,
      targetFilePath,
      targetRelativePath,
      savedText,
      currentText,
      lastSyncedText: null,
      lastSyncedSavedText: null,
      lastSyncedPath: null,
      syncTimer: null,
      pendingSyncTabId: null
    }
    await syncMainBufferIfChanged(syncState)
    currentText.value = 'v2'
    await syncMainBufferIfChanged(syncState)
    currentText.value = 'v3'
    scheduleSyncMainBuffer(syncState)
    tabId.value = 'tab_other'
    await new Promise((r) => setTimeout(r, 150))

    expect(apiMocks.syncMountedAnim).toHaveBeenCalledTimes(3)
    expect(apiMocks.syncMountedAnim).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tabId: 'tab_m1',
        mountedAnim: expect.objectContaining({ currentText: 'v3' })
      })
    )

    // useMountedAnimation.applyExternalClips 默认记入 undo，pushUndo=false 时跳过
    let api!: ReturnType<typeof useMountedAnimation>
    const HostComp: Component = {
      setup() {
        api = useMountedAnimation({
          tabId: vueRuntime.ref('tab_ma_u'),
          projectId: vueRuntime.ref('p1'),
          hostAssetKind: vueRuntime.computed(() => 'model' as const),
          hostRelativePath: vueRuntime.computed(() => 'models/hero.geo.json'),
          contextAnimations: vueRuntime.computed(() => []),
          projectFiles: vueRuntime.ref([]),
          getTimeline: () => ({
            clipId: null,
            currentTime: 0,
            playing: false,
            fps: 24,
            duration: 1,
            playbackRate: 1,
            loopMode: 'once'
          }),
          updateTimeline: () => undefined
        })
        return () => h('div')
      }
    }
    const app = createSSRApp({
      setup: () => () => h(naiveUiRuntime.NMessageProvider, null, { default: () => h(HostComp) })
    })
    app.use(makeTestI18n('zh-CN'))
    await renderToString(app)

    await api.mountProjectAnimation('animations/hero.animation.json')
    const clip = makeTestClip()
    api.applyExternalClips([{ ...clip, length: 2 }])
    expect(api.undoCount.value).toBe(1)
    api.applyExternalClips([{ ...clip, length: 3 }], { pushUndo: false })
    expect(api.undoCount.value).toBe(1)

    // 单次 btoa 生成可解码的合法 base64（不含嵌套 base64 字符串）
    const sampleBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const att = pngBytesToAttachment(sampleBytes, 'sheet', { width: 10, height: 10 })
    expect(att.kind).toBe('image')
    if (att.kind === 'image') {
      expect(Buffer.from(att.base64, 'base64')).toEqual(Buffer.from(sampleBytes))
    }
  })

  it('回归: 窗口级 RPC 接管后台/纹理子模式标签并支持 DQS 展开与 onFlushMountedSync', async () => {
    const flushSpy = vi.fn(async () => undefined)
    const adapter = createModelAnimAgentAdapter({
      projectId: () => 'proj_1',
      tabId: () => 'tab_bg',
      activeFilePath: () => 'models/hero.geo.json',
      submode: () => 'animation',
      doc: () => buildProceduralPlayerRigDocument('steve'),
      selectedNodeIds: () => [],
      projectFiles: () => [],
      dirty: () => false,
      onFlushMountedSync: flushSpy,
      getLatestCanvasShot: () => null,
      onSelectNode: () => false,
      onOpenFile: () => undefined,
      onRevealFile: () => undefined
    })
    await adapter.fetchDraftComparison?.()
    expect(flushSpy).toHaveBeenCalledTimes(1)

    apiMocks.replyRendererRpc.mockClear()
    const off = bindWindowRendererRpc({
      windowId: vueRuntime.ref('win_1'),
      projectId: vueRuntime.ref('proj_1'),
      webglHost: {
        getRenderer: () => null,
        ensureRenderer: () => null,
        textureCache: {
          getOrLoad: vi.fn(),
          getOrLoadFromBytes: vi.fn(),
          setFromRgba: vi.fn(() => new THREE.DataTexture())
        } as never
      } as never,
      activeContext: vueRuntime.ref(null)
    })

    const sidecarJson = JSON.stringify({
      version: 1,
      sourceKind: 'builtin',
      modelKey: 'builtin:steve',
      rigMeta: inferRigPhysicsMeta(buildProceduralPlayerRigDocument('steve')),
      bendConfig: {
        enabled: true,
        splitUpperArm: true,
        splitForearm: false,
        splitThigh: false,
        splitShin: false,
        splitTorso: false,
        smoothRadiusPx: 1.5
      }
    })
    apiMocks.rpcListener?.({
      requestId: 'rpc_bg_1',
      windowId: 'win_1',
      tabId: 'tab_bg_unmounted',
      method: 'model-anim:simulate-physics',
      params: {
        tabId: 'tab_bg_unmounted',
        mode: 'throw_catch',
        boneName: 'rightArm',
        clipName: 'animation.hero.slash',
        startTimeSec: 0,
        endTimeSec: 0.25,
        arcHeightOffset: 14,
        animText: JSON.stringify({
          format_version: '1.8.0',
          animations: { 'animation.hero.slash': { animation_length: 1, bones: {} } }
        }),
        sidecarJson,
        previewModel: { kind: 'builtin', variant: 'steve', name: 'steve' }
      }
    })
    await new Promise((r) => setTimeout(r, 40))
    off()

    expect(apiMocks.replyRendererRpc).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'rpc_bg_1',
        ok: true,
        result: expect.objectContaining({ samples: expect.any(Array) })
      })
    )
  })

  it('回归: external rawText RPC 解码、ensureRenderer 触发、mountedAnimSnapshot 水合、本地剪辑撤销与 draft_applied 不重载模型 (HIGH-04, HIGH-07, HIGH-11, MED-11, MED-17, MED-18)', async () => {
    apiMocks.replyRendererRpc.mockClear()
    const ensureRenderer = vi.fn(() => null)
    const off = bindWindowRendererRpc({
      windowId: vueRuntime.ref('win_ext'),
      projectId: vueRuntime.ref('proj_1'),
      webglHost: {
        getRenderer: () => null,
        ensureRenderer,
        textureCache: { getOrLoad: vi.fn(), getOrLoadFromBytes: vi.fn(async () => null) } as never
      } as never,
      activeContext: vueRuntime.ref(null)
    })

    const extGeo = JSON.stringify({
      format_version: '1.12.0',
      'minecraft:geometry': [
        {
          description: { identifier: 'geometry.ext_npc', texture_width: 64, texture_height: 64 },
          bones: [
            {
              name: 'sword',
              pivot: [0, 8, 0],
              cubes: [{ origin: [-1, 0, -1], size: [2, 8, 2], uv: [0, 0] }]
            }
          ]
        }
      ]
    })

    apiMocks.rpcListener?.({
      requestId: 'rpc_ext_1',
      windowId: 'win_ext',
      tabId: 'tab_anim_ext',
      method: 'model-anim:simulate-physics',
      params: {
        tabId: 'tab_anim_ext',
        mode: 'obb_bounce',
        boneName: 'sword',
        startTimeSec: 0,
        endTimeSec: 0.2,
        animText: null,
        sidecarJson: null,
        previewModel: {
          kind: 'external',
          name: 'ext_npc.geo.json',
          contentHash: 'abc123',
          rawText: extGeo,
          fileExt: '.geo.json'
        }
      }
    })
    apiMocks.rpcListener?.({
      requestId: 'rpc_cs_1',
      windowId: 'win_ext',
      tabId: 'tab_anim_ext',
      method: 'model-anim:render-contact-sheet',
      params: {
        tabId: 'tab_anim_ext',
        targetMode: 'live',
        timestamps: [0],
        views: ['front'],
        cellWidth: 128,
        cellHeight: 128,
        showGuides: false,
        animText: null,
        draftAnimText: null,
        sidecarJson: null,
        draftSidecarJson: null,
        previewModel: {
          kind: 'external',
          name: 'ext_npc.geo.json',
          contentHash: 'abc123',
          rawText: extGeo,
          fileExt: '.geo.json'
        },
        attachments: []
      }
    })
    await new Promise((r) => setTimeout(r, 60))
    off()

    expect(apiMocks.replyRendererRpc).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'rpc_ext_1',
        ok: true,
        result: expect.objectContaining({ samples: expect.any(Array) })
      })
    )
    expect(ensureRenderer).toHaveBeenCalledTimes(1)
    expect(apiMocks.replyRendererRpc).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'rpc_cs_1',
        ok: false,
        errorMessage: 'WebGL renderer unavailable'
      })
    )

    // HIGH-07 & MED-17: hydrate mountedAnim from snapshot + local clip undo/redo when mountedKind === 'none'
    apiMocks.syncMountedAnim.mockClear()
    const snapText = JSON.stringify({
      format_version: '1.8.0',
      animations: { 'animation.hero.snap': { animation_length: 1.5, bones: {} } }
    })
    let mountedApi!: ReturnType<typeof useMountedAnimation>
    const snapRef = vueRuntime.ref<{
      filePath: string
      relativePath: string
      savedText: string
      currentText: string
    } | null>({
      filePath: 'C:/proj/animations/snap.animation.json',
      relativePath: 'animations/snap.animation.json',
      savedText: '{}',
      currentText: snapText
    })
    const SnapHost: Component = {
      setup() {
        mountedApi = useMountedAnimation({
          tabId: vueRuntime.ref('tab_snap'),
          projectId: vueRuntime.ref('p1'),
          hostAssetKind: vueRuntime.computed(() => 'model' as const),
          hostRelativePath: vueRuntime.computed(() => 'models/hero.geo.json'),
          contextAnimations: vueRuntime.computed(() => []),
          mountedAnimSnapshot: vueRuntime.computed(() => snapRef.value),
          projectFiles: vueRuntime.ref([]),
          getTimeline: () => ({
            clipId: null,
            currentTime: 0,
            playing: false,
            fps: 24,
            duration: 1,
            playbackRate: 1,
            loopMode: 'once'
          }),
          updateTimeline: vi.fn()
        })
        return () => h('div')
      }
    }
    const ssrWrap: Component = {
      render: () =>
        h(naiveUiRuntime.NMessageProvider, null, {
          default: () => h(naiveUiRuntime.NDialogProvider, null, { default: () => h(SnapHost) })
        })
    }
    await renderToString(createSSRApp(ssrWrap).use(makeTestI18n('zh-CN')))
    expect(mountedApi.targetFilePath.value).toBe('C:/proj/animations/snap.animation.json')
    expect(mountedApi.dirty.value).toBe(true)
    expect(apiMocks.syncMountedAnim).not.toHaveBeenCalled()

    mountedApi.clearTarget()
    expect(mountedApi.mountedKind.value).toBe('none')
    const clipA = makeTestClip()
    mountedApi.commitClips([clipA])
    expect(mountedApi.hasPendingUnsavedEdits.value).toBe(true)
    expect(mountedApi.canUndo.value).toBe(true)
    mountedApi.undo()
    expect(mountedApi.clips.value.length).toBe(0)
    expect(mountedApi.canRedo.value).toBe(true)
    mountedApi.redo()
    expect(mountedApi.clips.value.length).toBe(1)

    // MED-18 & MED-17 in context + session: draft_applied on model tab must not reload session
    const listeners: ((ev: { tabId: string; scope?: string; reason: string }) => void)[] = []
    vi.mocked(studioEditorApi.onSceneChanged).mockImplementation((cb) => {
      listeners.push(cb as never)
      return () => undefined
    })
    apiMocks.modelLoad.mockResolvedValue({
      kind: 'ok',
      value: {
        tabId: 'tab_model_s',
        filePath: 'C:/proj/models/hero.geo.json',
        relativePath: 'models/hero.geo.json',
        assetKind: 'model',
        submode: 'animation',
        text: extGeo,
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
        mountedAnim: null
      }
    })
    const texCache = new GpuTextureCache()
    let ctxApi!: ReturnType<typeof useModelAnimContext>
    const SessionHost: Component = {
      setup() {
        const tabId = vueRuntime.ref('tab_model_s')
        const projectId = vueRuntime.ref<string | null>('p1')
        const submode = vueRuntime.ref<'model' | 'animation' | 'texture_inspector'>('animation')
        const session = useModelAnimSession({
          tabId,
          projectId,
          initialSubmode: submode,
          textureCache: texCache
        })
        ctxApi = useModelAnimContext({
          tabId,
          projectId,
          projectFiles: vueRuntime.ref([]),
          activeFilePath: vueRuntime.ref('C:/proj/models/hero.geo.json'),
          session,
          webglHost: {
            textureCache: texCache,
            getTabState: () => ({
              timeline: {
                clipId: null,
                playing: false,
                currentTime: 0,
                duration: 1,
                fps: 24,
                playbackRate: 1,
                loopMode: 'once'
              }
            }),
            setTabState: vi.fn()
          } as never
        })
        return () => h('div')
      }
    }
    const appWrap: Component = {
      render: () =>
        h(naiveUiRuntime.NMessageProvider, null, {
          default: () => h(naiveUiRuntime.NDialogProvider, null, { default: () => h(SessionHost) })
        })
    }
    await renderToString(createSSRApp(appWrap).use(makeTestI18n('zh-CN')))
    await new Promise((r) => setTimeout(r, 20))
    const loadCallsAfterInit = apiMocks.modelLoad.mock.calls.length
    expect(loadCallsAfterInit).toBeGreaterThan(0)
    listeners.forEach((fn) => fn({ tabId: 'tab_model_s', scope: 'scene', reason: 'draft_applied' }))
    await new Promise((r) => setTimeout(r, 20))
    expect(apiMocks.modelLoad.mock.calls.length).toBe(loadCallsAfterInit)

    await ctxApi.commitClips([clipA])
    expect(ctxApi.dirty.value).toBe(true)
    expect(ctxApi.canUndo.value).toBe(true)
    await ctxApi.undo()
    expect(ctxApi.effectiveClips.value.length).toBe(0)
    texCache.dispose()
  })

  it('回归: animValidateSave 失败/未保存时中止直存并弹出错误或警告反馈', async () => {
    const i18n = makeTestI18n('zh-CN')
    const msgSpy = { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() }
    const directSave = vi.fn(async () => undefined)
    let exposed: { openValidatedSave: () => Promise<void> } | null = null
    const confirmStub = { name: 'AnimSaveConfirmDialog' }

    const overlaysComp = await compileTestSfc(editorOverlaysRaw, 'ModelAnimEditorOverlays.vue', {
      'vue-i18n': {
        useI18n: () => ({
          t: (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})
        })
      },
      'naive-ui': { ...naiveUiRuntime, useMessage: () => msgSpy },
      '../../../../../composables/use-confirm': { useConfirm: () => vi.fn(async () => true) },
      '../../../../../composables/use-request': {
        useRequest: () => ({
          failureText: (r: { kind: string; message?: string }) =>
            r.kind === 'err' ? (r.message ?? '请求失败') : ''
        })
      },
      '../../../agent/modals': {
        AgentCanvasDiffModal: { name: 'AgentCanvasDiffModal' }
      },
      '../../../agent/adapter': {},
      '../physics': { PhysicsSimDrawer: { name: 'PhysicsSimDrawer' } },
      '../rig': { RigSetupDrawer: { name: 'RigSetupDrawer' } },
      './AnimSaveConfirmDialog.vue': confirmStub
    })

    const overlaysSfc = overlaysComp as {
      setup?: (
        p: Record<string, unknown>,
        c: {
          expose: (e: unknown) => void
          emit: (...args: unknown[]) => void
          slots: Record<string, unknown>
          attrs: Record<string, unknown>
        }
      ) => (_ctx?: unknown, _cache?: unknown[]) => { children?: unknown[] }
    }
    const scope = vueRuntime.effectScope()
    const renderFn = scope.run(() =>
      overlaysSfc.setup!(
        {
          placement: 'floating',
          tabId: 'tab_ma',
          projectId: 'proj_1',
          rigDrawerFloating: false,
          canSaveValidated: true,
          onDirectSave: directSave,
          ext: {
            rigDrawerOpen: vueRuntime.ref(false),
            physicsDrawerOpen: vueRuntime.ref(false),
            physicsDrawerFloating: vueRuntime.ref(false),
            rigDrawerProps: vueRuntime.ref({}),
            rigDrawerEvents: {},
            physicsDrawerProps: vueRuntime.ref({}),
            physicsDrawerEvents: {}
          }
        },
        {
          expose: (e) => {
            exposed = e as typeof exposed
          },
          emit: vi.fn(),
          slots: {},
          attrs: {}
        }
      )
    )!

    const cache: unknown[] = []
    const findConfirmProps = () => {
      const root = renderFn({}, cache)
      const nodes = (Array.isArray(root.children) ? root.children : [root]) as Array<{
        type?: unknown
        props?: Record<string, unknown>
      }>
      return nodes.find((n) => n?.type === confirmStub)?.props as
        | {
            show: boolean
            validation: AnimValidateSaveResult | null
            onConfirm?: (opts: { includeDraft: boolean; mcdkSaveId?: string }) => Promise<void>
          }
        | undefined
    }

    // 1. 预校验 RPC 失败 -> 错误提示且绝不回落到 onDirectSave
    apiMocks.animValidateSave.mockResolvedValueOnce({
      kind: 'err',
      code: 'ipc_error',
      message: '校验通道失败'
    })
    await exposed!.openValidatedSave()
    expect(msgSpy.error).toHaveBeenCalledWith('校验通道失败')
    expect(directSave).not.toHaveBeenCalled()

    // 2. 预校验通过 -> 确认阶段 RPC 失败与 saved:false 均不误报保存成功
    const dryValidation: AnimValidateSaveResult = {
      tabId: 'tab_ma',
      validated: true,
      readyToSave: true,
      saved: false,
      pendingDraft: false,
      filesToWrite: ['animations/hero.animation.json'],
      issues: [],
      mcdkReloadTriggered: false
    }
    apiMocks.animValidateSave.mockResolvedValueOnce({ kind: 'ok', value: dryValidation })
    await exposed!.openValidatedSave()
    expect(findConfirmProps()?.show).toBe(true)

    apiMocks.animValidateSave.mockResolvedValueOnce({
      kind: 'err',
      code: 'io_error',
      message: '磁盘只读'
    })
    await findConfirmProps()?.onConfirm?.({ includeDraft: false })
    expect(msgSpy.error).toHaveBeenCalledWith('磁盘只读')
    expect(msgSpy.success).not.toHaveBeenCalled()

    const blockedValidation: AnimValidateSaveResult = {
      ...dryValidation,
      readyToSave: false,
      issues: [{ severity: 'error', code: 'invalid_clip', message: 'broken' }]
    }
    apiMocks.animValidateSave.mockResolvedValueOnce({ kind: 'ok', value: blockedValidation })
    await findConfirmProps()?.onConfirm?.({ includeDraft: false })
    expect(findConfirmProps()?.validation).toEqual(blockedValidation)
    expect(msgSpy.warning).toHaveBeenCalledTimes(1)
    expect(msgSpy.success).not.toHaveBeenCalled()
    scope.stop()
  })

  it('回归: 后台 model_anim 标签渲染离屏草稿对比快照且 applyDraftTurnOp 在点击时刷新 baseChanged', async () => {
    const renderShots = vi.fn(async () => ({
      before: { dataUrl: 'data:image/png;base64,LIVE', width: 64, height: 64, propsByPath: {} },
      after: { dataUrl: 'data:image/png;base64,DRAFT', width: 64, height: 64, propsByPath: {} }
    }))
    const winAdapter = createWindowAgentAdapter({
      fallback: {
        domain: 'workspace',
        supportsCheckpoint: false,
        supportsCapture: false,
        supportsDraft: false,
        supportsVisualDiff: false,
        projectId: () => 'proj_1',
        tabId: () => 'tab_ui_active',
        buildContextSummary: () => '',
        mentionItems: () => [],
        diagnostics: () => [],
        selectedNodeInfo: () => null
      },
      active: () => null,
      domain: () => 'jsonui',
      openTabs: () => [
        {
          tabId: 'tab_ma_bg',
          kind: 'model_anim',
          projectId: 'proj_1',
          projectName: 'Proj',
          title: 'hero.geo.json',
          filePath: 'models/hero.geo.json',
          relativePath: 'models/hero.geo.json',
          dirty: false,
          externalChanged: false,
          canUndo: false,
          canRedo: false,
          undoCount: 0
        }
      ],
      renderModelAnimSnapshots: renderShots
    })

    const cmp = await winAdapter.fetchDraftComparison?.('tab_ma_bg')
    expect(renderShots).toHaveBeenCalledTimes(1)
    expect(cmp?.before.dataUrl).toBe('data:image/png;base64,LIVE')
    expect(cmp?.after.dataUrl).toBe('data:image/png;base64,DRAFT')

    // 回合结束时 baseChanged 为 false，随后用户点击应用前基础文档发生变化
    apiMocks.animDraftPreview.mockResolvedValueOnce({
      kind: 'ok',
      value: {
        tabId: 'tab_ma_bg',
        hasDraft: true,
        draftId: 'anim_dr_2',
        draftLabel: 'PoseIK',
        createdAt: 2000,
        baseChanged: true,
        targetSource: 'mounted_anim',
        mountedFilePath: 'animations/hero.animation.json',
        baseAnimText: '{}',
        draftAnimText: '{}',
        baseSidecarJson: null,
        draftSidecarJson: null,
        summary: {
          affectedClips: [],
          affectedBones: [],
          keyframeDelta: 0,
          trackDelta: 0,
          hasSidecarChanges: false
        },
        diffs: []
      }
    })
    const msg = makeTurnMessage({
      id: 'm_bg_apply',
      role: 'assistant',
      text: 'ready',
      attachments: [],
      tabId: 'tab_ma_bg',
      checkpointId: null,
      beforeSnapshot: null,
      streaming: false
    })
    msg.draftPending = true
    msg.draftBaseChanged = false
    const confirmOverwrite = vi.fn(async () => false)
    const outcome = await applyDraftTurnOp(msg, winAdapter, confirmOverwrite)
    expect(confirmOverwrite).toHaveBeenCalledTimes(1)
    expect(msg.draftBaseChanged).toBe(true)
    expect(msg.draftId).toBe('anim_dr_2')
    expect(outcome).toBe('cancelled')
  })

  it('回归 P0-4: 主进程热切 animationPath 触发 reload 时渲染器不得用旧路径反写，且 draft_applied 保留顶层运行期元数据', async () => {
    const { reconcileMainMetaAndSidecar } =
      await import('./composables/session/model-anim-meta-sync')
    apiMocks.syncMountedAnim.mockClear()
    const mountProjectAnimation = vi.fn(async () => true)
    const cancelPendingSync = vi.fn()
    const applyExternalClips = vi.fn()
    const reloadSidecar = vi.fn(async () => undefined)
    const applyExternalSidecar = vi.fn()
    const deps = {
      tabId: vueRuntime.ref('tab_hot_switch'),
      session: { load: vi.fn(async () => undefined) } as never,
      ctx: {
        assetKind: vueRuntime.computed(() => 'model' as const),
        canEditModel: vueRuntime.computed(() => true),
        mountedAnim: {
          hasTarget: vueRuntime.computed(() => true),
          targetFilePath: vueRuntime.ref('C:/proj/animations/combo.animation.json'),
          clips: vueRuntime.shallowRef([]),
          mountProjectAnimation,
          cancelPendingSync,
          applyExternalClips
        },
        previewRig: { rigSource: vueRuntime.ref({ kind: 'none' }), clearPreviewRig: vi.fn() },
        rigAttachments: { attachments: vueRuntime.ref([]), setAttachments: vi.fn() }
      } as never,
      rigPhysics: { reloadSidecar, applyExternalSidecar } as never
    }
    const syncCtrl = { pause: vi.fn(), markSynced: vi.fn() }
    vi.mocked(studioEditorApi.syncAnimMeta).mockResolvedValue({
      kind: 'ok',
      value: { tabId: 'tab_hot_switch', previewModel: null, attachments: [] }
    })

    // 1. reload 事件：绝不重挂旧路径 combo.animation.json，也绝不反写 syncMountedAnim
    await reconcileMainMetaAndSidecar(
      deps,
      { tabId: 'tab_hot_switch', reason: 'reload', scope: 'scene', hasDraft: false } as never,
      syncCtrl
    )
    expect(cancelPendingSync).toHaveBeenCalledTimes(1)
    expect(mountProjectAnimation).not.toHaveBeenCalled()
    expect(apiMocks.syncMountedAnim).not.toHaveBeenCalled()

    // 2. draft_applied 事件：切至新路径时强制 syncToMain=false，且保留 animTimeUpdate/override/extraFields
    vi.mocked(studioEditorApi.animInspect).mockResolvedValueOnce({
      kind: 'ok',
      value: {
        tabId: 'tab_hot_switch',
        target: 'live',
        targetSource: 'mounted_anim',
        filePath: 'C:/proj/models/bend.geo.json',
        mountedAnimPath: 'C:/proj/animations/other.animation.json',
        timeSec: 0,
        bones: [],
        bendConfig: null,
        stanceBasePose: null,
        clips: [
          {
            name: 'animation.hero.other',
            length: 0.6,
            loop: 'once',
            override: true,
            animTimeUpdate: 'query.anim_time + query.delta_time * v.hitstop',
            blendWeight: '1',
            extraFields: { custom_tag: 'edgewake' },
            trackCount: 0,
            tracks: [],
            combatFrames: [],
            effectEvents: [],
            audioTrack: null
          }
        ],
        activeClipName: 'animation.hero.other',
        attachments: [],
        previewModel: null,
        draftStatus: { hasDraft: false, baseChanged: false, draftId: null, draftLabel: null }
      }
    })
    await reconcileMainMetaAndSidecar(
      deps,
      {
        tabId: 'tab_hot_switch',
        reason: 'draft_applied',
        scope: 'scene',
        hasDraft: false
      } as never,
      syncCtrl
    )
    expect(mountProjectAnimation).toHaveBeenCalledWith('C:/proj/animations/other.animation.json', {
      syncToMain: false
    })
    expect(applyExternalClips).toHaveBeenCalledTimes(1)
    const syncedClips = applyExternalClips.mock.calls[0]?.[0] as readonly Record<string, unknown>[]
    expect(syncedClips[0]).toMatchObject({
      name: 'animation.hero.other',
      override: true,
      animTimeUpdate: 'query.anim_time + query.delta_time * v.hitstop',
      blendWeight: '1',
      extraFields: { custom_tag: 'edgewake' }
    })
  })
})
