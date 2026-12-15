<script setup lang="ts">
/** 关键帧参数与 Molang 变量调试器：直接展示骨骼通道、时间、插值、彩色 XYZ 拖拽数值与 Molang 切换。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NInputNumber, NSelect, NSlider } from 'naive-ui'
import { Code2 } from 'lucide-vue-next'
import type { BoneChannel, InterpolationMode, Keyframe } from '@workbench/mc-model-anim-engine'
import MarqueeText from '../../../../../../components/base/MarqueeText.vue'
import { formatScalarInput, patchKeyframeAxis, updateKeyframeInterpolation } from '../timeline-ops'

const props = withDefaults(
  defineProps<{
    readonly activeKf: Keyframe | null
    readonly selectedBone?: string
    readonly selectedChannel?: BoneChannel
    readonly clipVarNames: readonly string[]
    readonly molangVars: Record<string, number>
  }>(),
  { selectedBone: '', selectedChannel: 'rotation' }
)

const emit = defineEmits<{
  patchKf: [nextKf: Keyframe]
  'update:molangVars': [next: Record<string, number>]
}>()

const { t } = useI18n()
const molangMode = ref(false)
let scrubState: {
  readonly side: 'pre' | 'post'
  readonly axis: 0 | 1 | 2
  readonly startX: number
  readonly startVal: number
} | null = null

const hasStringExpr = computed(() => {
  const dp = props.activeKf?.dataPoints[0]
  if (!dp) return false
  return [...dp.pre, ...(dp.post ?? [])].some((v) => typeof v === 'string')
})

watch(
  () => props.activeKf?.id,
  () => {
    molangMode.value = hasStringExpr.value
  },
  { immediate: true }
)

const interpOptions = computed(() => [
  { label: t('studioEditor.modelAnim.timeline.interpLinear'), value: 'linear' },
  { label: t('studioEditor.modelAnim.timeline.interpCatmullrom'), value: 'catmullrom' },
  { label: t('studioEditor.modelAnim.timeline.interpBezier'), value: 'bezier' },
  { label: t('studioEditor.modelAnim.timeline.interpStep'), value: 'step' }
])

const axisItems = computed(() => [
  { axis: 0 as const, label: t('studioEditor.modelAnim.timeline.axisX'), cls: 'is-x' },
  { axis: 1 as const, label: t('studioEditor.modelAnim.timeline.axisY'), cls: 'is-y' },
  { axis: 2 as const, label: t('studioEditor.modelAnim.timeline.axisZ'), cls: 'is-z' }
])

const showPostRow = computed(
  () =>
    props.activeKf?.interpolation === 'step' || props.activeKf?.dataPoints[0]?.post !== undefined
)

const useExprInputs = computed(() => molangMode.value || hasStringExpr.value)

function readNumericAxis(side: 'pre' | 'post', axis: 0 | 1 | 2): number {
  const dp = props.activeKf?.dataPoints[0]
  const raw = side === 'post' ? (dp?.post?.[axis] ?? dp?.pre[axis]) : dp?.pre[axis]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
}

function updateTime(val: number | null): void {
  if (!props.activeKf) return
  emit('patchKf', { ...props.activeKf, time: Math.max(0, Number(val ?? 0)) })
}

function updateInterp(val: string | number): void {
  if (!props.activeKf) return
  emit('patchKf', updateKeyframeInterpolation(props.activeKf, val as InterpolationMode))
}

function updateAxis(side: 'pre' | 'post', axis: 0 | 1 | 2, raw: string): void {
  if (!props.activeKf) return
  emit('patchKf', patchKeyframeAxis(props.activeKf, { side, axis, raw }))
}

function onScrubDown(side: 'pre' | 'post', axis: 0 | 1 | 2, e: PointerEvent): void {
  const target = e.currentTarget as HTMLElement | null
  try {
    target?.setPointerCapture?.(e.pointerId)
  } catch {
    // 忽略合成指针捕获异常
  }
  scrubState = { side, axis, startX: e.clientX, startVal: readNumericAxis(side, axis) }
}

function onScrubMove(e: PointerEvent): void {
  if (!scrubState || !props.activeKf) return
  const scale = props.selectedChannel === 'scale' ? 0.01 : e.shiftKey ? 0.05 : 0.25
  const next = Number((scrubState.startVal + (e.clientX - scrubState.startX) * scale).toFixed(3))
  updateAxis(scrubState.side, scrubState.axis, String(next))
}

function onScrubUp(e: PointerEvent): void {
  const target = e.currentTarget as HTMLElement | null
  try {
    target?.releasePointerCapture?.(e.pointerId)
  } catch {
    // 忽略指针释放异常
  }
  scrubState = null
}
</script>

<template>
  <div v-if="activeKf" class="tl-edit">
    <div class="tl-edit__row">
      <span v-if="selectedBone" class="tl-edit__target">
        <span class="tl-edit__ch-dot" :class="`is-${selectedChannel}`" />
        <MarqueeText :text="`${selectedBone}.${selectedChannel}`" />
      </span>
      <NInputNumber
        size="small"
        class="tl-edit__num"
        :value="activeKf.time"
        :min="0"
        :step="0.05"
        @update:value="updateTime"
      />
      <NSelect
        size="small"
        class="tl-edit__sm"
        :value="activeKf.interpolation"
        :options="interpOptions"
        @update:value="updateInterp"
      />
      <NButton
        size="small"
        :type="useExprInputs ? 'primary' : 'default'"
        :secondary="useExprInputs"
        :quaternary="!useExprInputs"
        class="tl-edit__molang-btn"
        @click="molangMode = !molangMode"
      >
        <template #icon><Code2 :size="12" /></template>
        {{ t('studioEditor.modelAnim.timeline.molangMode') }}
      </NButton>
    </div>

    <div class="tl-edit__vec">
      <span class="tl-edit__lbl">{{ t('studioEditor.modelAnim.timeline.preValue') }}</span>
      <div v-for="item in axisItems" :key="`pre-${item.axis}`" class="tl-edit__axis">
        <span
          class="tl-edit__axis-tag"
          :class="item.cls"
          @pointerdown="(e) => onScrubDown('pre', item.axis, e)"
          @pointermove="onScrubMove"
          @pointerup="onScrubUp"
          @pointercancel="onScrubUp"
        >
          {{ item.label }}
        </span>
        <NInput
          v-if="useExprInputs"
          size="small"
          class="tl-edit__axis-in"
          :value="formatScalarInput(activeKf.dataPoints[0]?.pre[item.axis])"
          @update:value="(v) => updateAxis('pre', item.axis, v)"
        />
        <NInputNumber
          v-else
          size="small"
          class="tl-edit__axis-in"
          :show-button="false"
          :step="selectedChannel === 'scale' ? 0.05 : 1"
          :value="readNumericAxis('pre', item.axis)"
          @update:value="(v) => updateAxis('pre', item.axis, String(v ?? 0))"
        />
      </div>
    </div>

    <div v-if="showPostRow" class="tl-edit__vec">
      <span class="tl-edit__lbl">{{ t('studioEditor.modelAnim.timeline.postValue') }}</span>
      <div v-for="item in axisItems" :key="`post-${item.axis}`" class="tl-edit__axis">
        <span
          class="tl-edit__axis-tag"
          :class="item.cls"
          @pointerdown="(e) => onScrubDown('post', item.axis, e)"
          @pointermove="onScrubMove"
          @pointerup="onScrubUp"
          @pointercancel="onScrubUp"
        >
          {{ item.label }}
        </span>
        <NInput
          v-if="useExprInputs"
          size="small"
          class="tl-edit__axis-in"
          :value="
            formatScalarInput(
              activeKf.dataPoints[0]?.post?.[item.axis] ?? activeKf.dataPoints[0]?.pre[item.axis]
            )
          "
          @update:value="(v) => updateAxis('post', item.axis, v)"
        />
        <NInputNumber
          v-else
          size="small"
          class="tl-edit__axis-in"
          :show-button="false"
          :step="selectedChannel === 'scale' ? 0.05 : 1"
          :value="readNumericAxis('post', item.axis)"
          @update:value="(v) => updateAxis('post', item.axis, String(v ?? 0))"
        />
      </div>
    </div>
  </div>

  <div v-if="clipVarNames.length > 0" class="tl-vars">
    <div class="tl-vars__title">{{ t('studioEditor.modelAnim.timeline.molangVars') }}</div>
    <div v-for="vname in clipVarNames" :key="vname" class="tl-vars__row">
      <MarqueeText class="tl-vars__name" :text="vname" />
      <NSlider
        :value="molangVars[vname] ?? 0"
        :min="-10"
        :max="10"
        :step="0.1"
        @update:value="(v) => emit('update:molangVars', { ...molangVars, [vname]: Number(v) })"
      />
    </div>
  </div>
</template>

<style scoped>
.tl-edit,
.tl-vars {
  padding: 6px 8px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-raised);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tl-edit__row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.tl-edit__target {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 164px;
  min-width: 0;
  padding: 2px 6px;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
}
.tl-edit__ch-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}
.tl-edit__ch-dot.is-position {
  background: var(--nw-success);
}
.tl-edit__ch-dot.is-rotation {
  background: var(--nw-info);
}
.tl-edit__ch-dot.is-scale {
  background: var(--nw-purple);
}
.tl-edit__num {
  width: 88px;
}
.tl-edit__sm {
  width: 108px;
}
.tl-edit__molang-btn {
  flex-shrink: 0;
}
.tl-edit__vec {
  display: grid;
  grid-template-columns: 88px repeat(3, minmax(0, 1fr));
  align-items: center;
  gap: 4px;
}
.tl-edit__axis {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 2px;
}
.tl-edit__axis-tag {
  width: 18px;
  height: 24px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  border: 1px solid var(--nw-border);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: ew-resize;
  user-select: none;
  flex-shrink: 0;
}
.tl-edit__axis-tag.is-x {
  color: var(--nw-error);
}
.tl-edit__axis-tag.is-y {
  color: var(--nw-success);
}
.tl-edit__axis-tag.is-z {
  color: var(--nw-info);
}
.tl-edit__axis-in {
  flex: 1;
  min-width: 0;
}
.tl-edit__lbl,
.tl-vars__title {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tl-vars__row {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.tl-vars__name {
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
}
</style>
