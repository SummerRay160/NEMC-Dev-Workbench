<script setup lang="ts">
/** 三维向量输入行：左标签右三列数值输入，对齐检查器表单网格。 */
import { NInputNumber } from 'naive-ui'
import type { Vec3 } from '@workbench/mc-model-anim-engine'

const props = defineProps<{
  readonly label: string
  readonly value: Vec3
  readonly step?: number
}>()

const emit = defineEmits<{
  'update:value': [next: Vec3]
}>()

function updateAt(index: 0 | 1 | 2, val: number | null): void {
  const num = Number(val ?? 0)
  const next: [number, number, number] = [props.value[0], props.value[1], props.value[2]]
  next[index] = Number.isFinite(num) ? num : 0
  emit('update:value', next)
}
</script>

<template>
  <div class="field field--tuple">
    <span class="field__label" :title="label">{{ label }}</span>
    <div class="field__triple">
      <NInputNumber
        size="small"
        :show-button="false"
        :value="value[0]"
        :step="step ?? 1"
        @update:value="(v) => updateAt(0, v)"
      />
      <NInputNumber
        size="small"
        :show-button="false"
        :value="value[1]"
        :step="step ?? 1"
        @update:value="(v) => updateAt(1, v)"
      />
      <NInputNumber
        size="small"
        :show-button="false"
        :value="value[2]"
        :step="step ?? 1"
        @update:value="(v) => updateAt(2, v)"
      />
    </div>
  </div>
</template>

<style scoped>
.field {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.field__label {
  font-size: var(--nw-fs-sm);
  color: var(--nw-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.field__triple {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
@container inspector (max-width: 319px) {
  .field--tuple {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
</style>
