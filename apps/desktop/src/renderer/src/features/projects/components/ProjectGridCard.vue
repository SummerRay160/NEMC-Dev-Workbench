<script setup lang="ts">
/**
 * 项目卡片：封面、名称与更多操作、类型与包、平台状态与分支、关系标记与修改时间。
 * 单击选中（右侧面板显示详情），双击或回车打开项目；目录异常时页脚换成处理按钮。
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, NTag } from 'naive-ui'
import { Ellipsis, GitBranch } from 'lucide-vue-next'
import type {
  ExportFormat,
  ProjectCard,
  ProjectRelationView
} from '../../../../../shared/dto/projects'
import { fixesOf, HEALTH_TONES, typeKey, type HealthFix } from '../labels'
import { projectTime, type RelationCounts } from '../project-filters'
import { dangerOptions, exportOptions } from '../project-menu'
import { canUpdate, STATUS_TONES, type PlatformInfo } from '../project-platform'
import { relativeLabel } from '../project-time'
import CardCover from './card/CardCover.vue'
import RelationChip from './RelationChip.vue'

export type CardMenuAction =
  'open' | 'openFolder' | 'openEditor' | 'test' | 'remove' | `export:${ExportFormat}`
/** 选中状态：selected 为当前项目；关系类型为与当前项目相关；dimmed 为高亮时的无关项目。 */
export type CardState = 'selected' | ProjectRelationView['type'] | 'dimmed' | null

const props = defineProps<{
  project: ProjectCard
  busy: boolean
  editorAvailable: boolean
  /** undefined 为平台信息尚未读取；null 为读取失败。 */
  info: PlatformInfo | null | undefined
  rel: RelationCounts
  state: CardState
}>()
const emit = defineEmits<{
  select: []
  open: []
  menu: [action: CardMenuAction]
  fix: [kind: HealthFix]
}>()
const { t } = useI18n()

const healthy = computed(() => props.project.health === 'ok')
const git = computed(() => props.project.git)
const time = computed(() => relativeLabel(t, projectTime(props.project), Date.now()))
const updatable = computed(() => canUpdate(props.project, props.info ?? null))
const sub = computed(() =>
  [
    t(typeKey(props.project.type)),
    ...props.project.packKinds.map((k) => t(`projects.packKinds.${k}`))
  ].join(' · ')
)
const menu = computed(() => [
  { key: 'open', label: t('projects.actions.openProject') },
  { key: 'test', label: t('projects.actions.test') },
  { key: 'openFolder', label: t('projects.actions.openFolder') },
  {
    key: 'openEditor',
    label: props.editorAvailable
      ? t('projects.actions.openEditor')
      : t('projects.actions.editorMissing'),
    disabled: !props.editorAvailable
  },
  { type: 'divider', key: 'd' },
  ...exportOptions(t, props.project.type),
  { type: 'divider', key: 'd2' },
  ...dangerOptions(t, false)
])

const onMenu = (key: string | number): void => emit('menu', key as CardMenuAction)
const open = (): void => void (healthy.value && emit('open'))
</script>

