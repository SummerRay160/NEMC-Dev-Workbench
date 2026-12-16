<script setup lang="ts">
/** 测试存档：每个存档两行，上面是名称、状态与说明（过长时滚动显示），下面是操作；运行中可以重载、看日志与停止。 */
import { useI18n } from 'vue-i18n'
import { NButton, NCard, NDropdown, NTag } from 'naive-ui'
import { Ellipsis, FileText, Globe, Play, RotateCw, ShieldCheck, Square } from 'lucide-vue-next'
import {
  isRunning,
  type TestReloadKind,
  type TestSaveView
} from '../../../../../../../shared/dto/testing'
import MarqueeText from '../../../../../components/base/MarqueeText.vue'
import { useRequest } from '../../../../../composables/use-request'
import { relativeLabel } from '../../../project-time'

const props = defineProps<{
  saves: readonly TestSaveView[]
  busy: string | null
  /** 卡片标题；默认为“测试存档”。 */
  title?: string
  /** 世界类项目：菜单里有“写回项目世界”，项目还没有世界时锁定；不传时没有这一项。 */
  writeBack?: 'ready' | 'locked'
  /** 地图项目或已移除项目不允许编辑：菜单里“编辑”置灰。 */
  editDisabled?: boolean
  /** 正在左侧编辑的存档 ID，用于高亮标注。 */
  editingId?: string | null
}>()
const emit = defineEmits<{
  enter: [save: TestSaveView]
  enterSafe: [save: TestSaveView]
  stop: [save: TestSaveView]
  edit: [save: TestSaveView]
  writeBack: [save: TestSaveView]
  reload: [save: TestSaveView, kind: TestReloadKind]
  logs: [save: TestSaveView]
  openWorld: [save: TestSaveView]
  snapshot: [save: TestSaveView]
  restore: [save: TestSaveView, snapshotId: string]
  copy: [save: TestSaveView]
  remove: [save: TestSaveView]
}>()
const { t } = useI18n()
const { failureText } = useRequest()

const live = (s: TestSaveView): boolean => isRunning(s.instance?.state)

/** 快照列表：键为 snapshot:<id>，显示创建时间。 */
const snapshotOptions = (s: TestSaveView) =>
  s.snapshots.map((p) => ({
    key: `snapshot:${p.id}`,
    label: new Date(p.createdAt).toLocaleString()
  }))

/** 世界相关的操作只在游戏没运行、世界已创建时可用（锁定显示，不隐藏）。 */
const menuOf = (s: TestSaveView) => [
  {
    key: 'enterSafe',
    label: t('projects.testing.safeLaunch'),
    disabled: live(s)
  },
  {
    key: 'edit',
    label: t('projects.testing.edit'),
    disabled: Boolean(props.editDisabled) || live(s)
  },
  { key: 'logs', label: t('projects.testing.logs'), disabled: !s.instance },
  { key: 'openWorld', label: t('projects.testing.openWorld'), disabled: !s.worldExists },
  { type: 'divider', key: 'd1' },
  {
    key: 'snapshot',
    label: t('projects.testing.snapshot'),
    disabled: live(s) || !s.worldExists
  },
  {
    key: 'restore',
    label: t('projects.testing.restoreMenu', { n: s.snapshots.length }),
    disabled: live(s) || s.snapshots.length === 0,
    children: snapshotOptions(s)
  },
  { key: 'copy', label: t('projects.testing.copy'), disabled: live(s) },
  ...(props.writeBack
    ? [
        {
          key: 'writeBack',
          label: t('projects.testing.writeBack'),
          disabled: props.writeBack === 'locked' || live(s) || !s.worldExists
        }
      ]
    : []),
  { type: 'divider', key: 'd2' },
  { key: 'remove', label: t('projects.testing.remove'), disabled: live(s) }
]

function onMenu(save: TestSaveView, key: string | number): void {
  const name = String(key)
  if (name.startsWith('snapshot:')) return emit('restore', save, name.slice('snapshot:'.length))
  if (name === 'enterSafe') emit('enterSafe', save)
  else if (name === 'edit') emit('edit', save)
  else if (name === 'logs') emit('logs', save)
  else if (name === 'openWorld') emit('openWorld', save)
  else if (name === 'snapshot') emit('snapshot', save)
  else if (name === 'copy') emit('copy', save)
  else if (name === 'writeBack') emit('writeBack', save)
  else emit('remove', save)
}

const STATE_TONE = { starting: 'info', ready: 'success', unavailable: 'warning' } as const
const toneOf = (s: TestSaveView) =>
  s.instance && live(s) ? STATE_TONE[s.instance.state as keyof typeof STATE_TONE] : 'default'

/** 说明一行：隔离方式、上次运行、开发包版本与一起装载的项目数。 */
const metaOf = (s: TestSaveView): string =>
  [
    t(`projects.testing.isolations.${s.isolation}`),
    relativeLabel(t, s.lastLaunchedAt ?? s.createdAt, Date.now()),
    s.devpackVersion ?? '',
    s.extraProjectIds.length
      ? t('projects.testing.withProjects', { n: s.extraProjectIds.length })
      : ''
  ]
    .filter(Boolean)
    .join(' · ')
</script>

