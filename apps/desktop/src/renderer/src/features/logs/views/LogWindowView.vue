<script setup lang="ts">
/**
 * 日志与调试窗口：左侧是全部来源（可收起为图标轨，悬停展示全名），中间是所选来源的日志、查找过滤与操作；
 * 标题栏支持固定窗口在顶层，动态调试面板在最右侧，打开时窗口向外加宽，不挤占日志区域。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isOk } from '@workbench/shared'
import { Pin } from 'lucide-vue-next'
import { NTag, NTooltip, useMessage } from 'naive-ui'
import {
  DEBUG_PANEL_WIDTH,
  LOG_SIDER_COLLAPSED_WIDTH,
  LOG_SIDER_WIDTH
} from '../../../../../shared/dto/logs'
import { isRunning } from '../../../../../shared/dto/testing'
import { useRequest } from '../../../composables/use-request'
import { readStorageText, writeStorageText } from '../../../lib/web-storage'
import DebugPanel from '../components/DebugPanel.vue'
import InstanceActions from '../components/InstanceActions.vue'
import LogToolbar from '../components/LogToolbar.vue'
import LogView from '../components/LogView.vue'
import SourceList from '../components/SourceList.vue'
import { useDebugConsole } from '../composables/use-debug-console'
import { useInstanceActions } from '../composables/use-instance-actions'
import { useLogFind } from '../composables/use-log-find'
import { useLogLines } from '../composables/use-log-lines'
import { useLogSider } from '../composables/use-log-sider'
import { useLogSources } from '../composables/use-log-sources'
import { logsApi } from '../logs-api'

const FONT_KEY = 'nw.logs.fontSize'
const SYNTAX_KEY = 'nw.logs.syntax'
const PIN_KEY = 'nw.logs.pinned'

const { t } = useI18n()
const { run } = useRequest()
const message = useMessage()
const sources = useLogSources()
const sider = useLogSider()
const lines = useLogLines(sources.selectedId)
const all = computed(() => lines.current.value?.lines ?? [])
const find = useLogFind(all)
const follow = ref(true)
const pinned = ref(readStorageText(PIN_KEY) === '1')
const view = ref<InstanceType<typeof LogView> | null>(null)

/** 窗口偏好（字号、语法着色）记在本机；读写失败时用默认值，不影响查看。 */
const fontSize = ref(Number(readStorageText(FONT_KEY)) || 13)
const syntax = ref(readStorageText(SYNTAX_KEY) !== 'off')
watch(fontSize, (size) => writeStorageText(FONT_KEY, String(size)))
watch(syntax, (on) => writeStorageText(SYNTAX_KEY, on ? 'on' : 'off'))

const siderWidth = computed(() =>
  sider.expanded.value || sider.reserved.value ? LOG_SIDER_WIDTH : LOG_SIDER_COLLAPSED_WIDTH
)

async function applyPin(next: boolean): Promise<void> {
  const done = await logsApi.pin(next)
  const actual = isOk(done) ? done.value.pinned : false
  pinned.value = actual
  writeStorageText(PIN_KEY, actual ? '1' : '0')
}

const togglePin = (): Promise<void> => applyPin(!pinned.value)

const source = computed(() => sources.selected.value)
const live = computed(() => source.value?.kind === 'live' && isRunning(source.value.state))
const debug = useDebugConsole(sources.selectedId)
const actions = useInstanceActions(source)
/** 调试面板与重载、停止一样只对运行中的实例可用：实例结束或切到历史日志时收起。 */
watch(live, (on) => {
  if (!on) void debug.setOpen(false)
})
/** 不能执行代码的原因：实例还没进入存档。 */
const debugBlocked = computed(() =>
  source.value?.state === 'ready' ? null : t('logs.debug.notReady')
)

function jump(delta: 1 | -1): void {
  const seq = find.step(delta)
  if (seq !== null) view.value?.scrollToSeq(seq)
}

async function copy(): Promise<void> {
  await navigator.clipboard.writeText(find.visible.value.map((l) => l.text).join('\n'))
  message.success(t('logs.copied', { n: find.visible.value.length }))
}

async function exportFile(): Promise<void> {
  if (source.value)
    await run(() => logsApi.exportSource(source.value?.id ?? ''), t('logs.exported'))
}

onMounted(() => {
  void sources.load()
  if (pinned.value) void applyPin(true)
})
</script>

