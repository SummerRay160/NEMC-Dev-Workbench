<script setup lang="ts">
/** 选中骨骼的 XYZ 欧拉关节限位与刚度阻尼子编辑器。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NInputNumber, NSlider } from 'naive-ui'
import type { RigJointLimit } from '@workbench/mc-model-anim-engine'

const props = withDefaults(
  defineProps<{
    readonly boneName: string
    readonly limit: RigJointLimit | null
    readonly readonly?: boolean
  }>(),
  { readonly: false }
)

const emit = defineEmits<{
  'update:limit': [next: RigJointLimit]
  resetLimit: []
}>()

const { t } = useI18n()
const tr = (key: string): string => t(`studioEditor.modelAnim.tools.${key}`)

const DEFAULT_LIMIT: RigJointLimit = {
  min: [-180, -180, -180],
  max: [180, 180, 180],
  stiffness: 0.5
}

const activeLimit = computed<RigJointLimit>(() => props.limit ?? DEFAULT_LIMIT)

const AXIS_ROWS = [
  { idx: 0 as const, labelKey: 'rigLimitAxisX' },
  { idx: 1 as const, labelKey: 'rigLimitAxisY' },
  { idx: 2 as const, labelKey: 'rigLimitAxisZ' }
] as const

function updateAxis(axis: 0 | 1 | 2, bound: 'min' | 'max', rawVal: number | null): void {
  if (props.readonly) return
  const base = activeLimit.value
  const val =
    rawVal === null || !Number.isFinite(rawVal) ? 0 : Math.max(-180, Math.min(180, rawVal))
  const nextMin: [number, number, number] = [base.min[0], base.min[1], base.min[2]]
  const nextMax: [number, number, number] = [base.max[0], base.max[1], base.max[2]]
  if (bound === 'min') {
    nextMin[axis] = val
    if (nextMax[axis] < val) nextMax[axis] = val
  } else {
    nextMax[axis] = val
    if (nextMin[axis] > val) nextMin[axis] = val
  }
  emit('update:limit', {
    min: nextMin,
    max: nextMax,
    stiffness: base.stiffness ?? 0.5
  })
}

function updateStiffness(val: number): void {
  if (props.readonly) return
  const base = activeLimit.value
  emit('update:limit', {
    min: base.min,
    max: base.max,
    stiffness: Math.max(0, Math.min(1, Number(val)))
  })
}
</script>

<template>
  <div class="jlim">
    <div class="jlim__head">
      <span class="jlim__title">{{ tr('rigLimitTitle') }}</span>
      <NButton
        size="small"
        quaternary
        :disabled="readonly || !boneName"
        @click="emit('resetLimit')"
      >
        {{ tr('rigLimitReset') }}
      </NButton>
    </div>

    <p v-if="!limit" class="jlim__hint">{{ tr('rigLimitNone') }}</p>

    <div class="jlim__cols-head">
      <span />
      <span>{{ tr('rigLimitMin') }}</span>
      <span>{{ tr('rigLimitMax') }}</span>
    </div>

    <div v-for="axis in AXIS_ROWS" :key="axis.idx" class="jlim__row">
      <span class="jlim__axis">{{ tr(axis.labelKey) }}</span>
      <NInputNumber
        size="small"
        class="jlim__num"
        :show-button="false"
        :min="-180"
        :max="180"
        :step="5"
        :disabled="readonly"
        :value="activeLimit.min[axis.idx]"
        @update:value="(v) => updateAxis(axis.idx, 'min', v)"
      />
      <NInputNumber
        size="small"
        class="jlim__num"
        :show-button="false"
        :min="-180"
        :max="180"
        :step="5"
        :disabled="readonly"
        :value="activeLimit.max[axis.idx]"
        @update:value="(v) => updateAxis(axis.idx, 'max', v)"
      />
    </div>

    <div class="jlim__stiff">
      <span class="jlim__axis">{{ tr('rigLimitStiffness') }}</span>
      <NSlider
        :min="0"
        :max="1"
        :step="0.05"
        :disabled="readonly"
        :value="activeLimit.stiffness ?? 0.5"
        @update:value="updateStiffness"
      />
      <span class="jlim__readout">{{ (activeLimit.stiffness ?? 0.5).toFixed(2) }}</span>
    </div>
  </div>
</template>

<style scoped>
.jlim {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.jlim__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.jlim__title {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-3);
}
.jlim__hint {
  margin: 0;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
.jlim__cols-head,
.jlim__row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}
.jlim__cols-head {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}
.jlim__axis {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.jlim__num {
  width: 100%;
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
}
.jlim__stiff {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) 36px;
  align-items: center;
  gap: 8px;
  min-height: var(--nw-h-sm);
}
.jlim__readout {
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  text-align: right;
}
</style>
