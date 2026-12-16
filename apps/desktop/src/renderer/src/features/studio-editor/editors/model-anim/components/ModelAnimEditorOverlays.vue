<script setup lang="ts">
/** 模型与动作编辑器浮层容器：托管装配与物理抽屉、校验保存确认弹窗与草稿视觉对比弹窗。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMessage } from 'naive-ui'
import type {
  AnimValidateSaveResult,
  ModelAnimDraftComparison
} from '../../../../../../../shared/dto/studio-editor'
import { useConfirm } from '../../../../../composables/use-confirm'
import { useRequest } from '../../../../../composables/use-request'
import { AgentCanvasDiffModal } from '../../../agent/modals'
import type { EditorAgentCanvasSnapshot, EditorAgentDiffEntry } from '../../../agent/adapter'
import { studioEditorApi } from '../../../studio-editor-api'
import type { UseModelAnimDraftReturn, useModelAnimWorkbenchExtensions } from '../composables'
import { PhysicsSimDrawer } from '../physics'
import { RigSetupDrawer } from '../rig'
import AnimSaveConfirmDialog from './AnimSaveConfirmDialog.vue'

type ExtensionsApi = ReturnType<typeof useModelAnimWorkbenchExtensions>

const props = defineProps<{
  readonly placement: 'docked' | 'floating'
  readonly tabId: string
  readonly projectId: string | null
  readonly ext: ExtensionsApi
  readonly draft?: UseModelAnimDraftReturn
  readonly rigDrawerFloating: boolean
  readonly canSaveValidated?: boolean
  readonly onDirectSave?: () => Promise<void>
  readonly onBeforeValidateSave?: () => Promise<void>
  readonly onReloadSession?: () => Promise<void>
}>()

const emit = defineEmits<{
  'update:rigDrawerFloating': [value: boolean]
}>()

const { t } = useI18n()
const message = useMessage()
const confirm = useConfirm()
const { failureText } = useRequest()

const saveDialogOpen = ref(false)
const saveValidation = ref<AnimValidateSaveResult | null>(null)
const savingValidated = ref(false)

const diffOpen = ref(false)
const diffBefore = ref<EditorAgentCanvasSnapshot | null>(null)
const diffAfter = ref<EditorAgentCanvasSnapshot | null>(null)
const diffEntries = ref<readonly EditorAgentDiffEntry[]>([])

const showFloatingRig = computed(
  () => props.placement === 'floating' && props.ext.rigDrawerOpen.value && props.rigDrawerFloating
)
const showFloatingPhysics = computed(
  () =>
    props.placement === 'floating' &&
    props.ext.physicsDrawerOpen.value &&
    props.ext.physicsDrawerFloating.value
)

function mapComparisonDiffs(cmp: ModelAnimDraftComparison): readonly EditorAgentDiffEntry[] {
  return cmp.diffs.map((d) => ({
    path: `${d.clipName}/${d.boneName}`,
    kind: d.kind,
    changes: [
      { key: 'keyframes', before: String(d.liveKeyframes), after: String(d.draftKeyframes) },
      ...d.details.map((detail, i) => ({ key: `detail_${i + 1}`, after: detail }))
    ]
  }))
}

async function openValidatedSave(): Promise<void> {
  await props.onBeforeValidateSave?.()
  if (!props.canSaveValidated) {
    await props.onDirectSave?.()
    return
  }
  const res = await studioEditorApi.animValidateSave({
    tabId: props.tabId,
    targetPlatform: 'bedrock',
    confirmSave: false
  })
  if (res.kind !== 'ok') {
    const msg = failureText(res)
    if (msg) message.error(msg)
    return
  }
  saveValidation.value = res.value
  saveDialogOpen.value = true
}

async function notifyMcdkReload(mcdkSaveId: string | undefined, triggered: boolean): Promise<void> {
  if (!mcdkSaveId) return
  const okReload =
    triggered || (await studioEditorApi.testingReload(mcdkSaveId, 'resources')).kind === 'ok'
  message[okReload ? 'success' : 'warning'](
    t(`studioEditor.modelAnim.saveConfirm.${okReload ? 'reloadDoneToast' : 'reloadFailedToast'}`)
  )
}

function warnUnsavedValidation(validation: AnimValidateSaveResult): void {
  saveValidation.value = validation
  const errCount = validation.issues.filter((i) => i.severity === 'error').length
  message.warning(
    errCount > 0
      ? t('studioEditor.modelAnim.saveConfirm.validationBlocked', { n: errCount })
      : t('studioEditor.modelAnim.saveConfirm.pendingDraftHint')
  )
}

async function handleConfirmSave(opts: {
  readonly includeDraft: boolean
  readonly mcdkSaveId?: string
}): Promise<void> {
  savingValidated.value = true
  try {
    await props.onBeforeValidateSave?.()
    const res = await studioEditorApi.animValidateSave({
      tabId: props.tabId,
      targetPlatform: 'bedrock',
      confirmSave: true,
      includeDraft: opts.includeDraft,
      ...(opts.mcdkSaveId ? { mcdkSaveId: opts.mcdkSaveId } : {})
    })
    if (res.kind !== 'ok') {
      const msg = failureText(res)
      if (msg) message.error(msg)
      return
    }
    if (!res.value.saved) return warnUnsavedValidation(res.value)
    saveDialogOpen.value = false
    message.success(
      t('studioEditor.modelAnim.saveConfirm.savedToast', { n: res.value.filesToWrite.length })
    )
    await notifyMcdkReload(opts.mcdkSaveId, res.value.mcdkReloadTriggered)
    await props.onReloadSession?.()
    await props.draft?.refreshDraft()
  } finally {
    savingValidated.value = false
  }
}

function toDiffSnapshot(
  shot?: { readonly dataUrl: string; readonly width: number; readonly height: number } | null
): EditorAgentCanvasSnapshot {
  return {
    dataUrl: shot?.dataUrl ?? '',
    width: shot?.width ?? 0,
    height: shot?.height ?? 0,
    propsByPath: {}
  }
}

async function openDraftDiff(): Promise<void> {
  if (!props.draft) return
  const cmp = props.draft.comparison.value ?? (await props.draft.refreshDraft())
  if (!cmp?.hasDraft) return
  const shots = await props.draft.renderLiveVsDraftSnapshots(cmp)
  diffBefore.value = toDiffSnapshot(shots?.before)
  diffAfter.value = toDiffSnapshot(shots?.after)
  diffEntries.value = mapComparisonDiffs(cmp)
  diffOpen.value = true
}

async function applyDraftWithConfirm(): Promise<void> {
  if (!props.draft) return
  if (props.draft.baseChanged.value) {
    const ok = await confirm({
      tone: 'warning',
      title: t('studioEditor.modelAnim.draftBanner.applyOverwriteTitle'),
      content: t('studioEditor.modelAnim.draftBanner.applyOverwriteDesc'),
      positiveText: t('studioEditor.modelAnim.draftBanner.apply')
    })
    if (!ok) return
  }
  if (await props.draft.applyDraft(true)) {
    diffOpen.value = false
    message.success(t('studioEditor.modelAnim.draftBanner.appliedToast'))
  }
}

async function discardDraftWithNotify(): Promise<void> {
  if (!props.draft) return
  if (await props.draft.discardDraft()) {
    diffOpen.value = false
    message.info(t('studioEditor.modelAnim.draftBanner.discardedToast'))
  }
}

defineExpose({
  openValidatedSave,
  openDraftDiff,
  applyDraftWithConfirm,
  discardDraftWithNotify
})
</script>

<template>
  <Transition v-if="placement === 'docked'" name="nw-side">
    <RigSetupDrawer
      v-if="ext.rigDrawerOpen.value && !rigDrawerFloating"
      v-bind="ext.rigDrawerProps.value"
      :floating="false"
      v-on="ext.rigDrawerEvents"
      @toggle-float="emit('update:rigDrawerFloating', true)"
    />
    <PhysicsSimDrawer
      v-else-if="ext.physicsDrawerOpen.value && !ext.physicsDrawerFloating.value"
      v-bind="ext.physicsDrawerProps.value"
      :floating="false"
      v-on="ext.physicsDrawerEvents"
    />
  </Transition>

  <template v-else>
    <Transition name="nw-side">
      <RigSetupDrawer
        v-if="showFloatingRig"
        v-bind="ext.rigDrawerProps.value"
        :floating="true"
        v-on="ext.rigDrawerEvents"
        @toggle-float="emit('update:rigDrawerFloating', false)"
      />
      <PhysicsSimDrawer
        v-else-if="showFloatingPhysics"
        v-bind="ext.physicsDrawerProps.value"
        :floating="true"
        v-on="ext.physicsDrawerEvents"
      />
    </Transition>

    <AnimSaveConfirmDialog
      :show="saveDialogOpen"
      :validation="saveValidation"
      :project-id="projectId"
      :saving="savingValidated"
      @close="saveDialogOpen = false"
      @confirm="handleConfirmSave"
    />

    <AgentCanvasDiffModal
      :show="diffOpen"
      :before="diffBefore"
      :after="diffAfter"
      :diffs="diffEntries"
      :can-rollback="false"
      :draft-pending="true"
      @close="diffOpen = false"
      @apply-draft="void applyDraftWithConfirm()"
      @discard-draft="void discardDraftWithNotify()"
    />
  </template>
</template>
