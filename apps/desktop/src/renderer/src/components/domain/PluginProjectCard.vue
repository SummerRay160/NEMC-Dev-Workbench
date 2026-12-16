<script setup lang="ts">
/** 纯展示插件项目摘要卡：展示脱敏项目封面、标题跑马灯、包标签与可选动作按钮。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NTag } from 'naive-ui'
import type { ProjectSnapshot } from '@workbench/plugin-contract'
import type { ProjectType } from '../../../../shared/dto/projects'
import MarqueeText from '../base/MarqueeText.vue'
import ProjectCover from './ProjectCover.vue'

const props = withDefaults(
  defineProps<{
    project: ProjectSnapshot
    title?: string
    subtitle?: string
    showPacks?: boolean
    showPath?: boolean
    showAction?: boolean
    actionLabel?: string
    busy?: boolean
  }>(),
  {
    title: '',
    subtitle: '',
    showPacks: true,
    showPath: false,
    showAction: false,
    actionLabel: '',
    busy: false
  }
)

const emit = defineEmits<{
  action: [projectId: string]
}>()

const { t } = useI18n()

const KNOWN_TYPES = new Set<ProjectType>(['addon', 'map', 'lobby', 'texture'])

const projectType = computed<ProjectType | null>(() =>
  KNOWN_TYPES.has(props.project.kind as ProjectType) ? (props.project.kind as ProjectType) : null
)

const kindLabel = computed(() =>
  projectType.value ? t(`projects.types.${projectType.value}`) : t('projects.types.unknown')
)

const packKinds = computed<readonly ('behavior' | 'resource')[]>(() => {
  if (props.project.packKinds && props.project.packKinds.length > 0) {
    return props.project.packKinds
  }
  const inferred: ('behavior' | 'resource')[] = []
  if (props.project.behaviorPackDirs.length > 0) inferred.push('behavior')
  if (props.project.resourcePackDirs.length > 0) inferred.push('resource')
  return inferred
})

const hasAction = computed(() => props.showAction || Boolean(props.actionLabel))

function triggerAction(): void {
  if (!hasAction.value || props.busy) return
  emit('action', props.project.id)
}
</script>

<template>
  <div
    class="proj-card nw-rise"
    :class="{ 'nw-pressable': hasAction, 'proj-card--interactive': hasAction }"
    :role="hasAction ? 'button' : undefined"
    :tabindex="hasAction ? 0 : undefined"
    @click="triggerAction"
    @keydown.enter.self="triggerAction"
    @keydown.space.self.prevent="triggerAction"
  >
    <ProjectCover
      :size="48"
      :icon-url="project.iconUrl ?? ''"
      :name="project.name"
      :type="projectType"
      :preset="project.coverPreset ?? 0"
    />
    <div class="proj-card__body">
      <div class="proj-card__head">
        <MarqueeText :text="title || project.name" class="proj-card__title" />
        <NTag v-if="project.version" size="small" :bordered="false" class="proj-card__tag">
          {{ t('plugins.projectCard.version', { version: project.version }) }}
        </NTag>
      </div>
      <div class="proj-card__meta">
        <span class="proj-card__sub">{{ subtitle || kindLabel }}</span>
        <template v-if="showPacks">
          <NTag
            v-for="pack in packKinds"
            :key="pack"
            size="small"
            :bordered="false"
            :type="pack === 'behavior' ? 'info' : 'success'"
            class="proj-card__tag"
          >
            {{
              t(
                pack === 'behavior'
                  ? 'plugins.projectCard.packBehavior'
                  : 'plugins.projectCard.packResource'
              )
            }}
          </NTag>
          <NTag v-if="packKinds.length === 0" size="small" :bordered="false" class="proj-card__tag">
            {{ t('plugins.projectCard.noPacks') }}
          </NTag>
        </template>
      </div>
      <div v-if="showPath" class="proj-card__path" :title="project.dir">{{ project.dir }}</div>
    </div>
    <NButton
      v-if="hasAction"
      size="small"
      type="primary"
      secondary
      :loading="busy"
      class="proj-card__btn"
      @click.stop="emit('action', project.id)"
    >
      {{ actionLabel || t('plugins.projectCard.action') }}
    </NButton>
  </div>
</template>

<style scoped>
.proj-card {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-3);
  min-width: 0;
  padding: var(--nw-sp-3) var(--nw-sp-4);
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
  background: var(--nw-bg-raised);
}

.proj-card--interactive {
  cursor: pointer;
}

.proj-card__body {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: var(--nw-sp-1);
}

.proj-card__head {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
}

.proj-card__title {
  flex: 0 1 auto;
  max-width: 100%;
  min-width: 0;
  font-size: var(--nw-fs-md);
  font-weight: 600;
  color: var(--nw-text);
}

.proj-card__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.proj-card__sub {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.proj-card__tag {
  flex: none;
}

.proj-card__path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.proj-card__btn {
  flex: none;
}
</style>
