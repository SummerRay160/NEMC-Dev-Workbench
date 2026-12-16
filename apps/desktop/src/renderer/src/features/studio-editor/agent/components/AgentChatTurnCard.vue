<script setup lang="ts">
/** 单次 Agent 回复卡片：附件缩略图、默认折叠的思考/工具过程、Markdown 与 ACP 跳转链接、草稿提案与画布对比。 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Columns2, Copy, Loader2, Pencil, RotateCcw, RotateCw, X } from 'lucide-vue-next'
import { NButton, NTag, NTooltip, useMessage } from 'naive-ui'
import type { EditorDesignMockup } from '../../../../../../shared/dto/studio-editor'
import AgentAttachmentList from './AgentAttachmentList.vue'
import AgentDiffBlock from './AgentDiffBlock.vue'
import { AgentMarkdownBody } from '../markdown'
import AgentMockupCard from './AgentMockupCard.vue'
import AgentProcessAccordion from './AgentProcessAccordion.vue'
import type { ChatTurnMessage } from '../session'

const props = defineProps<{
  readonly msg: ChatTurnMessage
  readonly busy?: boolean
  readonly tabLabel?: string | null
}>()
const emit = defineEmits<{
  rollback: [msg: ChatTurnMessage]
  editTurn: [msg: ChatTurnMessage]
  retry: [msg: ChatTurnMessage]
  compare: [msg: ChatTurnMessage]
  applyDraft: [msg: ChatTurnMessage]
  discardDraft: [msg: ChatTurnMessage]
  openMockup: [mockupId: string, tabId?: string]
  implementMockup: [mockup: EditorDesignMockup]
  openFile: [filePath: string, line?: number]
  selectNode: [nodePath: string, tabId?: string]
  openExternal: [url: string]
}>()

const { t } = useI18n()
const toast = useMessage()
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null
onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer)
})

async function copyMessageText(): Promise<void> {
  if (!props.msg.text) return
  try {
    await navigator.clipboard.writeText(props.msg.text)
    copied.value = true
    toast.success(t('studioEditor.agentChat.copied'))
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
      copyTimer = null
    }, 1500)
  } catch {
    // 忽略剪贴板权限异常
  }
}

const hasVisualChange = computed(() =>
  Boolean(
    props.msg.beforeSnapshot &&
    props.msg.afterSnapshot &&
    (props.msg.diffs.length > 0 ||
      props.msg.beforeSnapshot.dataUrl !== props.msg.afterSnapshot.dataUrl)
  )
)

const canRollback = computed(() =>
  Boolean(
    !props.msg.draftPending &&
    props.msg.checkpointId &&
    props.msg.tabId &&
    !props.msg.streaming &&
    !props.msg.rolledBack &&
    !props.msg.error &&
    (props.msg.draftApplied ||
      hasVisualChange.value ||
      props.msg.tools.some((tool) => tool.status === 'completed'))
  )
)

const canCompare = computed(() =>
  Boolean(hasVisualChange.value && !props.msg.streaming && !props.msg.error)
)

const showAssistantFooter = computed(() =>
  Boolean(
    !props.msg.streaming &&
    (props.msg.draftPending ||
      props.msg.draftApplied ||
      props.msg.draftDiscarded ||
      canCompare.value ||
      canRollback.value ||
      props.msg.rolledBack ||
      props.msg.error ||
      props.msg.text)
  )
)
</script>

<template>
  <article class="turn" :class="`turn--${msg.role}`">
    <template v-if="msg.role === 'user'">
      <div class="turn__user-bubble">
        <AgentAttachmentList :items="msg.attachments" />
        <div class="turn__user-text">{{ msg.text }}</div>
        <div v-if="msg.text" class="turn__user-actions">
          <NTooltip placement="top">
            <template #trigger>
              <NButton
                size="small"
                quaternary
                :disabled="busy"
                :aria-label="t('studioEditor.agentChat.editResend')"
                @click="emit('editTurn', msg)"
              >
                <template #icon><Pencil :size="12" /></template>
              </NButton>
            </template>
            {{ t('studioEditor.agentChat.editResend') }}
          </NTooltip>
          <NTooltip placement="top">
            <template #trigger>
              <NButton
                size="small"
                quaternary
                :aria-label="t('studioEditor.agentChat.copyMessage')"
                @click="copyMessageText"
              >
                <template #icon>
                  <Check v-if="copied" :size="12" />
                  <Copy v-else :size="12" />
                </template>
              </NButton>
            </template>
            {{ t('studioEditor.agentChat.copyMessage') }}
          </NTooltip>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="turn__assistant-card">
        <div v-if="tabLabel" class="turn__tab-pill">
          {{ t('studioEditor.agentChat.targetTabLabel', { name: tabLabel }) }}
        </div>
        <AgentProcessAccordion
          :thought="msg.thought"
          :tools="msg.tools"
          :plan="msg.plan"
          :streaming="msg.streaming"
          @open-file="(fp, line) => emit('openFile', fp, line)"
        />

        <AgentMarkdownBody
          v-if="msg.text"
          :source="msg.text"
          @open-file="(fp, line) => emit('openFile', fp, line)"
          @select-node="(np) => emit('selectNode', np, msg.tabId ?? undefined)"
          @open-external="(url) => emit('openExternal', url)"
        />
        <div v-else-if="msg.streaming" class="turn__streaming">
          <Loader2 :size="13" class="turn__spin" />
          <span>{{ t('studioEditor.agentChat.thinking') }}</span>
        </div>

        <div v-if="msg.mockups.length > 0" class="turn__mockups">
          <AgentMockupCard
            v-for="mk in msg.mockups"
            :key="mk.id"
            :mockup="mk"
            :disabled="busy"
            @open="(id) => emit('openMockup', id, mk.tabId)"
            @implement="(m) => emit('implementMockup', m)"
          />
        </div>

        <AgentDiffBlock
          v-if="msg.diffs.length > 0"
          :diffs="msg.diffs"
          :limit="6"
          :max-height="120"
        />

        <div v-if="msg.error" class="turn__error">{{ msg.error }}</div>

        <footer v-if="showAssistantFooter" class="turn__foot">
          <NTag v-if="msg.draftPending" size="small" type="info" :bordered="false">
            {{ t('studioEditor.agentChat.draftBadge') }}
          </NTag>
          <NTag
            v-if="msg.draftPending && msg.draftBaseChanged"
            size="small"
            type="warning"
            :bordered="false"
          >
            {{ t('studioEditor.agentChat.draftBaseChangedBadge') }}
          </NTag>
          <NButton v-if="canCompare" size="small" secondary @click="emit('compare', msg)">
            <template #icon><Columns2 :size="12" /></template>
            {{ t('studioEditor.agentChat.compareCanvas') }}
          </NButton>
          <template v-if="msg.draftPending">
            <NButton size="small" type="primary" @click="emit('applyDraft', msg)">
              <template #icon><Check :size="12" /></template>
              {{ t('studioEditor.agentChat.applyDraft') }}
            </NButton>
            <NButton size="small" quaternary @click="emit('discardDraft', msg)">
              <template #icon><X :size="12" /></template>
              {{ t('studioEditor.agentChat.discardDraft') }}
            </NButton>
          </template>
          <span v-else-if="msg.draftApplied" class="turn__status is-applied">
            {{ t('studioEditor.agentChat.draftApplied') }}
          </span>
          <span v-else-if="msg.draftDiscarded" class="turn__rolled">
            {{ t('studioEditor.agentChat.draftDiscarded') }}
          </span>
          <NButton
            v-if="msg.error && !msg.streaming"
            size="small"
            secondary
            :disabled="busy"
            @click="emit('retry', msg)"
          >
            <template #icon><RotateCw :size="12" /></template>
            {{ t('studioEditor.agentChat.retryTurn') }}
          </NButton>
          <NButton v-if="canRollback" size="small" quaternary @click="emit('rollback', msg)">
            <template #icon><RotateCcw :size="12" /></template>
            {{ t('studioEditor.agentChat.rollbackTurn') }}
          </NButton>
          <span v-else-if="msg.rolledBack" class="turn__rolled">
            {{ t('studioEditor.agentChat.rolledBack') }}
          </span>
          <NTooltip v-if="msg.text" placement="top">
            <template #trigger>
              <NButton
                size="small"
                quaternary
                class="turn__foot-copy"
                :aria-label="t('studioEditor.agentChat.copyMessage')"
                @click="copyMessageText"
              >
                <template #icon>
                  <Check v-if="copied" :size="12" />
                  <Copy v-else :size="12" />
                </template>
              </NButton>
            </template>
            {{ t('studioEditor.agentChat.copyMessage') }}
          </NTooltip>
        </footer>
      </div>
    </template>
  </article>
</template>

<style scoped>
.turn {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  font-size: var(--nw-fs-sm);
}

.turn--user {
  justify-items: end;
}

.turn__user-bubble {
  position: relative;
  max-width: 92%;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  padding: 8px 12px;
  border-radius: var(--nw-radius-md);
  background: color-mix(in srgb, var(--nw-primary) 13%, var(--nw-bg-raised));
  border: 1px solid color-mix(in srgb, var(--nw-primary) 30%, var(--nw-border));
  color: var(--nw-text);
  overflow: hidden;
}

.turn__user-text {
  min-width: 0;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.turn__user-actions {
  position: absolute;
  top: 4px;
  right: 4px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 2px;
  border-radius: var(--nw-radius-sm);
  opacity: 0;
  background: color-mix(in srgb, var(--nw-bg-raised) 92%, transparent);
  transition: opacity var(--nw-dur-fast) var(--nw-ease);
}

.turn__user-bubble:hover .turn__user-actions,
.turn__user-bubble:focus-within .turn__user-actions {
  opacity: 1;
}

.turn__assistant-card {
  min-width: 0;
  max-width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--nw-radius-md);
  background: var(--nw-bg-raised);
  border: 1px solid var(--nw-border);
  overflow: hidden;
}

.turn__tab-pill {
  justify-self: start;
  max-width: 100%;
  padding: 1px 7px;
  border-radius: var(--nw-radius-sm);
  background: var(--nw-bg-panel);
  border: 1px solid var(--nw-border);
  color: var(--nw-text-3);
  font-family: var(--nw-mono);
  font-size: var(--nw-fs-xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.turn__streaming {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.turn__spin {
  color: var(--nw-info);
  animation: turn-spin 1s linear infinite;
}

.turn__mockups {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  min-width: 0;
}

.turn__error {
  padding: 6px 8px;
  border-radius: var(--nw-radius-sm);
  border: 1px solid color-mix(in srgb, var(--nw-error) 50%, var(--nw-border));
  background: color-mix(in srgb, var(--nw-error) 10%, var(--nw-bg-base));
  color: var(--nw-error);
  font-size: var(--nw-fs-xs);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 180px;
  overflow-y: auto;
}

.turn__foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid color-mix(in srgb, var(--nw-border) 70%, transparent);
}

.turn__foot-copy {
  margin-left: auto;
}

.turn__rolled {
  font-size: var(--nw-fs-xs);
  color: var(--nw-text-3);
}

.turn__status.is-applied {
  font-size: var(--nw-fs-xs);
  color: var(--nw-success);
}

@keyframes turn-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
