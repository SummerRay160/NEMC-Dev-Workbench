/** 模型/动作/纹理编辑器纯逻辑测试：大纲操作、时间轴关键帧、纹理元数据、Molang 姿态、Blockbench 打开守卫与 Agent 适配器。 */
import { computed, createSSRApp, effectScope, h, ref, type Component, type VNodeChild } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { compileScript, parse } from 'vue/compiler-sfc'
import { transformWithOxc } from 'vite'
import * as vueRuntime from 'vue'
import * as naiveUiRuntime from 'naive-ui'
import * as lucideRuntime from 'lucide-vue-next'
import * as engineRuntime from '@workbench/mc-model-anim-engine'
import { fail, ok, type Result } from '@workbench/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const blockbenchMocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  run: vi.fn(async <T>(call: () => Promise<T>) => call()),
  openInBlockbench: vi.fn<() => Promise<Result<null>>>(async () => ok(null)),
  modelLoad: vi.fn(),
  modelCommit: vi.fn(),
  projectTextures: vi.fn()
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, te: () => true })
}))

vi.mock('../../../../composables/use-confirm', () => ({
  useConfirm: () => blockbenchMocks.confirm
}))

vi.mock('../../../../composables/use-request', () => ({
  useRequest: () => ({ run: blockbenchMocks.run, failureText: () => null })
}))

vi.mock('../../../../components/base/MarqueeText.vue', () => ({
  default: {
    name: 'MarqueeText',
    props: { text: { type: String, default: '' } },
    setup(
      p: { readonly text?: string },
      { slots }: { readonly slots: { readonly default?: () => VNodeChild } }
    ) {
      return () => h('span', { class: 'marquee', title: p.text }, slots.default?.() ?? p.text)
    }
  }
}))

vi.mock('../../studio-editor-api', () => ({
  studioEditorApi: {
    openInBlockbench: blockbenchMocks.openInBlockbench,
    modelLoad: blockbenchMocks.modelLoad,
    modelCommit: blockbenchMocks.modelCommit,
    projectTextures: blockbenchMocks.projectTextures,
    onExternalChange: () => () => undefined,
    onSceneChanged: () => () => undefined
  }
}))
import {
  autoMatchControllerShortNames,
  buildProceduralPlayerRigDocument,
  createEmptyCubeFaces,
  createEmptySceneDocument,
  getFormatProfile,
  type AnimationClip,
  type AnimationController,
  type CubeNode
} from '@workbench/mc-model-anim-engine'
import type { AssetTextureSearchItem } from '../../../../../../shared/dto/studio-editor'
import {
  createUseDockLayout,
  useModelAnimDockLayout,
  type DockLayoutFactoryOptions,
  type DockLayoutState
} from '../../dock/use-dock-layout'
import {
  extractModelNameHints,
  rankTextureCandidates
} from './components/texture/texture-match-rank'
import {
  addSceneNode,
  batchSetNodesLocked,
  batchSetNodesVisible,
  deleteSceneNode,
  duplicateSceneNodes,
  filterOutlinerTree,
  flattenOutlinerTree,
  isVirtualOutlinerNode,
  renameSceneNode,
  resolveRangeSelection,
  toggleSceneNodeLocked,
  toggleSceneNodeVisible
} from './components/outliner-ops'
import {
  applyEvaluatedPosesToGraph,
  assignTextureToCube,
  collectClipMolangVars,
  createViewportRuntimeContext,
  decodeDataImageUri,
  disposeViewportRuntime,
  ensureTextureInDoc,
  evaluateClipPoses,
  rebuildRuntimeSceneGraph,
  resolveEmbeddedTextureSource
} from './composables'
import { createModelAnimAgentAdapter, pngBytesToAttachment } from './model-anim-agent-adapter'
import { buildSceneGraphController } from './rendering'
import {
  hitTestUvCanvasFace,
  drawUvPreviewCanvas,
  resolveBoundTextureChips
} from './components/texture/uv-canvas-draw'
import type { PerTab3DState } from './rendering/types'
import {
  cropCenterSquareRgba,
  flipRgbaBuffer,
  parseFlipbookMeta,
  parseNineSliceJson,
  parsePbrTextureSet,
  serializeNineSliceJson
} from './texture-inspector/texture-sidecar-ops'
import {
  createStarterClip,
  makeDefaultKeyframe,
  patchKeyframeAxis,
  removeKeyframeFromClip,
  upsertKeyframeOnClip
} from './timeline/timeline-ops'
import modelActionBarSource from './components/ModelActionBar.vue?raw'
import modelActionBarEndActionsSource from './components/popovers/ModelActionBarEndActions.vue?raw'
import modelAnimEditorOverlaysSource from './components/ModelAnimEditorOverlays.vue?raw'
import modelAnimDockSlotSource from './components/ModelAnimDockSlot.vue?raw'
import modelAnimOverlayPopoverSource from './components/ModelAnimOverlayPopover.vue?raw'
import modelViewportOptionsPopoverSource from './components/popovers/ModelViewportOptionsPopover.vue?raw'
import useModelAnimDockSyncSource from './composables/viewport-runtime/use-model-anim-dock-sync.ts?raw'
import modelExportMenuSource from './components/popovers/ModelExportMenu.vue?raw'
import previewRigPopoverSource from './components/popovers/PreviewRigPopover.vue?raw'
import emptyViewportGuideSource from './components/EmptyViewportGuide.vue?raw'
import modelViewportCanvasSource from './components/ModelViewportCanvas.vue?raw'
import rigAttachmentsSectionSource from './components/outliner/RigAttachmentsSection.vue?raw'
import modelOutlinerPanelSource from './components/outliner/ModelOutlinerPanel.vue?raw'
import modelOutlinerRowSource from './components/outliner/ModelOutlinerRow.vue?raw'
import modelTextureListTabSource from './components/texture/ModelTextureListTab.vue?raw'
import modelStatusFooterSource from './components/ModelStatusFooter.vue?raw'
import inspectorMultiSelectBarSource from './inspector/InspectorMultiSelectBar.vue?raw'
import inspectorTransformSectionSource from './inspector/InspectorTransformSection.vue?raw'
import inspectorUvSectionSource from './inspector/InspectorUvSection.vue?raw'
import modelInspectorPanelSource from './inspector/ModelInspectorPanel.vue?raw'
import animationTimelinePanelSource from './timeline/AnimationTimelinePanel.vue?raw'
import timelineTransportBarSource from './timeline/TimelineTransportBar.vue?raw'
import createAnimationDialogSource from './timeline/dope-sheet/CreateAnimationDialog.vue?raw'
import controllerContextBarSource from './state-machine/ControllerContextBar.vue?raw'
import controllerTransitionLogSource from './state-machine/ControllerTransitionLog.vue?raw'
import controllerGraphCanvasSource from './state-machine/ControllerGraphCanvas.vue?raw'
import controllerNodeInspectorSource from './state-machine/ControllerNodeInspector.vue?raw'
import modelAnimEditorViewSource from './ModelAnimEditorView.vue?raw'
import timelineBodyHostSource from './timeline/TimelineBodyHost.vue?raw'
import timelineModeHeaderSource from './timeline/TimelineModeHeader.vue?raw'
import animEfficiencyBarSource from './timeline/AnimEfficiencyBar.vue?raw'
import timelineKeyframeEditorSource from './timeline/dope-sheet/TimelineKeyframeEditor.vue?raw'
import combatExportDialogSource from './timeline/effects/CombatExportDialog.vue?raw'
import combatFrameTrackSource from './timeline/effects/CombatFrameTrack.vue?raw'
import modelSpacePopoverSource from './components/popovers/ModelSpacePopover.vue?raw'
import modelTextureUvPanelSource from './components/texture/ModelTextureUvPanel.vue?raw'
import jsonUiEditorViewSource from '../jsonui/JsonUiEditorView.vue?raw'
import openBlockbenchButtonSource from './components/popovers/OpenBlockbenchButton.vue?raw'
import textureToolbarSource from './texture-inspector/TextureToolbar.vue?raw'
import textureInspectorSource from './texture-inspector/TextureInspectorView.vue?raw'
import rigSetupDrawerSource from './rig/RigSetupDrawer.vue?raw'
import rigIkSectionSource from './rig/RigIkSection.vue?raw'
import rigBendSectionSource from './rig/RigBendSection.vue?raw'
import rigStanceSectionSource from './rig/RigStanceSection.vue?raw'
import jointLimitEditorSource from './rig/JointLimitEditor.vue?raw'
import rigIkOverlaySectionSource from './rig/RigIkOverlaySection.vue?raw'
import inspectorRigSummarySource from './rig/InspectorRigSummary.vue?raw'
import * as useRigDrawerDragMod from './rig/use-rig-drawer-drag'
import * as rigDrawerConstants from './rig/rig-drawer-constants'
import { collapseTransition } from '../../../../lib/collapse-transition'
import * as rigPhysicsHelpers from './composables/rig/rig-sidecar-codec'
import { useBlockbenchOpen, useModelAnimSession } from './composables'
import { useControllerPreview } from './state-machine/use-controller-preview'
import { GpuTextureCache } from './rendering/gpu-texture-cache'
import modelAnimZhCN from '../../../../i18n/locales/studio-editor-model-anim.zh-CN'
import modelAnimEnUS from '../../../../i18n/locales/studio-editor-model-anim.en-US'
import modelAnimToolsZhCN from '../../../../i18n/locales/studio-editor-model-anim-tools.zh-CN'
import modelAnimToolsEnUS from '../../../../i18n/locales/studio-editor-model-anim-tools.en-US'
import controllerZhCN from '../../../../i18n/locales/studio-editor-model-anim-controller.zh-CN'
import controllerEnUS from '../../../../i18n/locales/studio-editor-model-anim-controller.en-US'

describe('outliner-ops', () => {
  it('adds, renames, toggles visibility, and deletes nested nodes cleanly', () => {
    const profile = getFormatProfile('bedrock_entity')
    const baseDoc = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'hero' })
    const gRes = addSceneNode(baseDoc, profile, { kind: 'group', selectedId: null })
    expect(gRes).not.toBeNull()
    const cRes = addSceneNode(gRes!.doc, profile, { kind: 'cube', selectedId: gRes!.addedId })
    expect(cRes).not.toBeNull()

    const flat = flattenOutlinerTree(cRes!.doc)
    expect(flat.map((x) => x.depth)).toEqual([0, 1])

    const renamed = renameSceneNode(cRes!.doc, cRes!.addedId, 'head_cube')
    expect(renamed.nodes[cRes!.addedId]?.name).toBe('head_cube')

    const hidden = toggleSceneNodeVisible(renamed, cRes!.addedId)
    expect(hidden.nodes[cRes!.addedId]?.visible).toBe(false)

    const locked = toggleSceneNodeLocked(hidden, cRes!.addedId)
    expect(locked.nodes[cRes!.addedId]?.locked).toBe(true)

    const filtered = filterOutlinerTree(locked, 'head_cube', new Set())
    expect(filtered.map((x) => x.id)).toEqual([gRes!.addedId, cRes!.addedId])

    const dup = duplicateSceneNodes(locked, [cRes!.addedId])
    expect(dup.duplicatedIds).toHaveLength(1)
    const batchVis = batchSetNodesVisible(dup.doc, [cRes!.addedId, dup.duplicatedIds[0]!], true)
    expect(batchVis.nodes[cRes!.addedId]?.visible).toBe(true)
    const batchLock = batchSetNodesLocked(batchVis, [cRes!.addedId], false)
    expect(batchLock.nodes[cRes!.addedId]?.locked).toBe(false)

    const flatAll = flattenOutlinerTree(batchLock)
    expect(resolveRangeSelection(flatAll, cRes!.addedId, dup.duplicatedIds[0]!)).toEqual([
      cRes!.addedId,
      dup.duplicatedIds[0]!
    ])

    const deleted = deleteSceneNode(batchLock, gRes!.addedId)
    expect(Object.keys(deleted.nodes)).toHaveLength(0)

    // 选中骨骼 group 时允许在其下创建嵌套子骨骼；未展开单段弯折的只读模型不得误标为虚拟骨骼
    const parentGroup = addSceneNode(baseDoc, profile, { kind: 'group', selectedId: null })!
    const nestedGroup = addSceneNode(parentGroup.doc, profile, {
      kind: 'group',
      selectedId: parentGroup.addedId
    })!
    expect(nestedGroup.doc.nodes[nestedGroup.addedId]?.parentId).toBe(parentGroup.addedId)

    const rigDoc = engineRuntime.buildProceduralPlayerRigDocument('steve')
    const chestNode = Object.values(rigDoc.nodes).find((n) => n.name === 'body')
    expect(
      isVirtualOutlinerNode(rigDoc, {
        id: chestNode?.id ?? 'pelvis',
        name: 'pelvis',
        kind: 'group'
      })
    ).toBe(false)
    const waistRes = engineRuntime.expandSingleSegmentBendRig(
      rigDoc,
      engineRuntime.inferRigPhysicsMeta(rigDoc),
      {
        enabled: true,
        splitTorso: true,
        torsoSplitMode: 'three_seg'
      }
    )
    expect(
      isVirtualOutlinerNode(waistRes.doc, { id: 'pelvis', name: 'pelvis', kind: 'group' })
    ).toBe(true)
  })
})

