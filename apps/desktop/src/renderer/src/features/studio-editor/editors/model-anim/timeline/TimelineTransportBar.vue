<script setup lang="ts">
/** 动画时间轴顶部播控条：片段选择与新建、播放/暂停/停止、时间进度拖拽、自定义帧率与循环模式。 */
import { computed, h, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NSlider, NTooltip, type SelectOption } from 'naive-ui'
import { Pause, Play, Plus, Square } from 'lucide-vue-next'
import type { AnimationClip } from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import type { TimelineLoopMode, TimelinePlaybackState } from '../rendering/types'

const props = withDefaults(
  defineProps<{
    readonly clips: readonly AnimationClip[]
    readonly activeClip: AnimationClip | null
    readonly clipDuration: number
    readonly timeline: TimelinePlaybackState
    readonly playbackTimeRef?: Ref<number>
    readonly canPlayController?: boolean
  }>(),
  { playbackTimeRef: undefined, canPlayController: false }
)

const emit = defineEmits<{
  'update:timeline': [next: TimelinePlaybackState]
  createClip: []
}>()

const { t } = useI18n()

const displayTime = computed(() => props.playbackTimeRef?.value ?? props.timeline.currentTime)
const clipOptions = computed(() => props.clips.map((c) => ({ label: c.name, value: c.id })))
const fpsOptions = computed(() => {
  const presets = [20, 24, 30, 60]
  const list = presets.includes(props.timeline.fps)
    ? presets
    : [...presets, props.timeline.fps].sort((a, b) => a - b)
  return list.map((v) => ({ label: `${v} FPS`, value: v }))
})
const loopOptions = computed(() => [
  { label: t('studioEditor.modelAnim.timeline.loopOnce'), value: 'once' },
  { label: t('studioEditor.modelAnim.timeline.loopRepeat'), value: 'loop' },
  { label: t('studioEditor.modelAnim.timeline.loopHold'), value: 'hold_on_last_frame' }
])

function renderMarqueeLabel(option: SelectOption) {
  const text = String(option.label ?? '')
  return h(MarqueeText, { text, title: text })
}

function handleFpsUpdate(raw: string | number): void {
  const cleaned = String(raw).replace(/[^\d.]/g, '')
  const parsed = Math.round(Number(cleaned))
  if (!Number.isFinite(parsed) || parsed < 1) return
  emit('update:timeline', { ...props.timeline, fps: Math.min(240, Math.max(1, parsed)) })
}
</script>

<template>
  <div class="tl__bar">
    <NSelect
      size="small"
      class="tl__clip"
      :value="activeClip?.id ?? null"
      :options="clipOptions"
      :consistent-menu-width="false"
      :render-label="renderMarqueeLabel"
      :placeholder="t('studioEditor.modelAnim.timeline.clip')"
      @update:value="(v) => emit('update:timeline', { ...timeline, clipId: String(v) })"
    />
    <NTooltip>
      <template #trigger>
        <NButton
          size="small"
          secondary
          class="tl__icon-btn"
          :aria-label="t('studioEditor.modelAnim.timeline.createClip')"
          @click="emit('createClip')"
        >
          <template #icon><Plus :size="13" /></template>
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.timeline.createClip') }}
    </NTooltip>

    <NButton
      size="small"
      :type="timeline.playing ? 'warning' : 'primary'"
      :disabled="!activeClip && !canPlayController"
      @click="emit('update:timeline', { ...timeline, playing: !timeline.playing })"
    >
      <template #icon>
        <Pause v-if="timeline.playing" :size="12" />
        <Play v-else :size="12" />
      </template>
      {{
        timeline.playing
          ? t('studioEditor.modelAnim.timeline.pause')
          : t('studioEditor.modelAnim.timeline.play')
      }}
    </NButton>
    <NButton
      size="small"
      quaternary
      class="tl__icon-btn"
      :aria-label="t('studioEditor.modelAnim.timeline.stop')"
      @click="emit('update:timeline', { ...timeline, playing: false, currentTime: 0 })"
    >
      <template #icon><Square :size="12" /></template>
    </NButton>

    <div class="tl__scrub">
      <NSlider
        :value="displayTime"
        :min="0"
        :max="clipDuration"
        :step="1 / Math.max(1, timeline.fps)"
        :format-tooltip="(v: number) => `${v.toFixed(2)}s`"
        @update:value="(v) => emit('update:timeline', { ...timeline, currentTime: Number(v) })"
      />
    </div>
    <span class="tl__time">
      {{
        t('studioEditor.modelAnim.timeline.timeWithDur', {
          cur: displayTime.toFixed(2),
          dur: clipDuration.toFixed(2)
        })
      }}
    </span>

    <NSelect
      size="small"
      filterable
      tag
      class="tl__fps"
      :value="timeline.fps"
      :options="fpsOptions"
      :consistent-menu-width="false"
      @update:value="handleFpsUpdate"
    />
    <NSelect
      size="small"
      class="tl__loop"
      :value="timeline.loopMode"
      :options="loopOptions"
      :consistent-menu-width="false"
      @update:value="
        (v) => emit('update:timeline', { ...timeline, loopMode: v as TimelineLoopMode })
      "
    />
  </div>
</template>

<style scoped>
.tl__bar {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 28px;
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: nowrap;
}
.tl__icon-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  flex-shrink: 0;
}
.tl__clip {
  flex: 0 1 136px;
  min-width: 84px;
}
.tl__fps {
  width: 84px;
  min-width: 78px;
  flex-shrink: 0;
}
.tl__loop {
  width: 78px;
  flex-shrink: 0;
}
.tl__scrub {
  min-width: 60px;
  flex: 1 1 72px;
}
.tl__time {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  min-width: 76px;
  text-align: right;
  flex-shrink: 0;
}
@container timeline (max-width: 599px) {
  .tl__bar {
    flex-wrap: wrap;
  }
  .tl__scrub {
    min-width: 84px;
    flex: 1 1 110px;
  }
}
</style>
