/** 窗口级单 WebGL2 渲染器宿主：管理单实例 Canvas 重挂载、分标签 3D 状态与离屏截图。 */
import * as THREE from 'three'
import { captureRenderPassesRgba } from './fbo-readback'
import { GpuTextureCache, type GpuTextureCacheOptions } from './gpu-texture-cache'
import { encodeRgbaToPngBytes } from './encoders/media-encoder'
import type {
  PerTab3DState,
  ScreenshotOptions,
  ViewportRenderPass,
  WebGLContextEventKind,
  WebGLHostStats,
  WebGLRendererHost
} from './types'

export interface WebGLRendererHostOptions {
  readonly textureCacheOptions?: GpuTextureCacheOptions
  readonly crc32?: (buf: Uint8Array) => number
  readonly createRenderer?: (canvas: HTMLCanvasElement) => THREE.WebGLRenderer
}

export interface ExtendedWebGLRendererHost extends WebGLRendererHost {
  readonly textureCache: GpuTextureCache
  ensureRenderer(): THREE.WebGLRenderer | null
}

export function createDefaultTab3DState(tabId: string): PerTab3DState {
  return {
    tabId,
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
    selectedNodeIds: [],
    selectedFaceDir: null,
    referenceImages: [],
    referenceVideo: null
  }
}

class PerTab3DStateCache {
  private readonly cache = new Map<string, PerTab3DState>()

  get size(): number {
    return this.cache.size
  }

  get(tabId: string): PerTab3DState {
    const existing = this.cache.get(tabId)
    if (existing) return existing
    const created = createDefaultTab3DState(tabId)
    this.cache.set(tabId, created)
    return created
  }

  set(tabId: string, patch: Partial<PerTab3DState>): PerTab3DState {
    const next: PerTab3DState = { ...this.get(tabId), ...patch, tabId }
    this.cache.set(tabId, next)
    return next
  }

  release(tabId: string): void {
    this.cache.delete(tabId)
  }

  clear(): void {
    this.cache.clear()
  }
}

function defaultCreateRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance'
  })
  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl ?? undefined,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: false
  })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NoToneMapping
  renderer.setClearColor(0x000000, 0)
  return renderer
}

function selectScreenshotPasses(
  passes: readonly ViewportRenderPass[],
  viewportIndex: number | undefined
): readonly ViewportRenderPass[] {
  if (viewportIndex === undefined) return passes
  const target = passes[viewportIndex]
  return target ? [target] : passes
}

function scalePasses(
  passes: readonly ViewportRenderPass[],
  scaleX: number,
  scaleY: number
): ViewportRenderPass[] {
  return passes.map((p) => ({
    ...p,
    x: p.x * scaleX,
    y: p.y * scaleY,
    width: p.width * scaleX,
    height: p.height * scaleY
  }))
}

function resolveCapturePasses(
  passes: readonly ViewportRenderPass[],
  opts: {
    readonly viewportIndex?: number
    readonly targetW: number
    readonly targetH: number
    readonly logicalW: number
    readonly logicalH: number
  }
): readonly ViewportRenderPass[] {
  const selected = selectScreenshotPasses(passes, opts.viewportIndex)
  if (opts.viewportIndex !== undefined && selected.length === 1 && selected[0]) {
    // 分屏单视口导出时重映射选中通道铺满整张目标画布，消除透明留白
    return [{ ...selected[0], x: 0, y: 0, width: opts.targetW, height: opts.targetH }]
  }
  return scalePasses(selected, opts.targetW / opts.logicalW, opts.targetH / opts.logicalH)
}

class SingleWebGLRendererHost implements ExtendedWebGLRendererHost {
  readonly textureCache: GpuTextureCache
  private readonly tabCache = new PerTab3DStateCache()
  private readonly listeners = new Set<(event: WebGLContextEventKind) => void>()
  private readonly options: WebGLRendererHostOptions
  private renderer: THREE.WebGLRenderer | null = null
  private canvas: HTMLCanvasElement | null = null
  private contextLost = false
  private disposed = false
  private logicalWidth = 800
  private logicalHeight = 600

