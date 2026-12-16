<script setup lang="ts">
/** 音画事件轨：项目音频检索与导入、静音/音量/偏移控制、波形渲染及可拖拽编辑事件标记。 */
import { computed, h, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  NButton,
  NDropdown,
  NInputNumber,
  NSelect,
  NSlider,
  NTooltip,
  type DropdownOption,
  type SelectOption
} from 'naive-ui'
import { Headphones, Plus, Upload, Volume2, VolumeX } from 'lucide-vue-next'
import type { AnimationClip, EffectChannel, EffectKeyframe } from '@workbench/mc-model-anim-engine'
import type { ProjectAudioEntry } from '../../../../../../../../shared/dto/studio-editor'
import MarqueeText from '../../../../../../components/base/MarqueeText.vue'
import type { AudioTrackState } from '../../composables'
import type { TimelinePlaybackState } from '../../rendering/types'
import { attachCanvasThemeObserver } from '../dope-sheet/dope-sheet-draw'
import EffectMarkerEditor from './EffectMarkerEditor.vue'
import {
  buildAddMarkerDropdownOptions,
  buildDefaultEffectMarker,
  buildEffectCtxDropdownOptions,
  createEffectTrackPointer,
  isEditableEffectTarget,
  redrawEffectTrackCanvas,
  type EffectPointerBridge
} from './effect-track-pointer'
import { removeEffectMarker, upsertEffectMarker } from '../timeline-ops'

const props = defineProps<{
  readonly projectId: string | null
  readonly clip: AnimationClip | null
  readonly clips: readonly AnimationClip[]
  readonly timeline: TimelinePlaybackState
  readonly playbackTimeRef?: Ref<number>
  readonly tMin: number
  readonly tMax: number
  readonly audioState: AudioTrackState
  readonly audioEntries: readonly ProjectAudioEntry[]
  readonly waveformPeaks: Float32Array | null
  readonly scrubAudition: boolean
  readonly loadingAudio: boolean
  readonly importingAudio: boolean
}>()

const emit = defineEmits<{
  'update:timeline': [next: TimelinePlaybackState]
  'update:clips': [next: readonly AnimationClip[]]
  'update:audioState': [patch: Partial<AudioTrackState>]
  'update:scrubAudition': [val: boolean]
  importAudio: []
  audition: [timeSec: number]
}>()

const { t } = useI18n()
const canvasRef = ref<HTMLCanvasElement | null>(null)
const canvasWidth = ref(480)
const previewClip = ref<AnimationClip | null>(null)
const displayedClip = computed(() => previewClip.value ?? props.clip)
const selectedMarker = ref<{ readonly channel: EffectChannel; readonly id: string } | null>(null)
const editingOpen = ref(false)
const ctxMenu = ref({ show: false, x: 0, y: 0, timeSec: 0, channel: 'particle' as EffectChannel })
let resizeObs: ResizeObserver | null = null
let redrawRaf = 0

const audioOptions = computed<SelectOption[]>(() =>
  props.audioEntries.map((entry) => ({
    label: `${entry.resourceKey} (${entry.filePath})`,
    value: entry.filePath
  }))
)

const addMarkerOptions = computed<DropdownOption[]>(() => buildAddMarkerDropdownOptions(t))

const selectedEffectKf = computed<EffectKeyframe | null>(() => {
  const sel = selectedMarker.value
  if (!sel || !displayedClip.value) return null
  return (
    displayedClip.value.effects
      .find((ef) => ef.channel === sel.channel)
      ?.keyframes.find((k) => k.id === sel.id) ?? null
  )
})

const ctxOptions = computed<DropdownOption[]>(() =>
  buildEffectCtxDropdownOptions(t, Boolean(selectedEffectKf.value))
)

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function commitClip(next: AnimationClip): void {
  emit(
    'update:clips',
    props.clips.map((c) => (c.id === next.id ? next : c))
  )
}

const bridge: EffectPointerBridge = {
  canvasRef,
  selectedMarker,
  editingOpen,
  ctxMenu,
  getProps: () => ({
    ...props,
    clip: displayedClip.value,
    currentTime: props.playbackTimeRef?.value ?? props.timeline.currentTime
  }),
  commitClip,
  setPreviewClip: (next) => {
    previewClip.value = next
  },
  updateTimeline: (next) => emit('update:timeline', next),
  audition: (timeSec) => emit('audition', timeSec)
}

