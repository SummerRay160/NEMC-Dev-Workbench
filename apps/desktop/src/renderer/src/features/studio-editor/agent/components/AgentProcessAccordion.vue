<script setup lang="ts">
/** 思考过程、计划与工具调用折叠区：默认折叠，展开后在定高纵向滚动区内浏览，严控超界并支持文件跳转。 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Brain,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Loader2,
  Wrench,
  XCircle
} from 'lucide-vue-next'
import { NButton, NTag, NTooltip } from 'naive-ui'
import type {
  AgentChatPlanItem,
  AgentChatToolCallState
} from '../../../../../../shared/dto/agent-chat'
import { extractFileRefFromToolTitle } from '../markdown'

const props = defineProps<{
  readonly thought: string
  readonly tools: readonly AgentChatToolCallState[]
  readonly plan: readonly AgentChatPlanItem[]
  readonly streaming: boolean
}>()

const emit = defineEmits<{
  openFile: [filePath: string, line?: number]
}>()

const { t } = useI18n()
const expanded = ref(false)
const openToolIds = ref<ReadonlySet<string>>(new Set())

const hasContent = computed(
  () => Boolean(props.thought) || props.tools.length > 0 || props.plan.length > 0
)

const activeTool = computed(() => props.tools.find((tool) => tool.status === 'in_progress') ?? null)
const hasFailed = computed(() => props.tools.some((tool) => tool.status === 'failed'))
const isRunning = computed(
  () => props.streaming && (Boolean(activeTool.value) || Boolean(props.thought))
)

const summaryText = computed(() => {
  if (activeTool.value) {
    return t('studioEditor.agentChat.processRunning', { tool: activeTool.value.title })
  }
  const parts: string[] = []
  if (props.thought) parts.push(t('studioEditor.agentChat.thoughtTitle'))
  if (props.tools.length > 0) {
    parts.push(t('studioEditor.agentChat.toolCount', { n: props.tools.length }))
  }
  if (props.plan.length > 0) {
    parts.push(t('studioEditor.agentChat.planCount', { n: props.plan.length }))
  }
  return parts.join(' · ')
})

function toolFileLink(
  tool: AgentChatToolCallState
): { readonly path: string; readonly line?: number } | null {
  const first = tool.locations?.[0]
  if (first) return first
  return extractFileRefFromToolTitle(tool.title)
}

function openToolFileLink(tool: AgentChatToolCallState): void {
  const link = toolFileLink(tool)
  if (link) emit('openFile', link.path, link.line)
}

function toggleTool(id: string): void {
  const next = new Set(openToolIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  openToolIds.value = next
}
</script>

<template>
  <section v-if="hasContent" class="proc">
    <button type="button" class="proc__toggle" @click="expanded = !expanded">
      <ChevronRight :size="13" class="proc__chev" :class="{ 'is-open': expanded }" />
      <Loader2 v-if="isRunning" :size="13" class="proc__spin" />
      <XCircle v-else-if="hasFailed" :size="13" class="proc__err" />
      <CheckCircle2 v-else-if="!streaming && tools.length > 0" :size="13" class="proc__ok" />
      <Brain v-else :size="13" class="proc__muted" />
      <span class="proc__summary">{{ summaryText }}</span>
    </button>

    <Transition name="nw-grid-collapse">
      <div v-if="expanded" class="nw-grid-collapse">
        <div class="nw-grid-collapse__inner">
          <div class="proc__body">
            <div v-if="thought" class="proc__thought">
              <div class="proc__section-label">{{ t('studioEditor.agentChat.thoughtTitle') }}</div>
              <pre class="proc__thought-pre">{{ thought }}</pre>
            </div>

            <ul v-if="plan.length > 0" class="proc__plan">
              <li v-for="(step, idx) in plan" :key="idx" class="proc__plan-item">
                <NTag
                  size="small"
                  :bordered="false"
                  :type="
                    step.status === 'completed'
                      ? 'success'
                      : step.status === 'in_progress'
                        ? 'info'
                        : 'default'
                  "
                >
                  {{ step.status }}
                </NTag>
                <span class="proc__plan-text">{{ step.content }}</span>
              </li>
            </ul>

            <ul v-if="tools.length > 0" class="proc__tools">
              <li v-for="tool in tools" :key="tool.id" class="proc__tool">
                <div class="proc__tool-row">
                  <button type="button" class="proc__tool-btn" @click="toggleTool(tool.id)">
                    <Loader2 v-if="tool.status === 'in_progress'" :size="12" class="proc__spin" />
                    <CheckCircle2
                      v-else-if="tool.status === 'completed'"
                      :size="12"
                      class="proc__ok"
                    />
                    <XCircle v-else-if="tool.status === 'failed'" :size="12" class="proc__err" />
                    <Wrench v-else :size="12" class="proc__muted" />
                    <span class="proc__tool-title">{{ tool.title }}</span>
                  </button>
                  <NTooltip v-if="toolFileLink(tool)" placement="left">
                    <template #trigger>
                      <NButton
                        size="small"
                        quaternary
                        class="proc__jump"
                        :aria-label="toolFileLink(tool)?.path ?? ''"
                        @click.stop="openToolFileLink(tool)"
                      >
                        <template #icon><ExternalLink :size="12" /></template>
                      </NButton>
                    </template>
                    {{ toolFileLink(tool)?.path }}
                  </NTooltip>
                </div>
                <Transition name="nw-grid-collapse">
                  <div
                    v-if="
                      openToolIds.has(tool.id) && (tool.rawInput || tool.rawOutput || tool.detail)
                    "
                    class="nw-grid-collapse"
                  >
                    <div class="nw-grid-collapse__inner">
                      <div class="proc__tool-io">
                        <pre v-if="tool.rawInput" class="proc__io-pre">{{ tool.rawInput }}</pre>
                        <pre
                          v-if="tool.rawOutput || (!tool.rawInput && tool.detail)"
                          class="proc__io-pre"
                          >{{ tool.rawOutput || tool.detail }}</pre>
                      </div>
                    </div>
                  </div>
                </Transition>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.proc {
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--nw-border);
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-base);
  overflow: hidden;
}

.proc__toggle {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: var(--nw-text-2);
  font-size: var(--nw-fs-xs);
  cursor: pointer;
  text-align: left;
  transition:
    background-color var(--nw-dur-fast) var(--nw-ease),
    color var(--nw-dur-fast) var(--nw-ease);
}

.proc__toggle:hover {
  background: var(--nw-bg-strong);
  color: var(--nw-text);
}

.proc__chev {
  flex: none;
  transition: transform var(--nw-dur-fast) var(--nw-ease);
}

.proc__chev.is-open {
  transform: rotate(90deg);
}

.proc__summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.proc__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  max-height: 240px;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px 8px 8px;
  border-top: 1px solid var(--nw-border);
  min-width: 0;
}

.proc__section-label {
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-3);
  margin-bottom: 4px;
}

.proc__thought {
  min-width: 0;
}

.proc__thought-pre {
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  line-height: 1.5;
  color: var(--nw-text-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.proc__plan {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  min-width: 0;
}

.proc__plan-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-2);
  min-width: 0;
}

.proc__plan-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.proc__tools {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  min-width: 0;
}

.proc__tool {
  min-width: 0;
  max-width: 100%;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  border: 1px solid var(--nw-border);
  overflow: hidden;
}

.proc__tool-row {
  display: flex;
  align-items: center;
  min-width: 0;
}

.proc__tool-btn {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 7px;
  border: none;
  background: transparent;
  color: var(--nw-text);
  font-size: var(--nw-fs-xs);
  cursor: pointer;
  text-align: left;
}

.proc__tool-btn:hover {
  background: var(--nw-bg-strong);
}

.proc__tool-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
}

.proc__jump {
  flex: none;
  color: var(--nw-link);
}

.proc__tool-io {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  padding: 4px 7px 6px;
  border-top: 1px solid var(--nw-border);
  min-width: 0;
}

.proc__io-pre {
  margin: 0;
  padding: 5px 6px;
  max-height: 140px;
  overflow: auto;
  border-radius: 3px;
  background: var(--nw-bg-base);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  line-height: 1.45;
  color: var(--nw-text-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.proc__spin {
  flex: none;
  color: var(--nw-info);
  animation: proc-spin 1s linear infinite;
}

.proc__ok {
  flex: none;
  color: var(--nw-success);
}

.proc__err {
  flex: none;
  color: var(--nw-error);
}

.proc__muted {
  flex: none;
  color: var(--nw-text-3);
}

@keyframes proc-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