<template>
  <div class="window">
    <header class="titlebar">
      <div class="titlebar__inner">
        <span class="titlebar__title">{{ t('logs.title') }}</span>
        <div class="titlebar__actions">
          <NTooltip>
            <template #trigger>
              <button
                type="button"
                class="titlebar__pin"
                :class="{ 'is-pinned': pinned }"
                :aria-label="t(pinned ? 'logs.unpin' : 'logs.pin')"
                :aria-pressed="pinned"
                @click="togglePin"
              >
                <Pin :size="14" class="titlebar__pin-icon" />
              </button>
            </template>
            {{ t(pinned ? 'logs.unpin' : 'logs.pin') }}
          </NTooltip>
        </div>
      </div>
    </header>
    <div
      class="body"
      :class="{ 'has-debug': debug.open.value || debug.reserved.value }"
      :style="{
        '--nw-log-sider-w': `${siderWidth}px`,
        '--nw-debug-panel-w': `${DEBUG_PANEL_WIDTH}px`
      }"
    >
      <SourceList
        class="body__side"
        :sources="sources.sources.value"
        :selected-id="sources.selectedId.value"
        :expanded="sider.expanded.value"
        :reserved="sider.reserved.value"
        @select="(id) => (sources.selectedId.value = id)"
        @dismiss="
          (id) => {
            lines.forget(id)
            void sources.dismiss(id)
          }
        "
        @toggle="sider.toggle"
        @after-leave="sider.afterLeave"
      />
      <main v-if="source" class="main">
        <div class="head">
          <div class="head__info">
            <div class="head__title">
              <span>{{ source.saveName }}</span>
              <NTag
                v-if="source.state"
                size="small"
                :bordered="false"
                :type="live ? 'success' : 'default'"
              >
                {{ t(`logs.states.${source.state}`) }}
              </NTag>
              <NTag v-else size="small" :bordered="false">{{ t('logs.history') }}</NTag>
              <NTag v-if="source.reentering" size="small" :bordered="false" type="info">
                {{ t('logs.reentering') }}
              </NTag>
            </div>
            <div class="head__meta">
              {{ source.projectName }} · {{ new Date(source.startedAt).toLocaleString() }}
            </div>
          </div>
          <InstanceActions
            v-if="live"
            :debug-open="debug.open.value"
            :busy="actions.busy.value"
            @debug="debug.setOpen(!debug.open.value)"
            @perf="actions.perf"
            @reload="actions.reload"
            @stop="actions.stop"
          />
        </div>
        <LogToolbar
          v-model:query="find.query.value"
          v-model:options="find.options.value"
          v-model:follow="follow"
          v-model:font-size="fontSize"
          v-model:syntax="syntax"
          :total="find.hits.value.length"
          :index="find.index.value"
          :invalid="find.invalid.value"
          @prev="jump(-1)"
          @next="jump(1)"
          @copy="copy"
          @export-file="exportFile"
          @folder="run(() => logsApi.openFolder(source?.id ?? ''))"
          @clear="lines.clearView"
        />
        <LogView
          ref="view"
          v-model:follow="follow"
          class="main__view"
          :lines="find.visible.value"
          :matcher="find.matcher.value"
          :current-seq="find.currentSeq.value"
          :font-size="fontSize"
          :syntax="syntax"
          @open-source="
            (ref) => run(() => logsApi.openSource(source?.id ?? '', ref.file, ref.line))
          "
        />
        <footer class="status">
          <span>{{
            t('logs.status.lines', { shown: find.visible.value.length, total: all.length })
          }}</span>
          <span v-if="source.errorCount" class="status__errors">
            {{ t('logs.status.errors', { n: source.errorCount }) }}
          </span>
          <span v-if="lines.current.value?.dropped" class="status__note">
            {{ t('logs.status.dropped', { n: lines.current.value.dropped }) }}
          </span>
        </footer>
      </main>
      <main v-else class="main main--empty">
        <p>{{ t('logs.pick') }}</p>
      </main>
      <div v-if="debug.open.value || debug.reserved.value" class="body__debug">
        <Transition name="nw-side" @after-leave="debug.afterLeave">
          <DebugPanel
            v-if="debug.open.value"
            :debug="debug"
            :source-id="source?.id ?? null"
            :blocked="debugBlocked"
            @close="debug.setOpen(false)"
          />
        </Transition>
      </div>
    </div>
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
  justify-content: space-between;
  margin-left: env(titlebar-area-x, 0px);
  width: env(titlebar-area-width, 100%);
  max-width: calc(100% - env(titlebar-area-x, 0px));
  height: 100%;
  padding: 0 var(--nw-sp-2) 0 var(--nw-sp-4);
}

.titlebar__title {
  font-size: var(--nw-fs-sm);
  font-weight: 600;
}

.titlebar__actions {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-1);
  -webkit-app-region: no-drag;
}

.titlebar__pin {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--nw-radius-sm);
  background: none;
  color: var(--nw-text-3);
  cursor: pointer;
  transition:
    background-color var(--nw-dur) var(--nw-ease),
    border-color var(--nw-dur) var(--nw-ease),
    color var(--nw-dur) var(--nw-ease);
}

.titlebar__pin:hover {
  background: var(--nw-bg-raised);
  color: var(--nw-text);
}

.titlebar__pin.is-pinned {
  border-color: color-mix(in srgb, var(--nw-primary) 40%, transparent);
  background: var(--nw-primary-soft);
  color: var(--nw-primary);
}

.titlebar__pin-icon {
  transform: rotate(45deg);
  transition: transform var(--nw-dur) var(--nw-ease-out);
}

.titlebar__pin.is-pinned .titlebar__pin-icon {
  transform: rotate(0deg);
}

.body {
  display: flex;
  min-height: 0;
}

.body__side {
  flex: none;
  width: var(--nw-log-sider-w);
  border-right: 1px solid var(--nw-border);
  transition: width var(--nw-dur-sider) var(--nw-ease-sider);
}

/* 调试面板的列：面板离场到窗口收回之间也保留，日志区域宽度不变 */
.body__debug {
  flex: none;
  width: var(--nw-debug-panel-w);
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.main {
  flex: 1 1 0;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  min-width: 0;
  min-height: 0;
  background: var(--nw-bg-panel);
}

.main--empty {
  display: grid;
  place-items: center;
  color: var(--nw-text-3);
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--nw-sp-3);
  padding: var(--nw-sp-3) var(--nw-sp-3) var(--nw-sp-2);
}

.head__title {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  font-weight: 600;
}

.head__meta {
  color: var(--nw-text-3);
  font-size: var(--nw-fs-sm);
}

.main__view {
  min-height: 0;
}

.status {
  display: flex;
  gap: var(--nw-sp-4);
  padding: 4px var(--nw-sp-3);
  border-top: 1px solid var(--nw-border);
  color: var(--nw-text-3);
  font-size: var(--nw-fs-xs);
}

.status__errors {
  color: var(--nw-error);
}

.status__note {
  color: var(--nw-warning);
}
</style>
