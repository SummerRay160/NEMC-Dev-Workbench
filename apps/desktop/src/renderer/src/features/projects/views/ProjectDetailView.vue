<script setup lang="ts">
/** 项目详情：页头为元信息与常用操作；内容分为概览、信息、开发测试、审查与平台五个标签页（查询参数 tab）。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, NTab, NTabs, NTooltip } from 'naive-ui'
import { ArrowLeft, Code2, Ellipsis, PencilRuler, Play } from 'lucide-vue-next'
import type { PluginViewContribution, PluginTrustLevel } from '@workbench/plugin-contract'
import type { PluginInstallSourceKind } from '../../../../../shared/dto/plugins'
import type { ProjectDetail } from '../../../../../shared/dto/projects'
import EmptyState from '../../../components/base/EmptyState.vue'
import AsyncReveal from '../../../components/base/AsyncReveal.vue'
import LoadingSkeleton from '../../../components/base/LoadingSkeleton.vue'
import PageHeader from '../../../components/base/PageHeader.vue'
import PageLayout from '../../../layouts/PageLayout.vue'
import { usePluginsStore } from '../../../stores/plugins.store'
import { useSessionStore } from '../../../stores/session.store'
import BindPickerDialog from '../components/detail/BindPickerDialog.vue'
import CommitDialog from '../components/detail/CommitDialog.vue'
import DeleteProjectDialog from '../components/detail/DeleteProjectDialog.vue'
import DetailMeta from '../components/detail/DetailMeta.vue'
import HealthAlert from '../components/detail/HealthAlert.vue'
import InfoTab from '../components/detail/info/InfoTab.vue'
import OverviewTab from '../components/detail/OverviewTab.vue'
import PlatformTab from '../components/detail/platform/PlatformTab.vue'
import ProjectPluginTab from '../components/detail/ProjectPluginTab.vue'
import PublishGithubDialog from '../components/detail/PublishGithubDialog.vue'
import ReviewTab from '../components/detail/review/ReviewTab.vue'
import TestingTab from '../components/detail/testing/TestingTab.vue'
import { useAppearanceMenu } from '../composables/use-appearance-menu'
import { useConfirm } from '../../../composables/use-confirm'
import { useProjectActions } from '../composables/use-project-actions'
import { useProjectDetail } from '../composables/use-project-detail'
import { dangerOptions, exportFormatOf, exportOptions } from '../project-menu'
import { projectsApi, type GithubRepoInput } from '../projects-api'

type Dialog = 'commit' | 'publish' | 'bind' | 'delete'
type FixedTab = 'overview' | 'info' | 'testing' | 'review' | 'platform'
type Tab = FixedTab | `plugin:${string}:${string}`
const TABS: readonly FixedTab[] = ['overview', 'info', 'testing', 'review', 'platform']

interface ProjectPluginTabItem {
  readonly key: `plugin:${string}:${string}`
  readonly pluginId: string
  readonly pluginName: string
  readonly trustLevel: PluginTrustLevel
  readonly sourceKind: PluginInstallSourceKind
  readonly view: PluginViewContribution
}

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const confirm = useConfirm()
const id = computed(() => String(route.params['id'] ?? ''))
const detail = useProjectDetail(id)
const { data: project, loading, busy } = detail
const actions = useProjectActions(detail.load)
const { busyId } = actions
const dialog = ref<Dialog | null>(null)
const pluginsStore = usePluginsStore()
pluginsStore.start()

const pluginTabs = computed<readonly ProjectPluginTabItem[]>(() => {
  const out: ProjectPluginTabItem[] = []
  for (const summary of pluginsStore.enabledPlugins) {
    const detail = pluginsStore.detailsById[summary.id]
    if (!detail) continue
    for (const view of detail.views) {
      if (view.slot !== 'project-tab') continue
      out.push({
        key: `plugin:${summary.id}:${view.id}`,
        pluginId: summary.id,
        pluginName: detail.name,
        trustLevel: detail.trustLevel,
        sourceKind: detail.sourceKind,
        view
      })
    }
  }
  return out
})

const tab = computed<Tab>(() => {
  const value = String(route.query['tab'] ?? '')
  if (TABS.includes(value as FixedTab)) return value as FixedTab
  if (pluginTabs.value.some((item) => item.key === value)) return value as Tab
  return 'overview'
})
const activePluginTab = computed(
  () => pluginTabs.value.find((item) => item.key === tab.value) ?? null
)
const healthy = computed(() => project.value?.health === 'ok')
const boundIds = computed(() => project.value?.bindings.map((b) => b.componentId) ?? [])
/** 子页面的操作成功后交回最新的详情。 */
const setProject = (next: ProjectDetail): void => void (project.value = next)
const looks = useAppearanceMenu(project, setProject)
const moreMenu = computed(() => [
  ...(healthy.value
    ? [
        { key: 'openFolder', label: t('projects.actions.openFolder') },
        { type: 'divider', key: 'd0' },
        ...looks.options.value,
        { type: 'divider', key: 'd1' },
        ...exportOptions(t, project.value?.type ?? null),
        { type: 'divider', key: 'd2' }
      ]
    : []),
  ...dangerOptions(t, project.value?.location === 'library' && healthy.value)
])

