import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { CubeNode } from '../rendering/nodes/node-types'
import {
  buildMcReferenceGrids,
  computeMultiViewportLayout,
  computeOverlayStyle,
  filterImagesForViewport,
  findOutOfBoundsCubeIds,
  hitTestViewportSlot,
  isAllowedReferenceMediaSrc,
  MAX_POLAR_ANGLE,
  MIN_POLAR_ANGLE,
  StudioOrbitControls,
  syncReferenceVideoElement
} from './index'

describe('OrbitControls 与多视口、网格、参考层', () => {
  it('极角严格钳制在 [MIN_POLAR_ANGLE, MAX_POLAR_ANGLE] 防止万向锁', () => {
    const controls = new StudioOrbitControls()
    controls.orbitDelta(0, -100)
    expect(controls.currentPhi).toBe(MIN_POLAR_ANGLE)
    controls.orbitDelta(0, 200)
    expect(controls.currentPhi).toBe(MAX_POLAR_ANGLE)

    controls.applyPresetDirection('top')
    expect(controls.currentPhi).toBe(MIN_POLAR_ANGLE)
    controls.applyPresetDirection('bottom')
    expect(controls.currentPhi).toBe(MAX_POLAR_ANGLE)

    controls.setProjection('orthographic')
    expect(controls.activeCamera).toBeInstanceOf(THREE.OrthographicCamera)
    controls.focusOnBox(new THREE.Box3(new THREE.Vector3(-8, 0, -8), new THREE.Vector3(8, 16, 8)))
    expect(controls.target.y).toBeCloseTo(8, 4)
    controls.dispose()
  })

  it('initialState 仅指定 preset 与 projection 时正确计算不同预设视角位置', () => {
    const north = new StudioOrbitControls({
      initialState: { preset: 'north', projection: 'orthographic' }
    })
    const east = new StudioOrbitControls({
      initialState: { preset: 'east', projection: 'orthographic' }
    })
    const top = new StudioOrbitControls({
      initialState: { preset: 'top', projection: 'orthographic' }
    })
    expect(north.activeCamera).toBeInstanceOf(THREE.OrthographicCamera)
    expect(north.currentTheta).toBeCloseTo(Math.PI, 5)
    expect(east.currentTheta).toBeCloseTo(Math.PI * 0.5, 5)
    expect(top.currentPhi).toBe(MIN_POLAR_ANGLE)
    expect(north.getState().position[2]).toBeLessThan(0)
    expect(east.getState().position[0]).toBeGreaterThan(0)
    expect(top.getState().position[1]).toBeGreaterThan(10)
    north.dispose()
    east.dispose()
    top.dispose()
  })

  it('计算单屏、左右/上下双屏与四分屏视口矩形及命中测试', () => {
    const quad = computeMultiViewportLayout('quad', 800, 600)
    expect(quad.length).toBe(4)
    expect(quad[0]).toMatchObject({ x: 0, y: 300, width: 400, height: 300, defaultPreset: 'free' })
    expect(quad[3]).toMatchObject({ x: 400, y: 0, width: 400, height: 300, defaultPreset: 'top' })

    const hit = hitTestViewportSlot(quad, 450, 450)
    expect(hit?.id).toBe('bottom_right')

    const splitH = computeMultiViewportLayout('split_horizontal', 801, 600)
    expect(splitH[0]?.width).toBe(400)
    expect(splitH[1]?.width).toBe(401)
  })

  it('检测基岩与 Java 方块越界元素并构建参考网格', () => {
    const dummyFace = { uv: [0, 0, 1, 1] as const, textureId: null }
    const cubes: CubeNode[] = [
      {
        kind: 'cube',
        id: 'inside',
        name: 'in',
        from: [-8, 0, -8],
        to: [8, 16, 8],
        origin: [0, 0, 0],
        rotation: [0, 0, 0],
        inflate: 0,
        stretch: [1, 1, 1],
        boxUv: true,
        uvOffset: [0, 0],
        mirrorUv: false,
        faces: {
          east: dummyFace,
          west: dummyFace,
          up: dummyFace,
          down: dummyFace,
          south: dummyFace,
          north: dummyFace
        }
      },
      {
        kind: 'cube',
        id: 'outside',
        name: 'out',
        from: [0, 0, 0],
        to: [20, 40, 20],
        origin: [0, 0, 0],
        rotation: [0, 0, 0],
        inflate: 0,
        stretch: [1, 1, 1],
        boxUv: true,
        uvOffset: [0, 0],
        mirrorUv: false,
        faces: {
          east: dummyFace,
          west: dummyFace,
          up: dummyFace,
          down: dummyFace,
          south: dummyFace,
          north: dummyFace
        }
      }
    ]
    expect(findOutOfBoundsCubeIds(cubes, true)).toEqual(['outside'])
    expect(findOutOfBoundsCubeIds(cubes, false)).toEqual(['outside'])

    const grid = buildMcReferenceGrids({
      centeredGrid: true,
      showSubGrid: true,
      showBoundsWarning: true
    })
    expect(grid.group.children.length).toBeGreaterThan(2)
    grid.dispose()
  })

  it('按视口过滤参考图并计算叠放变换样式', () => {
    const imgs = filterImagesForViewport(
      [
        {
          id: '1',
          name: 'a',
          src: 'blob:1',
          viewportId: 'all',
          opacity: 0.5,
          scale: 1,
          offsetX: 0,
          offsetY: 0,
          locked: true,
          visible: true
        },
        {
          id: '2',
          name: 'b',
          src: 'blob:2',
          viewportId: 'top',
          opacity: 0.5,
          scale: 1,
          offsetX: 0,
          offsetY: 0,
          locked: false,
          visible: true
        }
      ],
      'left'
    )
    expect(imgs.length).toBe(1)
    expect(computeOverlayStyle(imgs[0] as NonNullable<(typeof imgs)[0]>)).toEqual({
      opacity: 0.5,
      transform: 'translate(0px, 0px) scale(1)',
      pointerEvents: 'none'
    })
    expect(isAllowedReferenceMediaSrc('blob:https://local/123')).toBe(true)
    expect(isAllowedReferenceMediaSrc('https://evil.example.com/a.png')).toBe(false)

    let currentTime = 0
    let paused = true
    const fakeVideo = {
      playbackRate: 1,
      get currentTime() {
        return currentTime
      },
      set currentTime(v: number) {
        currentTime = v
      },
      get paused() {
        return paused
      },
      play: async () => {
        paused = false
      },
      pause: () => {
        paused = true
      }
    } as unknown as HTMLVideoElement
    syncReferenceVideoElement(
      fakeVideo,
      {
        id: 'v1',
        name: 'ref',
        src: 'blob:1',
        opacity: 0.7,
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        visible: true,
        playing: true,
        syncWithTimeline: true,
        playbackRate: 1.5
      },
      { timelineTime: 2, timelinePlaying: true }
    )
    expect(currentTime).toBeCloseTo(3, 5)
    expect(paused).toBe(false)
  })
})
