/** 项目资源抽屉的目录树构建、包对象语义分类映射与纹理路径提取辅助。 */
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type Component,
  type ComputedRef,
  type Ref
} from 'vue'
import {
  Box,
  Boxes,
  Braces,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  Film,
  GitBranch,
  Package,
  SlidersHorizontal,
  Sparkles,
  Type
} from 'lucide-vue-next'
import type {
  ProjectAssetCategory,
  ProjectAssetEntry,
  ProjectAssetSemanticKind
} from '../../../../../shared/dto/studio-editor'

export type AssetBrowseMode = 'type' | 'dir'
export type AssetFilterCat = 'all' | 'model_anim' | ProjectAssetCategory

export const ASSET_KIND_ICONS: Readonly<Record<ProjectAssetSemanticKind, Component>> = {
  ui: FileJson,
  model: Box,
  animation: Film,
  animation_controller: GitBranch,
  entity: Sparkles,
  attachable: Package,
  bbmodel: Boxes,
  texture: FileImage,
  texture_meta: SlidersHorizontal,
  font: Type,
  script: FileCode2,
  json: Braces,
  other: FileText
}

export const ASSET_KIND_COLOR: Readonly<Record<ProjectAssetSemanticKind, string>> = {
  ui: 'var(--nw-primary)',
  model: 'var(--nw-cyan)',
  animation: 'var(--nw-purple)',
  animation_controller: 'var(--nw-purple)',
  entity: 'var(--nw-info)',
  attachable: 'var(--nw-info)',
  bbmodel: 'var(--nw-cyan)',
  texture: 'var(--nw-cyan)',
  texture_meta: 'var(--nw-gold)',
  font: 'var(--nw-purple)',
  script: 'var(--nw-info)',
  json: 'var(--nw-gold)',
  other: 'var(--nw-text-3)'
}

const MODEL_ANIM_KINDS: ReadonlySet<ProjectAssetSemanticKind> = new Set([
  'model',
  'animation',
  'animation_controller',
  'entity',
  'attachable',
  'bbmodel'
])

export function resolveDrawerBucket(file: ProjectAssetEntry): Exclude<AssetFilterCat, 'all'> {
  if (file.assetKind === 'ui') return 'ui'
  if (MODEL_ANIM_KINDS.has(file.assetKind)) return 'model_anim'
  if (file.assetKind === 'texture' || file.assetKind === 'texture_meta') return 'texture'
  return file.category
}

export function matchesCategoryFilter(file: ProjectAssetEntry, filter: AssetFilterCat): boolean {
  if (filter === 'all') return true
  return resolveDrawerBucket(file) === filter
}

export function openHintKeyForAsset(file: ProjectAssetEntry): string | null {
  if (!file.openableInStudio) return null
  if (file.assetKind === 'ui') return 'studioEditor.drawer.openUiHint'
  if (file.assetKind === 'texture' || file.assetKind === 'texture_meta') {
    return 'studioEditor.drawer.openTextureHint'
  }
  return 'studioEditor.drawer.openModelHint'
}

export function packLabelKey(packKind: ProjectAssetEntry['packKind']): string {
  if (packKind === 'behavior') return 'studioEditor.drawer.packBehavior'
  if (packKind === 'resource') return 'studioEditor.drawer.packResource'
  return 'studioEditor.drawer.packProject'
}

export interface AssetDirNode {
  readonly path: string
  readonly name: string
  readonly depth: number
  readonly count: number
}

export function buildDirectoryTree(files: readonly ProjectAssetEntry[]): AssetDirNode[] {
  const counts = new Map<string, number>()
  for (const file of files) {
    if (!file.dir) continue
    const parts = file.dir.split('/').filter(Boolean)
    let cur = ''
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part
      counts.set(cur, (counts.get(cur) ?? 0) + 1)
    }
  }
  const sorted = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  return sorted.map(([path, count]) => {
    const parts = path.split('/')
    return {
      path,
      name: parts[parts.length - 1] ?? path,
      depth: parts.length - 1,
      count
    }
  })
}

