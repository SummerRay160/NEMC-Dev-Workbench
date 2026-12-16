<script setup lang="ts">
/** 开发测试：缺少 MCDK 或开发包时给出说明；否则左栏新建或编辑存档，右栏为测试存档与其下的运行日志。 */
import { computed, onMounted, ref, toRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton } from 'naive-ui'
import { isWorldType } from '@workbench/shared'
import type { ProjectPrerequisiteView, ProjectType } from '../../../../../../../shared/dto/projects'
import { isRunning, type TestSaveView } from '../../../../../../../shared/dto/testing'
import { defaultWorldOptions, nameTaken, uniqueName } from '../../../../../../../shared/test-save'
import AsyncReveal from '../../../../../components/base/AsyncReveal.vue'
import LoadingSkeleton from '../../../../../components/base/LoadingSkeleton.vue'
import { formFromSave, useTesting, type TestForm } from '../../../composables/use-testing'
import RemoveSaveDialog from './RemoveSaveDialog.vue'
import RunLogsCard from './RunLogsCard.vue'
import TestLaunchCard from './TestLaunchCard.vue'
import TestSaveList from './TestSaveList.vue'

const props = defineProps<{
  projectId: string
  projectName: string
  /** 逐层展开的前置（本机已登记的项目）。 */
  testWith: readonly string[]
  prerequisites: readonly ProjectPrerequisiteView[]
  projectType: ProjectType | null
  /** 项目里有世界（写回项目世界的目标）。 */
  hasWorld: boolean
}>()
const emit = defineEmits<{ worldChanged: [] }>()
const { t } = useI18n()
const router = useRouter()
const testing = useTesting(toRef(props, 'projectId'))
const { overview, devpacks, companions, busy } = testing
const removing = ref<TestSaveView | null>(null)
const editingId = ref<string | null>(null)
const baseName = computed(() =>
  t('projects.testing.defaultWorld', { name: props.projectName }).slice(0, 60)
)

function freshForm(list: readonly TestSaveView[]): TestForm {
  const loadable = new Set(companions.value.map((p) => p.id))
  const extra = autoPrereq.value ? props.testWith.filter((id) => loadable.has(id)) : []
  return {
    name: uniqueName(list, baseName.value),
    isolation: 'full',
    options: defaultWorldOptions(),
    resetWorld: false,
    extraProjectIds: [...new Set(extra)],
    devpackPath: null
  }
}

const autoPrereq = ref(true)
const form = ref<TestForm>({
  name: baseName.value,
  isolation: 'full',
  options: defaultWorldOptions(),
  resetWorld: false,
  extraProjectIds: [],
  devpackPath: null
})
const saves = computed(() => overview.value?.saves ?? [])
const editingSave = computed(() => saves.value.find((s) => s.id === editingId.value) ?? null)
const taken = computed(() => nameTaken(saves.value, form.value.name, editingId.value))
const editDisabled = computed(
  () => Boolean(overview.value?.mapProject) || isWorldType(props.projectType)
)

/** 还是默认名称时自动避开已有存档（新建成功后或项目改名时默认名称随之同步）。 */
watch(saves, (list) => {
  if (!editingId.value && taken.value && form.value.name.startsWith(baseName.value)) {
    form.value.name = uniqueName(list, baseName.value)
  }
})
watch(baseName, (next, prev) => {
  if (!editingId.value && form.value.name.startsWith(prev)) {
    form.value.name = uniqueName(saves.value, next)
  }
})
watch(editingSave, (current) => {
  if (editingId.value && (!current || isRunning(current.instance?.state))) cancelEdit()
})

const missing = computed(() => props.prerequisites.filter((p) => !p.present).map((p) => p.name))
/** MCDK 能否使用：缺失、版本过低或路径无效时不能启动。 */
const mcdkBlocked = computed(() => {
  const state = overview.value?.mcdk.state
  return state === 'missing' || state === 'outdated' || state === 'invalid'
})
/** 存档的运行状态变化时（例如游戏退出），运行日志随之刷新。 */
const revision = computed(() =>
  (overview.value?.saves ?? []).map((s) => `${s.instance?.id}:${s.instance?.state}`).join()
)

/** 自动带上前置：可以装载的前置项目并入“一起装载”，已手动选的保留。 */
function addPrerequisites(): void {
  if (!autoPrereq.value || editingId.value) return
  const loadable = new Set(companions.value.map((p) => p.id))
  const extra = props.testWith.filter((id) => loadable.has(id))
  form.value.extraProjectIds = [...new Set([...form.value.extraProjectIds, ...extra])]
}
watch([companions, autoPrereq, () => props.testWith], addPrerequisites)

function startEdit(save: TestSaveView): void {
  if (editDisabled.value || isRunning(save.instance?.state)) return
  editingId.value = save.id
  form.value = formFromSave(save)
}

