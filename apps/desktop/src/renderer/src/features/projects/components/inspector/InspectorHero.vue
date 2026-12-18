<script setup lang="ts">
/** 面板顶部：封面、名称与平台状态、路径；“打开项目”“启动编辑”与更多操作（发布 / 绑定平台收入菜单）。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, NTag } from 'naive-ui'
import { Ellipsis, ExternalLink, ImagePlus, PencilRuler } from 'lucide-vue-next'
import type { ProjectCard } from '../../../../../../shared/dto/projects'
import { useAppearanceMenu } from '../../composables/use-appearance-menu'
import { useWorkspace } from '../../composables/use-workspace'
import { dangerOptions, exportOptions } from '../../project-menu'
import { STATUS_TONES, platformOf } from '../../project-platform'
import MarqueeText from '../../../../components/base/MarqueeText.vue'
import CardCover from '../card/CardCover.vue'
import type { CardMenuAction } from '../ProjectGridCard.vue'

const props = defineProps<{ project: ProjectCard }>()
const { t } = useI18n()
const ws = useWorkspace()

const info = computed(() => platformOf(props.project, ws.platform.value))
const menu = computed(() => [
  ...(props.project.componentIds[0]
    ? [{ key: 'publish', label: t('projects.inspector.publish') }]
    : [
        {
          key: 'bind',
          label: t('projects.inspector.bind'),
          disabled: props.project.health !== 'ok'
        }
      ]),
  { type: 'divider', key: 'd0' },
  { key: 'test', label: t('projects.actions.test') },
  { key: 'openFolder', label: t('projects.actions.openFolder') },
  {
    key: 'openEditor',
    label: ws.editorAvailable.value
      ? t('projects.actions.openEditor')
      : t('projects.actions.editorMissing'),
    disabled: !ws.editorAvailable.value
  },
  { type: 'divider', key: 'd' },
  ...exportOptions(t, props.project.type),
  { type: 'divider', key: 'd2' },
  ...dangerOptions(t, false)
])

function onMenu(key: string | number): void {
  const name = String(key)
  if (name === 'publish' && props.project.componentIds[0]) {
    ws.publish(props.project.componentIds[0])
    return
  }
  if (name === 'bind') {
    ws.bind(props.project)
    return
  }
  ws.act(props.project, name as CardMenuAction)
}
const looks = useAppearanceMenu(
  computed(() => props.project),
  () => ws.reload()
)
</script>

<template>
  <section class="hero">
    <CardCover
      class="hero__cover"
      :icon-url="project.iconUrl"
      :name="project.name"
      :type="project.type"
      :preset="project.coverPreset"
      :background-url="project.backgroundUrl"
    >
      <template v-if="project.health === 'ok'" #flag>
        <NDropdown
          trigger="click"
          :options="looks.options.value"
          @select="looks.select"
          @update:show="(show: boolean) => show && looks.loadBriefs()"
        >
          <NButton
            size="tiny"
            secondary
            class="hero__edit"
            :loading="looks.busy.value"
            :aria-label="t('projects.appearance.edit')"
          >
            <template #icon><ImagePlus :size="13" /></template>
            {{ t('projects.appearance.edit') }}
          </NButton>
        </NDropdown>
      </template>
    </CardCover>
    <div>
      <div class="hero__name">
        <MarqueeText :text="project.name" />
        <NTag v-if="info" size="small" :bordered="false" :type="STATUS_TONES[info.status]">
          {{ t(`listing.status.${info.status}`) }}
        </NTag>
      </div>
      <MarqueeText class="hero__path" :text="project.path" />
    </div>
    <div class="hero__actions">
      <NButton type="primary" :disabled="project.health !== 'ok'" @click="ws.act(project, 'open')">
        <template #icon><ExternalLink :size="14" /></template>
        {{ t('projects.actions.openProject') }}
      </NButton>
      <NButton :disabled="project.health !== 'ok'" @click="ws.openStudioEditor(project)">
        <template #icon><PencilRuler :size="14" /></template>
        {{ t('projects.actions.openStudioEditor') }}
      </NButton>
      <NDropdown trigger="click" :options="menu" @select="onMenu">
        <NButton quaternary :aria-label="t('projects.actions.more')">
          <template #icon><Ellipsis :size="14" /></template>
        </NButton>
      </NDropdown>
    </div>
  </section>
</template>

<style scoped>
.hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--nw-sp-3);
  padding: var(--nw-sp-4);
  border-bottom: 1px solid var(--nw-border);
}

.hero__cover {
  --art-fade: transparent;
  aspect-ratio: 16 / 7;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-lg);
}

.hero__edit {
  backdrop-filter: blur(6px);
}

.hero__name {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  min-width: 0;
  font-size: var(--nw-fs-lg);
  font-weight: 600;
}

.hero__path {
  color: var(--nw-text-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-sm);
}

.hero__actions {
  display: flex;
  gap: var(--nw-sp-2);
}
</style>