const go = (next: Tab): void => void router.replace({ query: { ...route.query, tab: next } })
const back = (): void => void router.push({ name: 'projects' })

async function remove(): Promise<void> {
  if (project.value && (await actions.remove(project.value))) back()
}

function onMore(key: string | number): void {
  const name = String(key)
  const format = exportFormatOf(name)
  if (format) void actions.exportProject(id.value, format)
  else if (name === 'openFolder') actions.openFolder(id.value)
  else if (name === 'delete') dialog.value = 'delete'
  else if (name === 'remove') void remove()
  else void looks.select(name)
}

async function deleteProject(confirmName: string, stopRunning: boolean): Promise<void> {
  if (!project.value || !(await actions.deleteProject(project.value, confirmName, stopRunning))) {
    return
  }
  dialog.value = null
  back()
}

/** 弹窗中的操作成功后才关闭弹窗，失败时保留输入。 */
async function closeOnSuccess(task: Promise<boolean>): Promise<void> {
  if (await task) dialog.value = null
}

const commit = (text: string) => closeOnSuccess(detail.commit(text))
const publish = (repo: GithubRepoInput) => closeOnSuccess(detail.publish(repo))
const bind = (componentId: string) => closeOnSuccess(detail.bind(componentId))

async function unbind(componentId: string): Promise<void> {
  const ok = await confirm({
    title: t('projects.detail.bindings.unbind'),
    content: t('projects.detail.bindings.unbindContent', { id: componentId }),
    positiveText: t('projects.detail.bindings.unbind')
  })
  if (ok) await detail.unbind(componentId)
}

// 绑定是否属于当前账号由主进程判断，切换账号或外部修改当前项目时重新读取
const session = useSessionStore()
const accountKey = computed(() => session.view?.activeId ?? 'none')
watch([id, accountKey], ([value]) => value && void detail.load(), { immediate: true })
onBeforeUnmount(
  projectsApi.onChanged((event) => {
    if (event.projectId === null || event.projectId === id.value) void detail.refresh()
  })
)
</script>

