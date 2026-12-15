/** 模型与动作编辑器交互逻辑单元测试：快捷键隔离、指针状态机、Gizmo 应用与动画关键帧录制。 */
import { describe, expect, it, vi } from 'vitest'
import {
  createEmptyCubeFaces,
  createEmptySceneDocument,
  getFormatProfile,
  type BoneGroupNode,
  type CubeNode,
  type TextureMeshNode
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { addSceneNode, renameSceneNode } from '../components/outliner-ops'
import { dispatchModelAnimShortcut, type ModelAnimShortcutHandlers } from '../model-anim-shortcuts'
import { createDefaultTab3DState, type PerTab3DState } from '../rendering'
import { createStarterClip } from '../timeline/timeline-ops'
import { StudioOrbitControls } from '../viewport'
import {
  applyAnimationGizmoKeyframe,
  applyGizmoDragToDocument,
  applyPreviewNodesToGraph,
  restoreNodesInGraph
} from './viewport-eval/gizmo-node-apply'
import { buildSceneGraphController } from '../rendering'
import {
  createViewportPointerController,
  resolveClickSelection,
  resolvePointerDragMode,
  type PointerControllerHost
} from './pointer/viewport-pointer-controller'

function makeBaseDocWithCube() {
  const profile = getFormatProfile('bedrock_entity')
  const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'hero' })
  const g = addSceneNode(base, profile, { kind: 'group', selectedId: null })!
  const gNamed = renameSceneNode(g.doc, g.addedId, 'head')
  const c = addSceneNode(gNamed, profile, { kind: 'cube', selectedId: g.addedId })!
  const cube: CubeNode = {
    ...(c.doc.nodes[c.addedId] as CubeNode),
    from: [-2, 0, -2],
    to: [2, 4, 2],
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    stretch: [1, 1, 1],
    faces: createEmptyCubeFaces()
  }
  const doc = { ...c.doc, nodes: { ...c.doc.nodes, [cube.id]: cube } }
  return { doc, groupId: g.addedId, cubeId: cube.id }
}

describe('model-anim-shortcuts', () => {
  function makeHandlers(
    overrides: Partial<ModelAnimShortcutHandlers> = {}
  ): ModelAnimShortcutHandlers {
    return {
      submode: () => 'model',
      gizmoSpace: () => 'global',
      hasSelection: () => true,
      save: vi.fn(),
      undo: vi.fn(),
      redo: vi.fn(),
      duplicateSelected: vi.fn(),
      deleteSelected: vi.fn(),
      focusSelection: vi.fn(),
      setGizmoMode: vi.fn(),
      setGizmoSpace: vi.fn(),
      togglePlay: vi.fn(),
      cancelDrag: vi.fn(() => false),
      clearSelection: vi.fn(),
      ...overrides
    }
  }

  function makeKeyEvent(
    key: string,
    opts: {
      ctrlKey?: boolean
      shiftKey?: boolean
      code?: string
      targetClosest?: (sel: string) => Element | null
    } = {}
  ): KeyboardEvent {
    return {
      key,
      code: opts.code ?? key,
      ctrlKey: opts.ctrlKey ?? false,
      metaKey: false,
      shiftKey: opts.shiftKey ?? false,
      altKey: false,
      preventDefault: vi.fn(),
      target: opts.targetClosest ? ({ closest: opts.targetClosest } as unknown as Element) : null
    } as unknown as KeyboardEvent
  }

  it('dispatches tool, space cycle, duplicate, delete, undo/redo, and save shortcuts', () => {
    const h = makeHandlers()
    expect(dispatchModelAnimShortcut(makeKeyEvent('v'), h)).toBe(true)
    expect(h.setGizmoMode).toHaveBeenCalledWith('move')

    expect(dispatchModelAnimShortcut(makeKeyEvent('s'), h)).toBe(true)
    expect(h.setGizmoMode).toHaveBeenCalledWith('resize')

    const animH = makeHandlers({ submode: () => 'animation' })
    dispatchModelAnimShortcut(makeKeyEvent('s'), animH)
    expect(animH.setGizmoMode).toHaveBeenCalledWith('scale')
    dispatchModelAnimShortcut(makeKeyEvent(' ', { code: 'Space' }), animH)
    expect(animH.togglePlay).toHaveBeenCalled()

    dispatchModelAnimShortcut(makeKeyEvent('g'), h)
    expect(h.setGizmoSpace).toHaveBeenCalledWith('local')

    dispatchModelAnimShortcut(makeKeyEvent('d', { ctrlKey: true }), h)
    expect(h.duplicateSelected).toHaveBeenCalled()

    dispatchModelAnimShortcut(makeKeyEvent('z', { ctrlKey: true }), h)
    expect(h.undo).toHaveBeenCalled()
    dispatchModelAnimShortcut(makeKeyEvent('z', { ctrlKey: true, shiftKey: true }), h)
    expect(h.redo).toHaveBeenCalled()
    dispatchModelAnimShortcut(makeKeyEvent('Delete'), h)
    expect(h.deleteSelected).toHaveBeenCalled()
    dispatchModelAnimShortcut(makeKeyEvent('s', { ctrlKey: true }), h)
    expect(h.save).toHaveBeenCalled()
  })

  it('cancels active drag before clearing selection on Escape and isolates modal/input surfaces', () => {
    const cancelFirst = makeHandlers({ cancelDrag: vi.fn(() => true) })
    dispatchModelAnimShortcut(makeKeyEvent('Escape'), cancelFirst)
    expect(cancelFirst.cancelDrag).toHaveBeenCalled()
    expect(cancelFirst.clearSelection).not.toHaveBeenCalled()

    const clearNext = makeHandlers({ cancelDrag: vi.fn(() => false) })
    dispatchModelAnimShortcut(makeKeyEvent('Escape'), clearNext)
    expect(clearNext.clearSelection).toHaveBeenCalled()

    const insideModal = makeHandlers()
    const modalEvent = makeKeyEvent('Delete', {
      targetClosest: (sel) => (sel.includes('.n-modal') ? ({} as Element) : null)
    })
    expect(dispatchModelAnimShortcut(modalEvent, insideModal)).toBe(false)
    expect(insideModal.deleteSelected).not.toHaveBeenCalled()
  })
})

