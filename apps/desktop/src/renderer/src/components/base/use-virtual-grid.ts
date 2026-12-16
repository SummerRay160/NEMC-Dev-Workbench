/** 无域依赖的通用虚拟滚动网格计算与视口窗口 Composable。 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type ComputedRef, type Ref } from 'vue'

export interface VirtualGridWindow {
  readonly cols: number
  readonly startIndex: number
  readonly endIndex: number
  readonly topPad: number
  readonly bottomPad: number
}

export interface VirtualGridOptions {
  readonly tileMinWidth?: number
  readonly tileGap?: number
  readonly tilePad?: number
  readonly tileRowHeight?: number
  readonly overscanRows?: number
  readonly fixedCols?: number
  readonly defaultWidth?: number
  readonly defaultHeight?: number
}

const DEFAULT_TILE_MIN_W = 240
const DEFAULT_TILE_GAP = 8
const DEFAULT_TILE_PAD = 20
const DEFAULT_TILE_ROW_H = 56
const DEFAULT_OVERSCAN_ROWS = 3

function resolveGridCols(input: {
  readonly width: number
  readonly tileMinW: number
  readonly tileGap: number
  readonly tilePad: number
  readonly fixedCols?: number
}): number {
  const usableW = Math.max(input.tileMinW, input.width - input.tilePad)
  const responsiveMaxCols = Math.max(
    1,
    Math.floor((usableW + input.tileGap) / (input.tileMinW + input.tileGap))
  )
  if (
    typeof input.fixedCols === 'number' &&
    Number.isFinite(input.fixedCols) &&
    input.fixedCols >= 1
  ) {
    return Math.max(1, Math.min(Math.floor(input.fixedCols), responsiveMaxCols))
  }
  return responsiveMaxCols
}

export function computeVirtualGridWindow(input: {
  readonly total: number
  readonly width: number
  readonly height: number
  readonly scrollTop: number
  readonly options?: VirtualGridOptions
}): VirtualGridWindow {
  const opts = input.options
  const tileMinW = opts?.tileMinWidth ?? DEFAULT_TILE_MIN_W
  const tileGap = opts?.tileGap ?? DEFAULT_TILE_GAP
  const tilePad = opts?.tilePad ?? DEFAULT_TILE_PAD
  const tileRowH = opts?.tileRowHeight ?? DEFAULT_TILE_ROW_H
  const overscan = opts?.overscanRows ?? DEFAULT_OVERSCAN_ROWS
  const stride = tileRowH + tileGap
  const cols = resolveGridCols({
    width: input.width,
    tileMinW,
    tileGap,
    tilePad,
    fixedCols: opts?.fixedCols
  })
  const totalRows = Math.ceil(input.total / cols)
  const firstRow = Math.max(0, Math.floor(input.scrollTop / stride) - overscan)
  const visibleRows = Math.ceil(Math.max(200, input.height) / stride) + overscan * 2
  const endRow = Math.min(totalRows, firstRow + visibleRows)
  return {
    cols,
    startIndex: firstRow * cols,
    endIndex: Math.min(input.total, endRow * cols),
    topPad: firstRow * stride,
    bottomPad: Math.max(0, (totalRows - endRow) * stride)
  }
}

export function useVirtualGrid<T>(
  items: ComputedRef<readonly T[]> | Ref<readonly T[]>,
  resetSources: readonly Ref<unknown>[],
  options?: VirtualGridOptions | ComputedRef<VirtualGridOptions>
) {
  const defaultW =
    (options && 'value' in options ? options.value.defaultWidth : options?.defaultWidth) ?? 800
  const defaultH =
    (options && 'value' in options ? options.value.defaultHeight : options?.defaultHeight) ?? 320
  const containerRef = ref<HTMLDivElement | null>(null)
  const viewportW = ref(defaultW)
  const viewportH = ref(defaultH)
  const scrollTop = ref(0)

  const gridWin = computed(() =>
    computeVirtualGridWindow({
      total: items.value.length,
      width: viewportW.value,
      height: viewportH.value,
      scrollTop: scrollTop.value,
      options: options && 'value' in options ? options.value : options
    })
  )
  const visibleItems = computed(() =>
    items.value.slice(gridWin.value.startIndex, gridWin.value.endIndex)
  )

  function syncViewport(): void {
    const el = containerRef.value
    if (!el) return
    viewportW.value = el.clientWidth || defaultW
    viewportH.value = el.clientHeight || defaultH
  }

  watch(resetSources, () => {
    scrollTop.value = 0
    if (containerRef.value) containerRef.value.scrollTop = 0
  })

  let observer: ResizeObserver | null = null
  watch(
    containerRef,
    (el) => {
      observer?.disconnect()
      observer =
        el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncViewport) : null
      if (el) {
        observer?.observe(el)
        syncViewport()
      }
    },
    { flush: 'post' }
  )
  onMounted(syncViewport)
  onBeforeUnmount(() => observer?.disconnect())

  return {
    containerRef,
    gridWin,
    visibleItems,
    onScroll: (e: Event): void => {
      scrollTop.value = (e.target as HTMLElement).scrollTop
    }
  }
}
