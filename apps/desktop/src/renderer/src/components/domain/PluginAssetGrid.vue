<script setup lang="ts">
/** 纯展示插件项目资产网格：虚拟滚动复用、分类筛选与原生光栅图按需缩略图预览。 */
import { computed, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Box,
  Boxes,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  Film,
  Gem,
  Package,
  Search,
  Sparkles
} from 'lucide-vue-next'
import { NInput, NTag, NTooltip } from 'naive-ui'
import {
  PLUGIN_PROJECT_ASSET_CATEGORIES,
  type PluginProjectAssetCategory,
  type PluginProjectAssetEntry
} from '@workbench/plugin-contract'
import EmptyState from '../base/EmptyState.vue'
import FilterChip from '../base/FilterChip.vue'
import LoadingSkeleton from '../base/LoadingSkeleton.vue'
import { useVirtualGrid, type VirtualGridOptions } from '../base/use-virtual-grid'

const props = withDefaults(
  defineProps<{
    assets: readonly PluginProjectAssetEntry[]
    mediaUrls?: Readonly<Record<string, string>>
    categories?: readonly PluginProjectAssetCategory[]
    selectedPath?: string | null
    columns?: number
    showFilter?: boolean
    showPreview?: boolean
    loading?: boolean
  }>(),
  {
    mediaUrls: () => ({}),
    categories: undefined,
    selectedPath: null,
    columns: undefined,
    showFilter: true,
    showPreview: true,
    loading: false
  }
)

const emit = defineEmits<{
  select: [asset: PluginProjectAssetEntry]
  visibleChange: [assets: readonly PluginProjectAssetEntry[]]
}>()

const { t } = useI18n()

const RASTER_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

const CATEGORY_ICONS: Readonly<Record<PluginProjectAssetCategory, Component>> = {
  textures: FileImage,
  models: Box,
  animations: Film,
  ui: FileJson,
  entities: Sparkles,
  items: Gem,
  blocks: Boxes,
  scripts: FileCode2,
  packs: Package,
  other: FileText
}

const CATEGORY_COLORS: Readonly<Record<PluginProjectAssetCategory, string>> = {
  textures: 'var(--nw-cyan)',
  models: 'var(--nw-cyan)',
  animations: 'var(--nw-purple)',
  ui: 'var(--nw-primary)',
  entities: 'var(--nw-info)',
  items: 'var(--nw-gold)',
  blocks: 'var(--nw-gold)',
  scripts: 'var(--nw-info)',
  packs: 'var(--nw-primary)',
  other: 'var(--nw-text-3)'
}

const activeCategory = ref<'all' | PluginProjectAssetCategory>('all')
const searchQuery = ref('')
const brokenPaths = ref<ReadonlySet<string>>(new Set())

watch(
  () => props.assets,
  () => {
    brokenPaths.value = new Set()
  }
)

const categoryPool = computed<readonly PluginProjectAssetCategory[]>(() =>
  props.categories && props.categories.length > 0
    ? props.categories
    : PLUGIN_PROJECT_ASSET_CATEGORIES
)

const categoryCounts = computed(() => {
  const counts = new Map<PluginProjectAssetCategory, number>()
  for (const asset of props.assets) {
    counts.set(asset.category, (counts.get(asset.category) ?? 0) + 1)
  }
  return counts
})

const visibleChips = computed(() =>
  categoryPool.value.filter(
    (cat) => activeCategory.value === cat || (categoryCounts.value.get(cat) ?? 0) > 0
  )
)

const filteredAssets = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  const allowedCats = props.categories?.length ? new Set(props.categories) : null
  return props.assets.filter((asset) => {
    if (allowedCats && !allowedCats.has(asset.category)) return false
    if (activeCategory.value !== 'all' && asset.category !== activeCategory.value) return false
    if (!query) return true
    return (
      asset.name.toLowerCase().includes(query) || asset.relativePath.toLowerCase().includes(query)
    )
  })
})

const resetKey = computed(
  () => `${activeCategory.value}:${searchQuery.value}:${props.assets.length}:${props.columns ?? 0}`
)

const gridOptions = computed<VirtualGridOptions>(() => ({
  tileMinWidth: 220,
  tileGap: 8,
  tilePad: 16,
  tileRowHeight: 60,
  overscanRows: 3,
  fixedCols: props.columns
}))

const { containerRef, gridWin, visibleItems, onScroll } = useVirtualGrid(
  filteredAssets,
  [resetKey],
  gridOptions
)

watch(
  visibleItems,
  (items) => {
    emit('visibleChange', items)
  },
  { immediate: true }
)

function packLabelKey(packKind: PluginProjectAssetEntry['packKind']): string {
  if (packKind === 'behavior') return 'plugins.assetGrid.packBehavior'
  if (packKind === 'resource') return 'plugins.assetGrid.packResource'
  return 'plugins.assetGrid.packProject'
}

function resolvedThumb(asset: PluginProjectAssetEntry): string {
  if (!props.showPreview) return ''
  if (!RASTER_EXTS.has(asset.ext.toLowerCase())) return ''
  if (brokenPaths.value.has(asset.relativePath)) return ''
  const url = props.mediaUrls[asset.relativePath]
  return typeof url === 'string' && url.startsWith('nw-media://') ? url : ''
}

