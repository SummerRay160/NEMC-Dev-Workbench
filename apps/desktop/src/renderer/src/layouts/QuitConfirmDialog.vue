<script setup lang="ts">
/** 退出应用前存在运行中的开发测试或插件长任务时弹出：选择停止并退出、直接退出或取消。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton } from 'naive-ui'
import type { QuitAction } from '../../../shared/dto/app'
import AppDialog from '../components/base/AppDialog.vue'

const props = withDefaults(
  defineProps<{
    show: boolean
    runningCount: number
    pluginTaskCount?: number
    busy: boolean
  }>(),
  { pluginTaskCount: 0 }
)
const emit = defineEmits<{ decide: [action: QuitAction] }>()
const { t } = useI18n()

const hasTests = computed(() => props.runningCount > 0)
const hasTasks = computed(() => props.pluginTaskCount > 0)

const alertText = computed(() => {
  if (hasTests.value && hasTasks.value) {
    return t('shell.quitConfirm.bothMessage', {
      tests: props.runningCount,
      tasks: props.pluginTaskCount
    })
  }
  if (hasTasks.value) {
    return t('shell.quitConfirm.pluginMessage', { n: props.pluginTaskCount })
  }
  return t('shell.quitConfirm.message', { n: props.runningCount })
})

const detailText = computed(() =>
  hasTasks.value && !hasTests.value
    ? t('shell.quitConfirm.pluginDetail')
    : t('shell.quitConfirm.detail')
)

const stopLabel = computed(() =>
  hasTasks.value && !hasTests.value
    ? t('shell.quitConfirm.stopTasksAndQuit')
    : t('shell.quitConfirm.stopAndQuit')
)

function decide(action: QuitAction): void {
  if (!props.busy) emit('decide', action)
}
</script>

<template>
  <AppDialog
    :show="show"
    :title="t('shell.quitConfirm.title')"
    size="sm"
    :mask-closable="false"
    :closable="!busy"
    @close="decide('cancel')"
  >
    <div class="body">
      <NAlert type="warning" :show-icon="true">
        {{ alertText }}
      </NAlert>
      <p>{{ detailText }}</p>
    </div>
    <template #action>
      <div class="actions">
        <NButton :disabled="busy" @click="decide('cancel')">{{ t('common.cancel') }}</NButton>
        <NButton :disabled="busy" @click="decide('quit')">
          {{ t('shell.quitConfirm.quitAnyway') }}
        </NButton>
        <NButton type="warning" :loading="busy" @click="decide('stop-and-quit')">
          {{ stopLabel }}
        </NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.body {
  display: grid;
  gap: var(--nw-sp-3);
}

.body p {
  margin: 0;
  color: var(--nw-text-2);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--nw-sp-2);
}
</style>