describe('timeline-ops & animation-pose-eval', () => {
  it('creates clips, edits Molang keyframes, extracts vars, and evaluates poses', () => {
    const clip = createStarterClip(1)
    let kf = makeDefaultKeyframe(0.5, 'rotation')
    kf = patchKeyframeAxis(kf, { side: 'pre', axis: 1, raw: 'math.sin(q.anim_time * 180) * v.amp' })
    const updated = upsertKeyframeOnClip(clip, {
      boneName: 'arm',
      channel: 'rotation',
      keyframe: kf
    })

    expect(collectClipMolangVars(updated)).toContain('v.amp')
    const poses = evaluateClipPoses(updated, 0.5, { 'v.amp': 45 })
    expect(poses.get('arm')?.rotationDeg?.[1]).toBeCloseTo(45, 2)

    const removed = removeKeyframeFromClip(updated, {
      boneName: 'arm',
      channel: 'rotation',
      keyframeId: kf.id
    })
    expect(removed.tracks).toHaveLength(0)
  })

  it('applies evaluated bone poses case-insensitively to Three.js scene graph groups', () => {
    const profile = getFormatProfile('bedrock_entity')
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'rig' })
    const gRes = addSceneNode(base, profile, { kind: 'group', selectedId: null })
    const doc = renameSceneNode(gRes!.doc, gRes!.addedId, 'RightArm')
    const graph = buildSceneGraphController(doc, {
      profile,
      viewportMode: 'solid'
    })
    const clip = upsertKeyframeOnClip(createStarterClip(1), {
      boneName: 'rightarm',
      channel: 'rotation',
      keyframe: {
        id: 'kf_ci',
        time: 0,
        interpolation: 'linear',
        uniform: false,
        dataPoints: [{ pre: [0, 90, 0] }]
      }
    })
    const poses = evaluateClipPoses(clip, 0, {})
    applyEvaluatedPosesToGraph(graph, poses)
    const grpObj = graph.nodeObjects.get(gRes!.addedId)
    expect(grpObj?.rotation.y).toBeCloseTo(Math.PI * 0.5, 4)
    graph.dispose()
  })
})

describe('texture-sidecar-helpers & agent adapter', () => {
  it('parses nine-slice, flipbook, PBR texture_set, and transforms RGBA buffers', () => {
    const ns = parseNineSliceJson(
      serializeNineSliceJson({
        left: 2,
        top: 3,
        right: 4,
        bottom: 5,
        baseWidth: 16,
        baseHeight: 16
      }),
      16,
      16
    )
    expect(ns).toEqual({ left: 2, top: 3, right: 4, bottom: 5, baseWidth: 16, baseHeight: 16 })

    const fb = parseFlipbookMeta(
      JSON.stringify({ animation: { frametime: 4, frames: [0, 2, 1] } }),
      3
    )
    expect(fb).toEqual({ frametime: 4, frames: [0, 2, 1] })

    const pbr = parsePbrTextureSet(
      JSON.stringify({
        'minecraft:texture_set': { color: 'c', normal: 'n', metalness_emissive_roughness: 'm' }
      })
    )
    expect(pbr).toEqual({ color: 'c', normal: 'n', heightmap: undefined, mer: 'm' })

    const buf = {
      width: 2,
      height: 1,
      rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255])
    }
    const flipped = flipRgbaBuffer(buf, 'horizontal')
    expect(Array.from(flipped.rgba.slice(0, 4))).toEqual([0, 255, 0, 255])
    const cropped = cropCenterSquareRgba(buf)
    expect(cropped.width).toBe(1)
    expect(cropped.height).toBe(1)
  })

  it('builds context summary, mentions, and PNG attachment in ModelAnimAgentAdapter', () => {
    const doc = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'mob' })
    const adapter = createModelAnimAgentAdapter({
      projectId: () => 'proj1',
      tabId: () => 'tab1',
      activeFilePath: () => '/proj/rp/models/entity/mob.geo.json',
      submode: () => 'model',
      doc: () => doc,
      selectedNodeIds: () => [],
      projectFiles: () => [],
      dirty: () => true,
      getLatestCanvasShot: () => ({
        width: 2,
        height: 2,
        dataUrl: 'data:image/png;base64,AA==',
        base64: 'AA=='
      }),
      onSelectNode: () => false,
      onOpenFile: () => {},
      onRevealFile: () => {}
    })
    expect(adapter.domain).toBe('model_anim')
    expect(adapter.buildContextSummary()).toContain('tabId: tab1')
    expect(adapter.captureCanvas?.()?.kind).toBe('image')
    const att = pngBytesToAttachment(new Uint8Array([137, 80, 78, 71]), 'shot', {
      width: 1,
      height: 1
    })
    expect(att.kind).toBe('image')
  })

  it('creates isolated dock layout state via createUseDockLayout', () => {
    const defaults: DockLayoutState<'a' | 'b' | 'c' | 'd'> = {
      slots: { leftTop: 'a', leftBottom: 'b', bottom: 'c', right: 'd' },
      leftWidth: 240,
      leftTopRatio: 0.5,
      bottomHeight: 200,
      rightWidth: 300,
      showLeft: true,
      showBottom: true,
      showRight: true,
      collapsed: { a: false, b: false, c: false, d: false }
    }
    const opts: DockLayoutFactoryOptions<'a' | 'b' | 'c' | 'd'> = {
      storageKey: 'nw.test.dockLayout.v1',
      panels: ['a', 'b', 'c', 'd'],
      defaults
    }
    const useTestDock = createUseDockLayout(opts)
    const scope = effectScope()
    scope.run(() => {
      const api = useTestDock()
      expect(api.layout.value.slots.leftTop).toBe('a')
      api.movePanel('d', 'leftTop')
      expect(api.layout.value.slots.leftTop).toBe('d')
      expect(api.layout.value.slots.right).toBe('a')
      api.resetLayout()
      expect(api.layout.value.slots.leftTop).toBe('a')
    })
    scope.stop()
  })

  it('decodes embedded dataUrl textures and promotes model-level bound texture to index 0', () => {
    const decoded = decodeDataImageUri('data:image/png;base64,iVBORw0KGgo=')
    expect(decoded?.ext).toBe('png')
    expect(Array.from(decoded?.bytes.slice(0, 4) ?? [])).toEqual([137, 80, 78, 71])

    const src = resolveEmbeddedTextureSource({
      id: 't1',
      name: 'skin.png',
      path: 'textures/entity/skin.png',
      relativePath: '',
      width: 64,
      height: 64,
      uvWidth: 64,
      uvHeight: 64,
      wrapMode: 'clamp',
      renderSides: 'front',
      frameCount: 1,
      frameTime: 1,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo='
    })
    expect(src?.aliases).toEqual(['textures/entity/skin.png'])

    const doc = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'mob' })
    const first = ensureTextureInDoc(
      doc,
      {
        textureRef: 'textures/entity/first',
        packName: 'rp',
        packKind: 'resource',
        packRoot: '/rp',
        relativePath: 'textures/entity/first.png',
        filePath: '/rp/textures/entity/first.png',
        ext: 'png',
        byteLength: 10,
        hasSidecar: false
      },
      true
    )
    const second = ensureTextureInDoc(
      first.doc,
      {
        textureRef: 'textures/entity/second',
        packName: 'rp',
        packKind: 'resource',
        packRoot: '/rp',
        relativePath: 'textures/entity/second.png',
        filePath: '/rp/textures/entity/second.png',
        ext: 'png',
        byteLength: 10,
        hasSidecar: false
      },
      true
    )
    expect(second.doc.textures[0]?.id).toBe('textures/entity/second')

    const cubeRes = addSceneNode(second.doc, getFormatProfile('bedrock_entity'), {
      kind: 'cube',
      selectedId: null
    })
    const unassignedDoc = assignTextureToCube(cubeRes!.doc, 'textures/entity/second', {
      mode: 'unassigned'
    })
    const boundCube = unassignedDoc.nodes[cubeRes!.addedId] as CubeNode
    expect(boundCube.faces.north.textureId).toBe('textures/entity/second')
    const faceBoundDoc = assignTextureToCube(unassignedDoc, 'textures/entity/first', {
      mode: 'face',
      nodeId: boundCube.id,
      faceDir: 'south'
    })
    expect((faceBoundDoc.nodes[boundCube.id] as CubeNode).faces.south.textureId).toBe(
      'textures/entity/first'
    )
    expect((faceBoundDoc.nodes[boundCube.id] as CubeNode).faces.north.textureId).toBe(
      'textures/entity/second'
    )
  })

  it('populates both 3P and 1P display rigs in split display mode', () => {
    const doc = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'item' })
    const rt = createViewportRuntimeContext(() => {})
    const st: PerTab3DState = {
      tabId: 't1',
      camera: {
        projection: 'perspective',
        preset: 'free',
        position: [28, 24, 28],
        target: [0, 8, 0],
        fov: 45,
        orthoZoom: 1
      },
      layoutMode: 'single',
      viewportMode: 'textured',
      gizmoMode: 'move',
      gizmoSpace: 'global',
      gizmoSnap: 1,
      displayModeActive: true,
      activeDisplaySlot: 'thirdperson_righthand',
      showGrid: true,
      showSubGrid: false,
      showBoundsWarning: true,
      timeline: {
        clipId: null,
        playing: false,
        currentTime: 0,
        duration: 2,
        fps: 30,
        playbackRate: 1,
        loopMode: 'loop'
      },
      selectedNodeIds: [],
      selectedFaceDir: null,
      referenceImages: [],
      referenceVideo: null
    }
    rebuildRuntimeSceneGraph(rt, {
      doc,
      profile: getFormatProfile('bedrock_entity'),
      st,
      threeTextures: new Map(),
      pixelDataMap: new Map(),
      mannequinVariant: 'steve',
      vanillaSkin: null,
      attachments: []
    })
    expect(rt.displayRig).not.toBeNull()
    expect(rt.fpDisplayRig).not.toBeNull()
    expect(rt.fpGraph).not.toBeNull()
    expect(rt.fpScene.children).toContain(rt.fpDisplayRig!.root)
    disposeViewportRuntime(rt)
  })
})

function makeSearchItem(
  textureRef: string,
  opts?: Partial<AssetTextureSearchItem>
): AssetTextureSearchItem {
  return {
    textureRef,
    packName: opts?.packName ?? 'demo_rp',
    packKind: opts?.packKind ?? 'resource',
    packRoot: opts?.packRoot ?? '/proj/rp',
    relativePath: opts?.relativePath ?? `rp/${textureRef}.png`,
    filePath: opts?.filePath ?? `/proj/rp/${textureRef}.png`,
    ext: opts?.ext ?? '.png',
    byteLength: opts?.byteLength ?? 128,
    width: opts?.width ?? 64,
    height: opts?.height ?? 64,
    hasSidecar: opts?.hasSidecar ?? false
  }
}

