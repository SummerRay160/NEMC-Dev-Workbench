import { onBeforeUnmount, onMounted, type Ref } from 'vue'

/** 高度变化小于这个值时不做过渡 (避免细微抖动反复触发)。 */
const MIN_DELTA = 2

/** 宽度发生变化时视为窗口或侧栏缩放导致的折行，直接对齐高度而不播放高度补间。 */
export function isWidthDrivenResize(prevWidth: number, nextWidth: number): boolean {
  return prevWidth >= 0 && Math.abs(nextWidth - prevWidth) >= 1
}

/** 从旧高度过渡到新高度的关键帧；变化太小时为 null。过渡期间裁剪溢出，结束后恢复。 */
export function heightFrames(from: number, to: number): Keyframe[] | null {
  if (Math.abs(to - from) < MIN_DELTA) return null
  return [
    { height: `${from}px`, overflow: 'clip' },
    { height: `${to}px`, overflow: 'clip' }
  ]
}

const msOf = (value: string, fallback: number): number => parseFloat(value) || fallback

/**
 * 外框高度跟随内层内容平滑过渡：内层尺寸变化时，用 Web Animations 把外框从旧高度过渡到新高度。
 * 仅在宽度不变 (内容切换) 时过渡，窗口缩放或侧栏展收时立即贴合，避免整页反复重排。
 */
export function useHeightTween(outer: Ref<HTMLElement | null>, inner: Ref<HTMLElement | null>) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  let lastHeight = -1
  let lastWidth = -1
  let running: Animation | null = null
  let observer: ResizeObserver | null = null

  function onResize(): void {
    const box = outer.value
    const content = inner.value
    if (!box || !content) return
    const nextWidth = content.offsetWidth
    const nextHeight = content.offsetHeight
    if (isWidthDrivenResize(lastWidth, nextWidth)) {
      lastWidth = nextWidth
      lastHeight = nextHeight
      running?.cancel()
      running = null
      return
    }
    const from = running ? box.getBoundingClientRect().height : lastHeight
    lastWidth = nextWidth
    lastHeight = nextHeight
    running?.cancel()
    running = null
    const frames = from < 0 || reduced.matches ? null : heightFrames(from, nextHeight)
    if (!frames) return
    const style = getComputedStyle(box)
    const animation = box.animate(frames, {
      duration: msOf(style.getPropertyValue('--nw-dur'), 200),
      easing: style.getPropertyValue('--nw-ease-out').trim() || 'ease-out'
    })
    running = animation
    animation.onfinish = () => {
      if (running === animation) running = null
    }
  }

  onMounted(() => {
    if (!inner.value) return
    lastWidth = inner.value.offsetWidth
    lastHeight = inner.value.offsetHeight
    observer = new ResizeObserver(onResize)
    observer.observe(inner.value)
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    running?.cancel()
  })
}
