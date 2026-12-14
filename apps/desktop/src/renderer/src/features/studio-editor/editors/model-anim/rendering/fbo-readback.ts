/** 离屏 FBO 像素回读管线：执行 WebGL Y 轴行翻转与逆预乘 Alpha 还原为直通 RGBA。 */
import * as THREE from 'three'
import type { ViewportRenderPass } from './types'

export interface FboCaptureOptions {
  readonly width: number
  readonly height: number
  readonly transparentBackground?: boolean
}

function unpremultiplyChannel(value: number, alpha: number): number {
  return Math.min(255, Math.round((value * 255) / alpha))
}

function copyUnpremultipliedPixel(
  src: Uint8Array,
  dst: Uint8Array,
  offsets: { readonly s: number; readonly d: number }
): void {
  const a = src[offsets.s + 3] ?? 0
  if (a === 0) {
    dst[offsets.d] = 0
    dst[offsets.d + 1] = 0
    dst[offsets.d + 2] = 0
    dst[offsets.d + 3] = 0
    return
  }
  if (a < 255) {
    dst[offsets.d] = unpremultiplyChannel(src[offsets.s] ?? 0, a)
    dst[offsets.d + 1] = unpremultiplyChannel(src[offsets.s + 1] ?? 0, a)
    dst[offsets.d + 2] = unpremultiplyChannel(src[offsets.s + 2] ?? 0, a)
    dst[offsets.d + 3] = a
    return
  }
  dst[offsets.d] = src[offsets.s] ?? 0
  dst[offsets.d + 1] = src[offsets.s + 1] ?? 0
  dst[offsets.d + 2] = src[offsets.s + 2] ?? 0
  dst[offsets.d + 3] = 255
}

export function flipAndUnpremultiplyInto(
  src: Uint8Array,
  dst: Uint8Array,
  dims: { readonly width: number; readonly height: number; readonly skipUnpremultiply?: boolean }
): Uint8Array {
  const { width, height, skipUnpremultiply } = dims
  if (width <= 0 || height <= 0) {
    throw new RangeError(`无效的像素缓冲尺寸：${width}x${height}`)
  }
  const stride = width * 4
  const expected = stride * height
  if (src.byteLength < expected) {
    throw new RangeError(`像素缓冲长度不足：期望 ${expected}，实际 ${src.byteLength}`)
  }
  if (skipUnpremultiply) {
    for (let srcY = 0; srcY < height; srcY++) {
      const srcRow = srcY * stride
      const dstRow = (height - 1 - srcY) * stride
      dst.set(src.subarray(srcRow, srcRow + stride), dstRow)
    }
    return dst
  }
  for (let srcY = 0; srcY < height; srcY++) {
    const srcRow = srcY * stride
    const dstRow = (height - 1 - srcY) * stride
    for (let x = 0; x < width; x++) {
      copyUnpremultipliedPixel(src, dst, { s: srcRow + x * 4, d: dstRow + x * 4 })
    }
  }
  return dst
}

/** 将 WebGLReadPixels 读出的底向上预乘缓冲转换为顶向下直通 RGBA。 */
export function flipAndUnpremultiplyRgba(
  src: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  if (width <= 0 || height <= 0) {
    throw new RangeError(`无效的像素缓冲尺寸：${width}x${height}`)
  }
  return flipAndUnpremultiplyInto(src, new Uint8Array(width * height * 4), { width, height })
}

function updatePassCameraAspect(camera: THREE.Camera, aspect: number): () => void {
  if (camera instanceof THREE.PerspectiveCamera) {
    const prev = camera.aspect
    camera.aspect = aspect
    camera.updateProjectionMatrix()
    return () => {
      camera.aspect = prev
      camera.updateProjectionMatrix()
    }
  }
  if (camera instanceof THREE.OrthographicCamera) {
    const prevL = camera.left
    const prevR = camera.right
    const halfH = (camera.top - camera.bottom) * 0.5
    const center = (prevL + prevR) * 0.5
    camera.left = center - halfH * aspect
    camera.right = center + halfH * aspect
    camera.updateProjectionMatrix()
    return () => {
      camera.left = prevL
      camera.right = prevR
      camera.updateProjectionMatrix()
    }
  }
  return () => {}
}

interface RendererSnapshot {
  readonly target: THREE.WebGLRenderTarget | null
  readonly scissorTest: boolean
  readonly clearColor: THREE.Color
  readonly clearAlpha: number
  readonly viewport: THREE.Vector4
  readonly scissor: THREE.Vector4
}

