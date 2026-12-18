<script setup lang="ts">
/**
 * 性能分析窗口：对运行中的实例做 Native 性能分析（MCDK 的 mc_profiler），结果保存在项目里；
 * 选一次采集查看热点、调用树、火焰图与线程，或在 Tracy Profiler 中打开完整的时间线。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NAlert, NButton, NSelect, NTag } from 'naive-ui'
import { ExternalLink, Play, Square } from 'lucide-vue-next'
import { isOk } from '@workbench/shared'
import type { LogSourceView } from '../../../../../shared/dto/logs'
import { subscribe } from '../../../ipc/client'
import PerfResults from '../components/perf/PerfResults.vue'
import { usePerf } from '../composables/use-perf'
import { usePerfResults } from '../composables/use-perf-results'
import { logsApi } from '../logs-api'

const { t } = useI18n()
const route = useRoute()
const DURATIONS = [5, 10, 15, 30, 60] as const
const STATES = [
  'created',
  'starting',
  'running',
  'finalizing',
  'persisting',
  'completed',
  'failed',
  'aborted',
  'discarded',
  'cleanup_pending'
]
const stateLabel = (state: string): string =>
  STATES.includes(state) ? t(`logs.perf.states.${state}`) : state

const sources = ref<LogSourceView[]>([])
const sourceId = ref<string | null>(
  typeof route.query['source'] === 'string' ? route.query['source'] : null
)
const seconds = ref<number>(15)
const perf = usePerf(sourceId)
const saved = usePerfResults(sourceId)

const isReady = (s: LogSourceView): boolean => s.kind === 'live' && s.state === 'ready'

/** 可以采集的运行中实例，加上其余各项目的一个来源（已结束的实例、打开过的历史日志），后者只能查看采集记录。 */
const choices = computed(() => {
  const running = sources.value.filter(isReady)
  const seen = new Set(running.map((s) => s.projectId))
  const others = sources.value.filter((s) => {
    if (isReady(s) || seen.has(s.projectId)) return false
    seen.add(s.projectId)
    return true
  })
  return [...running, ...others]
})
const ready = computed(() => sources.value.some((s) => s.id === sourceId.value && isReady(s)))
const sourceOptions = computed(() =>
  choices.value.map((s) => ({
    label: isReady(s)
      ? `${s.projectName} · ${s.saveName}`
      : t('logs.perf.historyOnly', { name: s.projectName }),
    value: s.id
  }))
)
const durationOptions = computed(() =>
  DURATIONS.map((n) => ({ label: t('logs.perf.seconds', { n }), value: n }))
)
const resultOptions = computed(() =>
  saved.results.value.map((r) => {
    const time = new Date(r.completedAt).toLocaleString()
    return { label: r.partial ? t('logs.perf.partial', { time }) : time, value: r.jobId }
  })
)
const state = computed(() => perf.job.value?.state ?? null)
const failed = computed(() => state.value === 'failed' || state.value === 'aborted')
const errors = computed(() =>
  [perf.error.value, saved.error.value].filter((e): e is string => Boolean(e))
)

async function loadSources(): Promise<void> {
  const listed = await logsApi.sources()
  if (isOk(listed)) sources.value = [...listed.value]
  sourceId.value ??= choices.value[0]?.id ?? null
}

watch(state, (now) => {
  if (now === 'completed' && perf.job.value) void saved.refresh(perf.job.value.id)
})
watch([sourceId, ready], () => {
  if (ready.value) void perf.check()
})
onMounted(async () => {
  await loadSources()
  await saved.refresh()
})
const offs = [
  subscribe('logs:sources-changed', (list) => (sources.value = [...list])),
  subscribe('perf:focus', ({ sourceId: id }) => (sourceId.value = id))
]
onBeforeUnmount(() => offs.forEach((off) => off()))
</script>

<template>
  <div class="window">
    <header class="titlebar">
      <div class="titlebar__inner">
        <span class="titlebar__title">{{ t('logs.perf.title') }}</span>
      </div>
    </header>
    <main class="body">
      <div class="row">
        <NSelect
          v-model:value="sourceId"
          size="small"
          class="row__source"
          :options="sourceOptions"
          :placeholder="t('logs.perf.pickSource')"
        />
        <NSelect
          v-model:value="seconds"
          size="small"
          class="row__time"
          :options="durationOptions"
        />
        <NButton
          v-if="!perf.running()"
          type="primary"
          size="small"
          :disabled="!ready || perf.unavailable.value !== null"
          :loading="perf.busy.value"
          @click="perf.start(seconds)"
        >
          <template #icon><Play :size="13" /></template>
          {{ t('logs.perf.start') }}
        </NButton>
        <NButton v-else size="small" type="warning" ghost @click="perf.stop">
          <template #icon><Square :size="12" /></template>
          {{ t('logs.perf.stop') }}
        </NButton>
        <NTag v-if="state" size="small" :bordered="false" :type="failed ? 'error' : 'info'">
          {{ stateLabel(state) }}
        </NTag>
      </div>
      <p class="hint">{{ t('logs.perf.intro') }}</p>
      <NAlert v-if="perf.unavailable.value" type="warning" :show-icon="false">
        {{ t('logs.perf.unavailable', { reason: perf.unavailable.value }) }}
      </NAlert>
      <NAlert v-if="failed && perf.job.value?.message" type="error" :show-icon="false">
        {{ perf.job.value.message }}
      </NAlert>
      <NAlert v-for="e in errors" :key="e" type="error" :show-icon="false">{{ e }}</NAlert>
      <div v-if="saved.results.value.length > 0" class="row">
        <span class="row__label">{{ t('logs.perf.record') }}</span>
        <NSelect
          v-model:value="saved.jobId.value"
          size="small"
          class="row__source"
          :options="resultOptions"
        />
        <NButton
          size="small"
          secondary
          :disabled="!saved.dataset.value?.hasTrace"
          @click="saved.openTracy"
        >
          <template #icon><ExternalLink :size="13" /></template>
          {{ t('logs.perf.openTracy') }}
        </NButton>
      </div>
      <PerfResults
        v-if="saved.dataset.value"
        class="body__results"
        :dataset="saved.dataset.value"
      />
      <p v-else-if="saved.loading.value" class="empty">{{ t('logs.perf.loading') }}</p>
      <p v-else-if="saved.results.value.length === 0" class="empty">
        {{ t('logs.perf.empty') }}
      </p>
    </main>
  </div>
</template>

<style scoped>
.window {
  display: grid;
  grid-template-rows: var(--nw-titlebar-h) minmax(0, 1fr);
  height: 100vh;
  background: var(--nw-bg-base);
  color: var(--nw-text);
}

.titlebar {
  background: var(--nw-bg-base);
  border-bottom: 1px solid var(--nw-border);
  -webkit-app-region: drag;
  user-select: none;
}

.titlebar__inner {
  display: flex;
  align-items: center;
  margin-left: env(titlebar-area-x, 0px);
  width: env(titlebar-area-width, 100%);
  max-width: calc(100% - env(titlebar-area-x, 0px));
  height: 100%;
  padding: 0 var(--nw-sp-4);
}

.titlebar__title {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
}

.body {
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  min-height: 0;
  padding: var(--nw-sp-3) var(--nw-sp-4);
  overflow: hidden;
  background: var(--nw-bg-panel);
}

.body__results {
  flex: 1;
}

.row {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
}

.row__source {
  width: 320px;
}

.row__time {
  width: 110px;
}

.row__label {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.hint,
.empty {
  margin: 0;
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}
</style>