function markBroken(relativePath: string): void {
  if (brokenPaths.value.has(relativePath)) return
  const next = new Set(brokenPaths.value)
  next.add(relativePath)
  brokenPaths.value = next
}
</script>

<template>
  <div class="asset-grid">
    <div v-if="showFilter" class="asset-grid__toolbar">
      <div class="asset-grid__chips">
        <FilterChip
          :label="t('plugins.assetGrid.allCategories')"
          :count="assets.length"
          :active="activeCategory === 'all'"
          @select="activeCategory = 'all'"
        />
        <FilterChip
          v-for="cat in visibleChips"
          :key="cat"
          :label="t(`plugins.assetGrid.categories.${cat}`)"
          :count="categoryCounts.get(cat) ?? 0"
          :active="activeCategory === cat"
          @select="activeCategory = cat"
        />
      </div>
      <div class="asset-grid__search-row">
        <NInput
          v-model:value="searchQuery"
          size="small"
          clearable
          class="asset-grid__search"
          :placeholder="t('plugins.assetGrid.searchPlaceholder')"
        >
          <template #prefix><Search :size="14" /></template>
        </NInput>
        <span class="asset-grid__count">
          {{ t('plugins.assetGrid.count', { n: filteredAssets.length }) }}
        </span>
      </div>
    </div>

    <div v-if="loading && assets.length === 0" class="asset-grid__skeleton">
      <LoadingSkeleton :count="4" :height="60" />
    </div>

    <div v-else ref="containerRef" class="asset-grid__scroll" @scroll.passive="onScroll">
      <div
        v-if="filteredAssets.length > 0"
        class="asset-grid__grid"
        :style="{
          gridTemplateColumns: `repeat(${gridWin.cols}, minmax(0, 1fr))`,
          paddingTop: `${gridWin.topPad + 4}px`,
          paddingBottom: `${gridWin.bottomPad + 4}px`
        }"
      >
        <NTooltip
          v-for="(asset, idx) in visibleItems"
          :key="asset.relativePath"
          placement="top"
          :delay="400"
        >
          <template #trigger>
            <button
              type="button"
              class="asset-tile nw-pressable nw-rise"
              :style="{ '--i': idx }"
              :class="{ 'is-active': selectedPath === asset.relativePath }"
              @click="emit('select', asset)"
            >
              <div class="asset-tile__preview">
                <img
                  v-if="resolvedThumb(asset)"
                  :src="resolvedThumb(asset)"
                  :alt="asset.name"
                  loading="lazy"
                  decoding="async"
                  class="asset-tile__thumb"
                  @error="markBroken(asset.relativePath)"
                />
                <component
                  :is="CATEGORY_ICONS[asset.category]"
                  v-else
                  :size="18"
                  class="asset-tile__icon"
                  :style="{ color: CATEGORY_COLORS[asset.category] }"
                />
              </div>
              <div class="asset-tile__meta">
                <div class="asset-tile__head">
                  <span class="asset-tile__name">{{ asset.name }}</span>
                  <NTag
                    size="small"
                    :bordered="false"
                    :type="asset.packKind === 'behavior' ? 'info' : 'default'"
                    class="asset-tile__pack"
                  >
                    {{ t(packLabelKey(asset.packKind)) }}
                  </NTag>
                </div>
                <span class="asset-tile__path">{{ asset.relativePath }}</span>
              </div>
            </button>
          </template>
          {{ asset.relativePath }}
        </NTooltip>
      </div>
      <EmptyState
        v-else
        :title="t('plugins.assetGrid.emptyTitle')"
        :description="t('plugins.assetGrid.emptyDesc')"
      />
    </div>
  </div>
</template>

<style scoped>
.asset-grid {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-2);
  min-width: 0;
  min-height: 0;
}

.asset-grid__toolbar {
  display: grid;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.asset-grid__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.asset-grid__search-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  flex-wrap: wrap;
}

.asset-grid__search {
  width: min(320px, 100%);
}

.asset-grid__count {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  font-family: var(--nw-mono);
}

.asset-grid__skeleton {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--nw-sp-2);
}

.asset-grid__scroll {
  min-width: 0;
  min-height: 160px;
  max-height: 440px;
  overflow-y: auto;
  padding: 2px;
}

.asset-grid__grid {
  display: grid;
  align-content: start;
  gap: 8px;
}

.asset-tile {
  height: 60px;
  padding: 0 10px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  display: flex;
  align-items: center;
  gap: 10px;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}

.asset-tile:hover,
.asset-tile.is-active {
  border-color: var(--nw-primary);
}

.asset-tile.is-active {
  background: color-mix(in srgb, var(--nw-primary) 10%, var(--nw-bg-raised));
}

.asset-tile__preview {
  width: 36px;
  height: 36px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
  overflow: hidden;
}

.asset-tile__thumb {
  width: 100%;
  height: 100%;
  object-fit: contain;
  image-rendering: pixelated;
}

.asset-tile__icon {
  flex: none;
}

.asset-tile__meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  gap: 2px;
}

.asset-tile__head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.asset-tile__name,
.asset-tile__path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.asset-tile__name {
  flex: 1;
  min-width: 0;
  font-size: var(--nw-fs-sm);
  font-weight: 500;
  color: var(--nw-text);
}

.asset-tile__pack {
  flex: none;
}

.asset-tile__path {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
</style>