describe('dock alignment, texture match ranking & uv canvas draw', () => {
  it('aligns useModelAnimDockLayout v3 defaults with JSON UI proportions and collapsed timeline', () => {
    const scope = effectScope()
    scope.run(() => {
      const api = useModelAnimDockLayout()
      expect(api.layout.value.leftWidth).toBe(276)
      expect(api.layout.value.leftTopRatio).toBe(0.56)
      expect(api.layout.value.bottomHeight).toBe(244)
      expect(api.layout.value.rightWidth).toBe(344)
      expect(api.layout.value.collapsed.timeline).toBe(true)
      api.setPanelCollapsed('timeline', false)
      expect(api.layout.value.collapsed.timeline).toBe(false)
      api.setRegionVisible('bottom', false)
      expect(api.layout.value.showBottom).toBe(false)
    })
    scope.stop()
  })

  it('extracts naming hints and ranks entity refs, model stems, and token matches first', () => {
    const ctx = {
      modelIdentifier: 'geometry.demo_pack.hero_blade',
      modelName: 'hero_blade',
      modelFilePath: '/proj/rp/models/entity/hero_blade.geo.json',
      docTextures: [],
      boneNames: ['blade_tip', 'hilt'],
      relatedAssets: [
        {
          kind: 'entity' as const,
          filePath: '/proj/rp/entity/hero_blade.entity.json',
          relativePath: 'rp/entity/hero_blade.entity.json',
          name: 'hero_blade.entity.json',
          text: JSON.stringify({
            'minecraft:client_entity': {
              description: {
                textures: {
                  default: 'textures/entity/weapons/custom_sword_skin'
                }
              }
            }
          })
        }
      ]
    }
    const hints = extractModelNameHints(ctx)
    expect(hints).toContain('textures/entity/weapons/custom_sword_skin')
    expect(hints).toContain('hero_blade')
    expect(hints.length).toBeLessThanOrEqual(32)

    const items = [
      makeSearchItem('textures/blocks/stone', { packKind: 'devpack', packName: 'base' }),
      makeSearchItem('textures/entity/hero_cape'),
      makeSearchItem('textures/entity/hero_blade'),
      makeSearchItem('textures/entity/weapons/custom_sword_skin')
    ]

    const emptyQueryRanked = rankTextureCandidates(items, ctx, '')
    expect(emptyQueryRanked.map((r) => r.item.textureRef)).toEqual([
      'textures/entity/weapons/custom_sword_skin',
      'textures/entity/hero_blade',
      'textures/entity/hero_cape',
      'textures/blocks/stone'
    ])
    expect(emptyQueryRanked[0]?.tier).toBe('exact')
    expect(emptyQueryRanked[1]?.tier).toBe('stem')
    expect(emptyQueryRanked[2]?.tier).toBe('related')
    expect(emptyQueryRanked[3]?.tier).toBe('other')

    const filteredRanked = rankTextureCandidates(items, ctx, 'hero')
    expect(filteredRanked.map((r) => r.item.textureRef)).toEqual([
      'textures/entity/hero_blade',
      'textures/entity/hero_cape'
    ])
  })

  it('caches checkerboard CanvasPattern and omits disabled faces on Per-Face UV canvas', () => {
    const fillRect = vi.fn()
    const strokeRect = vi.fn()
    const fillText = vi.fn()
    const clearRect = vi.fn()
    const createPattern = vi.fn(() => ({}) as CanvasPattern)
    const ctx2d = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      imageSmoothingEnabled: true,
      clearRect,
      fillRect,
      strokeRect,
      fillText,
      createPattern,
      drawImage: vi.fn()
    } as unknown as CanvasRenderingContext2D

    const canvas = {
      width: 224,
      height: 224,
      getContext: (kind: string) => (kind === '2d' ? ctx2d : null)
    } as unknown as HTMLCanvasElement

    const faces = createEmptyCubeFaces(null, false)
    const cube: CubeNode = {
      id: 'c1',
      kind: 'cube',
      name: 'panel',
      parentId: null,
      visible: true,
      locked: false,
      export: true,
      from: [0, 0, 0],
      to: [8, 8, 8],
      origin: [0, 0, 0],
      rotation: [0, 0, 0],
      inflate: 0,
      stretch: [1, 1, 1],
      boxUv: false,
      uvOffset: [0, 0],
      mirrorUv: false,
      colorIndex: 0,
      faces: {
        ...faces,
        north: { uv: [0, 0, 16, 16], rotation: 0, textureId: null, enabled: true },
        south: { uv: [16, 0, 32, 16], rotation: 0, textureId: null, enabled: false }
      }
    }
    const doc = {
      ...createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'panel' }),
      nodes: { c1: cube },
      rootNodes: ['c1']
    }

    const tileFillRect = vi.fn()
    const tileCtx = { fillStyle: '', fillRect: tileFillRect } as unknown as CanvasRenderingContext2D
    vi.stubGlobal('document', {
      createElement: () => ({ width: 0, height: 0, getContext: () => tileCtx })
    })

    drawUvPreviewCanvas({ canvas, doc, cube, selectedFace: null, previewImg: null })
    drawUvPreviewCanvas({ canvas, doc, cube, selectedFace: 'north', previewImg: null })

    vi.unstubAllGlobals()
    expect(createPattern).toHaveBeenCalledTimes(1)
    expect(tileFillRect).toHaveBeenCalledTimes(3)
    expect(strokeRect).toHaveBeenCalledTimes(2)
    expect(fillText).toHaveBeenCalledWith('N', expect.any(Number), expect.any(Number))
    expect(fillText).not.toHaveBeenCalledWith('S', expect.any(Number), expect.any(Number))

    const hitNorth = hitTestUvCanvasFace({
      doc,
      cube,
      profile: getFormatProfile('bedrock_entity'),
      uNorm: 8 / 64,
      vNorm: 8 / 64
    })
    expect(hitNorth).toBe('north')
    const hitMiss = hitTestUvCanvasFace({
      doc,
      cube,
      profile: getFormatProfile('bedrock_entity'),
      uNorm: 0.9,
      vNorm: 0.9
    })
    expect(hitMiss).toBeNull()
  })

  it('recomputes bound texture chip previews when textureVersion increments', () => {
    const baseDoc = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'hero' })
    const doc = {
      ...baseDoc,
      textures: [
        {
          id: 'textures/entity/hero',
          name: 'hero.png',
          path: 'textures/entity/hero',
          relativePath: 'textures/entity/hero.png',
          width: 64,
          height: 64,
          uvWidth: 64,
          uvHeight: 64,
          wrapMode: 'clamp' as const,
          renderSides: 'front' as const,
          frameCount: 1,
          frameTime: 1
        }
      ]
    }
    const metaMap = new Map<string, { readonly previewUrl: string }>()
    const textureVersion = ref(0)
    const scope = effectScope()
    scope.run(() => {
      const chips = computed(() => {
        void textureVersion.value
        return resolveBoundTextureChips(doc, metaMap)
      })
      expect(chips.value[0]?.meta).toBeUndefined()
      metaMap.set('textures/entity/hero', { previewUrl: 'blob:hero-preview' })
      textureVersion.value += 1
      expect(chips.value[0]?.meta?.previewUrl).toBe('blob:hero-preview')
    })
    scope.stop()
  })

  it('parses JSONC entity files preserving // inside string values for exact texture matching', () => {
    const jsoncText = `{
      // entity definition comment
      "minecraft:client_entity": {
        "description": {
          "note": "keep // inside string",
          "textures": {
            "default": "textures/entity/special_boss_skin",
          },
        },
      },
    }`
    const ctx = {
      modelIdentifier: 'geometry.demo.boss',
      relatedAssets: [
        {
          kind: 'entity' as const,
          filePath: '/proj/rp/entity/boss.entity.json',
          relativePath: 'rp/entity/boss.entity.json',
          name: 'boss.entity.json',
          text: jsoncText
        }
      ]
    }
    const items = [
      makeSearchItem('textures/entity/boss'),
      makeSearchItem('textures/entity/special_boss_skin')
    ]
    const ranked = rankTextureCandidates(items, ctx, '')
    expect(ranked[0]?.item.textureRef).toBe('textures/entity/special_boss_skin')
    expect(ranked[0]?.tier).toBe('exact')
  })
})