function cancelEdit(): void {
  editingId.value = null
  form.value = freshForm(saves.value)
}

async function handleSaveOnly(): Promise<void> {
  if (editingSave.value) {
    if (await testing.saveEdit(props.projectId, editingSave.value.id, form.value)) cancelEdit()
    return
  }
  await testing.createOnly(form.value)
}

async function handleLaunch(): Promise<void> {
  if (editingSave.value) {
    if (await testing.saveAndLaunch(props.projectId, editingSave.value.id, form.value)) cancelEdit()
    return
  }
  await testing.launch(form.value)
}

async function handleLaunchSafe(): Promise<void> {
  if (editingSave.value) {
    if (await testing.saveAndLaunchSafe(props.projectId, editingSave.value.id, form.value)) {
      cancelEdit()
    }
    return
  }
  await testing.launchSafe(form.value)
}

async function remove(): Promise<void> {
  if (removing.value && (await testing.remove(removing.value))) removing.value = null
}

/** 世界类项目可以把测试世界写回项目；项目还没有世界时锁定。 */
const writeBackMode = computed(() => {
  if (!isWorldType(props.projectType)) return undefined
  return props.hasWorld ? 'ready' : 'locked'
})
async function writeBack(save: TestSaveView): Promise<void> {
  if (await testing.writeBack(save)) emit('worldChanged')
}

onMounted(testing.load)
</script>

<template>
  <AsyncReveal :ready="overview !== null">
    <template #placeholder>
      <div class="grid">
        <LoadingSkeleton :count="2" :height="220" />
      </div>
    </template>
    <template v-if="overview">
      <NAlert v-if="!overview.supported" type="info" :title="t('projects.testing.unsupported')" />
      <NAlert
        v-else-if="mcdkBlocked"
        type="warning"
        :title="t(`projects.testing.mcdk.${overview.mcdk.state}`)"
      >
        {{ t('projects.testing.mcdk.desc', { min: overview.mcdk.minimumVersion }) }}
        <NButton
          text
          type="primary"
          @click="router.push({ name: 'settings', query: { tab: 'tools' } })"
        >
          {{ t('projects.testing.mcdk.toSettings') }}
        </NButton>
      </NAlert>
      <NAlert v-else-if="!overview.devpack" type="warning" :title="t('projects.testing.noDevpack')">
        {{ t('projects.testing.noDevpackDesc') }}
        <NButton text type="primary" @click="router.push({ name: 'devpacks' })">
          {{ t('projects.testing.toDevpacks') }}
        </NButton>
      </NAlert>
      <div v-else class="grid">
        <TestLaunchCard
          v-model="form"
          v-model:auto-prereq="autoPrereq"
          class="nw-rise"
          :devpacks="devpacks"
          :companions="companions"
          :busy="busy"
          :map-project="overview.mapProject"
          :editing="editingSave !== null"
          :world-locked="Boolean(editingSave?.worldExists)"
          :prerequisite-count="testWith.length"
          :name-taken="taken"
          :missing="missing"
          @save-only="void handleSaveOnly()"
          @launch="void handleLaunch()"
          @launch-safe="void handleLaunchSafe()"
          @cancel-edit="cancelEdit"
        />
        <div class="column">
          <NAlert v-if="overview.debuggerPort !== null" type="info" :show-icon="false">
            {{ t('projects.testing.debugger', { port: overview.debuggerPort }) }}
            <NButton text type="primary" class="debugger-write" @click="testing.writeDebugConfig">
              {{ t('projects.testing.debuggerWrite') }}
            </NButton>
          </NAlert>
          <TestSaveList
            class="nw-rise"
            :style="{ '--i': 1 }"
            :saves="overview.saves"
            :busy="busy"
            :write-back="writeBackMode"
            :edit-disabled="editDisabled"
            :editing-id="editingId"
            @enter="testing.enter"
            @enter-safe="testing.enterSafe"
            @stop="testing.stop"
            @edit="startEdit"
            @reload="testing.reload"
            @logs="testing.openLogs"
            @open-world="testing.openWorld"
            @snapshot="testing.snapshot"
            @restore="testing.restore"
            @copy="testing.copy"
            @write-back="writeBack"
            @remove="removing = $event"
          />
          <RunLogsCard
            class="nw-rise"
            :style="{ '--i': 2 }"
            :project-id="projectId"
            :revision="revision"
          />
        </div>
      </div>
    </template>
  </AsyncReveal>
  <RemoveSaveDialog
    :show="removing !== null"
    :busy="busy !== null && busy === removing?.id"
    :name="removing?.name ?? ''"
    @close="removing = null"
    @submit="remove"
  />
</template>

<style scoped>
.debugger-write {
  margin-left: var(--nw-sp-2);
}

.column {
  display: grid;
  gap: var(--nw-sp-3);
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(380px, 1fr));
  align-items: start;
  gap: var(--nw-sp-3);
}
</style>
