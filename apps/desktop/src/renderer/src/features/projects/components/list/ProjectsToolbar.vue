<script setup lang="ts">
/** 项目页工具栏：第一行搜索与带计数的筛选标签；第二行分组、视图、高亮关联项目与关系图例。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NSwitch, NTab, NTabs, NTooltip } from 'naive-ui'
import { LayoutGrid, List, Network } from 'lucide-vue-next'
import FilterChip from '../../../../components/base/FilterChip.vue'
import SearchInput from '../../../../components/base/SearchInput.vue'
import { PROJECT_FILTERS, type ProjectFilter, type ProjectGrouping } from '../../project-filters'

export type ProjectView = 'grid' | 'list' | 'graph'

const props = defineProps<{ counts: Record<ProjectFilter, number> }>()
const keyword = defineModel<string>('keyword', { required: true })
const filter = defineModel<ProjectFilter>('filter', { required: true })
const grouping = defineModel<ProjectGrouping>('grouping', { required: true })
const view = defineModel<ProjectView>('view', { required: true })
const highlight = defineModel<boolean>('highlight', { required: true })
const { t } = useI18n()

const GROUPINGS: readonly ProjectGrouping[] = ['time', 'status', 'series']
const VIEWS = [
  { key: 'grid', icon: LayoutGrid },
  { key: 'list', icon: List },
  { key: 'graph', icon: Network }
] as const

/** “需处理”只在有异常项目时出现。 */
const shown = (f: ProjectFilter): boolean => f !== 'attention' || props.counts.attention > 0

const searchHints = computed(() => [
  t('projects.toolbar.searchHints.name'),
  t('projects.toolbar.searchHints.category'),
  t('projects.toolbar.searchHints.path'),
  t('projects.toolbar.searchHints.component')
])
</script>

<template>
  <div v-nw-reflow class="toolbar">
    <SearchInput
      v-model:value="keyword"
      class="toolbar__search"
      :placeholder="t('projects.toolbar.search')"
      :placeholders="searchHints"
    />
    <template v-for="f in PROJECT_FILTERS" :key="f">
      <FilterChip
        v-if="shown(f)"
        :label="t(`projects.filters.${f}`)"
        :count="counts[f]"
        :active="filter === f"
        @select="filter = f"
      />
    </template>
  </div>
  <div v-nw-reflow class="toolbar">
    <span class="toolbar__label">{{ t('projects.toolbar.group') }}</span>
    <NTabs v-model:value="grouping" type="segment" size="small" class="toolbar__segment">
      <NTab v-for="g in GROUPINGS" :key="g" :name="g">{{ t(`projects.groupBy.${g}`) }}</NTab>
    </NTabs>
    <span class="toolbar__label">{{ t('projects.toolbar.view') }}</span>
    <NTabs v-model:value="view" type="segment" size="small" class="toolbar__segment">
      <NTab v-for="v in VIEWS" :key="v.key" :name="v.key">
        <NTooltip>
          <template #trigger><component :is="v.icon" :size="14" /></template>
          {{ t(`projects.views.${v.key}`) }}
        </NTooltip>
      </NTab>
    </NTabs>
    <label class="toolbar__switch">
      <NSwitch v-model:value="highlight" size="small" />
      <span>{{ t('projects.toolbar.highlight') }}</span>
    </label>
    <span class="toolbar__grow" />
    <span class="legend"><i />{{ t('projects.relations.depends') }}</span>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
}

.toolbar__search {
  width: 240px;
}

.toolbar__label {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.toolbar__segment {
  width: auto;
}

.toolbar__switch {
  display: inline-flex;
  align-items: center;
  gap: var(--nw-sp-2);
  margin-left: var(--nw-sp-1);
  font-size: var(--nw-fs-sm);
  cursor: pointer;
}

.toolbar__grow {
  flex: 1;
}

.legend {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.legend i {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: var(--nw-rel-depends);
}
</style>
