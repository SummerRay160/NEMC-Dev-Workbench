<script setup lang="ts">
/**
 * 版本列表中的一行：主版本号醒目、补丁号淡化，缺文件或校验未通过时版本号为红色；
 * 标签顺序固定（来源、问题、运行/下载状态、默认、金色“最新”），右侧依次为大小、启动与更多操作。
 */
import { computed, h, type VNode, type VNodeChild } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, NTag, NTooltip, type DropdownOption } from 'naive-ui'
import { Ellipsis, Play } from 'lucide-vue-next'
import type { DevPackVersion } from '../../../../../shared/dto/devpacks'
import { formatBytes } from '../../../components/base/format-bytes'

const props = defineProps<{
  version: DevPackVersion
  /** 这个版本是手动设为默认的，不是自动选择的。 */
  pinned: boolean
  launching: boolean
  verifyDisabled: boolean
  verifying?: boolean
  downloading?: boolean
  /** 占用空间（字节）；统计中为 null。 */
  size: number | null
  /** 本次运行中完整性校验未通过。 */
  verifyFailed: boolean
}>()
const emit = defineEmits<{
  launch: []
  setDefault: []
  open: []
  verify: []
  deleteVersion: []
}>()
const { t } = useI18n()

const displaySize = computed(() => props.size ?? props.version.sizeBytes)

/** 3.10.0.467018 → 3.10 与 .0.467018；不是数字版本时整体作为主版本号。 */
const parts = computed(() => {
  const match = /^(\d+\.\d+)(\..*)?$/.exec(props.version.version)
  return match
    ? { main: match[1], build: match[2] ?? '' }
    : { main: props.version.version, build: '' }
})

const problem = computed(() => {
  const v = props.version
  if (v.status === 'incomplete') {
    const note =
      v.missing > 0 ? t('devpacks.card.missing', { count: v.missing }) : t('devpacks.card.noExe')
    return { label: t('devpacks.problems.missing'), note, tone: 'error' as const }
  }
  if (v.updating) {
    return {
      label: t('devpacks.problems.updating'),
      note: t('devpacks.card.updating'),
      tone: 'warning' as const
    }
  }
  if (props.verifyFailed) {
    return { label: t('devpacks.problems.verifyFailed'), note: '', tone: 'error' as const }
  }
  if (v.fileCount === null) {
    return {
      label: t('devpacks.problems.noManifest'),
      note: t('devpacks.card.noManifest'),
      tone: 'default' as const
    }
  }
  return null
})
const broken = computed(() => problem.value?.tone === 'error')

const deleteBlockedReason = computed(() => {
  if (props.version.source !== 'workbench') return t('devpacks.deleteConfirm.blockedReadonly')
  if (props.version.inUse) return t('devpacks.deleteConfirm.blockedInUse')
  if (props.verifying) return t('devpacks.deleteConfirm.blockedVerifying')
  if (props.downloading) return t('devpacks.deleteConfirm.blockedDownloading')
  return null
})

const menu = computed<DropdownOption[]>(() => [
  {
    key: 'setDefault',
    label: t('devpacks.actions.setDefault'),
    disabled: (props.version.isDefault && props.pinned) || Boolean(props.downloading)
  },
  { key: 'open', label: t('devpacks.actions.openFolder') },
  {
    key: 'verify',
    label: t('devpacks.actions.verify'),
    disabled: props.verifyDisabled || props.version.fileCount === null || Boolean(props.downloading)
  },
  { type: 'divider', key: 'divider' },
  {
    key: 'deleteVersion',
    label: t('devpacks.actions.deleteVersion'),
    disabled: deleteBlockedReason.value !== null
  }
])

function renderDropdownOption(info: { node: VNode; option: DropdownOption }): VNodeChild {
  if (info.option.key !== 'deleteVersion' || !deleteBlockedReason.value) return info.node
  return h(
    NTooltip,
    { placement: 'left' },
    { trigger: () => info.node, default: () => deleteBlockedReason.value }
  )
}

