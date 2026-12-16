/** 画布截屏与框选区域裁剪：导出整图或局部区域 PNG，计算命中控件并在退出/卸载时释放拖拽监听。 */
import { computed, onBeforeUnmount, onMounted, ref, type Ref } from 'vue'
import type {
  JsonUiSceneNode,
  JsonUiSceneView
} from '../../../../../../../shared/dto/studio-editor'
import type { EditorAgentAttachment } from '../../../agent/adapter'

export interface LogicalRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

function normalizeRect(opts: {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly maxW: number
  readonly maxH: number
}): LogicalRect {
  const left = Math.max(0, Math.min(opts.maxW, Math.min(opts.x1, opts.x2)))
  const top = Math.max(0, Math.min(opts.maxH, Math.min(opts.y1, opts.y2)))
  const right = Math.max(0, Math.min(opts.maxW, Math.max(opts.x1, opts.x2)))
  const bottom = Math.max(0, Math.min(opts.maxH, Math.max(opts.y1, opts.y2)))
  return {
    x: Math.round(left),
    y: Math.round(top),
    w: Math.round(right - left),
    h: Math.round(bottom - top)
  }
}

function findHitNodesInRect(
  nodes: readonly JsonUiSceneNode[],
  rect: LogicalRect
): readonly string[] {
  const rx2 = rect.x + rect.w
  const ry2 = rect.y + rect.h
  const hits: string[] = []
  const seen = new Set<string>()
  for (const n of nodes) {
    if (!n.visible || n.type === 'screen') continue
    const [nx, ny, nw, nh] = n.rect
    if (nw <= 0 || nh <= 0) continue
    const overlaps = nx < rx2 && nx + nw > rect.x && ny < ry2 && ny + nh > rect.y
    if (overlaps && !seen.has(n.name)) {
      seen.add(n.name)
      hits.push(n.name)
    }
  }
  return hits.slice(0, 24)
}

export function captureCanvasFull(
  canvas: HTMLCanvasElement | null,
  scene: JsonUiSceneView | null
): {
  readonly dataUrl: string
  readonly base64: string
  readonly width: number
  readonly height: number
} | null {
  if (!canvas || !scene || canvas.width <= 0 || canvas.height <= 0) return null
  const dataUrl = canvas.toDataURL('image/png')
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '')
  return { dataUrl, base64, width: scene.width, height: scene.height }
}

function captureCanvasRegion(opts: {
  readonly canvas: HTMLCanvasElement | null
  readonly scene: JsonUiSceneView | null
  readonly rect: LogicalRect
  readonly seq: number
  readonly label: string
}): EditorAgentAttachment | null {
  const { canvas, scene, rect, seq, label } = opts
  if (!canvas || !scene || rect.w < 6 || rect.h < 6) return null
  const sx = (rect.x / scene.width) * canvas.width
  const sy = (rect.y / scene.height) * canvas.height
  const sw = Math.max(1, (rect.w / scene.width) * canvas.width)
  const sh = Math.max(1, (rect.h / scene.height) * canvas.height)
  const out = document.createElement('canvas')
  out.width = Math.max(1, Math.round(sw))
  out.height = Math.max(1, Math.round(sh))
  const ctx = out.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height)
  const dataUrl = out.toDataURL('image/png')
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '')
  return {
    id: `region_${Date.now()}_${seq}`,
    kind: 'image',
    label,
    width: rect.w,
    height: rect.h,
    dataUrl,
    base64,
    hitNodes: findHitNodesInRect(scene.nodes, rect)
  }
}

interface MarqueeInput {
  readonly canvasRef: Ref<HTMLCanvasElement | null>
  readonly overlayRef: Ref<HTMLDivElement | null>
  readonly getScene: () => JsonUiSceneView | null
  readonly getZoom: () => number
  readonly isCaptureMode: () => boolean
  readonly formatRegionLabel: (params: {
    readonly seq: number
    readonly w: number
    readonly h: number
  }) => string
  readonly onCapture: (att: EditorAgentAttachment) => void
  readonly onExit: () => void
}

interface MarqueeSessionState {
  readonly marqueeRect: Ref<LogicalRect | null>
  readonly nextSeq: () => number
  readonly setCleanup: (fn: (() => void) | null) => void
}

function beginMarqueeSession(input: MarqueeInput, state: MarqueeSessionState, e: MouseEvent): void {
  const b = input.overlayRef.value?.getBoundingClientRect()
  const scene = input.getScene()
  if (!b || !scene) return
  const zoom = input.getZoom()
  const sx = (e.clientX - b.left) / zoom
  const sy = (e.clientY - b.top) / zoom
  state.marqueeRect.value = normalizeRect({
    x1: sx,
    y1: sy,
    x2: sx,
    y2: sy,
    maxW: scene.width,
    maxH: scene.height
  })
  const onMove = (ev: MouseEvent): void => {
    const cx = (ev.clientX - b.left) / zoom
    const cy = (ev.clientY - b.top) / zoom
    state.marqueeRect.value = normalizeRect({
      x1: sx,
      y1: sy,
      x2: cx,
      y2: cy,
      maxW: scene.width,
      maxH: scene.height
    })
  }
  const detach = (): void => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    state.setCleanup(null)
  }
  const onUp = (): void => {
    detach()
    const rect = state.marqueeRect.value
    state.marqueeRect.value = null
    if (rect && rect.w >= 8 && rect.h >= 8) {
      const seq = state.nextSeq()
      const item = captureCanvasRegion({
        canvas: input.canvasRef.value,
        scene: input.getScene(),
        rect,
        seq,
        label: input.formatRegionLabel({ seq, w: rect.w, h: rect.h })
      })
      if (item) input.onCapture(item)
    }
    input.onExit()
  }
  state.setCleanup(() => {
    detach()
    state.marqueeRect.value = null
  })
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

export function useCanvasMarqueeCapture(input: MarqueeInput) {
  const marqueeRect = ref<LogicalRect | null>(null)
  const marqueeTag = computed(() =>
    marqueeRect.value ? `${marqueeRect.value.w}×${marqueeRect.value.h}` : ''
  )
  let seq = 0
  let activeCleanup: (() => void) | null = null
  const nextSeq = () => {
    seq += 1
    return seq
  }
  const setCleanup = (fn: (() => void) | null): void => {
    activeCleanup = fn
  }
  const onEscape = (e: KeyboardEvent): void => {
    if (input.isCaptureMode() && e.key === 'Escape') {
      activeCleanup?.()
      marqueeRect.value = null
      input.onExit()
    }
  }
  onMounted(() => window.addEventListener('keydown', onEscape))
  onBeforeUnmount(() => {
    activeCleanup?.()
    window.removeEventListener('keydown', onEscape)
  })

  return {
    marqueeRect,
    marqueeTag,
    startMarquee: (e: MouseEvent) => {
      activeCleanup?.()
      beginMarqueeSession(input, { marqueeRect, nextSeq, setCleanup }, e)
    }
  }
}