export function matchesDirectory(fileDir: string, selectedDir: string): boolean {
  if (!selectedDir) return true
  return fileDir === selectedDir || fileDir.startsWith(`${selectedDir}/`)
}

export function textureRefOf(relativePath: string): string | null {
  const norm = relativePath.replaceAll('\\', '/')
  const idx = norm.toLowerCase().indexOf('textures/')
  if (idx < 0) return null
  return norm.slice(idx).replace(/\.[^/.]+$/, '')
}

export function buildFileMenuOptions(
  file: ProjectAssetEntry | null,
  t: (key: string) => string
): Array<{ readonly key: string; readonly label: string }> {
  if (!file) return []
  const opts: Array<{ readonly key: string; readonly label: string }> = []
  if (file.openableInStudio) {
    opts.push({ key: 'openEditor', label: t('studioEditor.drawer.ctxOpenEditor') })
  }
  opts.push(
    { key: 'sendToAgent', label: t('studioEditor.agentChat.sendToAgent') },
    { key: 'openExternal', label: t('studioEditor.drawer.ctxOpenExternal') },
    { key: 'reveal', label: t('studioEditor.drawer.ctxReveal') },
    { key: 'copyRelPath', label: t('studioEditor.drawer.ctxCopyRelPath') }
  )
  if (file.category === 'texture' && textureRefOf(file.relativePath)) {
    opts.push({ key: 'copyTex', label: t('studioEditor.drawer.ctxCopyTextureRef') })
  }
  return opts
}

interface VirtualGridWindow {
  readonly cols: number
  readonly startIndex: number
  readonly endIndex: number
  readonly topPad: number
  readonly bottomPad: number
}

const TILE_MIN_W = 240
const TILE_GAP = 8
const TILE_PAD = 20
const TILE_ROW_H = 56
const TILE_STRIDE = TILE_ROW_H + TILE_GAP
const OVERSCAN_ROWS = 3

export function computeVirtualGridWindow(input: {
  readonly total: number
  readonly width: number
  readonly height: number
  readonly scrollTop: number
}): VirtualGridWindow {
  const usableW = Math.max(TILE_MIN_W, input.width - TILE_PAD)
  const cols = Math.max(1, Math.floor((usableW + TILE_GAP) / (TILE_MIN_W + TILE_GAP)))
  const totalRows = Math.ceil(input.total / cols)
  const firstRow = Math.max(0, Math.floor(input.scrollTop / TILE_STRIDE) - OVERSCAN_ROWS)
  const visibleRows = Math.ceil(Math.max(200, input.height) / TILE_STRIDE) + OVERSCAN_ROWS * 2
  const endRow = Math.min(totalRows, firstRow + visibleRows)
  return {
    cols,
    startIndex: firstRow * cols,
    endIndex: Math.min(input.total, endRow * cols),
    topPad: firstRow * TILE_STRIDE,
    bottomPad: Math.max(0, (totalRows - endRow) * TILE_STRIDE)
  }
}

export function useVirtualGrid<T>(
  items: ComputedRef<readonly T[]>,
  resetSources: readonly Ref<unknown>[]
) {
  const containerRef = ref<HTMLDivElement | null>(null)
  const viewportW = ref(800)
  const viewportH = ref(320)
  const scrollTop = ref(0)

  const gridWin = computed(() =>
    computeVirtualGridWindow({
      total: items.value.length,
      width: viewportW.value,
      height: viewportH.value,
      scrollTop: scrollTop.value
    })
  )
  const visibleItems = computed(() =>
    items.value.slice(gridWin.value.startIndex, gridWin.value.endIndex)
  )

  function syncViewport(): void {
    const el = containerRef.value
    if (!el) return
    viewportW.value = el.clientWidth || 800
    viewportH.value = el.clientHeight || 320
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
      observer = el ? new ResizeObserver(syncViewport) : null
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
