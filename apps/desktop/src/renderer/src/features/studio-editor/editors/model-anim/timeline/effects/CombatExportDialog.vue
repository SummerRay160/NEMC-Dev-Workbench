<script setup lang="ts">
/** 战斗帧导出弹窗：支持 ModSDK Python 与 Java ARPG JSON 目标切换、实时预览与安全写盘。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isOk } from '@workbench/shared'
import { NAlert, NButton, NInput, NTab, NTabs, useMessage } from 'naive-ui'
import {
  buildCombatFrameExport,
  type CombatExportTarget,
  type RigCombatFrame
} from '@workbench/mc-model-anim-engine'
import AppDialog from '../../../../../../components/base/AppDialog.vue'
import { useRequest } from '../../../../../../composables/use-request'
import { studioEditorApi } from '../../../../studio-editor-api'

const props = defineProps<{
  readonly show: boolean
  readonly tabId: string | null
  readonly clipName: string
  readonly clipLengthSec: number
  readonly frames: readonly RigCombatFrame[]
}>()

const emit = defineEmits<{
  close: []
}>()

const { t } = useI18n()
const message = useMessage()
const { failureText } = useRequest()
const target = ref<CombatExportTarget>('modsdk_python')
const outputRelativePath = ref('behavior_pack/scripts/combat_frames.py')
const exporting = ref(false)

watch(target, (nextTarget, prevTarget) => {
  if (nextTarget === prevTarget) return
  if (nextTarget === 'modsdk_python' && outputRelativePath.value.endsWith('.json')) {
    outputRelativePath.value = outputRelativePath.value.replace(/\.json$/i, '.py')
  } else if (nextTarget === 'java_arpg' && outputRelativePath.value.endsWith('.py')) {
    outputRelativePath.value = outputRelativePath.value.replace(/\.py$/i, '.json')
  }
})

const exportPreview = computed(() =>
  buildCombatFrameExport({
    clipName: props.clipName || 'animation.clip',
    clipLengthSec: Math.max(0.1, props.clipLengthSec),
    frames: props.frames,
    target: target.value,
    tickRate: 20
  })
)

const COMBAT_ISSUE_KEYS = {
  empty_label: 'combatIssueEmptyLabel',
  negative_duration: 'combatIssueNegativeDuration',
  inverted_range: 'combatIssueInvertedRange',
  overlap: 'combatIssueOverlap'
} as const

const hasBlockingIssues = computed(() => exportPreview.value.issues.length > 0)
const blockingIssueText = computed(() =>
  exportPreview.value.issues
    .map((i) => t(`studioEditor.modelAnim.timeline.${COMBAT_ISSUE_KEYS[i.code]}`))
    .join(' / ')
)

async function handleExport(): Promise<void> {
  if (!props.tabId) {
    message.warning(t('studioEditor.modelAnim.timeline.combatNoSession'))
    return
  }
  if (hasBlockingIssues.value || !outputRelativePath.value.trim()) return
  exporting.value = true
  try {
    const res = await studioEditorApi.combatFramesExport({
      tabId: props.tabId,
      clipName: props.clipName || 'animation.clip',
      clipLengthSec: Math.max(0.1, props.clipLengthSec),
      target: target.value,
      outputRelativePath: outputRelativePath.value.trim(),
      frames: props.frames
    })
    if (isOk(res)) {
      message.success(
        t('studioEditor.modelAnim.timeline.combatExportDone', {
          count: res.value.frameCount,
          path: res.value.relativePath
        })
      )
      emit('close')
    } else {
      const msg = failureText(res)
      if (msg) message.error(msg)
    }
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <AppDialog
    :show="show"
    size="sm"
    :mask-closable="false"
    :title="t('studioEditor.modelAnim.timeline.combatExportTitle')"
    @close="emit('close')"
  >
    <div class="ce-body">
      <NTabs v-model:value="target" type="segment" size="small">
        <NTab name="modsdk_python">{{
          t('studioEditor.modelAnim.timeline.combatTargetModsdk')
        }}</NTab>
        <NTab name="java_arpg">{{ t('studioEditor.modelAnim.timeline.combatTargetJava') }}</NTab>
      </NTabs>

      <div class="ce-field">
        <label class="ce-label">{{ t('studioEditor.modelAnim.timeline.combatOutputPath') }}</label>
        <NInput
          v-model:value="outputRelativePath"
          size="medium"
          class="ce-path"
          :placeholder="t('studioEditor.modelAnim.timeline.combatOutputPlaceholder')"
        />
      </div>

      <NAlert v-if="hasBlockingIssues" type="error" :show-icon="true">
        {{ blockingIssueText }}
      </NAlert>

      <div class="ce-field">
        <span class="ce-label">{{ t('studioEditor.modelAnim.timeline.combatPreview') }}</span>
        <pre class="ce-preview">{{ exportPreview.text }}</pre>
      </div>
    </div>

    <template #action>
      <NButton @click="emit('close')">{{
        t('studioEditor.modelAnim.timeline.combatCancel')
      }}</NButton>
      <NButton
        type="primary"
        :loading="exporting"
        :disabled="hasBlockingIssues || !outputRelativePath.trim() || !tabId"
        @click="handleExport"
      >
        {{ t('studioEditor.modelAnim.timeline.combatExportConfirm') }}
      </NButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.ce-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: var(--nw-fs-sm);
}
.ce-body :deep(.n-tabs--segment-type .n-tabs-rail) {
  background-color: var(--nw-segment-inset);
}
.ce-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ce-label {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
}
.ce-path {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
}
.ce-preview {
  margin: 0;
  max-height: 160px;
  overflow: auto;
  padding: 8px;
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
