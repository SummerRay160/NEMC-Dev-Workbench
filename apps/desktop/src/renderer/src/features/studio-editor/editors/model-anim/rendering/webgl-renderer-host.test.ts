import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createWebGLRendererHost, STUDIO_WEBGL_HOST_KEY } from './index'

describe('WebGLRendererHost', () => {
  it('管理分标签 3D 状态缓存并在释放后重置', () => {
    const host = createWebGLRendererHost()
    const s1 = host.getTabState('tab_1')
    expect(s1.layoutMode).toBe('single')
    expect(s1.activeDisplaySlot).toBe('thirdperson_righthand')

    const updated = host.setTabState('tab_1', {
      layoutMode: 'quad',
      viewportMode: 'uv',
      selectedNodeIds: ['cube_1']
    })
    expect(updated.layoutMode).toBe('quad')
    expect(host.getTabState('tab_1').selectedNodeIds).toEqual(['cube_1'])
    expect(host.getStats().cachedTabs).toBe(1)

    host.releaseTabState('tab_1')
    expect(host.getStats().cachedTabs).toBe(0)
    host.dispose()
  })

  it('在浏览器 DOM 中挂载/卸载单实例 Canvas 且不重复创建 WebGLRenderer', async () => {
    const listeners = new Map<string, ((e: Event) => void)[]>()
    const fakeCanvas = {
      style: { display: '', width: '', height: '' },
      parentElement: null as unknown,
      addEventListener: (ev: string, fn: (e: Event) => void) => {
        const list = listeners.get(ev) ?? []
        list.push(fn)
        listeners.set(ev, list)
      },
      removeEventListener: vi.fn(),
      remove: vi.fn()
    }
    const prevDoc = globalThis.document
    globalThis.document = {
      createElement: () => fakeCanvas
    } as unknown as Document

    const disposeSpy = vi.fn()
    const renderSpy = vi.fn()
    const createRenderer = vi.fn(
      () =>
        ({
          getRenderTarget: () => null,
          getScissorTest: () => false,
          getClearColor: () => {},
          getClearAlpha: () => 0,
          getViewport: () => {},
          getScissor: () => {},
          setRenderTarget: vi.fn(),
          setClearColor: vi.fn(),
          setPixelRatio: vi.fn(),
          setSize: vi.fn(),
          setScissorTest: vi.fn(),
          setViewport: vi.fn(),
          setScissor: vi.fn(),
          clear: vi.fn(),
          render: renderSpy,
          readRenderTargetPixels: (
            _t: unknown,
            _x: number,
            _y: number,
            w: number,
            h: number,
            buf: Uint8Array
          ) => {
            buf.fill(200, 0, w * h * 4)
          },
          dispose: disposeSpy
        }) as unknown as THREE.WebGLRenderer
    )

    try {
      expect(typeof STUDIO_WEBGL_HOST_KEY).toBe('symbol')
      const host = createWebGLRendererHost({ createRenderer })
      const c1 = {
        appendChild: vi.fn(() => {
          fakeCanvas.parentElement = c1
        }),
        removeChild: vi.fn(() => {
          fakeCanvas.parentElement = null
        })
      } as unknown as HTMLElement
      const c2 = {
        appendChild: vi.fn(() => {
          fakeCanvas.parentElement = c2
        }),
        removeChild: vi.fn()
      } as unknown as HTMLElement

      host.attachCanvas(c1)
      host.detachCanvas(c1)
      host.attachCanvas(c2)
      expect(createRenderer).toHaveBeenCalledTimes(1)

      const events: string[] = []
      const unsub = host.onContextEvent((ev) => events.push(ev))
      const preventDefault = vi.fn()
      for (const fn of listeners.get('webglcontextlost') ?? []) {
        fn({ preventDefault } as unknown as Event)
      }
      expect(preventDefault).toHaveBeenCalledTimes(1)
      expect(host.getStats().contextLost).toBe(true)
      for (const fn of listeners.get('webglcontextrestored') ?? []) {
        fn({} as Event)
      }
      expect(events).toEqual(['lost', 'restored'])
      unsub()

      host.renderPasses([
        {
          scene: new THREE.Scene(),
          camera: new THREE.PerspectiveCamera(),
          x: 0,
          y: 0,
          width: 400,
          height: 300
        }
      ])
      expect(renderSpy).toHaveBeenCalledTimes(1)

      const png = await host.captureOffscreenPng(
        [
          {
            scene: new THREE.Scene(),
            camera: new THREE.PerspectiveCamera(),
            x: 0,
            y: 0,
            width: 400,
            height: 300
          }
        ],
        { width: 4, height: 4, scale: 2, transparentBackground: true }
      )
      expect(png).not.toBeNull()
      expect([...(png?.slice(0, 8) ?? [])]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])

      host.dispose()
      expect(disposeSpy).toHaveBeenCalledTimes(1)
    } finally {
      globalThis.document = prevDoc
    }
  })

  it('在未挂载 3D 视口 Canvas 时可通过 ensureRenderer() 按需初始化离屏 WebGLRenderer', () => {
    const fakeCanvas = {
      style: { display: '', width: '', height: '' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      remove: vi.fn()
    }
    const prevDoc = globalThis.document
    globalThis.document = {
      createElement: () => fakeCanvas
    } as unknown as Document
    const fakeRenderer = { dispose: vi.fn() } as unknown as THREE.WebGLRenderer
    const createRenderer = vi.fn(() => fakeRenderer)
    try {
      const host = createWebGLRendererHost({ createRenderer })
      expect(host.getRenderer()).toBeNull()
      const ensured = host.ensureRenderer()
      expect(ensured).toBe(fakeRenderer)
      expect(host.getRenderer()).toBe(fakeRenderer)
      expect(host.ensureRenderer()).toBe(fakeRenderer)
      expect(createRenderer).toHaveBeenCalledTimes(1)
      host.dispose()
      expect(host.ensureRenderer()).toBeNull()
    } finally {
      globalThis.document = prevDoc
    }
  })
})
