<script setup lang="ts">
/** 标题栏插件长任务活动胶囊：纯展示组件，仅在存在活跃或最近失败任务时显示。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Activity, ExternalLink, X } from 'lucide-vue-next'
import { NButton, NPopover, NProgress, NTag } from 'naive-ui'
import type { PluginTaskView } from '../../../../shared/dto/plugins'
import StatusDot from '../base/StatusDot.vue'

const props = defineProps<{
  tasks: readonly PluginTaskView[]
}>()

const emit = defineEmits<{
  cancel: [taskId: string]
  openView: [pluginId: string, viewId: string]
}>()

const { t } = useI18n()

const runningTasks = computed(() => props.tasks.filter((task) => task.status === 'running'))
const failedTasks = computed(() => props.tasks.filter((task) => task.status === 'failed'))
const activeOrFailed = computed(() => [...runningTasks.value, ...failedTasks.value])
const visible = computed(() => activeOrFailed.value.length > 0)
const primary = computed(() => runningTasks.value[0] ?? failedTasks.value[0] ?? null)

const primaryPercent = computed(() => {
  const value = primary.value?.progress
  if (value === null || value === undefined) return null
  return Math.max(0, Math.min(100, Math.round(value)))
})

const pillTone = computed(() => (runningTasks.value.length > 0 ? 'running' : 'failed'))

const summaryLabel = computed(() => {
  if (runningTasks.value.length > 0) {
    return t('plugins.tasks.runningCount', { n: runningTasks.value.length })
  }
  return t('plugins.tasks.failedCount', { n: failedTasks.value.length })
})

function statusTagType(status: PluginTaskView['status']): 'info' | 'success' | 'error' | 'warning' {
  if (status === 'completed') return 'success'
  if (status === 'failed') return 'error'
  if (status === 'cancelled') return 'warning'
  return 'info'
}
</script>

<template>
  <NPopover v-if="visible" trigger="click" placement="bottom-end" :width="360">
    <template #trigger>
      <button type="button" class="task-pill nw-pressable" :class="`is-${pillTone}`">
        <StatusDot
          :tone="runningTasks.length > 0 ? 'info' : 'error'"
          :pulse="runningTasks.length > 0"
          :size="6"
        />
        <Activity :size="13" class="task-pill__icon" />
        <span class="task-pill__count">{{ summaryLabel }}</span>
        <span v-if="primaryPercent !== null" class="task-pill__pct">
          {{ t('plugins.tasks.percent', { pct: primaryPercent }) }}
        </span>
        <span v-if="primary?.rateText" class="task-pill__rate">{{ primary.rateText }}</span>
        <span
          v-if="primaryPercent !== null && runningTasks.length > 0"
          class="task-pill__bar"
          aria-hidden="true"
        >
          <span class="task-pill__fill" :style="{ width: `${primaryPercent}%` }" />
        </span>
      </button>
    </template>
    <div class="task-popover">
      <div class="task-popover__head">
        <span>{{ t('plugins.tasks.popoverTitle') }}</span>
        <span class="task-popover__sub">{{ summaryLabel }}</span>
      </div>
      <div class="task-popover__list">
        <div
          v-for="(task, index) in activeOrFailed"
          :key="task.taskId"
          class="task-row nw-rise"
          :style="{ '--i': index }"
        >
          <div class="task-row__top">
            <div class="task-row__title">
              <span class="task-row__plugin">{{ task.pluginName }}</span>
              <span class="task-row__name">{{ task.title }}</span>
            </div>
            <NTag size="small" :bordered="false" :type="statusTagType(task.status)">
              {{ t(`plugins.tasks.status.${task.status}`) }}
            </NTag>
          </div>
          <NProgress
            v-if="task.progress !== null"
            type="line"
            :percentage="Math.max(0, Math.min(100, Math.round(task.progress)))"
            :status="task.status === 'failed' ? 'error' : 'default'"
            :show-indicator="false"
            :height="4"
          />
          <div class="task-row__bottom">
            <span class="task-row__detail">
              {{ task.detail || task.rateText || t('plugins.tasks.noDetail') }}
              <template v-if="task.detail && task.rateText"> · {{ task.rateText }}</template>
            </span>
            <div class="task-row__actions">
              <NButton
                v-if="task.viewId"
                size="tiny"
                quaternary
                :aria-label="t('plugins.tasks.openPanel')"
                @click="emit('openView', task.pluginId, task.viewId)"
              >
                <template #icon><ExternalLink :size="12" /></template>
              </NButton>
              <NButton
                v-if="task.status === 'running'"
                size="tiny"
                quaternary
                type="error"
                :aria-label="t('plugins.tasks.cancel')"
                @click="emit('cancel', task.taskId)"
              >
                <template #icon><X :size="12" /></template>
              </NButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  </NPopover>
</template>

<style scoped>
.task-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  max-width: 100%;
  padding: 0 10px;
  overflow: hidden;
  border: 1px solid var(--nw-border-strong);
  border-radius: 999px;
  background: var(--nw-bg-raised);
  color: var(--nw-text);
  font-size: var(--nw-fs-xs);
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.task-pill:hover {
  background: var(--nw-bg-strong);
}

.task-pill__icon {
  flex: none;
  color: var(--nw-text-2);
}

.task-pill__count {
  flex: none;
  font-weight: 500;
}

.task-pill__pct {
  flex: none;
  font-family: var(--nw-mono);
  font-variant-numeric: tabular-nums;
  color: var(--nw-info);
}

.task-pill__rate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--nw-text-3);
  font-family: var(--nw-mono);
}

.task-pill__bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: transparent;
}

.task-pill__fill {
  display: block;
  height: 100%;
  background: var(--nw-info);
  transition: width var(--nw-dur) var(--nw-ease);
}

.task-popover {
  display: grid;
  gap: var(--nw-sp-2);
}

.task-popover__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--nw-fs-sm);
  font-weight: 600;
}

.task-popover__sub {
  font-size: var(--nw-fs-xs);
  font-weight: 400;
  color: var(--nw-text-3);
}

.task-popover__list {
  display: grid;
  gap: var(--nw-sp-2);
  max-height: 280px;
  overflow-y: auto;
}

.task-row {
  display: grid;
  gap: 6px;
  padding: var(--nw-sp-2);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-panel);
}

.task-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
}

.task-row__title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: var(--nw-fs-xs);
}

.task-row__plugin {
  flex: none;
  color: var(--nw-text-3);
}

.task-row__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.task-row__bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
}

.task-row__detail {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.task-row__actions {
  display: inline-flex;
  flex: none;
  gap: 2px;
}
</style>
