/** 视口叠加层多钩子拖拽调度器测试：验证优先级仲裁、独占路由、动态注册与 Gizmo 优先级边界。 */
import { describe, expect, it, vi } from 'vitest'
import { createEmptySceneDocument } from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { StudioOrbitControls } from '../../viewport'
import type { PerTab3DState } from '../../rendering/types'
import { createMotionTrailOverlayHook } from './pointer-overlay-hook'
import { createOverlayDragDispatcher } from './overlay-drag-dispatcher'
import type { OverlayDragHook } from './pointer-overlay-hook'
import { resolvePointerDragMode, type PointerControllerHost } from './viewport-pointer-controller'

function makeRay(x = 0): THREE.Ray {
  return new THREE.Ray(new THREE.Vector3(x, 0, 10), new THREE.Vector3(0, 0, -1))
}

function makeCtx(x = 0) {
  return {
    ray: makeRay(x),
    slotIndex: 0,
    shiftKey: false,
    ctrlKey: false,
    altKey: false
  }
}

type OverlayDragCtx = Parameters<OverlayDragHook['beginDrag']>[0]

function makeHook(beginResult = false): OverlayDragHook & {
  beginDrag: ReturnType<typeof vi.fn<(ctx: OverlayDragCtx) => boolean>>
  updateDrag: ReturnType<typeof vi.fn<(ctx: OverlayDragCtx) => boolean>>
  commitDrag: ReturnType<typeof vi.fn<(ctx: OverlayDragCtx) => void>>
  cancelDrag: ReturnType<typeof vi.fn<() => void>>
} {
  return {
    beginDrag: vi.fn<(ctx: OverlayDragCtx) => boolean>(() => beginResult),
    updateDrag: vi.fn<(ctx: OverlayDragCtx) => boolean>(() => true),
    commitDrag: vi.fn<(ctx: OverlayDragCtx) => void>(),
    cancelDrag: vi.fn<() => void>()
  }
}

