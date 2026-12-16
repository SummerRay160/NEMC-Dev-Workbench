<script setup lang="ts">
/** 纯展示插件项目选择器：基于 NSelect 复用 ProjectCover 与项目类型标签。 */
import { computed, h, type VNodeChild } from 'vue'
import { useI18n } from 'vue-i18n'
import { NSelect, NTag, type SelectOption } from 'naive-ui'
import type { ProjectSnapshot } from '@workbench/plugin-contract'
import type { ProjectType } from '../../../../shared/dto/projects'
import ProjectCover from './ProjectCover.vue'

interface ProjectSelectOption extends SelectOption {
  readonly value: string
  readonly label: string
  readonly project: ProjectSnapshot
}

const props = withDefaults(
  defineProps<{
    projects: readonly ProjectSnapshot[]
    modelValue?: string | null
    label?: string
    placeholder?: string
    filterKinds?: readonly string[]
    allowClear?: boolean
    loading?: boolean
    disabled?: boolean
  }>(),
  {
    modelValue: null,
    label: '',
    placeholder: '',
    filterKinds: undefined,
    allowClear: true,
    loading: false,
    disabled: false
  }
)

const emit = defineEmits<{
  'update:modelValue': [projectId: string | null]
}>()

const { t } = useI18n()

const KNOWN_TYPES = new Set<ProjectType>(['addon', 'map', 'lobby', 'texture'])

function toProjectType(kind: string): ProjectType | null {
  return KNOWN_TYPES.has(kind as ProjectType) ? (kind as ProjectType) : null
}

function kindLabelKey(kind: string): string {
  return KNOWN_TYPES.has(kind as ProjectType) ? `projects.types.${kind}` : 'projects.types.unknown'
}

const filteredProjects = computed(() => {
  if (!props.filterKinds || props.filterKinds.length === 0) return props.projects
  const allowed = new Set(props.filterKinds)
  return props.projects.filter((project) => allowed.has(project.kind))
})

const selectOptions = computed<ProjectSelectOption[]>(() =>
  filteredProjects.value.map((project) => ({
    label: project.name,
    value: project.id,
    project
  }))
)

function renderOption(option: SelectOption): VNodeChild {
  const project = (option as ProjectSelectOption).project
  if (!project) return String(option.label ?? '')
  return h('div', { class: 'nw-proj-picker__opt' }, [
    h(ProjectCover, {
      size: 24,
      iconUrl: project.iconUrl ?? '',
      name: project.name,
      type: toProjectType(project.kind),
      preset: project.coverPreset ?? 0
    }),
    h('span', { class: 'nw-proj-picker__opt-name' }, project.name),
    h(
      NTag,
      { size: 'small', bordered: false, class: 'nw-proj-picker__opt-tag' },
      { default: () => t(kindLabelKey(project.kind)) }
    )
  ])
}

function handleUpdate(value: string | null): void {
  emit('update:modelValue', value)
}
</script>

<template>
  <div class="proj-picker">
    <label v-if="label" class="proj-picker__label">{{ label }}</label>
    <NSelect
      class="proj-picker__select"
      filterable
      :clearable="allowClear"
      :loading="loading"
      :disabled="disabled"
      :value="modelValue ?? null"
      :options="selectOptions"
      :placeholder="placeholder || t('plugins.projectPicker.placeholder')"
      :render-label="renderOption"
      @update:value="handleUpdate"
    >
      <template #empty>{{ t('plugins.projectPicker.empty') }}</template>
    </NSelect>
  </div>
</template>

<style scoped>
.proj-picker {
  display: grid;
  gap: var(--nw-sp-1);
  min-width: 0;
}

.proj-picker__label {
  font-size: var(--nw-fs-sm);
  font-weight: 500;
  color: var(--nw-text-2);
}

.proj-picker__select {
  width: 100%;
  min-width: 0;
}
</style>

<style>
.nw-proj-picker__opt {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
  padding: 2px 0;
}

.nw-proj-picker__opt-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--nw-fs-sm);
  color: var(--nw-text);
}

.nw-proj-picker__opt-tag {
  flex: none;
}
</style>