describe('useBlockbenchOpen & OpenBlockbenchButton', () => {
  beforeEach(() => {
    blockbenchMocks.confirm.mockReset()
    blockbenchMocks.run.mockClear()
    blockbenchMocks.openInBlockbench.mockReset()
    blockbenchMocks.openInBlockbench.mockResolvedValue(ok(null))
  })

  it('launches directly when clean and blocks concurrent re-entrant clicks', async () => {
    let releaseIpc!: () => void
    blockbenchMocks.openInBlockbench.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseIpc = () => resolve(ok(null))
        })
    )
    const save = vi.fn(async () => undefined)
    let api!: ReturnType<typeof useBlockbenchOpen>
    const scope = effectScope()
    scope.run(() => {
      api = useBlockbenchOpen({
        projectId: () => 'proj_1',
        filePath: () => '/proj/rp/models/hero.geo.json',
        dirty: () => false,
        save
      })
    })

    const first = api.openInBlockbench()
    expect(api.opening.value).toBe(true)
    const second = api.openInBlockbench()
    expect(blockbenchMocks.openInBlockbench).toHaveBeenCalledTimes(1)
    releaseIpc()
    await Promise.all([first, second])

    expect(api.opening.value).toBe(false)
    expect(blockbenchMocks.confirm).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(blockbenchMocks.openInBlockbench).toHaveBeenCalledWith(
      'proj_1',
      '/proj/rp/models/hero.geo.json'
    )
    scope.stop()
  })

  it('prompts on dirty state: saves and launches on confirm, aborts on cancel or save failure', async () => {
    const isDirty = ref(true)
    const save = vi.fn(async () => {
      isDirty.value = false
    })
    let api!: ReturnType<typeof useBlockbenchOpen>
    const scope = effectScope()
    scope.run(() => {
      api = useBlockbenchOpen({
        projectId: () => 'proj_1',
        filePath: () => '/proj/rp/models/hero.geo.json',
        dirty: () => isDirty.value,
        save
      })
    })

    // 取消确认：不保存也不启动
    blockbenchMocks.confirm.mockResolvedValueOnce(false)
    await api.openInBlockbench()
    expect(save).not.toHaveBeenCalled()
    expect(blockbenchMocks.openInBlockbench).not.toHaveBeenCalled()

    // 确认保存但保存失败（dirty 仍为 true）：中止启动
    const failSave = vi.fn(async () => undefined)
    let failApi!: ReturnType<typeof useBlockbenchOpen>
    scope.run(() => {
      failApi = useBlockbenchOpen({
        projectId: () => 'proj_1',
        filePath: () => '/proj/rp/models/hero.geo.json',
        dirty: () => true,
        save: failSave
      })
    })
    blockbenchMocks.confirm.mockResolvedValueOnce(true)
    await failApi.openInBlockbench()
    expect(failSave).toHaveBeenCalledTimes(1)
    expect(blockbenchMocks.openInBlockbench).not.toHaveBeenCalled()

    // 确认保存且 dirty 清除后启动外部 Blockbench
    blockbenchMocks.confirm.mockResolvedValueOnce(true)
    await api.openInBlockbench()
    expect(save).toHaveBeenCalledTimes(1)
    expect(blockbenchMocks.openInBlockbench).toHaveBeenCalledTimes(1)
    expect(api.opening.value).toBe(false)
    scope.stop()
  })

  it('respects canOpen/missing path guards, resets opening on failure, and wires OpenBlockbenchButton', async () => {
    const save = vi.fn(async () => undefined)
    let guarded!: ReturnType<typeof useBlockbenchOpen>
    let missingPid!: ReturnType<typeof useBlockbenchOpen>
    let failing!: ReturnType<typeof useBlockbenchOpen>
    const scope = effectScope()
    scope.run(() => {
      guarded = useBlockbenchOpen({
        projectId: () => 'proj_1',
        filePath: () => '/proj/rp/textures/ui/frame.png.mcmeta',
        dirty: () => false,
        save,
        canOpen: () => false
      })
      missingPid = useBlockbenchOpen({
        projectId: () => null,
        filePath: () => '/proj/rp/models/hero.geo.json',
        dirty: () => false,
        save
      })
      failing = useBlockbenchOpen({
        projectId: () => 'proj_1',
        filePath: () => '/proj/rp/models/hero.geo.json',
        dirty: () => false,
        save
      })
    })
    await guarded.openInBlockbench()
    await missingPid.openInBlockbench()
    expect(blockbenchMocks.openInBlockbench).not.toHaveBeenCalled()

    blockbenchMocks.openInBlockbench.mockResolvedValueOnce(
      fail('invalid', '没有找到 Blockbench', { code: 'blockbench_missing' })
    )
    await failing.openInBlockbench()
    expect(failing.opening.value).toBe(false)
    scope.stop()

    expect(openBlockbenchButtonSource).toContain(':disabled="!canOpen"')
    expect(openBlockbenchButtonSource).toContain(':loading="loading"')
    expect(openBlockbenchButtonSource).toContain('if (!props.canOpen || props.loading) return')
    expect(openBlockbenchButtonSource).toContain('studioEditor.modelAnim.toolbar.openInBlockbench')
    expect(openBlockbenchButtonSource).toContain(
      'studioEditor.modelAnim.toolbar.openInBlockbenchTip'
    )
    expect(openBlockbenchButtonSource).toContain('var(--nw-h-sm)')
    expect(openBlockbenchButtonSource).not.toMatch(/#[0-9a-fA-F]{3,8}/)

    expect(modelActionBarSource).toContain('ModelActionBarEndActions')
    expect(modelActionBarEndActionsSource).toContain('OpenBlockbenchButton')
    expect(modelActionBarSource).toContain('height: 42px;')
    expect(textureToolbarSource).toContain('OpenBlockbenchButton')
    expect(textureToolbarSource).toContain('height: 42px;')
    expect(textureInspectorSource).toContain("assetKind === 'texture'")
  })

  it('wires ModelAnimOverlayPopover, 5 timeline modes, #tools & #controller slots, and merged i18n locales', () => {
    expect(modelAnimOverlayPopoverSource).toContain(':width="316"')
    expect(modelViewportOptionsPopoverSource).toContain(':width="344"')
    expect(modelViewportOptionsPopoverSource).toContain('.vp-pop__seg')
    expect(timelineTransportBarSource).toContain(':format-tooltip=')
    expect(modelAnimOverlayPopoverSource).toContain('motionTrailSection')
    expect(modelAnimOverlayPopoverSource).toContain('onionSkinSection')
    expect(modelAnimOverlayPopoverSource).toContain('movingGroundSection')
    expect(modelAnimOverlayPopoverSource).toContain('var(--nw-error)')
    expect(modelAnimOverlayPopoverSource).toContain('var(--nw-info)')
    expect(modelAnimOverlayPopoverSource).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(modelAnimOverlayPopoverSource).not.toContain('NCollapse')

    expect(modelActionBarSource).toContain('ModelAnimOverlayPopover')
    expect(modelAnimEditorViewSource).toContain('useModelAnimWorkbenchExtensions')
    expect(modelAnimEditorViewSource).toContain('useAnimLayers')
    expect(modelAnimEditorViewSource).toContain('useControllerPreview')

    for (const mode of ['dopesheet', 'graph', 'combat', 'tools', 'controller']) {
      expect(timelineModeHeaderSource).toContain(mode)
      expect(timelineBodyHostSource).toContain(mode)
    }
    expect(timelineBodyHostSource).toContain('name="tools"')
    expect(timelineBodyHostSource).toContain('name="controller"')
    expect(timelineModeHeaderSource).not.toContain('animated')

    expect(modelAnimDockSlotSource).toContain('<template #tools>')
    expect(modelAnimDockSlotSource).toContain('AnimEfficiencyBar')
    expect(modelAnimDockSlotSource).toContain('<template #controller>')
    expect(modelAnimDockSlotSource).toContain('ControllerGraphCanvas')
    expect(modelAnimDockSlotSource).toContain('MolangSandboxPanel')
    expect(modelAnimDockSlotSource).toContain('@container timeline (max-width: 599px)')

    expect(Object.keys(modelAnimZhCN.timeline)).toEqual(Object.keys(modelAnimEnUS.timeline))
    expect(Object.keys(modelAnimZhCN.tools)).toEqual(Object.keys(modelAnimEnUS.tools))
    expect(Object.keys(modelAnimZhCN.controller)).toEqual(Object.keys(modelAnimEnUS.controller))
    expect(modelAnimZhCN.tools.overlaysBtn).toBeTruthy()
    expect(modelAnimEnUS.tools.overlaysBtn).toBeTruthy()
    expect(modelAnimZhCN.timeline.modeController).toBeTruthy()
    expect(modelAnimEnUS.controller.sandboxTitle).toBeTruthy()
  })

  it('wires preview rig picker, empty guide, readonly guards, attachments, mounted anim & controller context cleanly', () => {
    const vueSources = [
      modelAnimEditorViewSource,
      modelActionBarSource,
      modelExportMenuSource,
      previewRigPopoverSource,
      emptyViewportGuideSource,
      modelViewportCanvasSource,
      rigAttachmentsSectionSource,
      modelAnimDockSlotSource,
      modelOutlinerPanelSource,
      modelOutlinerRowSource,
      modelTextureListTabSource,
      modelStatusFooterSource,
      inspectorMultiSelectBarSource,
      inspectorTransformSectionSource,
      inspectorUvSectionSource,
      modelInspectorPanelSource,
      animationTimelinePanelSource,
      timelineTransportBarSource,
      createAnimationDialogSource,
      controllerContextBarSource,
      controllerTransitionLogSource,
      controllerGraphCanvasSource,
      modelViewportOptionsPopoverSource,
      rigIkSectionSource
    ]

    for (const src of vueSources) {
      expect(src).not.toContain('NCollapse')
      expect(src).not.toContain('--nw-danger')
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}/)
      expect(src).not.toMatch(/\brgba?\s*\(/)
    }

    // 空视口引导与预览载体选择器边界
    expect(modelAnimEditorViewSource).toContain('useModelAnimContext')
    expect(modelAnimEditorViewSource).toContain('useModelAnimViewBindings')
    expect(useModelAnimDockSyncSource).toContain('hasModel: ctx.hasModel.value')
    expect(useModelAnimDockSyncSource).toContain(
      'canPickPreviewRig: ctx.showPreviewRigPicker.value'
    )
    expect(modelViewportCanvasSource).toContain('EmptyViewportGuide')
    expect(modelViewportCanvasSource).toContain('v-else-if="!hasModel && canPickPreviewRig"')
    expect(emptyViewportGuideSource).toContain('pointer-events: none')
    expect(emptyViewportGuideSource).toContain('pointer-events: auto')

    // 预览载体浮层：触发器截断 + 折叠诊断外层无 max-height/overflow-y
    expect(modelActionBarSource).toContain('PreviewRigPopover')
    expect(modelActionBarEndActionsSource).toContain('ModelExportMenu')
    expect(previewRigPopoverSource).toContain(':deep(.n-button__content)')
    expect(previewRigPopoverSource).toContain('collapseTransition')
    expect(previewRigPopoverSource).toContain('class="pr-diag__collapse"')
    expect(previewRigPopoverSource).toContain('defineExpose({')
    expect(previewRigPopoverSource).toContain('focusSearch')

    // 只读预览守卫与骨骼挂件独立可编辑
    expect(modelOutlinerPanelSource).toContain('readonly || addOptions.length === 0 || !doc')
    expect(modelOutlinerRowSource).toContain('v-if="!readonly"')
    expect(modelTextureListTabSource).toContain(':disabled="readonly"')
    expect(inspectorTransformSectionSource).toContain(':disabled="readonly"')
    expect(inspectorUvSectionSource).toContain(':disabled="readonly"')
    expect(modelInspectorPanelSource).toContain('InspectorMultiSelectBar')
    expect(modelInspectorPanelSource).toContain('RigAttachmentsSection')
    expect(modelInspectorPanelSource).toContain(
      '!selectedNode && !displayModeActive && !effectiveHasModel'
    )
    expect(rigAttachmentsSectionSource).toContain('addExternal')

    // 模型反向挂载动作目标栏 + 新建弹窗 + 控制器上下文装配
    expect(animationTimelinePanelSource).toContain('tl__mount-bar')
    expect(animationTimelinePanelSource).toContain('CreateAnimationDialog')
    expect(createAnimationDialogSource).toContain('AppDialog')
    expect(timelineTransportBarSource).toContain(':disabled="!activeClip && !canPlayController"')
    expect(controllerGraphCanvasSource).toContain('ControllerContextBar')
    expect(controllerGraphCanvasSource).toContain('ControllerTransitionLog')
    expect(controllerGraphCanvasSource).not.toContain('overflow: hidden')
    expect(controllerGraphCanvasSource).toContain('min-height: 84px')
    expect(controllerContextBarSource).toContain('autoMatch')
    expect(controllerContextBarSource).toContain('max-width: 156px')
    expect(controllerTransitionLogSource).toContain('max-height: 52px')
    expect(modelAnimDockSlotSource).toContain('overflow-y: auto')

    // 新增 i18n 键结构与无保留字符
    expect(Object.keys(modelAnimZhCN.previewRig)).toEqual(Object.keys(modelAnimEnUS.previewRig))
    expect(Object.keys(modelAnimZhCN.attachments)).toEqual(Object.keys(modelAnimEnUS.attachments))
    expect(Object.keys(modelAnimZhCN.mountedAnim)).toEqual(Object.keys(modelAnimEnUS.mountedAnim))
    expect(Object.keys(controllerZhCN.controller)).toEqual(Object.keys(controllerEnUS.controller))

    // 分段切换条样式、时间轴页签自适应、指针取消释放、无障碍标签、战斗问题 i18n 与控件尺寸统一回归校验
    expect(timelineModeHeaderSource).toMatch(/\.tl-host__head\s*\{[^}]*flex-wrap:\s*wrap/)
    expect(timelineModeHeaderSource).toMatch(/\.tl-host__tabs\s*\{[^}]*width:\s*auto/)
    expect(timelineModeHeaderSource).toMatch(/\.tl-host__tabs\s*\{[^}]*max-width:\s*100%/)
    expect(timelineModeHeaderSource).toMatch(/\.tl-host__tabs\s*\{[^}]*flex-shrink:\s*0/)
    expect(timelineModeHeaderSource).toMatch(/\.tl-host__meta\s*\{[^}]*flex-wrap:\s*wrap/)
    expect(timelineModeHeaderSource).toMatch(
      /\.tl-host__meta\s*\{[^}]*justify-content:\s*flex-start/
    )
    expect(timelineModeHeaderSource).not.toMatch(
      /\.tl-host__meta\s*\{[^}]*justify-content:\s*flex-end/
    )
    expect(timelineModeHeaderSource).not.toMatch(/\.tl-host__meta\s*\{[^}]*overflow-x:\s*auto/)
    for (const segSrc of [
      animEfficiencyBarSource,
      modelSpacePopoverSource,
      combatExportDialogSource
    ]) {
      expect(segSrc).toContain('--nw-segment-inset')
    }
    expect(controllerGraphCanvasSource).toContain('@pointercancel=')
    expect(combatFrameTrackSource).toContain('@pointercancel=')
    expect(timelineKeyframeEditorSource).toContain('@pointercancel=')
    expect(controllerNodeInspectorSource).toContain(':aria-label=')
    expect(combatExportDialogSource).toContain('combatIssue')
    expect(combatFrameTrackSource).toContain('combatIssue')
    expect(animEfficiencyBarSource).toContain("emit('previewTween', 0)")
    expect(animEfficiencyBarSource).not.toContain('readonly currentTime')
    expect(jsonUiEditorViewSource).toContain('var(--nw-h-sm)')
    expect(modelTextureUvPanelSource).toContain('item.tex.id')
    expect(modelTextureListTabSource).toContain('item.textureRef')

    const studioVueModules = import.meta.glob('../../**/*.vue', {
      query: '?raw',
      import: 'default',
      eager: true
    }) as Record<string, string>
    expect(Object.keys(studioVueModules).length).toBeGreaterThan(0)
    for (const [file, content] of Object.entries(studioVueModules)) {
      expect(content, file).not.toMatch(/size=["']tiny["']|size:\s*["']tiny["']/)
    }
  })

  it('drives stepControllerRuntime + Hermite blend_transition + movingGround via autoMatchControllerShortNames and useControllerPreview', () => {
    const makeClip = (name: string, deg: number): AnimationClip => ({
      id: name,
      name,
      loop: 'loop',
      override: false,
      length: 1,
      snapping: 24,
      tracks: [
        {
          boneName: 'rightLeg',
          channel: 'rotation',
          keyframes: [
            {
              id: `kf_${name}`,
              time: 0,
              interpolation: 'linear',
              uniform: true,
              dataPoints: [{ pre: [deg, 0, 0] }]
            }
          ]
        }
      ],
      effects: []
    })
    const idleClip = makeClip('animation.hero.idle', 0)
    const walkClip = makeClip('animation.hero.walk', 35)
    const ctrl: AnimationController = {
      id: 'ctrl_hero',
      name: 'controller.animation.hero',
      initialState: 'idle',
      states: {
        idle: {
          animations: ['idle'],
          transitions: [{ targetState: 'walk', condition: 'q.ground_speed > 2' }],
          blendTransition: 0.4,
          blendViaShortestPath: true
        },
        walk: {
          animations: ['walk'],
          transitions: [{ targetState: 'idle', condition: 'q.ground_speed <= 0.1' }],
          blendTransition: 0.4,
          blendViaShortestPath: true
        }
      }
    }
    const shortNameBindings = ref(
      autoMatchControllerShortNames({
        shortNames: ['idle', 'walk'],
        clips: [idleClip, walkClip]
      })
    )
    expect(shortNameBindings.value).toEqual({
      idle: 'animation.hero.idle',
      walk: 'animation.hero.walk'
    })

    const scope = effectScope()
    let preview!: ReturnType<typeof useControllerPreview>
    scope.run(() => {
      preview = useControllerPreview({
        controllers: ref([ctrl]),
        clips: ref([idleClip, walkClip]),
        shortNameBindings
      })
    })
    preview.setMovingGround({ enabled: true, speed: 6, angleDeg: 0 })
    preview.stepTick(0.1, true)
    expect(preview.runtime.value?.currentState).toBe('walk')
    expect(preview.distanceMoved.value).toBeCloseTo(0.6, 5)
    expect(preview.sandboxVars.value['q.ground_speed']).toBe(6)
    expect(preview.sandboxVars.value['q.modified_distance_moved']).toBeCloseTo(0.6, 5)
    // 下一帧推进至 Hermite blend_transition (0.4s) 中期 (u=0.25)：应同时存在旧态(idle)与新态(walk)两个混合层
    preview.stepTick(0.1, true)
    expect(preview.activeLayers.value.length).toBe(2)
    expect(preview.transitionLog.value).toHaveLength(1)
    expect(preview.transitionLog.value[0]).toMatchObject({ fromState: 'idle', toState: 'walk' })

    // 推进至混合结束，随后暂停（playing=false）使 ground_speed 归零并回到 idle
    preview.stepTick(0.5, true)
    expect(preview.activeLayers.value.length).toBe(1)
    expect(preview.activeLayers.value[0]?.clip).toMatchObject({ name: 'animation.hero.walk' })

    preview.stepTick(0.1, false)
    expect(preview.sandboxVars.value['q.ground_speed']).toBe(0)
    expect(preview.runtime.value?.currentState).toBe('idle')
    scope.stop()
  })

  it('guards readonly preview rig mutations so commitScene and bindProjectTexture never overwrite .animation.json clips', async () => {
    const animRaw = JSON.stringify(
      {
        format_version: '1.8.0',
        animations: {
          'animation.hero.slash': {
            animation_length: 1.0,
            bones: { rightArm: { rotation: [0, 45, 0] } }
          }
        }
      },
      null,
      2
    )
    blockbenchMocks.modelLoad.mockReset()
    blockbenchMocks.modelCommit.mockReset()
    blockbenchMocks.projectTextures.mockReset()
    blockbenchMocks.modelLoad.mockResolvedValue({
      tabId: 'tab_anim_ro',
      text: animRaw,
      selectedPath: null,
      dirty: false,
      externalChanged: false,
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      filePath: '/proj/rp/animations/hero.animation.json',
      relativePath: 'rp/animations/hero.animation.json',
      assetKind: 'animation',
      submode: 'animation',
      context: {
        formatFlavor: 'bedrock',
        resolvedModelPath: null,
        resolvedModelText: null,
        textures: [],
        animations: [],
        controllers: [],
        entities: []
      }
    })

    const cache = new GpuTextureCache()
    const scope = effectScope()
    let session!: ReturnType<typeof useModelAnimSession>
    scope.run(() => {
      session = useModelAnimSession({
        tabId: ref('tab_anim_ro'),
        projectId: ref('proj_1'),
        initialSubmode: ref('animation'),
        textureCache: cache
      })
    })
    await vi.waitFor(() => expect(session.loadResult.value).not.toBeNull())
    expect(session.canEditModel.value).toBe(false)
    const initialClips = session.clips.value
    expect(initialClips).toHaveLength(1)

    const rigDoc = buildProceduralPlayerRigDocument('steve')
    await session.commitScene(rigDoc, 'bone:head')
    await session.bindProjectTexture({
      textureRef: 'textures/entity/steve',
      packName: 'rp',
      packKind: 'resource',
      packRoot: '/proj/rp',
      relativePath: 'rp/textures/entity/steve.png',
      filePath: '/proj/rp/textures/entity/steve.png',
      ext: '.png',
      byteLength: 16,
      hasSidecar: false
    })

    expect(blockbenchMocks.modelCommit).not.toHaveBeenCalled()
    expect(blockbenchMocks.projectTextures).not.toHaveBeenCalled()
    expect(session.clips.value).toEqual(initialClips)
    expect(session.dirty.value).toBe(false)
    scope.stop()
    cache.dispose()
  })
})

