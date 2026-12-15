/** 媒体编码统一出口：提供离屏帧采样与 Clean-room PNG/APNG/GIF89a 编码。 */
import type * as THREE from 'three'
import { encodeApngBytes, encodeRgbaToPngBytes, type MediaFrameInput } from './apng-encoder'
import { createReusableFboSession } from '../fbo-readback'
import { encodeGifBytes } from './gif-encoder'
import type { RecordFormat, RecordOptions, ViewportRenderPass } from '../types'

export { encodeApngBytes, encodeRgbaToPngBytes }
export { encodeGifBytes }

interface TimelineRecordContext {
  readonly renderer: THREE.WebGLRenderer
  readonly width: number
  readonly height: number
  readonly stepFrame: (timeSeconds: number) => readonly ViewportRenderPass[]
  readonly crc32?: (buf: Uint8Array) => number
}

interface EncodedMediaResult {
  readonly format: RecordFormat
  readonly bytes: Uint8Array
  readonly frameCount: number
  readonly width: number
  readonly height: number
}

/** 按指定帧率与时长步进动画，通过 FBO 回读并编码为 APNG 或 GIF89a。 */
export async function recordAnimationMedia(
  context: TimelineRecordContext,
  options: RecordOptions
): Promise<EncodedMediaResult> {
  const fps = Math.max(1, Math.min(60, Math.round(options.fps)))
  const duration = Math.max(1 / fps, options.duration)
  const startTime = options.startTime ?? 0
  const width = Math.max(1, Math.round(options.width ?? context.width))
  const height = Math.max(1, Math.round(options.height ?? context.height))
  const frameCount = Math.max(1, Math.round(duration * fps))
  const delayMs = 1000 / fps
  const frames: MediaFrameInput[] = []
  const fboSession = createReusableFboSession()

  try {
    for (let i = 0; i < frameCount; i++) {
      const t = startTime + i / fps
      const passes = context.stepFrame(t)
      const rgba = fboSession.capture(context.renderer, passes, {
        width,
        height,
        transparentBackground: options.transparentBackground ?? true
      })
      frames.push({ rgba, delayMs })
    }
  } finally {
    fboSession.dispose()
  }

  const bytes =
    options.format === 'gif'
      ? encodeGifBytes(frames, { width, height, loopCount: options.loopCount })
      : await encodeApngBytes(frames, {
          width,
          height,
          loopCount: options.loopCount,
          crc32: context.crc32
        })
  return { format: options.format, bytes, frameCount, width, height }
}