function onMenu(key: string | number): void {
  if (key === 'setDefault') emit('setDefault')
  else if (key === 'open') emit('open')
  else if (key === 'verify') emit('verify')
  else if (key === 'deleteVersion') emit('deleteVersion')
}
</script>

<template>
  <div class="row" :class="{ 'is-default': version.isDefault, 'is-broken': broken }">
    <div class="row__version" :title="version.path">
      <span class="row__main">{{ parts.main }}</span>
      <span class="row__build">{{ parts.build }}</span>
    </div>
    <div class="row__tags">
      <NTag
        size="small"
        :type="version.source === 'workbench' ? 'info' : 'default'"
        :bordered="false"
      >
        {{ t(`devpacks.source.${version.source}`) }}
      </NTag>
      <NTooltip v-if="problem" :disabled="!problem.note">
        <template #trigger>
          <NTag size="small" :type="problem.tone" :bordered="false">{{ problem.label }}</NTag>
        </template>
        {{ problem.note }}
      </NTooltip>
      <NTag v-if="version.inUse" size="small" type="success" :bordered="false">
        {{ t('devpacks.live.running') }}
      </NTag>
      <NTag v-else-if="downloading" size="small" type="info" :bordered="false">
        {{ t('devpacks.live.downloading') }}
      </NTag>
      <NTag v-if="version.isDefault" size="small" type="primary" :bordered="false">
        {{ t('devpacks.defaultTag') }}
      </NTag>
      <span v-if="version.isLatest" class="latest">{{ t('devpacks.latestTag') }}</span>
    </div>
    <span class="row__size" :class="{ 'is-pending': displaySize === null }">
      {{ displaySize === null ? t('devpacks.size.pending') : formatBytes(displaySize) }}
    </span>
    <NButton
      size="small"
      type="primary"
      secondary
      :disabled="version.status === 'incomplete' || Boolean(downloading)"
      :loading="launching"
      @click="emit('launch')"
    >
      <template #icon><Play :size="13" /></template>
      {{ t('devpacks.actions.launch') }}
    </NButton>
    <NDropdown
      trigger="click"
      :options="menu"
      :render-option="renderDropdownOption"
      @select="onMenu"
    >
      <NButton quaternary size="small" :aria-label="t('devpacks.actions.more')">
        <template #icon><Ellipsis :size="14" /></template>
      </NButton>
    </NDropdown>
  </div>
</template>

<style scoped>
/* 版本号、标签、（弹性空白）、大小、启动、更多：宽屏单行对齐，窄屏标签自动换行到第二行 */
.row {
  display: grid;
  grid-template-columns: minmax(140px, 168px) minmax(0, 1fr) 88px auto auto;
  align-items: center;
  gap: var(--nw-sp-3);
  min-width: 0;
  padding: var(--nw-sp-3) var(--nw-sp-4);
  transition: background-color var(--nw-dur) var(--nw-ease);
}

.row:hover {
  background: var(--nw-bg-strong);
}

.row.is-default {
  background: var(--nw-primary-soft);
  box-shadow: inset 3px 0 0 var(--nw-primary);
}

.row.is-broken:not(.is-default) {
  box-shadow: inset 3px 0 0 var(--nw-error);
}

.row__version {
  display: inline-flex;
  align-items: baseline;
  min-width: 0;
  overflow: hidden;
  font-family: var(--nw-mono);
  white-space: nowrap;
}

.row__main {
  font-size: var(--nw-fs-md);
  font-weight: 600;
}

.row__build {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.row.is-broken .row__main,
.row.is-broken .row__build {
  color: var(--nw-error);
}

.row__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--nw-sp-1);
  min-width: 0;
}

/* “最新”用金色强调，只用于这里 */
.latest {
  padding: 0 7px;
  border: 1px solid var(--nw-gold);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-gold-soft);
  color: var(--nw-gold);
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  line-height: 20px;
}

.row__size {
  color: var(--nw-text-2);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-sm);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.row__size.is-pending {
  color: var(--nw-text-3);
}

@media (max-width: 820px) {
  .row {
    grid-template-columns: minmax(0, 1fr) auto auto auto;
    row-gap: var(--nw-sp-2);
  }

  .row__tags {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}
</style>
