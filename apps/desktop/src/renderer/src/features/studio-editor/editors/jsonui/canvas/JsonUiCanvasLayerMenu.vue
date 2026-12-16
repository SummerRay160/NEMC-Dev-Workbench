<script setup lang="ts">
/** 画布右键重叠图层选择菜单：每页最多 10 项、底部翻页，悬停直接复用节点树独立预览与信息卡。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ChevronLeft, ChevronRight, Lock } from 'lucide-vue-next'
import { NButton, NPopover } from 'naive-ui'
import JsonUiNodeHoverPreview from '../tree/JsonUiNodeHoverPreview.vue'
import type { AnchorBox } from '../tree/node-hover-card'
import type { HitCandidate } from './math/canvas-hit-test'
import { LAYER_MENU_PAGE_SIZE, paginateLayerHits, toPreviewDisplayNode } from './canvas-layer-menu'
import type { CanvasLayerMenuState } from './use-canvas-interactions'

const HOVER_PREVIEW_DELAY_MS = 200

const props = defineProps<{
  readonly menu: CanvasLayerMenuState | null
  readonly selectedPath: string | null
  readonly editablePaths: ReadonlySet<string>
}>()

const emit = defineEmits<{
  select: [path: string]
  hover: [path: string | null]
  close: []
}>()

const { t, te } = useI18n()
const panelRef = ref<HTMLDivElement | null>(null)
const page = ref(1)
const previewState = ref<{ readonly hit: HitCandidate; readonly anchor: AnchorBox } | null>(null)
let hoverTimer: ReturnType<typeof setTimeout> | null = null
let pendingPath: string | null = null

const paged = computed(() =>
  paginateLayerHits(props.menu?.hits ?? [], page.value, LAYER_MENU_PAGE_SIZE)
)

const previewDisplayNode = computed(() => {
  const hit = previewState.value?.hit
  return hit ? toPreviewDisplayNode(hit.node, props.editablePaths.has(hit.node.path)) : null
})

function clearPreview(): void {
  if (hoverTimer !== null) {
    clearTimeout(hoverTimer)
    hoverTimer = null
  }
  pendingPath = null
  previewState.value = null
}

function handleClose(): void {
  clearPreview()
  emit('hover', null)
  emit('close')
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    handleClose()
  }
}

watch(
  () => props.menu,
  (next, prev) => {
    clearPreview()
    page.value = 1
    if (next && !prev) window.addEventListener('keydown', onKeyDown)
    else if (!next && prev) window.removeEventListener('keydown', onKeyDown)
  }
)

onBeforeUnmount(() => {
  clearPreview()
  window.removeEventListener('keydown', onKeyDown)
})

function kindLabelOf(type: string): string {
  const key = `studioEditor.tree.controls.${type}`
  return te(key) ? t(key) : type
}

function onRowEnter(hit: HitCandidate, e: MouseEvent): void {
  emit('hover', hit.node.path)
  clearPreview()
  const rowEl = e.currentTarget as HTMLElement | null
  if (!rowEl) return
  const rowRect = rowEl.getBoundingClientRect()
  const panelRect = panelRef.value?.getBoundingClientRect() ?? rowRect
  const anchor: AnchorBox = {
    left: panelRect.left,
    right: panelRect.right,
    top: rowRect.top,
    bottom: rowRect.bottom
  }
  pendingPath = hit.node.path
  hoverTimer = setTimeout(() => {
    hoverTimer = null
    if (pendingPath === hit.node.path && props.menu) {
      previewState.value = { hit, anchor }
    }
  }, HOVER_PREVIEW_DELAY_MS)
}

function onRowLeave(path: string): void {
  if (pendingPath === path || previewState.value?.hit.node.path === path) {
    clearPreview()
    emit('hover', null)
  }
}

function onSelectHit(path: string): void {
  clearPreview()
  emit('hover', null)
  emit('select', path)
}

function stepPage(delta: number): void {
  clearPreview()
  emit('hover', null)
  page.value = Math.min(paged.value.totalPages, Math.max(1, page.value + delta))
}
</script>

<template>
  <NPopover
    trigger="manual"
    placement="bottom-start"
    :show="menu !== null"
    :x="menu?.x ?? 0"
    :y="menu?.y ?? 0"
    :show-arrow="false"
    :style="{ padding: '0' }"
    @clickoutside="handleClose"
  >
    <div v-if="menu" ref="panelRef" class="lmenu" @contextmenu.prevent>
      <div class="lmenu__head">
        <span>{{ t('studioEditor.canvas.layerMenuTitle', { n: paged.total }) }}</span>
      </div>

      <div class="lmenu__list">
        <button
          v-for="hit in paged.items"
          :key="hit.node.path"
          type="button"
          class="lmenu__row"
          :class="{
            'lmenu__row--active': hit.node.path === selectedPath,
            'lmenu__row--ro': !editablePaths.has(hit.node.path)
          }"
          @mouseenter="(e) => onRowEnter(hit, e)"
          @mouseleave="onRowLeave(hit.node.path)"
          @click="onSelectHit(hit.node.path)"
        >
          <span class="lmenu__check">
            <Check v-if="hit.node.path === selectedPath" :size="12" />
          </span>
          <span class="lmenu__name">{{ hit.node.name }}</span>
          <span class="lmenu__tags">
            <span class="lmenu__tag">{{ kindLabelOf(hit.node.type) }}</span>
            <span class="lmenu__tag lmenu__tag--mono">{{ `L${hit.node.layer}` }}</span>
            <span v-if="hit.transparentPixel" class="lmenu__tag lmenu__tag--muted">
              {{ t('studioEditor.canvas.layerMenuTransparent') }}
            </span>
            <span
              v-if="!editablePaths.has(hit.node.path)"
              class="lmenu__lock"
              :title="t('studioEditor.canvas.layerMenuReadOnly')"
            >
              <Lock :size="11" />
            </span>
          </span>
        </button>
      </div>

      <div v-if="paged.totalPages > 1" class="lmenu__pager">
        <NButton
          size="small"
          quaternary
          :disabled="paged.page <= 1"
          :title="t('studioEditor.canvas.layerMenuPrev')"
          @click="stepPage(-1)"
        >
          <template #icon><ChevronLeft :size="13" /></template>
        </NButton>
        <span class="lmenu__page">
          {{
            t('studioEditor.canvas.layerMenuPage', { page: paged.page, total: paged.totalPages })
          }}
        </span>
        <NButton
          size="small"
          quaternary
          :disabled="paged.page >= paged.totalPages"
          :title="t('studioEditor.canvas.layerMenuNext')"
          @click="stepPage(1)"
        >
          <template #icon><ChevronRight :size="13" /></template>
        </NButton>
      </div>
    </div>
  </NPopover>

  <JsonUiNodeHoverPreview
    :node="previewDisplayNode"
    :scene-node="previewState?.hit.node ?? null"
    :anchor-rect="previewState?.anchor ?? null"
  />
</template>

<style scoped>
.lmenu {
  width: 276px;
  max-width: calc(100vw - 24px);
  display: flex;
  flex-direction: column;
  padding: 4px;
  user-select: none;
}

.lmenu__head {
  padding: 4px 8px 6px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  border-bottom: 1px solid var(--nw-border);
  margin-bottom: 4px;
}

.lmenu__list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.lmenu__row {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: var(--nw-radius-sm);
  color: var(--nw-text);
  font-size: var(--nw-fs-sm);
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    border-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease);
}

.lmenu__row:hover {
  background: var(--nw-bg-raised);
}

.lmenu__row--active {
  background: color-mix(in srgb, var(--nw-primary) 16%, var(--nw-bg-raised));
  border-color: color-mix(in srgb, var(--nw-primary) 45%, transparent);
  color: var(--nw-text);
}

.lmenu__row--ro {
  color: var(--nw-warning);
}

.lmenu__row--ro:hover {
  background: color-mix(in srgb, var(--nw-warning) 12%, var(--nw-bg-raised));
}

.lmenu__check {
  width: 12px;
  height: 12px;
  flex: 0 0 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--nw-primary);
}

.lmenu__name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lmenu__tags {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.lmenu__tag {
  padding: 1px 5px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  line-height: 1.25;
}

.lmenu__tag--mono {
  font-family: var(--nw-mono);
}

.lmenu__tag--muted {
  color: var(--nw-text-3);
}

.lmenu__lock {
  display: inline-flex;
  align-items: center;
  color: var(--nw-warning);
  flex: 0 0 auto;
}

.lmenu__pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--nw-border);
}

.lmenu__page {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
</style>