  constructor(options: WebGLRendererHostOptions) {
    this.options = options
    this.textureCache = new GpuTextureCache(options.textureCacheOptions)
  }

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault()
    this.contextLost = true
    for (const cb of this.listeners) cb('lost')
  }

  private readonly handleContextRestored = (): void => {
    this.contextLost = false
    for (const cb of this.listeners) cb('restored')
  }

  getRenderer(): THREE.WebGLRenderer | null {
    return this.renderer
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.canvas
  }

  attachCanvas(container: HTMLElement): void {
    const r = this.ensureRenderer()
    if (!r || !this.canvas) return
    if (this.canvas.parentElement !== container) {
      container.appendChild(this.canvas)
    }
  }

  detachCanvas(container: HTMLElement): void {
    if (this.canvas && this.canvas.parentElement === container) {
      container.removeChild(this.canvas)
    }
  }

  resize(width: number, height: number, pixelRatio?: number): void {
    this.logicalWidth = Math.max(1, Math.round(width))
    this.logicalHeight = Math.max(1, Math.round(height))
    if (!this.renderer) return
    const dpr = Math.min(2, Math.max(1, pixelRatio ?? (globalThis.devicePixelRatio || 1)))
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(this.logicalWidth, this.logicalHeight, false)
  }

  renderPasses(passes: readonly ViewportRenderPass[]): void {
    if (!this.renderer || this.contextLost || this.disposed || passes.length === 0) return
    this.renderer.setScissorTest(false)
    this.renderer.clear(true, true, true)
    for (const pass of passes) {
      const px = Math.round(pass.x)
      const py = Math.round(pass.y)
      const pw = Math.max(1, Math.round(pass.width))
      const ph = Math.max(1, Math.round(pass.height))
      this.renderer.setViewport(px, py, pw, ph)
      this.renderer.setScissor(px, py, pw, ph)
      this.renderer.setScissorTest(true)
      if (pass.clear) this.renderer.clear(true, true, false)
      this.renderer.render(pass.scene, pass.camera)
    }
    this.renderer.setScissorTest(false)
  }

  async captureOffscreenPng(
    passes: readonly ViewportRenderPass[],
    shotOptions: ScreenshotOptions = {}
  ): Promise<Uint8Array | null> {
    const r = this.ensureRenderer()
    if (!r || this.contextLost || this.disposed || passes.length === 0) return null
    const scale = shotOptions.scale ?? 1
    const targetW = Math.max(1, Math.round((shotOptions.width ?? this.logicalWidth) * scale))
    const targetH = Math.max(1, Math.round((shotOptions.height ?? this.logicalHeight) * scale))
    const scaled = resolveCapturePasses(passes, {
      viewportIndex: shotOptions.viewportIndex,
      targetW,
      targetH,
      logicalW: this.logicalWidth,
      logicalH: this.logicalHeight
    })
    const rgba = captureRenderPassesRgba(r, scaled, {
      width: targetW,
      height: targetH,
      transparentBackground: shotOptions.transparentBackground ?? true
    })
    return encodeRgbaToPngBytes(rgba, {
      width: targetW,
      height: targetH,
      crc32: this.options.crc32
    })
  }

  getTabState(tabId: string): PerTab3DState {
    return this.tabCache.get(tabId)
  }

  setTabState(tabId: string, patch: Partial<PerTab3DState>): PerTab3DState {
    return this.tabCache.set(tabId, patch)
  }

  releaseTabState(tabId: string): void {
    this.tabCache.release(tabId)
  }

  clearProjectTextures(projectId?: string): void {
    this.textureCache.clearProject(projectId)
  }

  onContextEvent(listener: (event: WebGLContextEventKind) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getStats(): WebGLHostStats {
    return {
      rendererCreated: this.renderer !== null,
      contextLost: this.contextLost,
      cachedTabs: this.tabCache.size,
      gpuTextureCount: this.textureCache.count,
      gpuTextureBytes: this.textureCache.bytes
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.handleContextLost)
      this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored)
      this.canvas.remove()
    }
    this.renderer?.dispose()
    this.renderer = null
    this.canvas = null
    this.textureCache.dispose()
    this.tabCache.clear()
    this.listeners.clear()
  }

  ensureRenderer(): THREE.WebGLRenderer | null {
    if (this.disposed) return null
    if (this.renderer) return this.renderer
    if (typeof document === 'undefined') return null
    const canvas = document.createElement('canvas')
    canvas.style.display = 'block'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.addEventListener('webglcontextlost', this.handleContextLost)
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored)
    this.canvas = canvas
    const factory = this.options.createRenderer ?? defaultCreateRenderer
    this.renderer = factory(canvas)
    return this.renderer
  }
}

/** 创建窗口级单 WebGLRenderer 宿主实例。 */
export function createWebGLRendererHost(
  options: WebGLRendererHostOptions = {}
): ExtendedWebGLRendererHost {
  return new SingleWebGLRendererHost(options)
}
