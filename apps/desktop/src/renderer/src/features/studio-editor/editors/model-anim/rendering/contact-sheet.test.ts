/** Contact Sheet 离屏 FBO 复用、异常资源释放、绑定态兜底、附件/草稿同步与分屏截图回归测试。 */
import {
  buildProceduralPlayerRigDocument,
  expandSingleSegmentBendRig,
  getFormatProfile,
  inferRigPhysicsMeta,
  type AnimationClip
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_BEND_CONFIG } from '../composables/rig-physics-helpers'
import { renderContactSheetPng } from './contact-sheet'
import { createWebGLRendererHost } from './webgl-renderer-host'

function createMockWebGLRenderer(opts?: { readonly failOnRenderCount?: number }) {
  const seenTargets: THREE.WebGLRenderTarget[] = []
  const disposeCounts: number[] = []
  const viewports: { x: number; y: number; w: number; h: number }[] = []
  let renderCalls = 0
  const renderer = {
    domElement: {} as HTMLCanvasElement,
    getRenderTarget: () => null,
    getScissorTest: () => false,
    getClearColor: (c: THREE.Color) => c.setHex(0),
    getClearAlpha: () => 1,
    getViewport: (v: THREE.Vector4) => v.set(0, 0, 128, 128),
    getScissor: (v: THREE.Vector4) => v.set(0, 0, 128, 128),
    setRenderTarget: vi.fn((t: THREE.WebGLRenderTarget | null) => {
      if (t && !seenTargets.includes(t)) {
        const idx = seenTargets.length
        seenTargets.push(t)
        disposeCounts.push(0)
        const origDispose = t.dispose.bind(t)
        t.dispose = () => {
          disposeCounts[idx] = (disposeCounts[idx] ?? 0) + 1
          origDispose()
        }
      }
    }),
    setClearColor: vi.fn(),
    setScissorTest: vi.fn(),
    setViewport: vi.fn((x: number, y: number, w: number, h: number) => {
      viewports.push({ x, y, w, h })
    }),
    setScissor: vi.fn(),
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    clear: vi.fn(),
    render: vi.fn(() => {
      renderCalls += 1
      if (opts?.failOnRenderCount && renderCalls >= opts.failOnRenderCount) {
        throw new Error('simulated webgl render error')
      }
    }),
    readRenderTargetPixels: vi.fn(
      (
        _t: THREE.WebGLRenderTarget,
        _x: number,
        _y: number,
        _w: number,
        _h: number,
        buf: Uint8Array
      ) => {
        buf.fill(200)
      }
    ),
    dispose: vi.fn()
  } as unknown as THREE.WebGLRenderer
  return { renderer, seenTargets, disposeCounts, viewports }
}

const sampleClip: AnimationClip = {
  id: 'clip_sheet',
  name: 'animation.steve.sheet',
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
          id: 'k0',
          time: 0,
          interpolation: 'linear',
          uniform: false,
          dataPoints: [{ pre: [0, 0, 0] }]
        },
        {
          id: 'k1',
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

describe('Contact Sheet 离屏渲染与分屏截图', () => {
  it('6 格 Contact Sheet 仅创建 1 个复用 FBO 并在 try/finally 内完成释放与绑定态兜底', async () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const profile = getFormatProfile('bedrock_entity')
    const meta = inferRigPhysicsMeta(steve, profile)
    const expanded = expandSingleSegmentBendRig(steve, meta, { enabled: true })
    const attDoc = buildProceduralPlayerRigDocument('alex')
    const mock = createMockWebGLRenderer()

    const out = await renderContactSheetPng({
      renderer: mock.renderer,
      doc: expanded.doc,
      sourceDoc: steve,
      profile,
      liveClip: null,
      draftClip: sampleClip,
      targetMode: 'overlay',
      targetSource: 'sidecar_only',
      attachments: [
        {
          id: 'att_1',
          name: 'sword',
          sourceKind: 'project',
          filePath: 'att.geo.json',
          relativePath: 'att.geo.json',
          targetBone: 'rightItem',
          offset: [0, 0, 0],
          rotationDeg: [0, 0, 0],
          scale: [1, 1, 1],
          visible: true,
          doc: attDoc
        }
      ],
      timestamps: [0, 0.5],
      views: ['front', 'side', 'three_quarter'],
      cellWidth: 96,
      cellHeight: 96,
      showGuides: true,
      stanceBasePose: {
        enabled: true,
        squatDepth: 0.2,
        armBend: 0.1,
        boneOffsets: { rightArm: { rotation: [10, 0, 0] } }
      },
      draftStanceBasePose: {
        enabled: true,
        squatDepth: 0.3,
        armBend: 0.2,
        boneOffsets: { rightArm: { rotation: [25, 0, 0] } }
      },
      rigMeta: expanded.rigMeta,
      bendConfig: DEFAULT_BEND_CONFIG
    })

    expect(out.cellCount).toBe(6)
    expect(out.width).toBe(288)
    expect(out.height).toBe(192)
    expect(out.pngBytes.length).toBeGreaterThan(64)
    expect(mock.seenTargets).toHaveLength(1)
    expect(mock.disposeCounts[0]).toBe(1)
  })

  it('渲染阶段抛错时仍通过 finally 释放复用 FBO 不发生 GPU 泄漏', async () => {
    const steve = buildProceduralPlayerRigDocument('steve')
    const mock = createMockWebGLRenderer({ failOnRenderCount: 2 })
    await expect(
      renderContactSheetPng({
        renderer: mock.renderer,
        doc: steve,
        liveClip: sampleClip,
        draftClip: null,
        targetMode: 'live',
        timestamps: [0, 0.5],
        views: ['front', 'side'],
        cellWidth: 64,
        cellHeight: 64,
        showGuides: false
      })
    ).rejects.toThrow('simulated webgl render error')
    expect(mock.seenTargets).toHaveLength(1)
    expect(mock.disposeCounts[0]).toBe(1)
  })

  it('分屏模式下指定单视口 viewportIndex 截图时重映射至整幅目标尺寸', async () => {
    const mock = createMockWebGLRenderer()
    const origDoc = globalThis.document
    const stubCanvas = {
      style: {},
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      remove: vi.fn()
    } as unknown as HTMLCanvasElement
    const stubContainer = { appendChild: vi.fn(), removeChild: vi.fn() } as unknown as HTMLElement
    vi.stubGlobal('document', { createElement: () => stubCanvas })
    try {
      const host = createWebGLRendererHost({ createRenderer: () => mock.renderer })
      host.attachCanvas(stubContainer)
      host.resize(200, 100)
      const cam0 = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
      const cam1 = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
      const scene = new THREE.Scene()
      const png = await host.captureOffscreenPng(
        [
          { scene, camera: cam0, x: 0, y: 0, width: 100, height: 100, clear: true },
          { scene, camera: cam1, x: 100, y: 0, width: 100, height: 100, clear: false }
        ],
        { viewportIndex: 1, width: 240, height: 160 }
      )
      expect(png).not.toBeNull()
      expect(mock.viewports).toContainEqual({ x: 0, y: 0, w: 240, h: 160 })
      host.dispose()
    } finally {
      vi.stubGlobal('document', origDoc)
    }
  })
})