describe('overlay-drag-dispatcher', () => {
  it('sorts hooks descending by priority and routes exclusively to the first accepting hook', () => {
    const order: string[] = []
    const trail = makeHook(true)
    trail.beginDrag.mockImplementation(() => {
      order.push('motion-trail')
      return true
    })
    const ik = makeHook(true)
    ik.beginDrag.mockImplementation(() => {
      order.push('ik-rig')
      return true
    })

    // Intentionally pass lower-priority hook first to verify descending sort
    const dispatcher = createOverlayDragDispatcher([
      { id: 'motion-trail', priority: 10, hook: trail },
      { id: 'ik-rig', priority: 20, hook: ik }
    ])

    expect(dispatcher.getRegisteredIds()).toEqual(['ik-rig', 'motion-trail'])

    const ctx = makeCtx(1)
    expect(dispatcher.beginDrag(ctx)).toBe(true)
    expect(order).toEqual(['ik-rig'])
    expect(trail.beginDrag).not.toHaveBeenCalled()

    expect(dispatcher.updateDrag(makeCtx(2))).toBe(true)
    expect(ik.updateDrag).toHaveBeenCalledTimes(1)
    expect(trail.updateDrag).not.toHaveBeenCalled()

    dispatcher.commitDrag(makeCtx(3))
    expect(ik.commitDrag).toHaveBeenCalledTimes(1)
    expect(trail.commitDrag).not.toHaveBeenCalled()

    // After commit, active hook is reset cleanly
    expect(dispatcher.updateDrag(makeCtx(4))).toBe(false)
    dispatcher.commitDrag(makeCtx(5))
    dispatcher.cancelDrag()
    expect(ik.updateDrag).toHaveBeenCalledTimes(1)
    expect(ik.commitDrag).toHaveBeenCalledTimes(1)
    expect(ik.cancelDrag).not.toHaveBeenCalled()
  })

  it('falls through to lower-priority hook when higher-priority hook declines beginDrag', () => {
    const ik = makeHook(false)
    const trail = makeHook(true)
    const dispatcher = createOverlayDragDispatcher([
      { id: 'ik-rig', priority: 20, hook: ik },
      { id: 'motion-trail', priority: 10, hook: trail }
    ])

    expect(dispatcher.beginDrag(makeCtx())).toBe(true)
    expect(ik.beginDrag).toHaveBeenCalledTimes(1)
    expect(trail.beginDrag).toHaveBeenCalledTimes(1)

    expect(dispatcher.updateDrag(makeCtx(1))).toBe(true)
    expect(ik.updateDrag).not.toHaveBeenCalled()
    expect(trail.updateDrag).toHaveBeenCalledTimes(1)

    dispatcher.cancelDrag()
    expect(trail.cancelDrag).toHaveBeenCalledTimes(1)
    expect(ik.cancelDrag).not.toHaveBeenCalled()
    expect(dispatcher.updateDrag(makeCtx(2))).toBe(false)
  })

  it('supports dynamic registerHook, re-registration, unregisterHook, and cancels active drag', () => {
    const trail = makeHook(true)
    const ik = makeHook(true)
    const top = makeHook(true)
    const dispatcher = createOverlayDragDispatcher([
      { id: 'motion-trail', priority: 10, hook: trail }
    ])

    expect(dispatcher.beginDrag(makeCtx())).toBe(true)
    expect(trail.beginDrag).toHaveBeenCalledTimes(1)

    // Re-registering active hook cancels the in-flight drag and re-sorts
    dispatcher.registerHook({ id: 'ik-rig', priority: 20, hook: ik })
    expect(dispatcher.getRegisteredIds()).toEqual(['ik-rig', 'motion-trail'])

    dispatcher.registerHook({ id: 'motion-trail', priority: 5, hook: trail })
    expect(trail.cancelDrag).toHaveBeenCalledTimes(1)
    expect(dispatcher.updateDrag(makeCtx())).toBe(false)

    // Starting a new drag on ik-rig, then unregistering it cancels ik-rig cleanly
    expect(dispatcher.beginDrag(makeCtx())).toBe(true)
    expect(ik.beginDrag).toHaveBeenCalledTimes(1)
    dispatcher.unregisterHook('ik-rig')
    expect(ik.cancelDrag).toHaveBeenCalledTimes(1)
    expect(dispatcher.getRegisteredIds()).toEqual(['motion-trail'])
    expect(dispatcher.updateDrag(makeCtx())).toBe(false)

    // Registering a higher-priority hook places it before existing entries
    dispatcher.registerHook({ id: 'top-overlay', priority: 50, hook: top })
    expect(dispatcher.getRegisteredIds()).toEqual(['top-overlay', 'motion-trail'])
    expect(dispatcher.beginDrag(makeCtx())).toBe(true)
    expect(top.beginDrag).toHaveBeenCalledTimes(1)
    // Calling beginDrag again while active cancels the previous active hook first
    expect(dispatcher.beginDrag(makeCtx())).toBe(true)
    expect(top.cancelDrag).toHaveBeenCalledTimes(1)
  })

  it('preserves Gizmo priority ahead of OverlayDragDispatcher in resolvePointerDragMode', () => {
    const controls = new StudioOrbitControls()
    const st: PerTab3DState = {
      tabId: 't_disp',
      camera: controls.getState(),
      layoutMode: 'single',
      viewportMode: 'solid',
      gizmoMode: 'rotate',
      gizmoSpace: 'local',
      gizmoSnap: 1,
      displayModeActive: false,
      activeDisplaySlot: 'thirdperson_righthand',
      showGrid: false,
      showSubGrid: false,
      showBoundsWarning: false,
      timeline: {
        clipId: null,
        playing: false,
        currentTime: 0,
        duration: 1,
        fps: 30,
        playbackRate: 1,
        loopMode: 'loop'
      },
      selectedNodeIds: ['bone_1'],
      selectedFaceDir: null,
      referenceImages: [],
      referenceVideo: null
    }
    const ik = makeHook(true)
    const dispatcher = createOverlayDragDispatcher([{ id: 'ik-rig', priority: 20, hook: ik }])

    const makeHost = (gizmoAxis: string | null): PointerControllerHost => ({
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
          pickAxis: () => gizmoAxis,
          beginDrag: () => Boolean(gizmoAxis),
          updateDrag: () => null,
          endDrag: vi.fn()
        }) as unknown as ReturnType<PointerControllerHost['getGizmo']>,
      getOverlayHook: () => dispatcher,
      getTabState: () => st,
      getDoc: () => null,
      onActiveSlotChange: vi.fn(),
      onSelectNodes: vi.fn(),
      onPreviewDrag: vi.fn(),
      onCommitDrag: vi.fn(),
      onCancelDrag: vi.fn()
    })

    const ev = { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }
    const slot = makeHost(null).getSlots()[0]!
    expect(resolvePointerDragMode(makeHost('y'), { slot, coords: { x: 100, y: 100 }, e: ev })).toBe(
      'gizmo'
    )
    expect(ik.beginDrag).not.toHaveBeenCalled()

    expect(
      resolvePointerDragMode(makeHost(null), { slot, coords: { x: 100, y: 100 }, e: ev })
    ).toBe('overlay')
    expect(ik.beginDrag).toHaveBeenCalledTimes(1)
  })

  it('clears previewClips with null when motion trail drag is cancelled (HIGH-03)', () => {
    const previewCalls: unknown[] = []
    const hook = createMotionTrailOverlayHook({
      getOverlay: () =>
        ({
          pickHandle: () => ({
            kind: 'keyframe',
            clipId: 'c1',
            boneName: 'arm',
            channel: 'position',
            time: 0,
            worldPos: [0, 0, 0]
          })
        }) as never,
      getDoc: () => createEmptySceneDocument({ formatId: 'bedrock_entity', name: 'd' }),
      getClips: () => [
        {
          id: 'c1',
          name: 'walk',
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
                  id: 'k1',
                  time: 0,
                  interpolation: 'linear',
                  uniform: false,
                  dataPoints: [{ pre: [0, 0, 0] }]
                }
              ]
            }
          ],
          effects: []
        }
      ],
      getClipId: () => 'c1',
      getVars: () => ({}),
      onPreviewClips: (clips) => previewCalls.push(clips),
      onCommitClips: vi.fn()
    })

    expect(hook.beginDrag(makeCtx(0))).toBe(true)
    expect(hook.updateDrag(makeCtx(2))).toBe(true)
    expect(previewCalls.length).toBeGreaterThan(0)
    expect(previewCalls.at(-1)).not.toBeNull()
    hook.cancelDrag()
    expect(previewCalls.at(-1)).toBeNull()
  })
})