function saveRendererSnapshot(renderer: THREE.WebGLRenderer): RendererSnapshot {
  const clearColor = new THREE.Color()
  renderer.getClearColor(clearColor)
  const viewport = new THREE.Vector4()
  renderer.getViewport(viewport)
  const scissor = new THREE.Vector4()
  renderer.getScissor(scissor)
  return {
    target: renderer.getRenderTarget(),
    scissorTest: renderer.getScissorTest(),
    clearColor,
    clearAlpha: renderer.getClearAlpha(),
    viewport,
    scissor
  }
}

function restoreRendererSnapshot(renderer: THREE.WebGLRenderer, snap: RendererSnapshot): void {
  renderer.setRenderTarget(snap.target)
  renderer.setClearColor(snap.clearColor, snap.clearAlpha)
  renderer.setViewport(snap.viewport)
  renderer.setScissor(snap.scissor)
  renderer.setScissorTest(snap.scissorTest)
}

function renderPassList(
  renderer: THREE.WebGLRenderer,
  passes: readonly ViewportRenderPass[]
): void {
  for (const pass of passes) {
    const px = Math.round(pass.x)
    const py = Math.round(pass.y)
    const pw = Math.max(1, Math.round(pass.width))
    const ph = Math.max(1, Math.round(pass.height))
    renderer.setViewport(px, py, pw, ph)
    renderer.setScissor(px, py, pw, ph)
    renderer.setScissorTest(true)
    const restoreCamera = updatePassCameraAspect(pass.camera, pw / ph)
    try {
      if (pass.clear) renderer.clear(true, true, false)
      renderer.render(pass.scene, pass.camera)
    } finally {
      restoreCamera()
    }
  }
}

export interface ReusableFboSession {
  capture(
    renderer: THREE.WebGLRenderer,
    passes: readonly ViewportRenderPass[],
    options: FboCaptureOptions
  ): Uint8Array
  dispose(): void
}

function createRenderTarget(width: number, height: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    colorSpace: THREE.SRGBColorSpace,
    depthBuffer: true,
    stencilBuffer: false,
    samples: 0
  })
}

function captureIntoTarget(opts: {
  readonly renderer: THREE.WebGLRenderer
  readonly target: THREE.WebGLRenderTarget
  readonly passes: readonly ViewportRenderPass[]
  readonly width: number
  readonly height: number
  readonly transparentBackground: boolean
  readonly raw: Uint8Array
  readonly out: Uint8Array
}): Uint8Array {
  const { renderer, target, passes, width, height, raw, out } = opts
  const snap = saveRendererSnapshot(renderer)
  try {
    renderer.setRenderTarget(target)
    if (opts.transparentBackground) renderer.setClearColor(0x000000, 0)
    renderer.setScissorTest(false)
    renderer.setViewport(0, 0, width, height)
    renderer.clear(true, true, true)
    renderPassList(renderer, passes)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, raw)
    return flipAndUnpremultiplyInto(raw, out, { width, height })
  } finally {
    restoreRendererSnapshot(renderer, snap)
  }
}

/** 创建可复用单个 WebGLRenderTarget 与像素缓冲的离屏回读会话，适合多格 Contact Sheet。 */
export function createReusableFboSession(): ReusableFboSession {
  let target: THREE.WebGLRenderTarget | null = null
  let targetW = 0
  let targetH = 0
  let raw: Uint8Array | null = null
  let out: Uint8Array | null = null
  return {
    capture(renderer, passes, options): Uint8Array {
      const width = Math.max(1, Math.round(options.width))
      const height = Math.max(1, Math.round(options.height))
      if (!target || targetW !== width || targetH !== height) {
        target?.dispose()
        target = createRenderTarget(width, height)
        targetW = width
        targetH = height
        raw = new Uint8Array(width * height * 4)
        out = new Uint8Array(width * height * 4)
      }
      return captureIntoTarget({
        renderer,
        target,
        passes,
        width,
        height,
        transparentBackground: Boolean(options.transparentBackground),
        raw: raw ?? new Uint8Array(width * height * 4),
        out: out ?? new Uint8Array(width * height * 4)
      })
    },
    dispose(): void {
      target?.dispose()
      target = null
      raw = null
      out = null
      targetW = 0
      targetH = 0
    }
  }
}

/** 离屏渲染多个视口通道至 WebGLRenderTarget，回读并输出直通 RGBA 像素。 */
export function captureRenderPassesRgba(
  renderer: THREE.WebGLRenderer,
  passes: readonly ViewportRenderPass[],
  options: FboCaptureOptions
): Uint8Array {
  const width = Math.max(1, Math.round(options.width))
  const height = Math.max(1, Math.round(options.height))
  const target = createRenderTarget(width, height)
  const raw = new Uint8Array(width * height * 4)
  const out = new Uint8Array(width * height * 4)
  try {
    return captureIntoTarget({
      renderer,
      target,
      passes,
      width,
      height,
      transparentBackground: Boolean(options.transparentBackground),
      raw,
      out
    })
  } finally {
    target.dispose()
  }
}