const ptr = createEffectTrackPointer(bridge)
const redraw = (): void => redrawEffectTrackCanvas(bridge, canvasWidth.value)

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
    displayedClip,
    () => props.playbackTimeRef?.value ?? props.timeline.currentTime,
    () => props.tMin,
    () => props.tMax,
    () => props.waveformPeaks,
    () => props.audioState,
    selectedMarker,
    canvasWidth
  ],
  scheduleRedraw
)
attachCanvasThemeObserver(scheduleRedraw)

onMounted(() => {
  const el = canvasRef.value
  if (!el) return
  const initW = Math.floor(el.getBoundingClientRect().width)
  if (initW > 0) canvasWidth.value = initW
  if (typeof ResizeObserver !== 'undefined') {
    resizeObs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect && rect.width > 0) canvasWidth.value = Math.floor(rect.width)
    })
    resizeObs.observe(el)
  }
  scheduleRedraw()
})

onBeforeUnmount(() => {
  if (redrawRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(redrawRaf)
  redrawRaf = 0
  resizeObs?.disconnect()
  resizeObs = null
})

function addMarker(
  channel: EffectChannel,
  timeSec = props.playbackTimeRef?.value ?? props.timeline.currentTime
): void {
  if (!props.clip) return
  const marker = buildDefaultEffectMarker(channel, timeSec, props.audioEntries)
  selectedMarker.value = { channel, id: marker.id }
  editingOpen.value = true
  commitClip(upsertEffectMarker(props.clip, channel, marker))
}

function deleteSelectedMarker(): void {
  if (!props.clip || !selectedMarker.value) return
  commitClip(removeEffectMarker(props.clip, selectedMarker.value.channel, selectedMarker.value.id))
  selectedMarker.value = null
  editingOpen.value = false
}

function patchSelectedMarker(patch: Partial<EffectKeyframe>): void {
  if (!props.clip || !selectedMarker.value || !selectedEffectKf.value) return
  commitClip(
    upsertEffectMarker(props.clip, selectedMarker.value.channel, {
      ...selectedEffectKf.value,
      ...patch
    })
  )
}

function onCtxSelect(key: string): void {
  ctxMenu.value.show = false
  if (key === 'edit' && selectedEffectKf.value) editingOpen.value = true
  else if (key === 'delete') deleteSelectedMarker()
  else if (key === 'add-here') addMarker(ctxMenu.value.channel, ctxMenu.value.timeSec)
}

function onKeyDown(e: KeyboardEvent): void {
  if (isEditableEffectTarget(e.target)) return
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedMarker.value) {
    e.preventDefault()
    e.stopPropagation()
    deleteSelectedMarker()
  }
}
</script>