describe('viewport-pointer-controller state machine', () => {
  function makeHost(gizmoHit: string | null): PointerControllerHost {
    const controls = new StudioOrbitControls()
    const st: PerTab3DState = {
      tabId: 't1',
      camera: controls.getState(),
      layoutMode: 'single',
      viewportMode: 'textured',
      gizmoMode: 'move',
      gizmoSpace: 'global',
      gizmoSnap: 1,
      displayModeActive: false,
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
      selectedNodeIds: gizmoHit ? ['n1'] : [],
      selectedFaceDir: null,
      referenceImages: [],
      referenceVideo: null
    }
    return {
      getContainer: () => null,
      getSlots: () => [
        {
          index: 0,
          id: 'main',
          x: 0,
          y: 0,
          cssLeft: 0,
          cssTop: 0,
          width: 400,
          height: 300,
          aspect: 4 / 3,
          defaultPreset: 'free'
        }
      ],
      getControls: () => controls,
      getSceneRoot: () => new THREE.Group(),
      getNodeObjects: () => new Map(),
      getGizmo: () =>
        ({
          pickAxis: () => gizmoHit,
          beginDrag: () => Boolean(gizmoHit),
          updateDrag: () => null,
          endDrag: vi.fn()
        }) as unknown as ReturnType<PointerControllerHost['getGizmo']>,
      getTabState: () => st,
      getDoc: () => null,
      onActiveSlotChange: vi.fn(),
      onSelectNodes: vi.fn(),
      onPreviewDrag: vi.fn(),
      onCommitDrag: vi.fn(),
      onCancelDrag: vi.fn()
    }
  }

  it('resolves gizmo > pan (right/middle/Alt+left) > marquee (Shift/Ctrl) > orbit (left)', () => {
    const slot = makeHost(null).getSlots()[0]!
    expect(
      resolvePointerDragMode(makeHost('x'), {
        slot,
        coords: { x: 100, y: 100 },
        e: { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }
      })
    ).toBe('gizmo')

    expect(
      resolvePointerDragMode(makeHost(null), {
        slot,
        coords: { x: 100, y: 100 },
        e: { button: 2, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }
      })
    ).toBe('pan')

    expect(
      resolvePointerDragMode(makeHost(null), {
        slot,
        coords: { x: 100, y: 100 },
        e: { button: 1, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }
      })
    ).toBe('pan')

    expect(
      resolvePointerDragMode(makeHost(null), {
        slot,
        coords: { x: 100, y: 100 },
        e: { button: 0, shiftKey: true, ctrlKey: false, metaKey: false, altKey: false }
      })
    ).toBe('marquee')

    expect(
      resolvePointerDragMode(makeHost(null), {
        slot,
        coords: { x: 100, y: 100 },
        e: { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }
      })
    ).toBe('orbit')
  })

  it('deselects on empty click unless Shift/Ctrl held, and toggles on Shift+Click', () => {
    expect(
      resolveClickSelection({
        curSelected: ['c1'],
        pickedNodeId: null,
        pickedFaceDir: null,
        shiftKey: false,
        ctrlOrMeta: false
      })
    ).toEqual({ ids: [], faceDir: null })

    expect(
      resolveClickSelection({
        curSelected: ['c1'],
        pickedNodeId: null,
        pickedFaceDir: null,
        shiftKey: true,
        ctrlOrMeta: false
      })
    ).toBeNull()

    expect(
      resolveClickSelection({
        curSelected: ['c1'],
        pickedNodeId: 'c2',
        pickedFaceDir: 'north',
        shiftKey: true,
        ctrlOrMeta: false
      })
    ).toEqual({ ids: ['c1', 'c2'], faceDir: 'north' })

    expect(
      resolveClickSelection({
        curSelected: ['c1', 'c2'],
        pickedNodeId: 'c1',
        pickedFaceDir: 'north',
        shiftKey: true,
        ctrlOrMeta: false
      })
    ).toEqual({ ids: ['c2'], faceDir: null })
  })

  it('captures pointer and cancels active gizmo drag via cancelDrag without committing', () => {
    const host = makeHost('x')
    const listeners = new Map<string, (e: unknown) => void>()
    const el = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => listeners.set(ev, fn),
      removeEventListener: vi.fn(),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 })
    } as unknown as HTMLElement
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const ctrl = createViewportPointerController({ ...host, getContainer: () => el })
    const unbind = ctrl.bind(el, vi.fn())
    listeners.get('pointerdown')?.({
      pointerId: 7,
      button: 0,
      clientX: 100,
      clientY: 100,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false
    })
    expect(el.setPointerCapture).toHaveBeenCalledWith(7)
    expect(host.onActiveSlotChange).toHaveBeenCalledWith(0)
    expect(ctrl.cancelDrag()).toBe(true)
    expect(host.onCancelDrag).toHaveBeenCalled()
    expect(host.onCommitDrag).not.toHaveBeenCalled()
    expect(el.releasePointerCapture).toHaveBeenCalledWith(7)
    unbind()
    vi.unstubAllGlobals()
  })
})

