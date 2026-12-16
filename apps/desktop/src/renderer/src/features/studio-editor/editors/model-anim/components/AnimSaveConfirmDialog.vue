<script setup lang="ts">
/** 动作校验保存确认弹窗：展示规范校验诊断、待写入文件清单、可选草稿合并与 MCDK 热重载开关。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NSwitch, NTag } from 'naive-ui'
import type { AnimValidateSaveResult } from '../../../../../../../shared/dto/studio-editor'
import { isRunning } from '../../../../../../../shared/dto/testing'
import AppDialog from '../../../../../components/base/AppDialog.vue'
import { studioEditorApi } from '../../../studio-editor-api'

const props = withDefaults(
  defineProps<{
    readonly show: boolean
    readonly validation: AnimValidateSaveResult | null
    readonly projectId: string | null
    readonly saving?: boolean
  }>(),
  { saving: false }
)

const emit = defineEmits<{
  close: []
  confirm: [opts: { readonly includeDraft: boolean; readonly mcdkSaveId?: string }]
}>()

const { t } = useI18n()
const ts = (key: string, params?: Record<string, unknown>): string =>
  t(`studioEditor.modelAnim.saveConfirm.${key}`, params ?? {})

const includeDraft = ref(true)
const triggerReload = ref(false)
const runningSaveId = ref<string | null>(null)

watch(
  () => props.show,
  async (visible) => {
    if (!visible) return
    includeDraft.value = true
    triggerReload.value = false
    runningSaveId.value = null
    if (!props.projectId) return
    const res = await studioEditorApi.testingOverview(props.projectId)
    if (res.kind !== 'ok') return
    const active = res.value.saves.find((s) => isRunning(s.instance?.state))
    runningSaveId.value = active?.id ?? null
  }
)

const errors = computed(() =>
  (props.validation?.issues ?? []).filter((i) => i.severity === 'error')
)
const warnings = computed(() =>
  (props.validation?.issues ?? []).filter((i) => i.severity === 'warning')
)
const files = computed(() => props.validation?.filesToWrite ?? [])
const hasPendingDraft = computed(() => Boolean(props.validation?.pendingDraft))
const canConfirm = computed(
  () => errors.value.length === 0 && (!hasPendingDraft.value || includeDraft.value)
)

const alertMeta = computed(() => {
  if (errors.value.length > 0) {
    return { type: 'error' as const, text: ts('validationBlocked', { n: errors.value.length }) }
  }
  if (warnings.value.length > 0) {
    return {
      type: 'warning' as const,
      text: ts('validationWarnings', { n: warnings.value.length })
    }
  }
  return { type: 'info' as const, text: ts('validationPassed') }
})

function handleConfirm(): void {
  if (!canConfirm.value || props.saving) return
  emit('confirm', {
    includeDraft: includeDraft.value,
    ...(triggerReload.value && runningSaveId.value ? { mcdkSaveId: runningSaveId.value } : {})
  })
}
</script>

<template>
  <AppDialog
    :show="show"
    size="sm"
    :mask-closable="false"
    :title="ts('title')"
    @close="emit('close')"
  >
    <div class="asc-body">
      <NAlert :type="alertMeta.type" :show-icon="true">
        {{ alertMeta.text }}
      </NAlert>

      <NAlert v-if="hasPendingDraft" type="warning" :show-icon="true">
        {{ ts('pendingDraftHint') }}
      </NAlert>

      <div class="asc-section">
        <div class="asc-section__title">
          {{ ts('targetFiles', { n: files.length }) }}
        </div>
        <div v-if="files.length > 0" class="asc-files">
          <div v-for="fp in files" :key="fp" class="asc-file">
            <span class="asc-file__path" :title="fp">{{ fp }}</span>
          </div>
        </div>
        <div v-else class="asc-empty">{{ ts('noTargetFiles') }}</div>
      </div>

      <label v-if="hasPendingDraft" class="asc-switch-row">
        <span>{{ ts('includeDraftLabel') }}</span>
        <NSwitch v-model:value="includeDraft" size="small" />
      </label>

      <label v-if="runningSaveId" class="asc-switch-row">
        <span>{{ ts('mcdkReloadLabel') }}</span>
        <NSwitch v-model:value="triggerReload" size="small" />
      </label>

      <div v-if="(validation?.issues.length ?? 0) > 0" class="asc-issues">
        <div
          v-for="(issue, idx) in validation?.issues ?? []"
          :key="`${issue.code}_${idx}`"
          class="asc-issue"
          :class="`is-${issue.severity}`"
        >
          <NTag
            class="asc-issue__tag"
            size="small"
            :bordered="false"
            :title="issue.clipName || issue.boneName || issue.code"
            :type="
              issue.severity === 'error'
                ? 'error'
                : issue.severity === 'warning'
                  ? 'warning'
                  : 'info'
            "
          >
            {{ issue.clipName || issue.boneName || issue.code }}
          </NTag>
          <span class="asc-issue__msg">{{ issue.message }}</span>
        </div>
      </div>
    </div>

    <template #action>
      <div class="asc-footer">
        <NButton :disabled="saving" @click="emit('close')">{{ t('common.cancel') }}</NButton>
        <NButton type="primary" :loading="saving" :disabled="!canConfirm" @click="handleConfirm">
          {{ ts('saveBtn') }}
        </NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.asc-body {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  font-size: var(--nw-fs-xs);
}
.asc-section {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-1);
}
.asc-section__title {
  font-weight: 600;
  color: var(--nw-text-2);
}
.asc-files {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-1);
  padding: var(--nw-sp-2);
  background: var(--nw-bg-base);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
}
.asc-file {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
}
.asc-file__path {
  flex: 1;
  min-width: 0;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.asc-empty {
  color: var(--nw-text-3);
}
.asc-issues {
  max-height: 120px;
  overflow-y: auto;
  overflow-x: hidden;
  display: grid;
  gap: var(--nw-sp-1);
}
.asc-issue {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  min-width: 0;
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-1) var(--nw-sp-2);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
}
.asc-issue__tag {
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
}
.asc-issue__tag :deep(.n-tag__content) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.asc-issue.is-error {
  background: var(--nw-error-soft);
  color: var(--nw-error);
}
.asc-issue.is-warning {
  background: var(--nw-warning-soft);
  color: var(--nw-warning);
}
.asc-issue__msg {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.asc-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-2);
  min-height: var(--nw-h-sm);
  color: var(--nw-text-2);
}
.asc-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--nw-sp-2);
  flex-wrap: wrap;
}
</style>
