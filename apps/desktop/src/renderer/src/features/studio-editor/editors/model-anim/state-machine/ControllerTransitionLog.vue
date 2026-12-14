<script setup lang="ts">
/** 动画控制器状态机实时跳转日志表格。 */
import { useI18n } from 'vue-i18n'
import type { ControllerTransitionLogEntry } from '@workbench/mc-model-anim-engine'

defineProps<{
  readonly transitionLog: readonly ControllerTransitionLogEntry[]
}>()

const { t } = useI18n()
const L = (k: string): string => t(`studioEditor.modelAnim.controller.${k}`)
</script>

<template>
  <div class="sm-log">
    <div v-if="transitionLog.length === 0" class="sm-log__empty">{{ L('logEmpty') }}</div>
    <table v-else class="sm-tbl">
      <thead>
        <tr>
          <th v-for="c in ['logTick', 'logTime', 'logRoute', 'logCond'] as const" :key="c">
            {{ L(c) }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(r, i) in [...transitionLog].reverse()" :key="`${r.tick}-${i}`">
          <td>{{ r.tick }}</td>
          <td>{{ `${r.timeSec.toFixed(2)}s` }}</td>
          <td>{{ `${r.fromState} / ${r.toState}` }}</td>
          <td>{{ r.condition }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.sm-log {
  max-height: 52px;
  overflow-y: auto;
  padding: 4px 8px;
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--nw-fs-xs);
  flex-shrink: 0;
}
.sm-log__empty {
  color: var(--nw-text-3);
}
.sm-tbl {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
.sm-tbl th {
  color: var(--nw-text-3);
}
.sm-tbl th,
.sm-tbl td {
  padding: 2px 6px 2px 0;
  border-bottom: 1px solid var(--nw-border);
}
</style>
