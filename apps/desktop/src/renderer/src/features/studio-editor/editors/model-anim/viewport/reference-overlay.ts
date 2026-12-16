/** 参考图与参考视频叠放控制器：处理视角绑定、透明度/缩放/偏移与时间轴同步。 */
import type { ReferenceImageConfig, ReferenceVideoConfig } from '../rendering/types'

interface OverlayTransformStyle {
  readonly opacity: number
  readonly transform: string
  readonly pointerEvents: 'none' | 'auto'
}

export function isAllowedReferenceMediaSrc(src: string): boolean {
  const trimmed = src.trim()
  return (
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('file://')
  )
}

export function filterImagesForViewport(
  images: readonly ReferenceImageConfig[],
  viewportId: string
): readonly ReferenceImageConfig[] {
  return images.filter(
    (img) => img.visible && (img.viewportId === 'all' || img.viewportId === viewportId)
  )
}

export function computeOverlayStyle(
  config: Pick<ReferenceImageConfig, 'opacity' | 'scale' | 'offsetX' | 'offsetY'> & {
    readonly locked?: boolean
  }
): OverlayTransformStyle {
  const opacity = Math.max(0, Math.min(1, config.opacity))
  const scale = Math.max(0.05, Math.min(10, config.scale))
  return {
    opacity,
    transform: `translate(${config.offsetX}px, ${config.offsetY}px) scale(${scale})`,
    pointerEvents: config.locked ? 'none' : 'auto'
  }
}

interface VideoTimelineSyncOptions {
  readonly timelineTime: number
  readonly timelinePlaying: boolean
  readonly driftThresholdSec?: number
}

function applyVideoPlayState(videoEl: HTMLVideoElement, shouldPlay: boolean): void {
  if (shouldPlay && videoEl.paused) {
    void videoEl.play().catch(() => {})
  } else if (!shouldPlay && !videoEl.paused) {
    videoEl.pause()
  }
}

/** 同步参考视频时间与播放态，仅在偏差超过阈值时寻址以避免画面卡顿。 */
export function syncReferenceVideoElement(
  videoEl: HTMLVideoElement,
  config: ReferenceVideoConfig,
  sync: VideoTimelineSyncOptions
): void {
  const rate = Math.max(0.1, Math.min(4, config.playbackRate || 1))
  if (Math.abs(videoEl.playbackRate - rate) > 0.001) {
    videoEl.playbackRate = rate
  }
  if (!config.syncWithTimeline) {
    applyVideoPlayState(videoEl, config.playing)
    return
  }
  const targetTime = Math.max(0, sync.timelineTime * rate)
  const threshold = sync.driftThresholdSec ?? 0.04
  if (Math.abs(videoEl.currentTime - targetTime) > threshold) {
    videoEl.currentTime = targetTime
  }
  applyVideoPlayState(videoEl, sync.timelinePlaying && config.playing)
}
