<script setup lang="ts">
/** Agent 对话顶栏的历史会话弹层：切换已保存对话、标记他窗占用与删除记录。 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { History, MessageSquare, Trash2 } from 'lucide-vue-next'
import { NButton, NPopover, NTag, NTooltip } from 'naive-ui'
import type { AgentChatConversationSummary } from '../../../../../../shared/dto/agent-chat'
import { formatMonthDay, pad2 } from '../../../../lib/date-format'

defineProps<{
  readonly conversationId: string
  readonly history: readonly AgentChatConversationSummary[]
  readonly disabled: boolean
}>()

const emit = defineEmits<{
  select: [id: string]
  delete: [id: string]
}>()

const { t } = useI18n()
const open = ref(false)

function formatTime(ts: number): string {
  const d = new Date(ts)
  return `${formatMonthDay(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function pick(item: AgentChatConversationSummary): void {
  if (item.activeInOtherWindow) return
  open.value = false
  emit('select', item.id)
}
</script>

<template>
  <NPopover
    v-model:show="open"
    trigger="click"
    placement="bottom-end"
    :style="{ padding: '6px', width: '296px' }"
  >
    <template #trigger>
      <NButton
        size="small"
        quaternary
        :disabled="disabled"
        :aria-label="t('studioEditor.agentChat.historyTitle')"
      >
        <template #icon><History :size="13" /></template>
      </NButton>
    </template>
    <div class="hist">
      <div class="hist__head">
        <span>{{ t('studioEditor.agentChat.historyTitle') }}</span>
        <span class="hist__count">{{ history.length }}</span>
      </div>
      <div v-if="history.length === 0" class="hist__empty">
        {{ t('studioEditor.agentChat.historyEmpty') }}
      </div>
      <ul v-else class="hist__list">
        <li
          v-for="item in history"
          :key="item.id"
          class="hist__item"
          :class="{
            'is-active': item.id === conversationId,
            'is-occupied': Boolean(item.activeInOtherWindow)
          }"
        >
          <NTooltip :disabled="!item.activeInOtherWindow" placement="left">
            <template #trigger>
              <button
                type="button"
                class="hist__btn"
                :disabled="Boolean(item.activeInOtherWindow)"
                @click="pick(item)"
              >
                <MessageSquare :size="12" class="hist__icon" />
                <div class="hist__meta">
                  <div class="hist__title-row">
                    <span class="hist__name">{{ item.title }}</span>
                    <NTag
                      v-if="item.activeInOtherWindow"
                      size="small"
                      type="warning"
                      :bordered="false"
                      class="hist__badge"
                    >
                      {{ t('studioEditor.agentChat.activeInOtherWindow') }}
                    </NTag>
                  </div>
                  <div class="hist__sub">
                    {{ formatTime(item.updatedAt) }} ·
                    {{ t('studioEditor.agentChat.msgCount', { n: item.messageCount }) }}
                  </div>
                </div>
              </button>
            </template>
            {{ t('studioEditor.agentChat.activeInOtherWindowTip') }}
          </NTooltip>
          <NButton
            size="small"
            quaternary
            class="hist__del"
            :disabled="Boolean(item.activeInOtherWindow)"
            :aria-label="t('studioEditor.agentChat.deleteConversation')"
            @click.stop="emit('delete', item.id)"
          >
            <template #icon><Trash2 :size="12" /></template>
          </NButton>
        </li>
      </ul>
    </div>
  </NPopover>
</template>

<style scoped>
.hist {
  display: grid;
  gap: 6px;
}

.hist__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px;
  font-size: var(--nw-fs-xs);
  font-weight: 600;
  color: var(--nw-text-2);
}

.hist__count {
  font-family: var(--nw-mono);
  color: var(--nw-text-3);
}

.hist__empty {
  padding: 16px 8px;
  text-align: center;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.hist__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 2px;
  max-height: 280px;
  overflow-y: auto;
}

.hist__item {
  display: flex;
  align-items: center;
  border-radius: var(--nw-radius-sm);
}

.hist__item:hover:not(.is-occupied) {
  background: var(--nw-bg-strong);
}

.hist__item.is-active {
  background: color-mix(in srgb, var(--nw-primary) 16%, var(--nw-bg-raised));
}

.hist__item.is-occupied {
  opacity: 0.72;
}

.hist__btn {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 6px 7px;
  border: none;
  background: transparent;
  color: var(--nw-text);
  cursor: pointer;
  text-align: left;
}

.hist__btn:disabled {
  cursor: not-allowed;
}

.hist__icon {
  flex: none;
  margin-top: 2px;
  color: var(--nw-text-3);
}

.hist__meta {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}

.hist__title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.hist__name {
  flex: 1;
  min-width: 0;
  font-size: var(--nw-fs-xs);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hist__badge {
  flex: none;
}

.hist__sub {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.hist__del {
  flex: none;
  color: var(--nw-text-3);
}

.hist__del:hover {
  color: var(--nw-error);
}
</style>