async function compileRigSfc(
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
  const passThroughStub = (tag: string, name: string): Component => ({
    name,
    inheritAttrs: false,
    setup(_props: Record<string, unknown>, { attrs, slots }) {
      return () => h(tag, attrs, slots.default?.())
    }
  })
  const modules: Record<string, unknown> = {
    vue: vueRuntime,
    'vue-i18n': { useI18n: () => ({ t: (k: string) => k, te: () => true }) },
    'naive-ui': naiveUiRuntime,
    'lucide-vue-next': lucideRuntime,
    '@workbench/mc-model-anim-engine': engineRuntime,
    '../../../../../components/base/HelpTip.vue': passThroughStub('span', 'HelpTipStub'),
    '../../../../../components/base/MarqueeText.vue': {
      name: 'MarqueeText',
      props: { text: { type: String, default: '' } },
      setup(
        p: { readonly text?: string },
        { slots }: { readonly slots: { readonly default?: () => VNodeChild } }
      ) {
        return () => h('span', { class: 'marquee', title: p.text }, slots.default?.() ?? p.text)
      }
    },
    './rig-drawer-constants': rigDrawerConstants,
    './rig-types': {},
    '../../../../../lib/collapse-transition': { collapseTransition },
    '../composables': rigPhysicsHelpers,
    '../composables/ik/ik-pose-reset': {},
    '../composables/rig/rig-sidecar-codec': rigPhysicsHelpers,
    ...extraModules
  }
  const factory = new Function('__req', transformed) as (req: (id: string) => unknown) => Component
  return factory((id) => {
    if (!(id in modules)) throw new Error(`Missing test SFC module: ${id}`)
    return modules[id]
  })
}

interface CapturedControl {
  readonly kind: string
  readonly props: Record<string, unknown>
  readonly text: string
}

function extractVNodeText(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractVNodeText).join(' ')
  if (node && typeof node === 'object' && 'children' in node) {
    return extractVNodeText((node as { readonly children: unknown }).children)
  }
  return ''
}

function createInteractiveNaiveStubs() {
  const captured: CapturedControl[] = []
  const makeStub = (kind: string, tag: string): Component => ({
    name: kind,
    inheritAttrs: false,
    setup(_props: Record<string, unknown>, { attrs, slots }) {
      return () => {
        const children = slots.default?.() ?? []
        const text = extractVNodeText(children)
        captured.push({ kind, props: { ...attrs }, text })
        return h(tag, { 'data-stub': kind }, [
          slots.icon?.(),
          ...(Array.isArray(children) ? children : [children])
        ])
      }
    }
  })
  return {
    captured,
    stubs: {
      NButton: makeStub('NButton', 'button'),
      NSwitch: makeStub('NSwitch', 'input'),
      NSlider: makeStub('NSlider', 'input'),
      NSelect: makeStub('NSelect', 'select'),
      NInputNumber: makeStub('NInputNumber', 'input'),
      NTag: makeStub('NTag', 'span'),
      NTabs: makeStub('NTabs', 'div'),
      NTab: makeStub('NTab', 'button'),
      NAlert: makeStub('NAlert', 'div')
    }
  }
}

const ssrSafeNaive = {
  ...naiveUiRuntime,
  NSlider: {
    name: 'NSlider',
    props: { value: { type: Number, default: 0 } },
    setup(p: { readonly value?: number }) {
      return () => h('input', { type: 'range', value: String(p.value) })
    }
  } satisfies Component,
  NSelect: {
    name: 'NSelect',
    props: {
      value: { type: [String, Number, null], default: null },
      options: { type: Array, default: () => [] }
    },
    setup(p: { readonly value?: string | number | null; readonly options?: readonly unknown[] }) {
      return () =>
        h(
          'select',
          { 'data-value': String(p.value ?? '') },
          ((p.options ?? []) as readonly { label?: string; value?: string }[]).map((o) =>
            h('option', { value: o.value }, o.label)
          )
        )
    }
  } satisfies Component
}

