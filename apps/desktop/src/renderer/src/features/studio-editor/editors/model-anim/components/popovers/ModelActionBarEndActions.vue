<script setup lang="ts">
/** 模型与动作顶部工具栏右侧操作组：Blockbench 外联、导出菜单、Agent 协同入口、外改重载与保存。 */
import { useI18n } from 'vue-i18n'
import { NButton, NTooltip } from 'naive-ui'
import { Bot, RefreshCw, Save } from 'lucide-vue-next'
import type { EditorSubmode } from '../../../../../../../../shared/dto/studio-editor'
import type { RecordFormat } from '../../rendering/types'
import ModelExportMenu from './ModelExportMenu.vue'
import OpenBlockbenchButton from './OpenBlockbenchButton.vue'

withDefaults(
  defineProps<{
    readonly submode: EditorSubmode
    readonly recording: boolean
    readonly canOpenBlockbench: boolean
    readonly openingBlockbench: boolean
    readonly externalChanged: boolean
    readonly dirty: boolean
    readonly hasDraft?: boolean
  }>(),
  { hasDraft: false }
)

const emit = defineEmits<{
  screenshot: [scale: 1 | 2]
  sendToAgent: []
  openAgent: []
  record: [format: RecordFormat]
  save: []
  reload: []
  openInBlockbench: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="ma-bar__right">
    <OpenBlockbenchButton
      :can-open="canOpenBlockbench"
      :loading="openingBlockbench"
      @click="emit('openInBlockbench')"
    />
    <ModelExportMenu
      v-if="submode !== 'texture_inspector'"
      :recording="recording"
      @screenshot="(s) => emit('screenshot', s)"
      @send-to-agent="emit('sendToAgent')"
      @record="(f) => emit('record', f)"
    />
    <NTooltip>
      <template #trigger>
        <NButton
          size="small"
          quaternary
          :aria-label="t('studioEditor.agentChat.modeBtn')"
          @click="emit('openAgent')"
        >
          <template #icon><Bot :size="13" /></template>
          {{ t('studioEditor.agentChat.modeBtn') }}
        </NButton>
      </template>
      {{ t('studioEditor.modelAnim.toolbar.agentTip') }}
    </NTooltip>
    <NButton v-if="externalChanged" size="small" type="warning" secondary @click="emit('reload')">
      <template #icon><RefreshCw :size="13" /></template>
      {{ t('studioEditor.toolbar.externalChanged') }}
    </NButton>
    <NButton
      size="small"
      :type="dirty || hasDraft ? 'primary' : 'default'"
      :disabled="!dirty && !hasDraft"
      @click="emit('save')"
    >
      <template #icon><Save :size="13" /></template>
      {{ t('studioEditor.toolbar.save') }}
    </NButton>
  </div>
</template>

<style scoped>
.ma-bar__right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  margin-left: auto;
  flex-wrap: nowrap;
  white-space: nowrap;
  padding-left: 8px;
  border-left: 1px solid var(--nw-border);
}
@media (max-width: 1120px) {
  .ma-bar__right {
    padding-left: 6px;
  }
}
</style>