<template>
  <PageLayout>
    <PageHeader
      :title="project?.name ?? t('projects.detail.title')"
      :crumbs="[t('nav.groups.create'), t('nav.projects')]"
    >
      <template v-if="project" #meta>
        <DetailMeta :project="project" />
      </template>
      <template #actions>
        <NButton @click="back">
          <template #icon><ArrowLeft :size="14" /></template>
          {{ t('projects.actions.back') }}
        </NButton>
        <NTooltip v-if="healthy" :disabled="project?.editorAvailable">
          <template #trigger>
            <NButton :disabled="!project?.editorAvailable" @click="actions.openEditor(id)">
              <template #icon><Code2 :size="14" /></template>
              {{ t('projects.actions.openEditor') }}
            </NButton>
          </template>
          {{ t('projects.actions.editorMissing') }}
        </NTooltip>
        <NButton v-if="healthy" @click="actions.openStudioEditor(id)">
          <template #icon><PencilRuler :size="14" /></template>
          {{ t('projects.actions.openStudioEditor') }}
        </NButton>
        <NButton v-if="healthy" type="primary" @click="go('testing')">
          <template #icon><Play :size="14" /></template>
          {{ t('projects.actions.test') }}
        </NButton>
        <NDropdown
          v-if="project"
          trigger="click"
          :options="moreMenu"
          @select="onMore"
          @update:show="(show: boolean) => show && looks.loadBriefs()"
        >
          <NButton
            :disabled="busyId !== null"
            :loading="looks.busy.value"
            :aria-label="t('projects.actions.more')"
          >
            <template #icon><Ellipsis :size="14" /></template>
          </NButton>
        </NDropdown>
      </template>
    </PageHeader>

    <AsyncReveal :ready="!(!project && loading)">
      <template #placeholder>
        <div class="loading">
          <LoadingSkeleton :count="2" :height="200" />
        </div>
      </template>
      <EmptyState v-if="!project" :title="t('projects.detail.notFound')">
        <template #action>
          <NButton @click="detail.load">{{ t('projects.actions.retry') }}</NButton>
        </template>
      </EmptyState>
      <HealthAlert
        v-else-if="!healthy"
        :project="project"
        :busy="busyId === project.id"
        @relocate="actions.relocate(project.id)"
        @repair="actions.repair(project.id)"
        @remove="remove"
      />
      <template v-else>
        <NTabs :value="tab" type="line" size="small" class="tabs" @update:value="go">
          <NTab v-for="name in TABS" :key="name" :name="name">
            {{ t(`projects.detail.tabs.${name}`) }}
          </NTab>
          <NTab v-for="pt in pluginTabs" :key="pt.key" :name="pt.key">
            {{ pt.view.title }}
          </NTab>
        </NTabs>
        <OverviewTab
          v-if="tab === 'overview'"
          :project="project"
          :busy="busy"
          @init="detail.gitInit"
          @commit="dialog = 'commit'"
          @push="detail.push"
          @publish="dialog = 'publish'"
          @platform="go('platform')"
          @info="go('info')"
          @changed="setProject"
        />
        <InfoTab
          v-else-if="tab === 'info'"
          :project="project"
          :initializing="busy === 'init'"
          @changed="setProject"
          @init="detail.gitInit"
        />
        <TestingTab
          v-else-if="tab === 'testing'"
          :project-id="project.id"
          :project-name="project.name"
          :test-with="project.testWith"
          :prerequisites="project.prerequisites"
          :project-type="project.type"
          :has-world="!!project.world?.path"
          @world-changed="detail.load"
        />
        <ReviewTab v-else-if="tab === 'review'" :project="project" />
        <PlatformTab
          v-else-if="tab === 'platform'"
          :project="project"
          :busy="busy === 'bind' || busy === 'unbind'"
          @bind="dialog = 'bind'"
          @unbind="unbind"
          @changed="setProject"
        />
        <ProjectPluginTab
          v-else-if="activePluginTab"
          :key="activePluginTab.key"
          :project-id="project.id"
          :plugin-id="activePluginTab.pluginId"
          :view-id="activePluginTab.view.id"
          :plugin-name="activePluginTab.pluginName"
          :trust-level="activePluginTab.trustLevel"
          :source-kind="activePluginTab.sourceKind"
        />
      </template>
    </AsyncReveal>

    <CommitDialog
      :show="dialog === 'commit'"
      :busy="busy === 'commit'"
      @close="dialog = null"
      @submit="commit"
    />
    <PublishGithubDialog
      :show="dialog === 'publish'"
      :busy="busy === 'publish'"
      :path="project?.path ?? ''"
      @close="dialog = null"
      @submit="publish"
    />
    <BindPickerDialog
      :show="dialog === 'bind'"
      :busy="busy === 'bind'"
      :bound="boundIds"
      :project-type="project?.type ?? null"
      @close="dialog = null"
      @submit="bind"
    />
    <DeleteProjectDialog
      :show="dialog === 'delete'"
      :busy="busyId !== null"
      :project-id="project?.id ?? ''"
      :name="project?.name ?? ''"
      @close="dialog = null"
      @submit="deleteProject"
    />
  </PageLayout>
</template>

<style scoped>
.loading {
  display: grid;
  gap: var(--nw-sp-3);
}

.tabs {
  margin-bottom: calc(-1 * var(--nw-sp-1));
}
</style>