<template>
  <NCard size="small" :title="title ?? t('projects.testing.savesTitle')">
    <template #header-extra><slot name="extra" /></template>
    <p v-if="saves.length === 0" class="empty">{{ t('projects.testing.noSaves') }}</p>
    <ul v-else class="saves">
      <li
        v-for="(s, i) in saves"
        :key="s.id"
        class="save nw-rise"
        :class="{ 'save--editing': editingId === s.id }"
        :style="{ '--i': i }"
      >
        <img v-if="s.iconUrl" :src="s.iconUrl" alt="" class="save__thumb" />
        <span v-else class="save__thumb save__thumb--empty"><Globe :size="16" /></span>
        <div class="save__main">
          <div class="save__title">
            <MarqueeText class="save__name" :text="s.name" />
            <NTag size="tiny" :bordered="false">
              {{ t(`projects.testing.modes.${s.options.gameMode}`) }}
            </NTag>
            <NTag v-if="s.instance && live(s)" size="tiny" :bordered="false" :type="toneOf(s)">
              {{ t(`projects.testing.states.${s.instance.state}`) }}
            </NTag>
            <NTag v-else-if="!s.worldExists" size="tiny" :bordered="false">
              {{ t('projects.testing.notCreated') }}
            </NTag>
            <NTag
              v-if="s.instance?.errorCount"
              size="tiny"
              :bordered="false"
              type="error"
              class="save__errors"
              @click="emit('logs', s)"
            >
              {{ t('projects.testing.errors', { n: s.instance.errorCount }) }}
            </NTag>
          </div>
          <MarqueeText class="save__meta" :text="metaOf(s)" />
          <MarqueeText
            v-if="s.lastError"
            class="save__error"
            :text="failureText(s.lastError) ?? ''"
          />
          <div v-if="s.lastError?.injectedPlugins?.length" class="save__attribution">
            <span class="save__attribution-label">
              {{ t('projects.testing.crashAttributionLabel') }}
            </span>
            <NTag
              v-for="pid in s.lastError.injectedPlugins"
              :key="pid"
              size="tiny"
              :bordered="false"
              type="warning"
            >
              {{ pid }}
            </NTag>
            <NButton
              size="tiny"
              type="warning"
              secondary
              :disabled="live(s)"
              :loading="busy === s.id"
              @click="emit('enterSafe', s)"
            >
              <template #icon><ShieldCheck :size="12" /></template>
              {{ t('projects.testing.relaunchSafeMode') }}
            </NButton>
          </div>
        </div>
        <NDropdown
          trigger="click"
          :options="menuOf(s)"
          @select="(key: string | number) => onMenu(s, key)"
        >
          <NButton quaternary size="small" :aria-label="t('projects.actions.more')">
            <template #icon><Ellipsis :size="14" /></template>
          </NButton>
        </NDropdown>
        <div class="save__actions">
          <template v-if="live(s)">
            <NButton size="small" :loading="busy === s.id" @click="emit('reload', s, 'scripts')">
              <template #icon><RotateCw :size="13" /></template>
              {{ t('projects.testing.reloadScripts') }}
            </NButton>
            <NButton size="small" @click="emit('reload', s, 'resources')">
              {{ t('projects.testing.reloadResources') }}
            </NButton>
            <NButton size="small" @click="emit('logs', s)">
              <template #icon><FileText :size="13" /></template>
              {{ t('projects.testing.logs') }}
            </NButton>
            <NButton size="small" type="warning" ghost @click="emit('stop', s)">
              <template #icon><Square :size="12" /></template>
              {{ t('projects.testing.stop') }}
            </NButton>
          </template>
          <template v-else>
            <NButton size="small" :loading="busy === s.id" @click="emit('enter', s)">
              <template #icon><Play :size="13" /></template>
              {{ t('projects.testing.enter') }}
            </NButton>
            <NButton size="small" :loading="busy === s.id" @click="emit('enterSafe', s)">
              <template #icon><ShieldCheck :size="13" /></template>
              {{ t('projects.testing.safeLaunch') }}
            </NButton>
          </template>
        </div>
      </li>
    </ul>
  </NCard>
</template>

<style scoped>
.empty {
  margin: 0;
  color: var(--nw-text-3);
}

.saves {
  display: grid;
  gap: var(--nw-sp-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.save {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--nw-sp-2) var(--nw-sp-3);
  padding: var(--nw-sp-2) var(--nw-sp-1);
  border-bottom: 1px solid var(--nw-border);
}

.save:last-child {
  border-bottom: 0;
}

.save--editing {
  border-radius: var(--nw-radius-sm);
  background: color-mix(in srgb, var(--nw-primary) 8%, transparent);
}

.save__thumb {
  width: 44px;
  height: 44px;
  border-radius: var(--nw-radius-md);
  object-fit: cover;
}

.save__thumb--empty {
  display: grid;
  place-items: center;
  background: var(--nw-bg-raised);
  color: var(--nw-text-3);
}

.save__main {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.save__title {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-1);
  min-width: 0;
}

.save__name {
  flex: 1;
  min-width: 0;
  font-weight: 600;
}

.save__meta {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.save__errors {
  cursor: pointer;
}

.save__error {
  color: var(--nw-warning);
  font-size: var(--nw-fs-sm);
}

.save__attribution {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-1);
  margin-top: 2px;
}

.save__attribution-label {
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
}

.save__actions {
  display: flex;
  flex-wrap: wrap;
  grid-column: 2 / -1;
  gap: var(--nw-sp-1);
}
</style>