describe('rig UI components, design-system guard & extreme bone names', () => {
  const LONG_BONE_NAME = 'bone_extremely_long_identifier_without_spaces_left_forearm_armor_plate_01'

  it('enforces design-system rules and symmetrical i18n keys across all rig Vue components', () => {
    const rigSources = [
      rigSetupDrawerSource,
      rigBendSectionSource,
      rigStanceSectionSource,
      jointLimitEditorSource,
      rigIkOverlaySectionSource,
      inspectorRigSummarySource
    ]
    for (const src of rigSources) {
      expect(src).not.toContain('NCollapse')
      expect(src).not.toContain('--nw-danger')
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}/)
      expect(src).not.toMatch(/\brgba?\s*\(/)
      expect(src).toContain('useI18n')
    }
    expect(modelAnimOverlayPopoverSource).toContain('RigIkOverlaySection')
    expect(modelAnimOverlayPopoverSource).toContain('torsoFollow: false')
    expect(modelAnimOverlayPopoverSource).toContain('torsoFollowStiffness: 0.5')
    expect(modelAnimOverlayPopoverSource).toContain('headLookAt: false')
    expect(modelInspectorPanelSource).toContain('InspectorRigSummary')
    expect(modelAnimEditorViewSource).toContain('ModelAnimEditorOverlays')
    expect(modelAnimEditorOverlaysSource).toContain('RigSetupDrawer')

    expect(Object.keys(modelAnimToolsZhCN.tools).sort()).toEqual(
      Object.keys(modelAnimToolsEnUS.tools).sort()
    )
    expect(Object.keys(modelAnimToolsZhCN.tools.rigKinds).sort()).toEqual(
      Object.keys(modelAnimToolsEnUS.tools.rigKinds).sort()
    )
    expect(Object.keys(modelAnimToolsZhCN.tools.rigRoles).sort()).toEqual(
      Object.keys(modelAnimToolsEnUS.tools.rigRoles).sort()
    )
    expect(Object.keys(modelAnimZhCN.outliner).sort()).toEqual(
      Object.keys(modelAnimEnUS.outliner).sort()
    )
    expect(modelAnimZhCN.outliner.virtualBoneBadge).toBeTruthy()
    expect(modelAnimEnUS.outliner.virtualBoneBadge).toBeTruthy()
  })

  it('renders and emits controls for InspectorRigSummary.vue and RigIkOverlaySection.vue', async () => {
    const summaryComp = await compileRigSfc(inspectorRigSummarySource, 'InspectorRigSummary.vue')
    const summaryHtml = await renderToString(
      createSSRApp(summaryComp, {
        summary: {
          skeletonKind: 'humanoid_14',
          boneCount: 14,
          ikChainCount: 4,
          jointLimitCount: 12,
          bendEnabled: true,
          bendApplied: true,
          canBend: true
        }
      })
    )
    expect(summaryHtml).toContain('studioEditor.modelAnim.tools.rigKinds.humanoid_14')
    expect(summaryHtml).toContain('studioEditor.modelAnim.tools.rigBendActive')
    expect(summaryHtml).toContain('studioEditor.modelAnim.tools.rigSetupOpen')

    const { captured: sumControls, stubs: sumStubs } = createInteractiveNaiveStubs()
    const summaryInteractive = await compileRigSfc(
      inspectorRigSummarySource,
      'InspectorRigSummary.vue',
      { 'naive-ui': sumStubs }
    )
    const onOpenSetup = vi.fn()
    await renderToString(
      createSSRApp(summaryInteractive, {
        summary: {
          skeletonKind: 'humanoid_6',
          boneCount: 6,
          ikChainCount: 4,
          jointLimitCount: 6,
          bendEnabled: false,
          bendApplied: false,
          canBend: true
        },
        onOpenRigSetup: onOpenSetup
      })
    )
    const sumBtn = sumControls.find((c) => c.kind === 'NButton')
    ;(sumBtn?.props.onClick as (() => void) | undefined)?.()
    expect(onOpenSetup).toHaveBeenCalledTimes(1)

    const overlayComp = await compileRigSfc(rigIkOverlaySectionSource, 'RigIkOverlaySection.vue', {
      'naive-ui': ssrSafeNaive
    })
    const overlayHtml = await renderToString(
      createSSRApp(overlayComp, {
        rigOverlay: {
          ikEnabled: true,
          showPoleVectors: true,
          showJointLimits: false,
          bendEnabled: false,
          torsoFollow: false,
          torsoFollowStiffness: 0.5,
          headLookAt: false
        },
        hasModel: true,
        canBend: true
      })
    )
    expect(overlayHtml).toContain('studioEditor.modelAnim.tools.rigIkHandles')
    expect(overlayHtml).toContain('studioEditor.modelAnim.tools.rigTorsoFollow')
    expect(overlayHtml).toContain('studioEditor.modelAnim.tools.rigTorsoStiffness')
    expect(overlayHtml).toContain('studioEditor.modelAnim.tools.rigHeadLookAt')
    expect(overlayHtml).toContain('studioEditor.modelAnim.tools.rigBendEnable')

    const { captured: ovControls, stubs: ovStubs } = createInteractiveNaiveStubs()
    const overlayInteractive = await compileRigSfc(
      rigIkOverlaySectionSource,
      'RigIkOverlaySection.vue',
      { 'naive-ui': ovStubs }
    )
    const onUpdateOverlay = vi.fn()
    const onOpenFromOv = vi.fn()
    await renderToString(
      createSSRApp(overlayInteractive, {
        rigOverlay: {
          ikEnabled: true,
          showPoleVectors: true,
          showJointLimits: true,
          bendEnabled: false,
          torsoFollow: false,
          torsoFollowStiffness: 0.5,
          headLookAt: false
        },
        hasModel: true,
        canBend: true,
        'onUpdate:rigOverlay': onUpdateOverlay,
        onOpenRigSetup: onOpenFromOv
      })
    )
    const ovBtn = ovControls.find((c) => c.kind === 'NButton')
    ;(ovBtn?.props.onClick as (() => void) | undefined)?.()
    expect(onOpenFromOv).toHaveBeenCalledTimes(1)

    const switches = ovControls.filter((c) => c.kind === 'NSwitch')
    const ovSliders = ovControls.filter((c) => c.kind === 'NSlider')
    expect(switches).toHaveLength(6)
    expect(ovSliders).toHaveLength(1)
    // torsoFollowStiffness 仅在 torsoFollow 开启时可用；headLookAt 与 torsoFollow 解耦独立可用
    expect(ovSliders[0]!.props.disabled).toBe(true)
    expect(switches[4]!.props.disabled).toBe(false)
    ;(switches[0]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    ;(switches[1]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    ;(switches[2]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    ;(switches[3]!.props['onUpdate:value'] as (v: boolean) => void)(true)
    ;(switches[4]!.props['onUpdate:value'] as (v: boolean) => void)(true)
    ;(switches[5]!.props['onUpdate:value'] as (v: boolean) => void)(true)
    ;(ovSliders[0]!.props['onUpdate:value'] as (v: number) => void)(0.75)
    expect(onUpdateOverlay.mock.calls).toEqual([
      [{ ikEnabled: false }],
      [{ showPoleVectors: false }],
      [{ showJointLimits: false }],
      [{ torsoFollow: true }],
      [{ headLookAt: true }],
      [{ bendEnabled: true }],
      [{ torsoFollowStiffness: 0.75 }]
    ])

    // 关闭 ikEnabled 时，torsoFollow、torsoFollowStiffness 与 headLookAt 均置灰禁用
    ovControls.length = 0
    await renderToString(
      createSSRApp(overlayInteractive, {
        rigOverlay: {
          ikEnabled: false,
          showPoleVectors: true,
          showJointLimits: true,
          bendEnabled: false,
          torsoFollow: true,
          torsoFollowStiffness: 0.6,
          headLookAt: true
        },
        hasModel: true,
        canBend: true
      })
    )
    const disabledOvSwitches = ovControls.filter((c) => c.kind === 'NSwitch')
    const disabledOvSliders = ovControls.filter((c) => c.kind === 'NSlider')
    expect(disabledOvSwitches[3]!.props.disabled).toBe(true)
    expect(disabledOvSwitches[4]!.props.disabled).toBe(true)
    expect(disabledOvSliders[0]!.props.disabled).toBe(true)
  })

  it('mounts JointLimitEditor.vue and RigSetupDrawer.vue with extreme long bone names and verifies all emits', async () => {
    const baseDoc = engineRuntime.buildProceduralPlayerRigDocument('steve')
    const longBoneId = 'bone:long_plate'
    const doc = {
      ...baseDoc,
      rootNodes: [...baseDoc.rootNodes, longBoneId],
      nodes: {
        ...baseDoc.nodes,
        [longBoneId]: {
          kind: 'group' as const,
          id: longBoneId,
          name: LONG_BONE_NAME,
          parentId: null,
          origin: [0, 18, 0] as const,
          rotation: [0, 0, 0] as const,
          mirrorUv: false,
          reset: false,
          colorIndex: 0,
          visible: true,
          locked: false,
          export: true,
          children: []
        }
      }
    }
    const rigMeta = {
      ...engineRuntime.inferRigPhysicsMeta(doc, getFormatProfile('bedrock_entity')),
      boneRoles: {
        ...engineRuntime.inferRigPhysicsMeta(doc, getFormatProfile('bedrock_entity')).boneRoles,
        [LONG_BONE_NAME]: 'forearm_l' as const
      },
      jointLimits: {
        [LONG_BONE_NAME]: {
          min: [-10, -20, -30] as const,
          max: [120, 20, 30] as const,
          stiffness: 0.75
        }
      }
    }

    // Real Naive UI SSR render of JointLimitEditor + RigSetupDrawer with extreme long bone name
    const jointLimitComp = await compileRigSfc(jointLimitEditorSource, 'JointLimitEditor.vue', {
      'naive-ui': ssrSafeNaive
    })
    const rigBendComp = await compileRigSfc(rigBendSectionSource, 'RigBendSection.vue', {
      'naive-ui': ssrSafeNaive
    })
    const rigStanceComp = await compileRigSfc(rigStanceSectionSource, 'RigStanceSection.vue', {
      'naive-ui': ssrSafeNaive
    })
    const rigIkComp = await compileRigSfc(rigIkSectionSource, 'RigIkSection.vue', {
      'naive-ui': ssrSafeNaive
    })
    const drawerComp = await compileRigSfc(rigSetupDrawerSource, 'RigSetupDrawer.vue', {
      'naive-ui': ssrSafeNaive,
      './JointLimitEditor.vue': jointLimitComp,
      './RigBendSection.vue': rigBendComp,
      './RigStanceSection.vue': rigStanceComp,
      './RigIkSection.vue': rigIkComp,
      './use-rig-drawer-drag': useRigDrawerDragMod
    })
    const drawerHtml = await renderToString(
      createSSRApp(drawerComp, {
        projectId: 'proj_1',
        doc,
        rigMeta,
        bendConfig: { enabled: false, splitRatio: 0.5, seamOverlap: 0.25 },
        canBend: true,
        bendApplied: false,
        selectedNodeIds: [longBoneId],
        fbikMode: false,
        pinnedChainIds: new Set<string>(),
        storageMode: 'project_sidecar',
        exportingBendGeo: false
      })
    )
    expect(drawerHtml).toContain('is-docked')
    const floatingHtml = await renderToString(
      createSSRApp(drawerComp, {
        projectId: 'proj_1',
        doc,
        rigMeta,
        floating: true,
        bendConfig: { enabled: false, splitRatio: 0.5, seamOverlap: 0.25 },
        canBend: true,
        bendApplied: false,
        selectedNodeIds: [longBoneId],
        fbikMode: false,
        pinnedChainIds: new Set<string>(),
        storageMode: 'project_sidecar',
        exportingBendGeo: false
      })
    )
    expect(floatingHtml).toContain('is-floating')
    expect(drawerHtml).toContain('studioEditor.modelAnim.tools.rigKinds.humanoid_14')
    expect(drawerHtml).toContain('studioEditor.modelAnim.tools.rigStorageSidecar')
    expect(drawerHtml).toContain(LONG_BONE_NAME)
    expect(drawerHtml).toContain('studioEditor.modelAnim.tools.rigLimitTitle')
    expect(drawerHtml).toContain('studioEditor.modelAnim.tools.rigBendTorsoSplit')
    expect(drawerHtml).toContain('studioEditor.modelAnim.tools.rigStanceSection')
    expect(drawerHtml).toContain('studioEditor.modelAnim.tools.rigTorsoFollow')
    expect(drawerHtml).toContain('studioEditor.modelAnim.tools.rigTorsoStiffness')
    expect(drawerHtml).toContain('studioEditor.modelAnim.tools.rigHeadLookAt')

    // Interactive stub pass verifying emits for JointLimitEditor and RigSetupDrawer
    const { captured: jlControls, stubs: jlStubs } = createInteractiveNaiveStubs()
    const jlInteractive = await compileRigSfc(jointLimitEditorSource, 'JointLimitEditor.vue', {
      'naive-ui': jlStubs
    })
    const onUpdateLimit = vi.fn()
    const onResetLimit = vi.fn()
    await renderToString(
      createSSRApp(jlInteractive, {
        boneName: LONG_BONE_NAME,
        limit: { min: [-10, -20, -30], max: [90, 20, 30], stiffness: 0.5 },
        'onUpdate:limit': onUpdateLimit,
        onResetLimit
      })
    )
    const jlResetBtn = jlControls.find((c) => c.kind === 'NButton')
    ;(jlResetBtn?.props.onClick as (() => void) | undefined)?.()
    expect(onResetLimit).toHaveBeenCalledTimes(1)
    const jlInputs = jlControls.filter((c) => c.kind === 'NInputNumber')
    expect(jlInputs).toHaveLength(6)
    // Setting X min > X max automatically clamps max up to maintain min <= max
    ;(jlInputs[0]!.props['onUpdate:value'] as (v: number | null) => void)(110)
    expect(onUpdateLimit).toHaveBeenCalledWith({
      min: [110, -20, -30],
      max: [110, 20, 30],
      stiffness: 0.5
    })
    const jlSlider = jlControls.find((c) => c.kind === 'NSlider')
    ;(jlSlider?.props['onUpdate:value'] as (v: number) => void)(0.85)
    expect(onUpdateLimit).toHaveBeenLastCalledWith({
      min: [-10, -20, -30],
      max: [90, 20, 30],
      stiffness: 0.85
    })

    const { captured: drControls, stubs: drStubs } = createInteractiveNaiveStubs()
    const rigBendInteractive = await compileRigSfc(rigBendSectionSource, 'RigBendSection.vue', {
      'naive-ui': drStubs
    })
    const rigStanceInteractive = await compileRigSfc(
      rigStanceSectionSource,
      'RigStanceSection.vue',
      {
        'naive-ui': drStubs
      }
    )
    const rigIkInteractive = await compileRigSfc(rigIkSectionSource, 'RigIkSection.vue', {
      'naive-ui': drStubs
    })
    const drInteractive = await compileRigSfc(rigSetupDrawerSource, 'RigSetupDrawer.vue', {
      'naive-ui': drStubs,
      './JointLimitEditor.vue': jlInteractive,
      './RigBendSection.vue': rigBendInteractive,
      './RigStanceSection.vue': rigStanceInteractive,
      './RigIkSection.vue': rigIkInteractive,
      './use-rig-drawer-drag': useRigDrawerDragMod
    })
    const onClose = vi.fn()
    const onToggleFloat = vi.fn()
    const onAutoDetect = vi.fn()
    const onReset = vi.fn()
    const onUpdateBendConfig = vi.fn()
    const onExportBendGeo = vi.fn()
    const onUpdateStanceBasePose = vi.fn()
    const onCaptureStancePose = vi.fn()
    const onClearStancePose = vi.fn()
    const onBakeStanceToClip = vi.fn()
    const onUpdateBoneRole = vi.fn()
    const onUpdateJointLimit = vi.fn()
    const onResetJointLimit = vi.fn()
    const onUpdateFbikMode = vi.fn()
    const onUpdateTorsoFollow = vi.fn()
    const onUpdateTorsoFollowStiffness = vi.fn()
    const onUpdateHeadLookAt = vi.fn()
    const onToggleChainPin = vi.fn()

    await renderToString(
      createSSRApp(drInteractive, {
        projectId: 'proj_1',
        doc,
        rigMeta,
        bendConfig: {
          enabled: true,
          splitRatio: 0.5,
          seamOverlap: 0.25,
          splitTorso: true,
          torsoSplitRatio: 0.5
        },
        canBend: true,
        bendApplied: true,
        canSplitTorso: true,
        stanceBasePose: { enabled: true, squatDepth: 0.4, armBend: 0.2, boneOffsets: {} },
        hasActiveClip: true,
        selectedNodeIds: [longBoneId],
        fbikMode: false,
        torsoFollow: true,
        torsoFollowStiffness: 0.65,
        headLookAt: true,
        pinnedChainIds: new Set<string>(),
        storageMode: 'project_sidecar',
        exportingBendGeo: false,
        onClose,
        onToggleFloat,
        onAutoDetect,
        onReset,
        'onUpdate:bendConfig': onUpdateBendConfig,
        onExportBendGeo,
        'onUpdate:stanceBasePose': onUpdateStanceBasePose,
        onCaptureStancePose,
        onClearStancePose,
        onBakeStanceToClip,
        'onUpdate:boneRole': onUpdateBoneRole,
        'onUpdate:jointLimit': onUpdateJointLimit,
        onResetJointLimit,
        'onUpdate:fbikMode': onUpdateFbikMode,
        'onUpdate:torsoFollow': onUpdateTorsoFollow,
        'onUpdate:torsoFollowStiffness': onUpdateTorsoFollowStiffness,
        'onUpdate:headLookAt': onUpdateHeadLookAt,
        onToggleChainPin
      })
    )

    const drButtons = drControls.filter((c) => c.kind === 'NButton')
    const byText = (key: string) => drButtons.find((b) => b.text.includes(key))
    ;(byText('rigAutoDetect')?.props.onClick as (() => void) | undefined)?.()
    ;(byText('rigReset')?.props.onClick as (() => void) | undefined)?.()
    ;(
      drButtons.find((b) => String(b.props['aria-label'] ?? '').includes('rigClose'))?.props
        .onClick as (() => void) | undefined
    )?.()
    ;(
      drButtons.find((b) => String(b.props['aria-label'] ?? '').includes('rigUndockFloat'))?.props
        .onClick as (() => void) | undefined
    )?.()
    ;(byText('rigBendExportBtn')?.props.onClick as (() => void) | undefined)?.()
    ;(byText('rigStanceCapture')?.props.onClick as (() => void) | undefined)?.()
    ;(byText('rigStanceClear')?.props.onClick as (() => void) | undefined)?.()
    ;(byText('rigStanceBake')?.props.onClick as (() => void) | undefined)?.()
    ;(byText('rigPinChain')?.props.onClick as (() => void) | undefined)?.()
    expect(onAutoDetect).toHaveBeenCalledTimes(1)
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onToggleFloat).toHaveBeenCalledTimes(1)
    expect(onExportBendGeo).toHaveBeenCalledTimes(1)
    expect(onCaptureStancePose).toHaveBeenCalledTimes(1)
    expect(onClearStancePose).toHaveBeenCalledTimes(1)
    expect(onBakeStanceToClip).toHaveBeenCalledTimes(1)
    expect(onToggleChainPin).toHaveBeenCalledTimes(1)

    const drSwitches = drControls.filter((c) => c.kind === 'NSwitch')
    ;(drSwitches[0]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    ;(drSwitches[1]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    ;(drSwitches[2]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    ;(drSwitches[3]!.props['onUpdate:value'] as (v: boolean) => void)(true)
    ;(drSwitches[4]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    ;(drSwitches[5]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    expect(onUpdateBendConfig).toHaveBeenCalledWith({ enabled: false })
    expect(onUpdateBendConfig).toHaveBeenCalledWith({ splitTorso: false })
    expect(onUpdateStanceBasePose).toHaveBeenCalledWith({
      enabled: false,
      squatDepth: 0.4,
      armBend: 0.2,
      boneOffsets: {}
    })
    expect(onUpdateFbikMode).toHaveBeenCalledWith(true)
    expect(onUpdateTorsoFollow).toHaveBeenCalledWith(false)
    expect(onUpdateHeadLookAt).toHaveBeenCalledWith(false)

    const drTabs = drControls.filter((c) => c.kind === 'NTabs')
    expect(drTabs).toHaveLength(2)
    ;(drTabs[0]!.props['onUpdate:value'] as (v: string) => void)('rigid_approx')
    ;(drTabs[1]!.props['onUpdate:value'] as (v: string) => void)('two_seg_legacy')
    expect(onUpdateBendConfig).toHaveBeenCalledWith({ deformationMode: 'rigid_approx' })
    expect(onUpdateBendConfig).toHaveBeenCalledWith({ torsoSplitMode: 'two_seg_legacy' })

    const drSliders = drControls.filter((c) => c.kind === 'NSlider')
    ;(drSliders[0]!.props['onUpdate:value'] as (v: number) => void)(0.75)
    ;(drSliders[1]!.props['onUpdate:value'] as (v: number) => void)(0.55)
    ;(drSliders[2]!.props['onUpdate:value'] as (v: number) => void)(0.88)
    expect(onUpdateStanceBasePose).toHaveBeenCalledWith({
      enabled: true,
      squatDepth: 0.75,
      armBend: 0.2,
      boneOffsets: {}
    })
    expect(onUpdateStanceBasePose).toHaveBeenCalledWith({
      enabled: true,
      squatDepth: 0.4,
      armBend: 0.55,
      boneOffsets: {}
    })
    expect(onUpdateTorsoFollowStiffness).toHaveBeenCalledWith(0.88)

    const drSelects = drControls.filter((c) => c.kind === 'NSelect')
    expect(drSelects[0]!.props.value).toBe(LONG_BONE_NAME)
    ;(drSelects[1]!.props['onUpdate:value'] as (v: string) => void)('weapon')
    expect(onUpdateBoneRole).toHaveBeenCalledWith(LONG_BONE_NAME, 'weapon')

    // Disabled state & backward-compatible default props check
    drControls.length = 0
    await renderToString(
      createSSRApp(drInteractive, {
        projectId: 'proj_1',
        doc,
        rigMeta,
        bendConfig: { enabled: true, splitTorso: false },
        canBend: true,
        bendApplied: false,
        canSplitTorso: false,
        selectedNodeIds: [longBoneId],
        fbikMode: false,
        pinnedChainIds: new Set<string>(),
        storageMode: 'project_sidecar',
        exportingBendGeo: false
      })
    )
    const fallbackSwitches = drControls.filter((c) => c.kind === 'NSwitch')
    expect(fallbackSwitches[1]!.props.disabled).toBe(true)
    expect(fallbackSwitches[4]!.props.disabled).toBe(false)
    expect(fallbackSwitches[5]!.props.disabled).toBe(false)
    const fallbackSliders = drControls.filter((c) => c.kind === 'NSlider')
    expect(fallbackSliders[2]!.props.disabled).toBe(true)
    const fallbackButtons = drControls.filter((c) => c.kind === 'NButton')
    const byFallbackText = (key: string) => fallbackButtons.find((b) => b.text.includes(key))
    expect(byFallbackText('rigStanceCapture')?.props.disabled).toBe(false)
    expect(byFallbackText('rigStanceClear')?.props.disabled).toBe(true)
    expect(byFallbackText('rigStanceBake')?.props.disabled).toBe(true)

    // 拖动下蹲深度滑块 > 0 时自动激活战斗站姿开关（无需用户二次打开开关）
    const onAutoEnableStance = vi.fn()
    drControls.length = 0
    await renderToString(
      createSSRApp(rigStanceInteractive, {
        stanceBasePose: { enabled: false, squatDepth: 0, armBend: 0, boneOffsets: {} },
        hasActiveClip: true,
        'onUpdate:stanceBasePose': onAutoEnableStance
      })
    )
    const stanceSliders = drControls.filter((c) => c.kind === 'NSlider')
    ;(stanceSliders[0]!.props['onUpdate:value'] as (v: number) => void)(0.45)
    expect(onAutoEnableStance).toHaveBeenCalledWith({
      enabled: true,
      squatDepth: 0.45,
      armBend: 0,
      boneOffsets: {}
    })
  })

  it('enforces RigBendSection/RigIkOverlaySection UI freeze rules, advanced collapse toggle, submode switch & DQS segment controls', async () => {
    expect(rigSetupDrawerSource.split(/\r?\n/).length).toBeLessThan(400)
    expect(rigBendSectionSource).toContain('type="segment"')
    expect(rigBendSectionSource).toContain('--nw-segment-inset')
    expect(rigBendSectionSource).toContain('collapseTransition')
    expect(rigBendSectionSource).toContain('color: var(--nw-text)')
    expect(rigBendSectionSource).not.toContain('overflow-y: auto')
    expect(rigBendSectionSource).not.toMatch(/transition[^;]*\bmax-height\b/i)
    expect(rigIkOverlaySectionSource).toContain('type="segment"')
    expect(rigIkOverlaySectionSource).toContain('--nw-segment-inset')
    expect(rigIkOverlaySectionSource).toContain('rigIkPelvisDragHint')

    const seamSlider = rigDrawerConstants.RIG_BEND_SLIDERS.find((s) => s.key === 'seamOverlap')
    expect(seamSlider?.max).toBe(3.0)

    const { captured: bendCtrls, stubs: bendStubs } = createInteractiveNaiveStubs()
    const bendComp = await compileRigSfc(rigBendSectionSource, 'RigBendSection.vue', {
      'naive-ui': bendStubs
    })

    // 1. model 子模式下禁用弯折并提供一键切换动作模式按钮，且高级参数默认折叠
    const onSwitchToAnim = vi.fn()
    await renderToString(
      createSSRApp(bendComp, {
        projectId: 'proj_1',
        bendConfig: { enabled: true, deformationMode: 'flexible_dqs', splitTorso: true },
        canBend: false,
        canSplitTorso: true,
        canSwitchToAnimMode: true,
        bendAvailableReason: 'studioEditor.modelAnim.tools.rigBendAnimModeOnly',
        exportingBendGeo: false,
        onSwitchToAnimMode: onSwitchToAnim
      })
    )
    expect(bendCtrls.filter((c) => c.kind === 'NSlider')).toHaveLength(0)
    const animSwitchBtn = bendCtrls.find(
      (c) => c.kind === 'NButton' && c.text.includes('studioEditor.modelAnim.submodes.animation')
    )
    expect(animSwitchBtn).toBeDefined()
    ;(animSwitchBtn?.props.onClick as (() => void) | undefined)?.()
    expect(onSwitchToAnim).toHaveBeenCalledTimes(1)

    // 2. 展开高级形变参数区后验证 6/7/8 环、adaptiveSeamOverlap、3.0px seamOverlap、inflateDelta 与 includeJointHelpers
    bendCtrls.length = 0
    const onBendPatch = vi.fn()
    await renderToString(
      createSSRApp(bendComp, {
        projectId: 'proj_1',
        bendConfig: {
          enabled: true,
          deformationMode: 'flexible_dqs',
          splitTorso: true,
          torsoSplitMode: 'three_seg',
          dqsRingCount: 7,
          adaptiveSeamOverlap: true,
          splitRatio: 0.5,
          seamOverlap: 0.25,
          coreInflateDelta: -0.012,
          outerInflateDelta: -0.015,
          torsoSplitRatio: 0.5,
          includeJointHelpers: false
        },
        canBend: true,
        canSplitTorso: true,
        canSwitchToAnimMode: false,
        bendAvailableReason: '',
        exportingBendGeo: false,
        defaultAdvancedOpen: true,
        'onUpdate:bendConfig': onBendPatch
      })
    )

    const advTabs = bendCtrls.filter((c) => c.kind === 'NTabs')
    expect(advTabs).toHaveLength(3)
    ;(advTabs[2]!.props['onUpdate:value'] as (v: string) => void)('8')
    expect(onBendPatch).toHaveBeenCalledWith({ dqsRingCount: 8 })

    const advSwitches = bendCtrls.filter((c) => c.kind === 'NSwitch')
    expect(advSwitches).toHaveLength(4)
    ;(advSwitches[2]!.props['onUpdate:value'] as (v: boolean) => void)(false)
    ;(advSwitches[3]!.props['onUpdate:value'] as (v: boolean) => void)(true)
    expect(onBendPatch).toHaveBeenCalledWith({ adaptiveSeamOverlap: false })
    expect(onBendPatch).toHaveBeenCalledWith({ includeJointHelpers: true })

    const advSliders = bendCtrls.filter((c) => c.kind === 'NSlider')
    expect(advSliders).toHaveLength(5)
    expect(advSliders[1]!.props.max).toBe(3.0)
    ;(advSliders[0]!.props['onUpdate:value'] as (v: number) => void)(0.42)
    ;(advSliders[1]!.props['onUpdate:value'] as (v: number) => void)(2.6)
    ;(advSliders[2]!.props['onUpdate:value'] as (v: number) => void)(-0.02)
    ;(advSliders[3]!.props['onUpdate:value'] as (v: number) => void)(-0.025)
    ;(advSliders[4]!.props['onUpdate:value'] as (v: number) => void)(0.62)
    expect(onBendPatch).toHaveBeenCalledWith({ splitRatio: 0.42 })
    expect(onBendPatch).toHaveBeenCalledWith({ seamOverlap: 2.6 })
    expect(onBendPatch).toHaveBeenCalledWith({ coreInflateDelta: -0.02 })
    expect(onBendPatch).toHaveBeenCalledWith({ outerInflateDelta: -0.025 })
    expect(onBendPatch).toHaveBeenCalledWith({ torsoSplitRatio: 0.62 })

    // 3. RigIkOverlaySection 中的 deformationMode NTabs 与骨盆提示验证
    const { captured: ovModeCtrls, stubs: ovModeStubs } = createInteractiveNaiveStubs()
    const ovModeComp = await compileRigSfc(rigIkOverlaySectionSource, 'RigIkOverlaySection.vue', {
      'naive-ui': ovModeStubs
    })
    const onOverlayModeUpdate = vi.fn()
    const ovHtml = await renderToString(
      createSSRApp(ovModeComp, {
        rigOverlay: {
          ikEnabled: true,
          showPoleVectors: true,
          showJointLimits: true,
          bendEnabled: true,
          deformationMode: 'flexible_dqs'
        },
        hasModel: true,
        canBend: true,
        'onUpdate:rigOverlay': onOverlayModeUpdate
      })
    )
    expect(ovHtml).toContain('studioEditor.modelAnim.tools.rigIkPelvisDragHint')
    const ovTabs = ovModeCtrls.filter((c) => c.kind === 'NTabs')
    expect(ovTabs).toHaveLength(1)
    ;(ovTabs[0]!.props['onUpdate:value'] as (v: string) => void)('rigid_approx')
    expect(onOverlayModeUpdate).toHaveBeenCalledWith({ deformationMode: 'rigid_approx' })
  })

  it('verifies quick-reset controls, disabled states, i18n keys, theme tokens, and long-label SSR in RigIkOverlaySection & RigIkSection', async () => {
    // 1. 设计系统与主题 token 守卫（覆盖 RigIkSection.vue 与 RigIkOverlaySection.vue）
    for (const src of [rigIkSectionSource, rigIkOverlaySectionSource]) {
      expect(src).not.toContain('NCollapse')
      expect(src).not.toContain('--nw-danger')
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}/)
      expect(src).not.toMatch(/\brgba?\s*\(/)
      expect(src).toContain('--nw-bg-panel')
      expect(src).toContain('--nw-border')
      expect(src).toContain('--nw-radius-sm')
      expect(src).toContain('text-overflow: ellipsis')
      expect(src).toContain('min-width: 0')
    }

    // 2. i18n 中英文键完整性、无非法语法字符及 Alt+R 提示检查
    const resetKeys = [
      'rigResetCentralPose',
      'rigResetCentralPoseHelp',
      'rigResetHead',
      'rigResetTorso',
      'rigResetPelvis'
    ] as const
    for (const k of resetKeys) {
      const zh = modelAnimToolsZhCN.tools[k]
      const en = modelAnimToolsEnUS.tools[k]
      expect(zh).toBeTruthy()
      expect(en).toBeTruthy()
      expect(zh).not.toMatch(/[@|]/)
      expect(en).not.toMatch(/[@|]/)
    }
    expect(modelAnimToolsZhCN.tools.rigIkPelvisDragHint).toContain('Alt+R')
    expect(modelAnimToolsEnUS.tools.rigIkPelvisDragHint).toContain('Alt+R')
    expect(modelAnimToolsZhCN.tools.rigIkPelvisDragHint).not.toMatch(/[@|]/)
    expect(modelAnimToolsEnUS.tools.rigIkPelvisDragHint).not.toMatch(/[@|]/)

    // 3. RigIkOverlaySection.vue：快捷回正按钮存在性、禁用态（!hasModel || !hasActiveClip）与四作用域事件
    const { captured: ovCtrls, stubs: ovStubs } = createInteractiveNaiveStubs()
    const ovComp = await compileRigSfc(rigIkOverlaySectionSource, 'RigIkOverlaySection.vue', {
      'naive-ui': ovStubs
    })
    const onResetOv = vi.fn()
    await renderToString(
      createSSRApp(ovComp, {
        rigOverlay: {
          ikEnabled: true,
          showPoleVectors: true,
          showJointLimits: true,
          bendEnabled: false
        },
        hasModel: true,
        hasActiveClip: false,
        canBend: true,
        onResetCentralPose: onResetOv
      })
    )
    const ovDisabledBtns = ovCtrls.filter((c) => c.kind === 'NButton')
    const findBtn = (btns: readonly CapturedControl[], key: string) =>
      btns.find((b) => b.text.includes(key))
    for (const key of ['rigResetCentralPose', 'rigResetHead', 'rigResetTorso', 'rigResetPelvis']) {
      const btn = findBtn(ovDisabledBtns, key)
      expect(btn, `overlay button ${key}`).toBeDefined()
      expect(btn?.props.disabled).toBe(true)
    }

    ovCtrls.length = 0
    await renderToString(
      createSSRApp(ovComp, {
        rigOverlay: {
          ikEnabled: true,
          showPoleVectors: true,
          showJointLimits: true,
          bendEnabled: false
        },
        hasModel: true,
        hasActiveClip: true,
        canBend: true,
        onResetCentralPose: onResetOv
      })
    )
    const ovEnabledBtns = ovCtrls.filter((c) => c.kind === 'NButton')
    for (const [key, expectedScope] of [
      ['rigResetCentralPose', 'all_central'],
      ['rigResetHead', 'head'],
      ['rigResetTorso', 'torso'],
      ['rigResetPelvis', 'pelvis']
    ] as const) {
      const btn = findBtn(ovEnabledBtns, key)
      expect(btn?.props.disabled).toBe(false)
      ;(btn?.props.onClick as (() => void) | undefined)?.()
      expect(onResetOv).toHaveBeenLastCalledWith(expectedScope)
    }

    // 4. RigIkSection.vue：禁用态（!doc || !hasActiveClip）与启用态回正事件 + 超长文案 SSR 健壮性
    const longI18n = {
      useI18n: () => ({
        t: (k: string) =>
          k.includes('rigReset')
            ? `${k}_ExtremelyLongLocalizedButtonCaptionWithoutSpacesForOverflowGuard_0123456789`
            : k,
        te: () => true
      })
    }
    const { captured: secCtrls, stubs: secStubs } = createInteractiveNaiveStubs()
    const secComp = await compileRigSfc(rigIkSectionSource, 'RigIkSection.vue', {
      'naive-ui': secStubs,
      'vue-i18n': longI18n
    })
    const doc = engineRuntime.buildProceduralPlayerRigDocument('steve')
    const rigMeta = engineRuntime.inferRigPhysicsMeta(doc, getFormatProfile('bedrock_entity'))

    await renderToString(
      createSSRApp(secComp, {
        doc: null,
        rigMeta,
        hasActiveClip: true,
        fbikMode: false,
        torsoFollow: false,
        torsoFollowStiffness: 0.5,
        headLookAt: false,
        pinnedChainIds: new Set<string>()
      })
    )
    const secNoDocBtns = secCtrls.filter((c) => c.kind === 'NButton')
    expect(findBtn(secNoDocBtns, 'rigResetCentralPose')?.props.disabled).toBe(true)

    secCtrls.length = 0
    const onResetSec = vi.fn()
    const secHtml = await renderToString(
      createSSRApp(secComp, {
        doc,
        rigMeta,
        hasActiveClip: true,
        fbikMode: true,
        torsoFollow: true,
        torsoFollowStiffness: 0.5,
        headLookAt: false,
        pinnedChainIds: new Set<string>(),
        onResetCentralPose: onResetSec
      })
    )
    expect(secHtml).toContain('rig-reset-bar__lbl')
    expect(secHtml).toContain('rig-reset-bar__parts')
    const secEnabledBtns = secCtrls.filter((c) => c.kind === 'NButton')
    for (const [key, expectedScope] of [
      ['rigResetCentralPose', 'all_central'],
      ['rigResetHead', 'head'],
      ['rigResetTorso', 'torso'],
      ['rigResetPelvis', 'pelvis']
    ] as const) {
      const btn = findBtn(secEnabledBtns, key)
      expect(btn?.props.disabled).toBe(false)
      ;(btn?.props.onClick as (() => void) | undefined)?.()
      expect(onResetSec).toHaveBeenLastCalledWith(expectedScope)
    }
  })
})
