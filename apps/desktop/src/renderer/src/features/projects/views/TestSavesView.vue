<script setup lang="ts">
/** 创作 › 测试存档：按项目列出全部测试存档，可以启动、编辑、停止、重载、看日志、打开世界目录或删除。 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton } from 'naive-ui'
import { RefreshCw } from 'lucide-vue-next'
import { isWorldType } from '@workbench/shared'
import type { TestSaveView } from '../../../../../shared/dto/testing'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import EmptyState from '../../../components/base/EmptyState.vue'
import LoadingSkeleton from '../../../components/base/LoadingSkeleton.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import RemoveSaveDialog from '../components/detail/testing/RemoveSaveDialog.vue'
import TestSaveEditDialog from '../components/detail/testing/TestSaveEditDialog.vue'
import TestSaveList from '../components/detail/testing/TestSaveList.vue'
import { useTesting, type TestForm } from '../composables/use-testing'
import { groupTestSaves } from '../test-saves-groups'

const { t } = useI18n()
const router = useRouter()
const testing = useTesting(ref(null))
const { overview, devpacks, busy } = testing
const removing = ref<TestSaveView | null>(null)
const editing = ref<TestSaveView | null>(null)

const projectList = computed(() => testing.projects.value?.projects ?? [])
const projectMap = computed(() => new Map(projectList.value.map((p) => [p.id, p])))

/** 按项目分组；所有已移除项目的存档合并到同一个板块。 */
const groups = computed(() => {
  const names = new Map(projectList.value.map((p) => [p.id, p.name]))
  return groupTestSaves(overview.value?.saves ?? [], names, t('projects.saves.unknownProject'))
})

const editDisabledFor = (groupId: string, known: boolean): boolean =>
  !known || isWorldType(projectMap.value.get(groupId)?.type ?? null)

const canLaunchFromDialog = computed(() => {
  const o = overview.value
  if (!o?.supported || !o.devpack) return false
  return !['missing', 'outdated', 'invalid'].includes(o.mcdk.state)
})

async function saveOnly(save: TestSaveView, form: TestForm): Promise<void> {
  if (await testing.saveEdit(save.projectId, save.id, form)) editing.value = null
}

async function saveAndLaunch(save: TestSaveView, form: TestForm): Promise<void> {
  if (await testing.saveAndLaunch(save.projectId, save.id, form)) editing.value = null
}

async function saveAndLaunchSafe(save: TestSaveView, form: TestForm): Promise<void> {
  if (await testing.saveAndLaunchSafe(save.projectId, save.id, form)) editing.value = null
}

async function remove(): Promise<void> {
  if (removing.value && (await testing.remove(removing.value))) removing.value = null
}

const openProject = (id: string) =>
  void router.push({ name: 'projectDetail', params: { id }, query: { tab: 'testing' } })

onMounted(testing.load)
</script>

<template>
  <PageLayout>
    <PageHeader :title="t('nav.saves')" :crumbs="[t('nav.groups.create'), t('nav.saves')]">
      <template v-if="overview" #meta>
        <span>{{ t('projects.saves.count', { n: overview.saves.length }) }}</span>
        <span v-if="overview.devpack" class="mono">{{ overview.devpack.version }}</span>
      </template>
      <template #actions>
        <NButton :loading="testing.loading.value" @click="testing.load">
          <template #icon><RefreshCw :size="14" /></template>
          {{ t('projects.actions.refresh') }}
        </NButton>
      </template>
    </PageHeader>

    <AsyncReveal :ready="overview !== null">
      <template #placeholder>
        <div class="groups">
          <LoadingSkeleton :count="2" :height="160" />
        </div>
      </template>
      <template v-if="overview">
        <NAlert v-if="!overview.supported" type="info" :title="t('projects.testing.unsupported')" />
        <EmptyState
          v-else-if="groups.length === 0"
          class="nw-rise"
          :title="t('projects.saves.emptyTitle')"
          :description="t('projects.saves.emptyDesc')"
        >
          <template #action>
            <NButton @click="router.push({ name: 'projects' })">{{
              t('projects.saves.toProjects')
            }}</NButton>
          </template>
        </EmptyState>
        <div v-else class="groups">
          <TestSaveList
            v-for="(group, i) in groups"
            :key="group.id"
            class="nw-rise"
            :style="{ '--i': i }"
            :title="group.name"
            :saves="group.saves"
            :busy="busy"
            :edit-disabled="editDisabledFor(group.id, group.known)"
            @enter="testing.enter"
            @enter-safe="testing.enterSafe"
            @stop="testing.stop"
            @edit="editing = $event"
            @reload="testing.reload"
            @logs="testing.openLogs"
            @open-world="testing.openWorld"
            @snapshot="testing.snapshot"
            @restore="testing.restore"
            @copy="testing.copy"
            @remove="removing = $event"
          >
            <template #extra>
              <NButton
                v-if="group.known"
                text
                type="primary"
                size="small"
                @click="openProject(group.id)"
              >
                {{ t('projects.saves.openProject') }}
              </NButton>
            </template>
          </TestSaveList>
        </div>
      </template>
    </AsyncReveal>

    <TestSaveEditDialog
      :save="editing"
      :saves="overview?.saves ?? []"
      :devpacks="devpacks"
      :projects="projectList"
      :busy="busy"
      :can-launch="canLaunchFromDialog"
      @close="editing = null"
      @save-only="saveOnly"
      @save-and-launch="saveAndLaunch"
      @save-and-launch-safe="saveAndLaunchSafe"
    />

    <RemoveSaveDialog
      :show="removing !== null"
      :busy="busy !== null && busy === removing?.id"
      :name="removing?.name ?? ''"
      @close="removing = null"
      @submit="remove"
    />
  </PageLayout>
</template>

<style scoped>
.groups {
  display: grid;
  gap: var(--nw-sp-3);
}

.mono {
  font-family: var(--nw-mono);
}
</style>
