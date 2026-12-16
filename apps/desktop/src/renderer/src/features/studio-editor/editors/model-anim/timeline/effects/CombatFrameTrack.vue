<script setup lang="ts">
/** 战斗动作帧 5 态交互色带轨道：拖拽区间起止、属性检查与结构化导出入口。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInput, NInputNumber, NSelect, NTag, NTooltip } from 'naive-ui'
import { Download, Plus, Trash2 } from 'lucide-vue-next'
import {
  validateCombatFrames,
  type CombatFrameKind,
  type RigCombatFrame
} from '@workbench/mc-model-anim-engine'
import CombatExportDialog from './CombatExportDialog.vue'

const props = defineProps<{
  readonly tabId: string | null
  readonly clipName: string
  readonly clipDuration: number
  readonly currentTime: number
  readonly frames: readonly RigCombatFrame[]
}>()

const emit = defineEmits<{
  'update:frames': [next: readonly RigCombatFrame[]]
}>()

const { t } = useI18n()
const trackRef = ref<HTMLDivElement | null>(null)
const newKind = ref<CombatFrameKind>('active')
const selectedId = ref<string | null>(null)
const showExport = ref(false)
let dragInfo: {
  readonly id: string
  readonly mode: 'move' | 'start' | 'end'
  readonly originX: number
  readonly origStart: number
  readonly origEnd: number
} | null = null

const kindOptions = computed(() => [
  { label: t('studioEditor.modelAnim.timeline.combatKindWindup'), value: 'windup' },
  { label: t('studioEditor.modelAnim.timeline.combatKindActive'), value: 'active' },
  { label: t('studioEditor.modelAnim.timeline.combatKindHitstop'), value: 'hitstop' },
  { label: t('studioEditor.modelAnim.timeline.combatKindCancel'), value: 'cancel' },
  { label: t('studioEditor.modelAnim.timeline.combatKindRecovery'), value: 'recovery' }
])

const kindLabelMap = computed<Record<CombatFrameKind, string>>(() => ({
  windup: t('studioEditor.modelAnim.timeline.combatKindWindup'),
  active: t('studioEditor.modelAnim.timeline.combatKindActive'),
  hitstop: t('studioEditor.modelAnim.timeline.combatKindHitstop'),
  cancel: t('studioEditor.modelAnim.timeline.combatKindCancel'),
  recovery: t('studioEditor.modelAnim.timeline.combatKindRecovery')
}))

const COMBAT_ISSUE_KEYS = {
  empty_label: 'combatIssueEmptyLabel',
  negative_duration: 'combatIssueNegativeDuration',
  inverted_range: 'combatIssueInvertedRange',
  overlap: 'combatIssueOverlap'
} as const

const issues = computed(() => validateCombatFrames(props.frames))
const issueSummary = computed(() =>
  issues.value
    .map((i) => t(`studioEditor.modelAnim.timeline.${COMBAT_ISSUE_KEYS[i.code]}`))
    .join(' / ')
)
const selectedFrame = computed(
  () => props.frames.find((f) => f.id === selectedId.value) ?? props.frames[0] ?? null
)

function pctOf(timeSec: number): string {
  const dur = Math.max(0.1, props.clipDuration)
  return `${(Math.max(0, Math.min(dur, timeSec)) / dur) * 100}%`
}

function ribbonStyle(frame: RigCombatFrame): Record<string, string> {
  const dur = Math.max(0.1, props.clipDuration)
  const left = (Math.max(0, frame.startTime) / dur) * 100
  const width = Math.max(1, ((frame.endTime - frame.startTime) / dur) * 100)
  return { left: `${left.toFixed(2)}%`, width: `${width.toFixed(2)}%` }
}

function handleAddFrame(): void {
  const dur = Math.max(0.2, props.clipDuration)
  const start = Number(Math.min(dur - 0.1, Math.max(0, props.currentTime)).toFixed(3))
  const end = Number(Math.min(dur, start + 0.25).toFixed(3))
  const created: RigCombatFrame = {
    id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: newKind.value,
    startTime: start,
    endTime: end,
    label: kindLabelMap.value[newKind.value]
  }
  selectedId.value = created.id
  emit('update:frames', [...props.frames, created])
}

function handleDeleteSelected(): void {
  const target = selectedFrame.value
  if (!target) return
  emit(
    'update:frames',
    props.frames.filter((f) => f.id !== target.id)
  )
  selectedId.value = null
}

function patchFrame(next: RigCombatFrame): void {
  emit(
    'update:frames',
    props.frames.map((f) => (f.id === next.id ? next : f))
  )
}

function patchSelected(patch: Partial<RigCombatFrame>): void {
  const cur = selectedFrame.value
  if (cur) patchFrame({ ...cur, ...patch })
}

function startDrag(e: PointerEvent, frame: RigCombatFrame, mode: 'move' | 'start' | 'end'): void {
  e.stopPropagation()
  selectedId.value = frame.id
  const el = trackRef.value
  if (!el) return
  try {
    el.setPointerCapture?.(e.pointerId)
  } catch {
    // 合成或已失效指针忽略捕获异常
  }
  dragInfo = {
    id: frame.id,
    mode,
    originX: e.clientX,
    origStart: frame.startTime,
    origEnd: frame.endTime
  }
}

function onTrackMove(e: PointerEvent): void {
  if (!dragInfo || !trackRef.value) return
  const rect = trackRef.value.getBoundingClientRect()
  if (rect.width <= 0) return
  const dur = Math.max(0.1, props.clipDuration)
  const dt = ((e.clientX - dragInfo.originX) / rect.width) * dur
  const frame = props.frames.find((f) => f.id === dragInfo?.id)
  if (!frame) return
  const minSpan = 0.05
  if (dragInfo.mode === 'move') {
    const span = dragInfo.origEnd - dragInfo.origStart
    const nextStart = Math.max(0, Math.min(dur - span, dragInfo.origStart + dt))
    patchFrame({
      ...frame,
      startTime: Number(nextStart.toFixed(3)),
      endTime: Number((nextStart + span).toFixed(3))
    })
  } else if (dragInfo.mode === 'start') {
    const nextStart = Math.max(0, Math.min(dragInfo.origEnd - minSpan, dragInfo.origStart + dt))
    patchFrame({ ...frame, startTime: Number(nextStart.toFixed(3)) })
  } else {
    const nextEnd = Math.min(dur, Math.max(dragInfo.origStart + minSpan, dragInfo.origEnd + dt))
    patchFrame({ ...frame, endTime: Number(nextEnd.toFixed(3)) })
  }
}

function onTrackUp(e: PointerEvent): void {
  try {
    trackRef.value?.releasePointerCapture?.(e.pointerId)
  } catch {
    // 忽略未捕获指针释放异常
  }
  dragInfo = null
}
</script>

<template>
  <div class="cf">
    <div class="cf__bar">
      <NSelect
        v-model:value="newKind"
        size="small"
        class="cf__kind-sel"
        :options="kindOptions"
        :consistent-menu-width="false"
      />
      <NButton size="small" secondary @click="handleAddFrame">
        <template #icon><Plus :size="12" /></template>
        {{ t('studioEditor.modelAnim.timeline.combatAddFrame') }}
      </NButton>
      <NButton size="small" quaternary :disabled="!selectedFrame" @click="handleDeleteSelected">
        <template #icon><Trash2 :size="12" /></template>
        {{ t('studioEditor.modelAnim.timeline.combatDeleteFrame') }}
      </NButton>

      <NTooltip v-if="issues.length > 0">
        <template #trigger>
          <NTag size="small" type="warning">
            {{ t('studioEditor.modelAnim.timeline.combatValidationCount', { n: issues.length }) }}
          </NTag>
        </template>
        {{ issueSummary }}
      </NTooltip>
      <NTag v-else size="small" type="success">
        {{ t('studioEditor.modelAnim.timeline.combatValidationOk') }}
      </NTag>

      <NButton size="small" type="primary" class="cf__export-btn" @click="showExport = true">
        <template #icon><Download :size="12" /></template>
        {{ t('studioEditor.modelAnim.timeline.combatExport') }}
      </NButton>
    </div>

    <div
      ref="trackRef"
      class="cf__track"
      @pointermove="onTrackMove"
      @pointerup="onTrackUp"
      @pointercancel="onTrackUp"
    >
      <div
        v-for="frame in frames"
        :key="frame.id"
        class="cf__ribbon"
        :class="[`cf__ribbon--${frame.kind}`, { 'is-selected': selectedFrame?.id === frame.id }]"
        :style="ribbonStyle(frame)"
        @pointerdown="(e) => startDrag(e, frame, 'move')"
      >
        <span class="cf__edge cf__edge--l" @pointerdown="(e) => startDrag(e, frame, 'start')" />
        <span class="cf__ribbon-label">
          {{ `${frame.label} (${frame.startTime.toFixed(2)}-${frame.endTime.toFixed(2)})` }}
        </span>
        <span class="cf__edge cf__edge--r" @pointerdown="(e) => startDrag(e, frame, 'end')" />
      </div>
      <div class="cf__playhead" :style="{ left: pctOf(currentTime) }" />
    </div>

    <div v-if="selectedFrame" class="cf__inspector">
      <NInput
        size="small"
        class="cf__label-input"
        :value="selectedFrame.label"
        :placeholder="t('studioEditor.modelAnim.timeline.combatLabel')"
        @update:value="(v) => patchSelected({ label: v })"
      />
      <NSelect
        size="small"
        class="cf__kind-edit"
        :value="selectedFrame.kind"
        :options="kindOptions"
        @update:value="(v) => patchSelected({ kind: v as CombatFrameKind })"
      />
      <NInputNumber
        size="small"
        class="cf__time-num"
        :value="selectedFrame.startTime"
        :min="0"
        :max="clipDuration"
        :step="0.05"
        @update:value="(v) => patchSelected({ startTime: Number(v ?? 0) })"
      />
      <NInputNumber
        size="small"
        class="cf__time-num"
        :value="selectedFrame.endTime"
        :min="0"
        :max="clipDuration"
        :step="0.05"
        @update:value="(v) => patchSelected({ endTime: Number(v ?? 0) })"
      />
    </div>
    <p v-else class="cf__empty">{{ t('studioEditor.modelAnim.timeline.combatEmpty') }}</p>

    <CombatExportDialog
      :show="showExport"
      :tab-id="tabId"
      :clip-name="clipName"
      :clip-length-sec="clipDuration"
      :frames="frames"
      @close="showExport = false"
    />
  </div>
</template>

<style scoped>
.cf {
  flex: 1 0 auto;
  min-height: 112px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cf__bar {
  min-height: 28px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
.cf__kind-sel {
  width: 112px;
}
.cf__export-btn {
  margin-left: auto;
}
.cf__track {
  position: relative;
  height: 44px;
  flex-shrink: 0;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  overflow: hidden;
}
.cf__ribbon {
  position: absolute;
  top: 8px;
  height: 28px;
  min-width: 8px;
  border-radius: var(--nw-radius-sm);
  color: var(--nw-text);
  display: flex;
  align-items: center;
  padding: 0 8px;
  box-sizing: border-box;
  cursor: grab;
  user-select: none;
}
.cf__ribbon.is-selected {
  outline: 1px solid var(--nw-primary);
}
.cf__ribbon--windup {
  background: var(--nw-warning-soft);
  border: 1px solid var(--nw-warning);
  border-left-width: 3px;
}
.cf__ribbon--active {
  background: var(--nw-error-soft);
  border: 1px solid var(--nw-error);
  border-left-width: 3px;
}
.cf__ribbon--hitstop {
  background: var(--nw-purple-soft);
  border: 1px solid var(--nw-purple);
  border-left-width: 3px;
}
.cf__ribbon--cancel {
  background: var(--nw-cyan-soft);
  border: 1px solid var(--nw-cyan);
  border-left-width: 3px;
}
.cf__ribbon--recovery {
  background: var(--nw-success-soft);
  border: 1px solid var(--nw-success);
  border-left-width: 3px;
}
.cf__ribbon-label {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--nw-fs-xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cf__edge {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 6px;
  cursor: ew-resize;
}
.cf__edge--l {
  left: 0;
}
.cf__edge--r {
  right: 0;
}
.cf__playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--nw-cyan);
  pointer-events: none;
}
.cf__inspector {
  min-height: 28px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  flex-shrink: 0;
  padding: 4px 6px;
  background: var(--nw-bg-raised);
  border-radius: var(--nw-radius-sm);
}
.cf__label-input {
  flex: 1 1 120px;
  min-width: 96px;
}
.cf__kind-edit {
  width: 108px;
}
.cf__time-num {
  width: 88px;
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
}
.cf__empty {
  margin: 4px 0;
  text-align: center;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
</style>
