<script setup lang="ts">
/** 测试存档页的编辑弹窗：复用与开发测试左栏相同的表单字段，提供仅保存与保存并启动。 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton } from 'naive-ui'
import { Play, ShieldCheck } from 'lucide-vue-next'
import type { DevPacksOverview } from '../../../../../../../shared/dto/devpacks'
import type { ProjectCard } from '../../../../../../../shared/dto/projects'
import type { TestSaveView } from '../../../../../../../shared/dto/testing'
import { defaultWorldOptions, nameTaken } from '../../../../../../../shared/test-save'
import AppDialog from '../../../../../components/base/AppDialog.vue'
import { formFromSave, type TestForm } from '../../../composables/use-testing'
import TestSaveForm from './TestSaveForm.vue'

const props = defineProps<{
  save: TestSaveView | null
  saves: readonly TestSaveView[]
  devpacks: DevPacksOverview | null
  projects: readonly ProjectCard[]
  busy: string | null
  canLaunch: boolean
}>()
const emit = defineEmits<{
  close: []
  saveOnly: [save: TestSaveView, form: TestForm]
  saveAndLaunch: [save: TestSaveView, form: TestForm]
  saveAndLaunchSafe: [save: TestSaveView, form: TestForm]
}>()
const { t } = useI18n()

const form = ref<TestForm>({
  name: '',
  isolation: 'full',
  options: defaultWorldOptions(),
  resetWorld: false,
  extraProjectIds: [],
  devpackPath: null
})

watch(
  () => props.save,
  (next) => {
    if (next) form.value = formFromSave(next)
  },
  { immediate: true }
)

const companions = computed(() =>
  props.projects.filter(
    (p) => p.id !== props.save?.projectId && p.health === 'ok' && p.packCount > 0
  )
)
const taken = computed(() => {
  const target = props.save
  if (!target) return false
  const siblings = props.saves.filter((s) => s.projectId === target.projectId)
  return nameTaken(siblings, form.value.name, target.id)
})
const canSubmit = computed(() => form.value.name.trim() !== '' && !taken.value)
const working = computed(() => props.busy === 'save' || props.busy === 'new')
</script>

<template>
  <AppDialog
    :show="save !== null"
    :title="t('projects.testing.editTitle')"
    size="md"
    :mask-closable="false"
    :closable="!working"
    @close="emit('close')"
  >
    <TestSaveForm
      v-if="save"
      v-model="form"
      :devpacks="devpacks"
      :companions="companions"
      :map-project="false"
      :editing="true"
      :world-locked="save.worldExists"
      :name-taken="taken"
    />
    <template #action>
      <div class="actions">
        <NButton :disabled="working" @click="emit('close')">{{ t('common.cancel') }}</NButton>
        <NButton
          :disabled="!canSubmit || working"
          :loading="busy === 'save'"
          @click="save && emit('saveOnly', save, form)"
        >
          {{ t('projects.testing.saveOnly') }}
        </NButton>
        <NButton
          :disabled="!canSubmit || !canLaunch || working"
          :loading="busy === 'new'"
          @click="save && emit('saveAndLaunchSafe', save, form)"
        >
          <template #icon><ShieldCheck :size="14" /></template>
          {{ t('projects.testing.safeLaunch') }}
        </NButton>
        <NButton
          type="primary"
          :disabled="!canSubmit || !canLaunch || working"
          :loading="busy === 'new'"
          @click="save && emit('saveAndLaunch', save, form)"
        >
          <template #icon><Play :size="14" /></template>
          {{ t('projects.testing.saveAndLaunch') }}
        </NButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--nw-sp-2);
}
</style>
