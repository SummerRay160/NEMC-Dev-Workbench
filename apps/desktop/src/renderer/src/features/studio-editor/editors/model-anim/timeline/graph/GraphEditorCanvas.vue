<script setup lang="ts">
/** Canvas 曲线编辑器：XYZ 独立曲线、联锁/分离贝塞尔手柄拖拽反算与常用缓动预设。 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  AnimationClip,
  BoneChannel,
  BoneTrack,
  Keyframe
} from '@workbench/mc-model-anim-engine'
import type { TimelinePlaybackState } from '../../rendering/types'
import GraphEditorRail from './GraphEditorRail.vue'
import { attachCanvasThemeObserver } from '../dope-sheet/dope-sheet-draw'
import {
  computeGraphValueRange,
  drawGraphEditorCanvas,
  hitTestGraphControl,
  resolveGraphEditorPalette,
  type GraphViewportBounds
} from './graph-editor-draw'
import { stepGraphDragClip, type GraphDragSession } from './graph-editor-drag'
import {
  applyGraphEasingPreset,
  readKeyframeVec3,
  type GraphEasingPreset
} from './timeline-graph-ops'
import { upsertKeyframeOnClip } from '../timeline-ops'

const props = defineProps<{
  readonly clip: AnimationClip | null
  readonly clips: readonly AnimationClip[]
  readonly timeline: TimelinePlaybackState
  readonly playbackTimeRef?: Ref<number>
  readonly selectedBone: string
  readonly selectedChannel: BoneChannel
  readonly selectedKfId: string | null
  readonly tMin: number
  readonly tMax: number
}>()

const emit = defineEmits<{
  'update:clips': [next: readonly AnimationClip[]]
  'update:selectedBone': [bone: string]
  'update:selectedChannel': [channel: BoneChannel]
  'update:selectedKfId': [kfId: string | null]
}>()

const { t } = useI18n()
const canvasRef = ref<HTMLCanvasElement | null>(null)
const canvasSize = ref({ width: 480, height: 150 })
const visibleAxes = ref<[boolean, boolean, boolean]>([true, true, true])
const tangentLocked = ref(true)
const activePreset = ref<GraphEasingPreset>('clampedSmooth')
const previewClip = ref<AnimationClip | null>(null)
let palette = resolveGraphEditorPalette()
let resizeObs: ResizeObserver | null = null
let redrawRaf = 0
let activeDrag: GraphDragSession | null = null

const displayedClip = computed(() => previewClip.value ?? props.clip)
const trackSelectOptions = computed(() =>
  (displayedClip.value?.tracks ?? []).map((tr) => ({
    label: `${tr.boneName}.${tr.channel}`,
    value: `${tr.boneName}:::${tr.channel}`
  }))
)
const selectedTrackKey = computed(() =>
  props.selectedBone ? `${props.selectedBone}:::${props.selectedChannel}` : null
)
const activeTrack = computed<BoneTrack | null>(() => {
  const c = displayedClip.value
  if (!c) return null
  return (
    c.tracks.find(
      (tr) =>
        tr.boneName.toLowerCase() === props.selectedBone.toLowerCase() &&
        tr.channel === props.selectedChannel
    ) ??
    c.tracks[0] ??
    null
  )
})
const selectedKf = computed<Keyframe | null>(
  () => activeTrack.value?.keyframes.find((k) => k.id === props.selectedKfId) ?? null
)
const valueRange = computed(() => computeGraphValueRange(activeTrack.value, visibleAxes.value))
const bounds = computed<GraphViewportBounds>(() => ({
  tMin: props.tMin,
  tMax: props.tMax,
  vMin: valueRange.value[0],
  vMax: valueRange.value[1],
  width: Math.max(120, canvasSize.value.width),
  height: Math.max(96, canvasSize.value.height)
}))
const readoutText = computed(() => {
  const kf = selectedKf.value
  const tr = activeTrack.value
  if (!kf || !tr) return t('studioEditor.modelAnim.timeline.noKeyframeSelected')
  const vec = readKeyframeVec3(kf, tr.channel, 'post')
  return t('studioEditor.modelAnim.timeline.handleReadout', {
    time: kf.time.toFixed(2),
    val: `${vec[0].toFixed(1)}, ${vec[1].toFixed(1)}, ${vec[2].toFixed(1)}`
  })
})

function redraw(): void {
  const el = canvasRef.value
  if (!el) return
  const dpr = window.devicePixelRatio || 1
  const w = bounds.value.width
  const h = bounds.value.height
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
    el.width = Math.round(w * dpr)
    el.height = Math.round(h * dpr)
  }
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawGraphEditorCanvas({
    ctx,
    bounds: bounds.value,
    track: activeTrack.value,
    visibleAxes: visibleAxes.value,
    selectedKfId: props.selectedKfId,
    currentTime: props.playbackTimeRef?.value ?? props.timeline.currentTime,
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
    activeTrack,
    visibleAxes,
    () => props.selectedKfId,
    () => props.playbackTimeRef?.value ?? props.timeline.currentTime,
    bounds
  ],
  scheduleRedraw,
  { deep: false }
)

attachCanvasThemeObserver(() => {
  palette = resolveGraphEditorPalette()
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

function commitClip(nextClip: AnimationClip): void {
  emit(
    'update:clips',
    props.clips.map((c) => (c.id === nextClip.id ? nextClip : c))
  )
}

function toggleAxis(axis: 0 | 1 | 2): void {
  const next: [boolean, boolean, boolean] = [...visibleAxes.value]
  next[axis] = !next[axis]
  visibleAxes.value = next
}

function onTrackSelect(val: string): void {
  const [bone, ch] = val.split(':::')
  if (bone) emit('update:selectedBone', bone)
  if (ch === 'position' || ch === 'rotation' || ch === 'scale') emit('update:selectedChannel', ch)
}

function applyPreset(preset: GraphEasingPreset): void {
  activePreset.value = preset
  const clip = props.clip
  const tr = activeTrack.value
  const kf = selectedKf.value
  if (!clip || !tr || !kf) return
  const sorted = [...tr.keyframes].sort((a, b) => a.time - b.time)
  const idx = sorted.findIndex((k) => k.id === kf.id)
  const nextKf = sorted[idx + 1]
  const dtNext = nextKf ? Math.max(0.05, nextKf.time - kf.time) : 0.5
  const updated = applyGraphEasingPreset({ keyframe: kf, preset, dtNext })
  commitClip(
    upsertKeyframeOnClip(clip, { boneName: tr.boneName, channel: tr.channel, keyframe: updated })
  )
}

function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0) return
  const el = canvasRef.value
  if (!el || !activeTrack.value) return
  const dragBounds = { ...bounds.value }
  const rect = el.getBoundingClientRect()
  const hit = hitTestGraphControl({
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
    track: activeTrack.value,
    visibleAxes: visibleAxes.value,
    selectedKfId: props.selectedKfId,
    bounds: dragBounds
  })
  if (!hit) return
  try {
    el.setPointerCapture?.(e.pointerId)
  } catch {
    // 合成或已失效指针忽略捕获异常
  }
  if (hit.kind === 'handle') {
    activeDrag = { kind: 'handle', target: hit.handle, dragBounds }
    previewClip.value = props.clip
    return
  }
  emit('update:selectedKfId', hit.keyframeId)
  activeDrag = { kind: 'keyframe', keyframeId: hit.keyframeId, axis: hit.axis, dragBounds }
  previewClip.value = props.clip
}

function onPointerMove(e: PointerEvent): void {
  if (!activeDrag || !canvasRef.value || !activeTrack.value) return
  const baseClip = previewClip.value ?? props.clip
  if (!baseClip) return
  const rect = canvasRef.value.getBoundingClientRect()
  const nextClip = stepGraphDragClip({
    baseClip,
    track: activeTrack.value,
    drag: activeDrag,
    localX: e.clientX - rect.left,
    localY: e.clientY - rect.top,
    locked: tangentLocked.value && !e.altKey
  })
  if (nextClip) previewClip.value = nextClip
}

function releaseDragPointer(e: PointerEvent): void {
  try {
    canvasRef.value?.releasePointerCapture?.(e.pointerId)
  } catch {
    // 忽略未捕获指针释放异常
  }
}

function onPointerUp(e: PointerEvent): void {
  releaseDragPointer(e)
  if (activeDrag && previewClip.value) commitClip(previewClip.value)
  previewClip.value = null
  activeDrag = null
}

function onPointerCancel(e: PointerEvent): void {
  releaseDragPointer(e)
  previewClip.value = null
  activeDrag = null
}
</script>

<template>
  <div class="ge">
    <GraphEditorRail
      :selected-track-key="selectedTrackKey"
      :track-options="trackSelectOptions"
      :visible-axes="visibleAxes"
      :tangent-locked="tangentLocked"
      :active-preset="activePreset"
      :readout-text="readoutText"
      @select-track="onTrackSelect"
      @toggle-axis="toggleAxis"
      @update:tangent-locked="(v) => (tangentLocked = v)"
      @apply-preset="applyPreset"
    />

    <div class="ge__canvas-wrap">
      <canvas
        ref="canvasRef"
        class="ge__canvas"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerCancel"
      />
    </div>
  </div>
</template>

<style scoped>
.ge {
  flex: 1 0 132px;
  min-height: 132px;
  display: flex;
  gap: 8px;
  overflow: hidden;
}
.ge__canvas-wrap {
  flex: 1 0 132px;
  min-width: 180px;
  min-height: 132px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  overflow: hidden;
}
.ge__canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: crosshair;
}
@container timeline (max-width: 599px) {
  .ge {
    flex: 0 0 auto;
    flex-direction: column;
    overflow: visible;
  }
  .ge__canvas-wrap {
    flex: 0 0 136px;
    min-height: 136px;
  }
}
</style>
