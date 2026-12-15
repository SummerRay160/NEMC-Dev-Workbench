<script setup lang="ts">
/** Agent 对话面板顶栏与 CLI 状态条：设计稿入口、历史会话切换、新建对话、选定 CLI 自动连接与用量展示。 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bot, LayoutTemplate, Plus, RefreshCw, X } from 'lucide-vue-next'
import { NButton, NSelect, NTooltip } from 'naive-ui'
import type {
  AgentChatCliOption,
  AgentChatConnectionState,
  AgentChatConversationSummary,
  AgentChatUsage
} from '../../../../../../shared/dto/agent-chat'
import StatusDot, { type StatusDotTone } from '../../../../components/base/StatusDot.vue'
import AgentHistoryPopover from './AgentHistoryPopover.vue'

const props = defineProps<{
  readonly clis: readonly AgentChatCliOption[]
  readonly selectedAgentId: string
  readonly status: AgentChatConnectionState
  readonly isStreaming: boolean
  readonly conversationId: string
  readonly history: readonly AgentChatConversationSummary[]
  readonly usage: AgentChatUsage | null
  readonly mockupCount: number
}>()

const emit = defineEmits<{
  selectAgent: [id: string]
  reconnect: []
  newChat: []
  selectConversation: [id: string]
  deleteConversation: [id: string]
  openMockups: []
  close: []
}>()

const { t } = useI18n()

const cliOptions = computed(() =>
  props.clis.map((c) => ({
    value: c.id,
    label: `${c.name} · ${t(`mcp.agents.acpMode.${c.acpMode}`)}`
  }))
)

const statusBadge = computed<{
  readonly tone: StatusDotTone
  readonly pulse: boolean
  readonly text: string
}>(() => {
  const st = props.status
  if (st === 'ready' || st === 'idle') {
    return { tone: 'success', pulse: true, text: t('studioEditor.agentChat.status.connected') }
  }
  if (st === 'connecting') {
    return { tone: 'info', pulse: true, text: t('studioEditor.agentChat.status.connecting') }
  }
  if (st === 'streaming') {
    return { tone: 'info', pulse: true, text: t('studioEditor.agentChat.status.streaming') }
  }
  if (st === 'error') {
    return { tone: 'error', pulse: false, text: t('studioEditor.agentChat.status.error') }
  }
  return { tone: 'muted', pulse: false, text: t('studioEditor.agentChat.status.disconnected') }
})

const showReconnect = computed(
  () =>
    Boolean(props.selectedAgentId) &&
    !props.isStreaming &&
    (props.status === 'error' || props.status === 'disconnected')
)

const usageLabel = computed(() => {
  const u = props.usage
  if (!u || u.size <= 0) return ''
  const pct = Math.min(100, Math.round((u.used / u.size) * 100))
  const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
  return `${fmt(u.used)} / ${fmt(u.size)} (${pct}%)`
})
</script>

<template>
  <header class="head">
    <div class="head__title">
      <Bot :size="15" class="head__brand" />
      <span class="head__label">{{ t('studioEditor.agentChat.title') }}</span>
    </div>
    <div class="head__ops">
      <NTooltip v-if="mockupCount > 0" placement="bottom">
        <template #trigger>
          <NButton
            size="small"
            secondary
            type="info"
            :aria-label="t('studioEditor.agentChat.openMockupsTip', { n: mockupCount })"
            @click="emit('openMockups')"
          >
            <template #icon><LayoutTemplate :size="12" /></template>
            <span class="head__badge">{{ mockupCount }}</span>
          </NButton>
        </template>
        {{ t('studioEditor.agentChat.openMockupsTip', { n: mockupCount }) }}
      </NTooltip>

      <AgentHistoryPopover
        :conversation-id="conversationId"
        :history="history"
        :disabled="isStreaming || status === 'connecting'"
        @select="(id) => emit('selectConversation', id)"
        @delete="(id) => emit('deleteConversation', id)"
      />

      <NTooltip placement="bottom">
        <template #trigger>
          <NButton
            size="small"
            quaternary
            :disabled="isStreaming || status === 'connecting'"
            :aria-label="t('studioEditor.agentChat.newSession')"
            @click="emit('newChat')"
          >
            <template #icon><Plus :size="14" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.agentChat.newSession') }}
      </NTooltip>

      <NTooltip placement="bottom">
        <template #trigger>
          <NButton
            size="small"
            quaternary
            :aria-label="t('studioEditor.agentChat.close')"
            @click="emit('close')"
          >
            <template #icon><X :size="14" /></template>
          </NButton>
        </template>
        {{ t('studioEditor.agentChat.close') }}
      </NTooltip>
    </div>
  </header>

  <div class="cli-bar">
    <StatusDot :tone="statusBadge.tone" :pulse="statusBadge.pulse" :size="7" />
    <NSelect
      class="cli-bar__select"
      size="small"
      :value="selectedAgentId"
      :options="cliOptions"
      :disabled="isStreaming || status === 'connecting' || cliOptions.length === 0"
      :placeholder="t('studioEditor.agentChat.selectCli')"
      @update:value="(v) => emit('selectAgent', String(v))"
    />
    <NButton v-if="showReconnect" size="small" secondary type="warning" @click="emit('reconnect')">
      <template #icon><RefreshCw :size="12" /></template>
      {{ t('studioEditor.agentChat.reconnect') }}
    </NButton>
    <span v-else class="cli-bar__state">{{ usageLabel || statusBadge.text }}</span>
  </div>
</template>

<style scoped>
.head {
  height: 36px;
  padding: 0 var(--nw-sp-3);
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--nw-bg-raised);
  border-bottom: 1px solid var(--nw-border);
  flex-shrink: 0;
}

.head__title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: var(--nw-fs-sm);
  font-weight: 600;
}

.head__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.head__brand {
  flex: none;
  color: var(--nw-primary);
}

.head__ops {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.head__badge {
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
}

.cli-bar {
  display: flex;
  align-items: center;
  gap: var(--nw-sp-2);
  padding: 6px var(--nw-sp-3);
  border-bottom: 1px solid var(--nw-border);
  background: var(--nw-bg-panel);
  flex-shrink: 0;
}

.cli-bar__select {
  flex: 1;
  min-width: 0;
}

.cli-bar__state {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
  white-space: nowrap;
  flex-shrink: 0;
}
</style>