<template>
  <div
    class="card"
    :class="[
      state ? `is-${state}` : '',
      state === 'selected' ? 'nw-grad-frame nw-beam-top' : '',
      healthy ? 'is-healthy' : 'is-unhealthy'
    ]"
    role="button"
    tabindex="0"
    @click="emit('select')"
    @dblclick="open"
    @keydown.enter.self="open"
  >
    <CardCover
      :icon-url="project.iconUrl"
      :name="project.name"
      :type="project.type"
      :preset="project.coverPreset"
      :background-url="project.backgroundUrl"
    >
      <template #flag>
        <NTag v-if="!healthy" size="small" :bordered="false" :type="HEALTH_TONES[project.health]">
          {{ t(`projects.health.${project.health}`) }}
        </NTag>
        <NTag v-else-if="updatable" size="small" :bordered="false" type="info">
          {{ t('projects.card.updatable', { v: project.version }) }}
        </NTag>
      </template>
    </CardCover>
    <div class="body">
      <div class="title">
        <span class="name" :title="project.name">{{ project.name }}</span>
        <NDropdown v-if="healthy" trigger="click" :options="menu" @select="onMenu">
          <NButton
            class="more"
            quaternary
            size="tiny"
            :aria-label="t('projects.actions.more')"
            @click.stop
          >
            <template #icon><Ellipsis :size="14" /></template>
          </NButton>
        </NDropdown>
      </div>
      <div class="sub">
        <span class="ellipsis">{{ sub }}</span>
        <span class="mono">{{ project.version ? `v${project.version}` : '' }}</span>
      </div>
      <template v-if="healthy">
        <div class="row">
          <NTag v-if="info" size="small" :bordered="false" :type="STATUS_TONES[info.status]">
            {{ t(`listing.status.${info.status}`) }}
          </NTag>
          <NTag v-else-if="project.bindingCount === 0" size="small" :bordered="false">
            {{ t('projects.card.unbound') }}
          </NTag>
          <NTag v-else-if="info === null" size="small" :bordered="false">
            {{ t('projects.card.statusUnknown') }}
          </NTag>
          <span class="branch" :title="git?.branch ?? ''">
            <GitBranch :size="12" />
            <span v-if="git?.isRepo" class="mono ellipsis">
              {{ git.branch ?? t('projects.list.noBranch') }}
            </span>
            <span v-else class="muted">
              {{ git ? t('projects.list.noRepo') : t('projects.list.gitUnavailable') }}
            </span>
            <span v-if="git && git.changes > 0" class="dirty">{{ `·${git.changes}` }}</span>
          </span>
        </div>
        <div class="foot">
          <span class="rels">
            <RelationChip
              v-if="rel.depends"
              :label="t('projects.card.depends', { n: rel.depends })"
            />
            <RelationChip
              v-if="rel.dependents"
              :label="t('projects.card.dependents', { n: rel.dependents })"
            />
            <NTag v-if="rel.missing" size="small" :bordered="false" type="warning">
              {{ t('projects.card.missingDeps', { n: rel.missing }) }}
            </NTag>
            <span v-if="!rel.depends && !rel.dependents && !rel.missing" class="muted">
              {{ t('projects.card.noRelations') }}
            </span>
          </span>
          <span class="time">{{ time }}</span>
        </div>
      </template>
      <template v-else>
        <div class="path" :title="project.path">{{ project.path }}</div>
        <div class="foot foot--fix">
          <NButton
            v-for="kind in fixesOf(project.health)"
            :key="kind"
            size="tiny"
            :loading="busy"
            @click.stop="emit('fix', kind)"
          >
            {{ t(`projects.actions.${kind}`) }}
          </NButton>
          <NButton size="tiny" quaternary :disabled="busy" @click.stop="emit('menu', 'remove')">
            {{ t('projects.actions.remove') }}
          </NButton>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  contain: layout style;
  content-visibility: auto;
  contain-intrinsic-size: auto 236px;
  border-radius: var(--nw-radius-lg);
  color: var(--nw-text);
  cursor: pointer;
  transition:
    border-color var(--nw-dur) var(--nw-ease),
    box-shadow var(--nw-dur) var(--nw-ease),
    opacity var(--nw-dur) var(--nw-ease),
    transform var(--nw-dur-fast) var(--nw-ease);
}

.card:not(.nw-grad-frame) {
  border: 1px solid var(--nw-border);
  background: var(--nw-bg-raised);
}

.card:not(.nw-grad-frame):hover {
  border-color: var(--nw-border-control);
}

.card:hover {
  transform: translateY(-1px);
}

.card:hover :deep(.art__icon) {
  transform: scale(1.04);
}

.card:focus-visible {
  outline: 2px solid var(--nw-primary);
  outline-offset: 1px;
}

.card.is-depends {
  border-color: var(--nw-rel-depends);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--nw-rel-depends) 55%, transparent);
}

.card.is-dimmed {
  opacity: 0.42;
}

.card.is-unhealthy :deep(.art) {
  filter: grayscale(1);
}

.body {
  display: grid;
  gap: 6px;
  padding: 6px var(--nw-sp-3) 11px;
  min-width: 0;
}

.title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 24px;
}

.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--nw-fs-md);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.more {
  opacity: 0;
  transition: opacity var(--nw-dur) var(--nw-ease);
}

.card:hover .more,
.card:focus-within .more,
.card.is-selected .more {
  opacity: 1;
}

.sub,
.row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.sub {
  justify-content: space-between;
  margin-top: -4px;
}

.row {
  color: var(--nw-text-2);
}

.branch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.dirty {
  color: var(--nw-warning);
}

.foot {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding-top: 6px;
  border-top: 1px solid var(--nw-border);
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.foot--fix {
  gap: var(--nw-sp-2);
}

.rels {
  flex: 1;
  display: flex;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
}

.time {
  white-space: nowrap;
}

.path {
  overflow: hidden;
  color: var(--nw-text-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mono {
  font-family: var(--nw-mono);
}

.ellipsis {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.muted {
  color: var(--nw-text-3);
}
</style>
