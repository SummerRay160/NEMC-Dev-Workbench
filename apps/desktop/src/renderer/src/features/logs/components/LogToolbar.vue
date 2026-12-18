<script setup lang="ts">
/** 日志工具栏：查找（文本或正则、区分大小写、上下跳转）、只看错误、只显示命中行、跟随滚动、字号与导出。 */
import { useI18n } from 'vue-i18n'
import { NButton, NSelect, NTooltip } from 'naive-ui'
import {
  ArrowDown,
  ArrowUp,
  CaseSensitive,
  Copy,
  Download,
  Eraser,
  FolderOpen,
  ListFilter,
  OctagonAlert,
  Palette,
  Pause,
  Play,
  Regex
} from 'lucide-vue-next'
import SearchInput from '../../../components/base/SearchInput.vue'
import type { LogQuery, ViewOptions } from '../log-filter'

defineProps<{
  /** 命中的行数与当前是第几个；没有查找条件时 total 为 0。 */
  total: number
  index: number
  invalid: boolean
}>()
const query = defineModel<LogQuery>('query', { required: true })
const options = defineModel<ViewOptions>('options', { required: true })
const follow = defineModel<boolean>('follow', { required: true })
const fontSize = defineModel<number>('fontSize', { required: true })
const syntax = defineModel<boolean>('syntax', { required: true })
const emit = defineEmits<{
  prev: []
  next: []
  copy: []
  exportFile: []
  clear: []
  folder: []
}>()
const { t } = useI18n()

const SIZES = [11, 12, 13, 14, 16].map((n) => ({ label: `${n}px`, value: n }))
const toggle = <K extends keyof LogQuery>(key: K) =>
  (query.value = { ...query.value, [key]: !query.value[key] })
const toggleOption = <K extends keyof ViewOptions>(key: K) =>
  (options.value = { ...options.value, [key]: !options.value[key] })

const QUERY_TOGGLES = [
  { key: 'caseSensitive', icon: CaseSensitive },
  { key: 'regex', icon: Regex }
] as const
const FILE_ACTIONS = [
  { key: 'copy', icon: Copy, event: 'copy' },
  { key: 'export', icon: Download, event: 'exportFile' },
  { key: 'folder', icon: FolderOpen, event: 'folder' },
  { key: 'clear', icon: Eraser, event: 'clear' }
] as const

function fileAction(event: (typeof FILE_ACTIONS)[number]['event']): void {
  if (event === 'copy') emit('copy')
  else if (event === 'exportFile') emit('exportFile')
  else if (event === 'folder') emit('folder')
  else emit('clear')
}

function onKey(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return
  event.preventDefault()
  if (event.shiftKey) emit('prev')
  else emit('next')
}
</script>

<template>
  <div class="toolbar">
    <SearchInput
      :value="query.text"
      size="small"
      class="search"
      :status="invalid ? 'error' : undefined"
      :placeholder="t('logs.search')"
      @update:value="(v: string) => (query = { ...query, text: v })"
      @keydown="onKey"
    >
      <template #suffix>
        <span class="count">
          {{
            invalid ? t('logs.invalidRegex') : query.text ? `${total ? index + 1 : 0}/${total}` : ''
          }}
        </span>
      </template>
    </SearchInput>
    <div class="group">
      <NTooltip v-for="b in QUERY_TOGGLES" :key="b.key">
        <template #trigger>
          <NButton
            size="small"
            quaternary
            :type="query[b.key] ? 'primary' : 'default'"
            @click="toggle(b.key)"
          >
            <template #icon><component :is="b.icon" :size="15" /></template>
          </NButton>
        </template>
        {{ t(`logs.tools.${b.key}`) }}
      </NTooltip>
      <NButton
        size="small"
        quaternary
        :disabled="!total"
        :aria-label="t('logs.tools.prev')"
        @click="emit('prev')"
      >
        <template #icon><ArrowUp :size="15" /></template>
      </NButton>
      <NButton
        size="small"
        quaternary
        :disabled="!total"
        :aria-label="t('logs.tools.next')"
        @click="emit('next')"
      >
        <template #icon><ArrowDown :size="15" /></template>
      </NButton>
    </div>
    <div class="group">
      <NTooltip>
        <template #trigger>
          <NButton
            size="small"
            quaternary
            :type="options.errorsOnly ? 'error' : 'default'"
            @click="toggleOption('errorsOnly')"
          >
            <template #icon><OctagonAlert :size="15" /></template>
          </NButton>
        </template>
        {{ t('logs.tools.errorsOnly') }}
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton
            size="small"
            quaternary
            :type="options.onlyMatches ? 'primary' : 'default'"
            @click="toggleOption('onlyMatches')"
          >
            <template #icon><ListFilter :size="15" /></template>
          </NButton>
        </template>
        {{ t('logs.tools.onlyMatches') }}
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton
            size="small"
            quaternary
            :type="syntax ? 'primary' : 'default'"
            @click="syntax = !syntax"
          >
            <template #icon><Palette :size="15" /></template>
          </NButton>
        </template>
        {{ t('logs.tools.syntax') }}
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton
            size="small"
            quaternary
            :type="follow ? 'primary' : 'default'"
            @click="follow = !follow"
          >
            <template #icon><component :is="follow ? Pause : Play" :size="15" /></template>
          </NButton>
        </template>
        {{ t(follow ? 'logs.tools.pause' : 'logs.tools.follow') }}
      </NTooltip>
    </div>
    <span class="spacer" />
    <div class="group">
      <NTooltip v-for="b in FILE_ACTIONS" :key="b.key">
        <template #trigger>
          <NButton size="small" quaternary @click="fileAction(b.event)">
            <template #icon><component :is="b.icon" :size="15" /></template>
          </NButton>
        </template>
        {{ t(`logs.tools.${b.key}`) }}
      </NTooltip>
      <NSelect v-model:value="fontSize" size="small" class="size" :options="SIZES" />
    </div>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--nw-sp-2);
  padding: var(--nw-sp-2) var(--nw-sp-3);
  border-bottom: 1px solid var(--nw-border);
}

.search {
  width: 280px;
}

.count {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
  font-variant-numeric: tabular-nums;
}

.group {
  display: flex;
  align-items: center;
  gap: 2px;
}

.spacer {
  flex: 1;
}

.size {
  width: 80px;
  margin-left: var(--nw-sp-1);
}
</style>