describe('gizmo-node-apply', () => {
  it('uses explicit handleSign for resize, direct degrees for rotate, and separates scale vs stretch', () => {
    const { doc, cubeId } = makeBaseDocWithCube()
    const shrunk = applyGizmoDragToDocument(doc, [cubeId], {
      drag: {
        mode: 'resize',
        axis: 'x',
        handleSign: 1,
        deltaVector: [-1, 0, 0],
        deltaScalar: -1
      }
    })
    const shrunkCube = shrunk.nodes[cubeId] as CubeNode
    expect(shrunkCube.from[0]).toBe(-2)
    expect(shrunkCube.to[0]).toBe(1)

    const negHandle = applyGizmoDragToDocument(doc, [cubeId], {
      drag: {
        mode: 'resize',
        axis: 'x',
        handleSign: -1,
        deltaVector: [-1, 0, 0],
        deltaScalar: -1
      }
    })
    const negCube = negHandle.nodes[cubeId] as CubeNode
    expect(negCube.from[0]).toBe(-3)
    expect(negCube.to[0]).toBe(2)

    const rotated = applyGizmoDragToDocument(doc, [cubeId], {
      drag: { mode: 'rotate', axis: 'y', handleSign: 1, deltaVector: [0, 45, 0], deltaScalar: 45 }
    })
    expect((rotated.nodes[cubeId] as CubeNode).rotation).toEqual([0, 45, 0])

    const scaledInAnim = applyGizmoDragToDocument(doc, [cubeId], {
      drag: { mode: 'scale', axis: 'y', handleSign: 1, deltaVector: [0, 2, 0], deltaScalar: 2 }
    })
    expect((scaledInAnim.nodes[cubeId] as CubeNode).stretch).toEqual([1, 1, 1])

    const stretched = applyGizmoDragToDocument(doc, [cubeId], {
      drag: { mode: 'stretch', axis: 'y', handleSign: 1, deltaVector: [0, 5, 0], deltaScalar: 5 }
    })
    expect((stretched.nodes[cubeId] as CubeNode).stretch).toEqual([1, 1.5, 1])
  })

  it('supports texture_mesh scale/rotation/position and records animation bone keyframes', () => {
    const base = createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'prop' })
    const tm: TextureMeshNode = {
      id: 'tm1',
      kind: 'texture_mesh',
      name: 'sword',
      parentId: null,
      visible: true,
      locked: false,
      export: true,
      textureId: 'tex1',
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      localPivot: [0, 0, 0]
    }
    const doc = { ...base, rootNodes: ['tm1'], nodes: { tm1: tm } }
    const movedTm = applyGizmoDragToDocument(doc, ['tm1'], {
      drag: { mode: 'scale', axis: 'x', handleSign: 1, deltaVector: [5, 0, 0], deltaScalar: 5 }
    })
    expect((movedTm.nodes.tm1 as TextureMeshNode).scale).toEqual([1.5, 1, 1])

    const { doc: rigDoc, groupId } = makeBaseDocWithCube()
    const bone = rigDoc.nodes[groupId] as BoneGroupNode
    const clip = createStarterClip(1)
    const updatedClips = applyAnimationGizmoKeyframe({
      clips: [clip],
      clipId: clip.id,
      bone,
      timeSec: 0.5,
      vars: {},
      drag: { mode: 'rotate', axis: 'y', handleSign: 1, deltaVector: [0, 30, 0], deltaScalar: 30 }
    })
    expect(updatedClips).not.toBeNull()
    const tr = updatedClips![0]!.tracks.find(
      (t) => t.boneName === 'head' && t.channel === 'rotation'
    )
    expect(tr?.keyframes[0]?.dataPoints[0]?.pre).toEqual([0, 30, 0])
  })

  it('rotates local resize offset by quaternion and preserves Java rescale factor on restore', () => {
    const profile = getFormatProfile('java_block')
    const baseDoc = createEmptySceneDocument({ formatId: 'java_block', name: 'java_cube' })
    const added = addSceneNode(baseDoc, profile, { kind: 'cube', selectedId: null })!
    const orig = added.doc.nodes[added.addedId] as CubeNode
    const cube: CubeNode = {
      ...orig,
      from: [-2, 0, -2],
      to: [2, 4, 2],
      origin: [0, 0, 0],
      rotation: [0, 45, 0],
      rescale: true
    }
    const doc = { ...added.doc, nodes: { ...added.doc.nodes, [cube.id]: cube } }
    const graph = buildSceneGraphController(doc, { profile, viewportMode: 'solid' })
    const obj = graph.nodeObjects.get(cube.id)!
    const expectedScale = obj.scale.clone()
    expect(expectedScale.x).toBeGreaterThan(1.3)

    const rotatedOnly: CubeNode = { ...cube, rotation: [0, 90, 0], rescale: false }
    const doc90 = { ...doc, nodes: { ...doc.nodes, [cube.id]: rotatedOnly } }
    const graph90 = buildSceneGraphController(doc90, { profile, viewportMode: 'solid' })
    const resized = applyGizmoDragToDocument(doc90, [cube.id], {
      drag: { mode: 'resize', axis: 'x', handleSign: 1, deltaVector: [2, 0, 0], deltaScalar: 2 }
    })
    applyPreviewNodesToGraph({
      graph: graph90,
      baseDoc: doc90,
      previewNodes: resized.nodes,
      ids: [cube.id],
      profile
    })
    const obj90 = graph90.nodeObjects.get(cube.id)!
    expect(obj90.position.x).toBeCloseTo(0, 4)
    expect(obj90.position.z).toBeCloseTo(-1, 4)

    applyPreviewNodesToGraph({
      graph,
      baseDoc: doc,
      previewNodes: { ...doc.nodes, [cube.id]: { ...cube, to: [4, 4, 2] } },
      ids: [cube.id],
      profile
    })
    restoreNodesInGraph(graph, doc, { ids: [cube.id], profile })
    expect(obj.scale.x).toBeCloseTo(expectedScale.x, 4)
    expect(obj.scale.y).toBeCloseTo(expectedScale.y, 4)
    expect(obj.scale.z).toBeCloseTo(expectedScale.z, 4)
    graph.dispose()
    graph90.dispose()
  })

  it('blocks gizmo drag start while displayModeActive is enabled (MED-21)', () => {
    const controls = new StudioOrbitControls()
    const tabState: PerTab3DState = {
      ...createDefaultTab3DState('tab_1'),
      selectedNodeIds: ['cube_1'],
      displayModeActive: true
    }
    const host: PointerControllerHost = {
      getContainer: () => null,
      getSlots: () => [
        {
          index: 0,
          id: 'main',
          x: 0,
          y: 0,
          cssLeft: 0,
          cssTop: 0,
          width: 400,
          height: 300,
          aspect: 4 / 3,
          defaultPreset: 'free'
        }
      ],
      getControls: () => controls,
      getSceneRoot: () => new THREE.Group(),
      getNodeObjects: () => new Map(),
      getGizmo: () =>
        ({
          pickAxis: () => 'x',
          beginDrag: () => true,
          updateDrag: () => null,
          endDrag: vi.fn()
        }) as unknown as ReturnType<PointerControllerHost['getGizmo']>,
      getTabState: () => tabState,
      getDoc: () => null,
      onActiveSlotChange: vi.fn(),
      onSelectNodes: vi.fn(),
      onPreviewDrag: vi.fn(),
      onCommitDrag: vi.fn(),
      onCancelDrag: vi.fn()
    }
    const slot = host.getSlots()[0]!
    const ev = { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }
    expect(resolvePointerDragMode(host, { slot, coords: { x: 100, y: 100 }, e: ev })).toBe('orbit')
  })
})
