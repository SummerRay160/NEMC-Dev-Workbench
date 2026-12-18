<script setup lang="ts">
/** 卡片视图：按分组列出，第一组的第一格是新建卡片；开启高亮时选中项目的关联项目描边、其余淡出。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ProjectGroup, ProjectGrouping, RelationCounts } from '../../project-filters'
import { relatedMap } from '../../project-filters'
import { platformOf } from '../../project-platform'
import { useWorkspace } from '../../composables/use-workspace'
import CreateCard from '../CreateCard.vue'
import ProjectGridCard, { type CardState } from '../ProjectGridCard.vue'
import ProjectGroupSection from './ProjectGroupSection.vue'

const props = defineProps<{
  groups: readonly ProjectGroup[]
  grouping: ProjectGrouping
  selected: string | null
  highlight: boolean
  rel: (id: string) => RelationCounts
  isCollapsed: (key: string) => boolean
}>()
const emit = defineEmits<{ toggle: [key: string]; select: [id: string]; create: [] }>()
const { t } = useI18n()
const ws = useWorkspace()

const related = computed(() =>
  relatedMap(props.highlight ? props.selected : null, ws.relations.value)
)

function stateOf(id: string): CardState {
  if (id === props.selected) return 'selected'
  const type = related.value.get(id)
  if (type) return type
  return related.value.size > 0 ? 'dimmed' : null
}

function title(group: ProjectGroup): string {
  if (props.grouping === 'series') {
    return group.key === 'solo'
      ? t('projects.groups.solo')
      : t('projects.groups.series', { name: group.lead, n: group.items.length })
  }
  return t(`projects.groups.${props.grouping}.${group.key}`)
}

/** 平台信息：undefined 为尚未读取，null 为读取失败。 */
function infoOf(id: string) {
  const p = ws.byId(id)
  if (!p || p.componentIds.length === 0) return undefined
  const known = p.componentIds.some((c) => ws.platform.value.has(c))
  return known ? platformOf(p, ws.platform.value) : undefined
}
</script>

<template>
  <div class="groups">
    <ProjectGroupSection
      v-for="(group, g) in groups"
      :key="`${grouping}:${group.key}`"
      :title="title(group)"
      :count="group.items.length"
      :collapsed="isCollapsed(group.key)"
      @toggle="emit('toggle', group.key)"
    >
      <div v-nw-reflow class="grid">
        <CreateCard v-if="g === 0" class="nw-rise" @open="emit('create')" />
        <ProjectGridCard
          v-for="(project, i) in group.items"
          :key="project.id"
          class="nw-rise"
          :style="{ '--i': i + 1 }"
          :project="project"
          :busy="false"
          :editor-available="ws.editorAvailable.value"
          :info="infoOf(project.id)"
          :rel="rel(project.id)"
          :state="stateOf(project.id)"
          @select="emit('select', project.id)"
          @open="ws.act(project, 'open')"
          @menu="ws.act(project, $event)"
          @fix="ws.fix(project, $event)"
        />
      </div>
    </ProjectGroupSection>
  </div>
</template>

<style scoped>
.groups {
  display: grid;
  gap: var(--nw-sp-5);
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--nw-sp-3);
}
</style>
