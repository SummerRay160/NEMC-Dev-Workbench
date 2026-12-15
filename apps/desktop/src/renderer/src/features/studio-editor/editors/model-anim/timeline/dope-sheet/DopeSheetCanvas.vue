<script setup lang="ts">
/** 双维虚拟化多轨摄影表：汇总行、骨骼折叠树、框选拖拽、缩放平移、帧对齐与右键菜单。 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NDropdown } from 'naive-ui'
import type {
  AnimationClip,
  BoneChannel,
  KeyframeClipboardItem,
  ModelFormatProfile,
  SceneDocument
} from '@workbench/mc-model-anim-engine'
import type { TimelinePlaybackState } from '../../rendering/types'
import DopeSheetTree from './DopeSheetTree.vue'
import { createDopeSheetController } from './dope-sheet-actions'
import {
  applySelectionInterpolation,
  buildDopeSheetContextOptions,
  mirrorSelectedKeyframes,
  type DopeContextAction
} from './dope-sheet-context-menu'
import {
  attachCanvasThemeObserver,
  DOPE_ROW_HEIGHT,
  DOPE_RULER_HEIGHT,
  drawDopeSheetCanvas,
  resolveDopeSheetPalette,
  type DopeSheetMarquee
} from './dope-sheet-draw'
import { buildDopeSheetRows } from '../timeline-ops'

const props = withDefaults(
  defineProps<{
    readonly doc: SceneDocument | null
    readonly profile?: ModelFormatProfile | null
    readonly clip: AnimationClip | null
    readonly clips: readonly AnimationClip[]
    readonly timeline: TimelinePlaybackState
    readonly playbackTimeRef?: Ref<number>
    readonly molangVars?: Readonly<Record<string, number>>
    readonly selectedBone: string
    readonly selectedChannel: BoneChannel
    readonly selectedKfId: string | null
    readonly tMin: number
    readonly tMax: number
    readonly snapEnabled?: boolean
  }>(),
  { profile: null, playbackTimeRef: undefined, molangVars: () => ({}), snapEnabled: true }
)

const emit = defineEmits<{
  'update:timeline': [next: TimelinePlaybackState]
  'update:clips': [next: readonly AnimationClip[]]
  'update:selectedBone': [bone: string]
  'update:selectedChannel': [channel: BoneChannel]
  'update:selectedKfId': [kfId: string | null]
  'update:viewWindow': [tMin: number, tMax: number]
  'update:canPaste': [canPaste: boolean]
  'update:hasSelection': [hasSelection: boolean]
  audition: [timeSec: number]
}>()

const { t } = useI18n()
const canvasRef = ref<HTMLCanvasElement | null>(null)
const treeCompRef = ref<InstanceType<typeof DopeSheetTree> | null>(null)
const canvasSize = ref({ width: 480, height: 140 })
const scrollTop = ref(0)
const expandedBones = ref<Set<string>>(new Set())
const keyedOnly = ref(false)
const selectedIds = ref<Set<string>>(new Set())
const clipboard = ref<readonly KeyframeClipboardItem[]>([])
const bookmarks = ref<number[]>([])
const dragDeltaTime = ref(0)
const marquee = ref<DopeSheetMarquee | null>(null)
const ctxMenu = ref({ show: false, x: 0, y: 0 })

let palette = resolveDopeSheetPalette()
let resizeObs: ResizeObserver | null = null
let redrawRaf = 0

const effectiveFps = computed(() => Math.max(1, props.timeline.fps || 30))
const clipDuration = computed(() =>
  Math.max(0.1, props.clip?.length || props.timeline.duration || 2)
)
const rows = computed(() =>
  buildDopeSheetRows(props.doc, props.clip, {
    includeSummary: true,
    expandedBones: expandedBones.value,
    keyedOnly: keyedOnly.value
  })
)
const ctxMenuOptions = computed(() =>
  buildDopeSheetContextOptions(t, {
    hasSelection: selectedIds.value.size > 0,
    canPaste: clipboard.value.length > 0
  })
)

const ctrl = createDopeSheetController({
  canvasRef,
  canvasSize,
  scrollTop,
  selectedIds,
  clipboard,
  bookmarks,
  dragDeltaTime,
  marquee,
  ctxMenu,
  rows,
  effectiveFps,
  clipDuration,
  getProps: () => props,
  emitUpdateTimeline: (v) => emit('update:timeline', v),
  emitUpdateClips: (v) => emit('update:clips', v),
  emitSelectBone: (b) => emit('update:selectedBone', b),
  emitSelectChannel: (ch) => emit('update:selectedChannel', ch),
  emitSelectKfId: (id) => emit('update:selectedKfId', id),
  emitViewWindow: (lo, hi) => emit('update:viewWindow', lo, hi),
  emitAudition: (timeSec) => emit('audition', timeSec),
  syncTreeScroll: (top) => treeCompRef.value?.syncScroll(top)
})

watch(
  () => props.selectedKfId,
  (id) => {
    if (id && !selectedIds.value.has(id)) selectedIds.value = new Set([id])
  },
  { immediate: true }
)

watch(clipboard, (items) => emit('update:canPaste', items.length > 0), { immediate: true })
watch(selectedIds, (ids) => emit('update:hasSelection', ids.size > 0), { immediate: true })

watch(
  () => rows.value.length,
  (len) => {
    const bodyH = Math.max(0, canvasSize.value.height - DOPE_RULER_HEIGHT)
    const maxScroll = Math.max(0, len * DOPE_ROW_HEIGHT - bodyH)
    if (scrollTop.value > maxScroll) {
      scrollTop.value = maxScroll
      treeCompRef.value?.syncScroll(maxScroll)
    }
  }
)

function redraw(): void {
  const el = canvasRef.value
  if (!el) return
  const dpr = window.devicePixelRatio || 1
  const w = Math.max(1, canvasSize.value.width)
  const h = Math.max(1, canvasSize.value.height)
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
    el.width = Math.round(w * dpr)
    el.height = Math.round(h * dpr)
  }
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawDopeSheetCanvas({
    ctx,
    width: w,
    height: h,
    scrollTop: scrollTop.value,
    tMin: props.tMin,
    tMax: props.tMax,
    rows: rows.value,
    clip: props.clip,
    selectedIds: selectedIds.value,
    currentTime: props.playbackTimeRef?.value ?? props.timeline.currentTime,
    dragDeltaTime: dragDeltaTime.value,
    marquee: marquee.value,
    loopRange: props.timeline.loopRange,
    bookmarks: bookmarks.value,
    palette
  })
}

function scheduleRedraw(): void {
  if (typeof requestAnimationFrame !== 'function') {
    redraw()
    return
  }
  if (redrawRaf) return
  redrawRaf = requestAnimationFrame(() => {
    redrawRaf = 0
    redraw()
  })
}

watch(
  [
    () => props.clip,
    () => props.playbackTimeRef?.value ?? props.timeline.currentTime,
    () => props.timeline.loopRange,
    () => props.tMin,
    () => props.tMax,
    rows,
    scrollTop,
    selectedIds,
    dragDeltaTime,
    marquee,
    bookmarks,
    canvasSize
  ],
  scheduleRedraw,
  { deep: false }
)

attachCanvasThemeObserver(() => {
  palette = resolveDopeSheetPalette()
  scheduleRedraw()
})

onMounted(() => {
  const el = canvasRef.value
  if (!el || typeof ResizeObserver === 'undefined') return
  resizeObs = new ResizeObserver((entries) => {
    const rect = entries[0]?.contentRect
    if (rect) canvasSize.value = { width: Math.floor(rect.width), height: Math.floor(rect.height) }
  })
  resizeObs.observe(el)
})

onBeforeUnmount(() => {
  if (redrawRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(redrawRaf)
  redrawRaf = 0
  resizeObs?.disconnect()
  resizeObs = null
})

function toggleBoneExpand(bone: string): void {
  const lower = bone.toLowerCase()
  const next = new Set(expandedBones.value)
  if (next.has(lower)) next.delete(lower)
  else next.add(lower)
  expandedBones.value = next
}

function toggleAllExpand(): void {
  if (expandedBones.value.size > 0) {
    expandedBones.value = new Set()
    return
  }
  const next = new Set<string>()
  for (const r of rows.value) {
    if (r.kind === 'bone') next.add(r.boneName.toLowerCase())
  }
  expandedBones.value = next
}

function onCtxSelect(key: string): void {
  ctxMenu.value.show = false
  if (!props.clip) return
  const action = key as DopeContextAction
  const commit = (nextClip: AnimationClip): void =>
    emit(
      'update:clips',
      props.clips.map((c) => (c.id === nextClip.id ? nextClip : c))
    )
  if (action.startsWith('interp:')) {
    const mode = action.slice('interp:'.length) as
      'linear' | 'step' | 'catmullrom' | 'clamped_bezier'
    commit(applySelectionInterpolation(props.clip, selectedIds.value, mode))
  } else if (action === 'copy') ctrl.copy()
  else if (action === 'paste') ctrl.paste()
  else if (action === 'duplicate') ctrl.duplicate()
  else if (action === 'mirror') commit(mirrorSelectedKeyframes(props.clip, selectedIds.value))
  else if (action === 'delete') ctrl.remove()
}

defineExpose({
  copy: ctrl.copy,
  paste: ctrl.paste,
  shift: ctrl.shift,
  scale: ctrl.scale,
  addBookmark: ctrl.addBookmark,
  toggleLoopRange: ctrl.toggleLoopRange,
  deleteSelected: ctrl.remove,
  insertPoseKeyframe: ctrl.insertPose
})
</script>

<template>
  <div class="ds" tabindex="0" @keydown="ctrl.onKeyDown">
    <div class="ds__split">
      <DopeSheetTree
        ref="treeCompRef"
        :rows="rows"
        :selected-bone="selectedBone"
        :selected-channel="selectedChannel"
        :scroll-top="scrollTop"
        :keyed-only="keyedOnly"
        @update:scroll-top="(v) => (scrollTop = v)"
        @update:keyed-only="(v) => (keyedOnly = v)"
        @select-row="
          (b, ch) => (emit('update:selectedBone', b), emit('update:selectedChannel', ch))
        "
        @toggle-bone-expand="toggleBoneExpand"
        @toggle-all-expand="toggleAllExpand"
        @add-keyframe-row="(b, ch) => ctrl.insertPose(b, ch)"
      />
      <div class="ds__canvas-wrap">
        <canvas
          ref="canvasRef"
          class="ds__canvas"
          @pointerdown="ctrl.onPointerDown"
          @pointermove="ctrl.onPointerMove"
          @pointerup="ctrl.onPointerUp"
          @pointercancel="ctrl.onPointerCancel"
          @wheel="ctrl.onWheel"
          @contextmenu.prevent="ctrl.onContextMenu"
        />
      </div>
    </div>

    <NDropdown
      trigger="manual"
      placement="bottom-start"
      :show="ctxMenu.show"
      :x="ctxMenu.x"
      :y="ctxMenu.y"
      :options="ctxMenuOptions"
      @select="onCtxSelect"
      @clickoutside="ctxMenu.show = false"
    />
  </div>
</template>

<style scoped>
.ds {
  flex: 1 0 108px;
  min-height: 108px;
  display: flex;
  flex-direction: column;
  outline: none;
}
.ds__split {
  flex: 1 0 76px;
  min-height: 76px;
  display: flex;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
}
.ds__canvas-wrap {
  flex: 1;
  min-width: 160px;
  position: relative;
  overflow: hidden;
}
.ds__canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: crosshair;
}
</style>