<template>
  <div class="ef-wrap" tabindex="0" @keydown="onKeyDown">
    <div class="ef-row">
      <div class="ef-row__gutter">
        <div class="ef-row__audio-bar">
          <NSelect
            size="small"
            filterable
            clearable
            class="ef-row__path"
            :value="audioState.filePath"
            :options="audioOptions"
            :loading="loadingAudio"
            :consistent-menu-width="false"
            :render-label="renderMarqueeLabel"
            :placeholder="t('studioEditor.modelAnim.timeline.audioSelectPlaceholder')"
            @update:value="(v) => emit('update:audioState', { filePath: v ? String(v) : null })"
          />
          <NTooltip>
            <template #trigger>
              <NButton
                size="small"
                quaternary
                class="ef-row__btn"
                :loading="importingAudio"
                :disabled="!projectId"
                :aria-label="t('studioEditor.modelAnim.timeline.importProjectAudio')"
                @click="emit('importAudio')"
              >
                <template #icon><Upload :size="12" /></template>
              </NButton>
            </template>
            {{ t('studioEditor.modelAnim.timeline.importProjectAudio') }}
          </NTooltip>
        </div>

        <div class="ef-row__actions">
          <NTooltip>
            <template #trigger>
              <NButton
                size="small"
                class="ef-row__btn"
                :type="audioState.muted ? 'warning' : 'default'"
                :secondary="audioState.muted"
                :quaternary="!audioState.muted"
                :aria-label="t('studioEditor.modelAnim.timeline.audioMute')"
                @click="emit('update:audioState', { muted: !audioState.muted })"
              >
                <template #icon>
                  <VolumeX v-if="audioState.muted" :size="12" />
                  <Volume2 v-else :size="12" />
                </template>
              </NButton>
            </template>
            {{ t('studioEditor.modelAnim.timeline.audioMute') }}
          </NTooltip>
          <NSlider
            class="ef-row__vol"
            :value="audioState.volume"
            :min="0"
            :max="1"
            :step="0.05"
            @update:value="(v) => emit('update:audioState', { volume: Number(v) })"
          />
          <NInputNumber
            size="small"
            class="ef-row__off"
            :value="audioState.offsetSec"
            :step="0.05"
            :show-button="false"
            @update:value="(v) => emit('update:audioState', { offsetSec: Number(v ?? 0) })"
          />
          <NTooltip>
            <template #trigger>
              <NButton
                size="small"
                class="ef-row__btn"
                :secondary="scrubAudition"
                :quaternary="!scrubAudition"
                :aria-label="t('studioEditor.modelAnim.timeline.scrubAudition')"
                @click="emit('update:scrubAudition', !scrubAudition)"
              >
                <template #icon><Headphones :size="12" /></template>
              </NButton>
            </template>
            {{ t('studioEditor.modelAnim.timeline.scrubAudition') }}
          </NTooltip>
          <NDropdown
            trigger="click"
            :options="addMarkerOptions"
            @select="(k) => addMarker(k as EffectChannel)"
          >
            <NButton
              size="small"
              quaternary
              class="ef-row__btn"
              :disabled="!clip"
              :aria-label="t('studioEditor.modelAnim.timeline.addMarker')"
            >
              <template #icon><Plus :size="12" /></template>
            </NButton>
          </NDropdown>
        </div>
      </div>

      <div class="ef-row__strip">
        <canvas
          ref="canvasRef"
          class="ef-row__canvas"
          @pointerdown="ptr.onPointerDown"
          @pointermove="ptr.onPointerMove"
          @pointerup="ptr.onPointerUp"
          @pointercancel="ptr.onPointerCancel"
          @dblclick="selectedEffectKf && (editingOpen = true)"
          @contextmenu.prevent="ptr.onContextMenu"
        />
      </div>
    </div>

    <EffectMarkerEditor
      v-if="editingOpen && selectedEffectKf && selectedMarker"
      :channel="selectedMarker.channel"
      :marker="selectedEffectKf"
      @patch="patchSelectedMarker"
      @delete="deleteSelectedMarker"
    />

    <NDropdown
      trigger="manual"
      placement="bottom-start"
      :show="ctxMenu.show"
      :x="ctxMenu.x"
      :y="ctxMenu.y"
      :options="ctxOptions"
      @select="onCtxSelect"
      @clickoutside="ctxMenu.show = false"
    />
  </div>
</template>

<style scoped>
.ef-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex-shrink: 0;
  outline: none;
}
.ef-row {
  height: 54px;
  display: flex;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  overflow: hidden;
}
.ef-row__gutter {
  width: var(--nw-timeline-gutter-w, 176px);
  flex-shrink: 0;
  border-right: 1px solid var(--nw-border);
  padding: 2px 4px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  box-sizing: border-box;
}
.ef-row__audio-bar,
.ef-row__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.ef-row__path,
.ef-row__vol {
  flex: 1;
  min-width: 24px;
}
.ef-row__off {
  width: 44px;
  flex-shrink: 0;
}
.ef-row__btn {
  width: 22px;
  height: 22px;
  padding: 0;
  flex-shrink: 0;
}
.ef-row__strip {
  flex: 1;
  min-width: 160px;
}
.ef-row__canvas {
  display: block;
  width: 100%;
  height: 52px;
  cursor: ew-resize;
}
@container timeline (max-width: 599px) {
  .ef-row__off {
    display: none;
  }
}
</style>
