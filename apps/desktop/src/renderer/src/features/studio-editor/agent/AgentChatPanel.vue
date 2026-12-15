<script setup lang="ts">
/** 通用编辑器 Agent 对话面板：支持自定义宽度、跨标签草稿与设计稿协同、历史同步与画布对比。 */
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bot } from 'lucide-vue-next'
import { NAlert, NButton, useMessage } from 'naive-ui'
import type { EditorDesignMockup } from '../../../../../shared/dto/studio-editor'
import { useRequest } from '../../../composables/use-request'
import {
  AgentChatComposer,
  AgentChatHeader,
  AgentChatTurnCard,
  AgentPermissionCard
} from './components'
import { AgentCanvasDiffModal, AgentMockupViewerModal, useMockupViewer } from './modals'
import {
  parseAgentDropAttachment,
  resolveAgentDragKind,
  type EditorAgentAdapter,
  type EditorAgentAttachment
} from './adapter'
import { agentChatApi, useAgentChat, type ChatTurnMessage } from './session'

const props = defineProps<{
  readonly chatId: string
  readonly adapter: EditorAgentAdapter
  readonly width?: number
  readonly active?: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const message = useMessage()
const { run } = useRequest()
const chat = useAgentChat(
  () => props.chatId,
  () => props.adapter,
  () => props.active ?? true
)
const draft = ref('')
const composerRef = ref<InstanceType<typeof AgentChatComposer> | null>(null)
const listRef = ref<HTMLElement | null>(null)
const dragKind = ref<'node' | 'file' | null>(null)
const diffTurn = ref<ChatTurnMessage | null>(null)

function formatImplementPrompt(mockup: EditorDesignMockup): string {
  const noteLine = mockup.notes
    ? `\n${t('studioEditor.agentChat.mockupNotesPrefix')}${mockup.notes}`
    : ''
  const targetTag = mockup.tabId ? `[targetTabId=${mockup.tabId}] ` : ''
  return `${targetTag}${t('studioEditor.agentChat.implementMockupPrompt', {
    variant: mockup.variantId,
    title: mockup.title,
    width: mockup.width,
    height: mockup.height,
    notes: noteLine
  })}`
}

const viewer = useMockupViewer({
  getAdapter: () => props.adapter,
  activeTabMockups: chat.mockups,
  listMockups: chat.listMockups,
  getMockup: chat.getMockup,
  deleteMockup: chat.deleteMockup,
  isBusy: () => chat.isStreaming.value || chat.isConnecting.value || !chat.selectedAgentId.value,
  draft,
  send: chat.send,
  formatImplementPrompt
})

async function handleSend(): Promise<void> {
  const text = draft.value.trim()
  if (!text || chat.isConnecting.value || chat.isStreaming.value) return
  if (await chat.send(text)) draft.value = ''
}

async function handleEditUserTurn(msg: ChatTurnMessage): Promise<void> {
  const recalled = await chat.editUserTurn(msg.id)
  if (!recalled) return
  draft.value = recalled.text
  for (const att of recalled.attachments) chat.addAttachment(att)
  await nextTick()
  composerRef.value?.focus()
}

function handleOpenFile(filePath: string, line?: number): void {
  const norm = filePath.replaceAll('\\', '/')
  if (/(?:^|\/)ui\/.*\.jsonc?$/i.test(norm) && props.adapter.openFile) {
    props.adapter.openFile(filePath, line)
    return
  }
  if (props.adapter.revealFile) {
    props.adapter.revealFile(filePath)
    return
  }
  props.adapter.openFile?.(filePath, line)
}

function trySelectNode(adapter: EditorAgentAdapter, nodePath: string): boolean {
  if (adapter.selectNode?.(nodePath)) return true
  if (nodePath.startsWith('/') || !nodePath.includes('.')) return false
  const tail = nodePath.split('.').at(-1)
  return Boolean(tail && adapter.selectNode?.(`/${tail}`))
}

async function handleSelectNode(nodePath: string, tabId?: string): Promise<void> {
  if (tabId && tabId !== props.adapter.tabId()) {
    const switched = await props.adapter.activateTab?.(tabId)
    if (switched) await nextTick()
  }
  if (!trySelectNode(props.adapter, nodePath)) {
    message.info(t('studioEditor.agentChat.nodeNotFound', { path: nodePath }))
  }
}

function handleOpenExternal(url: string): void {
  void run(() => agentChatApi.openExternal(url))
}

function tabLabelForMsg(msg: ChatTurnMessage): string | null {
  if (!msg.tabId || msg.tabId === props.adapter.tabId()) return null
  return props.adapter.tabTitle?.(msg.tabId) ?? msg.tabId
}

function onPanelDragOver(e: DragEvent): void {
  const kind = resolveAgentDragKind(e.dataTransfer)
  if (!kind || !e.dataTransfer) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  dragKind.value = kind
}

function onPanelDragLeave(e: DragEvent): void {
  const cur = e.currentTarget as HTMLElement | null
  if (cur && e.relatedTarget instanceof Node && cur.contains(e.relatedTarget)) return
  dragKind.value = null
}

function onPanelDrop(e: DragEvent): void {
  dragKind.value = null
  const att = parseAgentDropAttachment(e.dataTransfer)
  if (!att) return
  e.preventDefault()
  chat.addAttachment(att)
}

function receiveAttachment(item: EditorAgentAttachment, prefill?: string): void {
  chat.addAttachment(item)
  if (prefill && !draft.value.trim()) draft.value = prefill
}

async function handleDiffRollback(): Promise<void> {
  if (!diffTurn.value) return
  await chat.rollbackTurn(diffTurn.value)
  diffTurn.value = null
}

async function handleDiffApplyDraft(): Promise<void> {
  if (!diffTurn.value) return
  if (await chat.applyDraftTurn(diffTurn.value)) diffTurn.value = null
}

async function handleDiffDiscardDraft(): Promise<void> {
  if (!diffTurn.value) return
  if (await chat.discardDraftTurn(diffTurn.value)) diffTurn.value = null
}

defineExpose({ receiveAttachment })

watch(
  () =>
    chat.messages.value
      .map((m) => `${m.id}:${m.text.length}:${m.tools.length}:${m.diffs.length}`)
      .join('|'),
  async () => {
    await nextTick()
    if (listRef.value) listRef.value.scrollTop = listRef.value.scrollHeight
  }
)
</script>

<template>
  <aside
    class="agent-panel"
    :class="{ 'is-dropping': dragKind !== null }"
    :style="width ? { width: `${width}px` } : undefined"
    @dragover="onPanelDragOver"
    @dragleave="onPanelDragLeave"
    @drop="onPanelDrop"
  >
    <AgentChatHeader
      :clis="chat.clis.value"
      :selected-agent-id="chat.selectedAgentId.value"
      :status="chat.status.value"
      :is-streaming="chat.isStreaming.value"
      :conversation-id="chat.conversationId.value"
      :history="chat.history.value"
      :usage="chat.usage.value"
      :mockup-count="chat.mockups.value.length"
      @select-agent="chat.selectAgent"
      @reconnect="chat.connect()"
      @new-chat="chat.newConversation"
      @select-conversation="chat.loadConversation"
      @delete-conversation="chat.deleteConversation"
      @open-mockups="viewer.openViewer()"
      @close="emit('close')"
    />

    <div v-if="chat.mcpStatus.value && !chat.mcpStatus.value.running" class="agent-panel__tip">
      <NAlert type="warning" :bordered="false" :show-icon="false">
        <div class="tip-row">
          <span>{{ t('studioEditor.agentChat.mcpStoppedHint') }}</span>
          <NButton
            size="small"
            type="warning"
            secondary
            :loading="chat.enablingMcp.value"
            @click="chat.enableMcp"
          >
            {{ t('studioEditor.agentChat.enableMcp') }}
          </NButton>
        </div>
      </NAlert>
    </div>

    <div v-if="chat.clis.value.length === 0" class="agent-panel__tip">
      <NAlert type="info" :bordered="false" :show-icon="false">
        <div class="tip-row">
          <span>{{ t('studioEditor.agentChat.noAvailableCliHint') }}</span>
          <NButton size="small" quaternary @click="chat.loadClis">
            {{ t('studioEditor.agentChat.refreshCli') }}
          </NButton>
        </div>
      </NAlert>
    </div>

    <div v-if="chat.status.value === 'error' && chat.statusMessage.value" class="agent-panel__tip">
      <NAlert type="error" :bordered="false" :show-icon="false">
        <div class="tip-err">{{ chat.statusMessage.value }}</div>
      </NAlert>
    </div>

    <div ref="listRef" class="agent-panel__list">
      <div v-if="chat.messages.value.length === 0" class="agent-panel__empty">
        <Bot :size="26" class="agent-panel__empty-icon" />
        <p class="agent-panel__empty-title">{{ t('studioEditor.agentChat.emptyTitle') }}</p>
        <p class="agent-panel__empty-desc">{{ chat.emptyDesc.value }}</p>
      </div>

      <AgentChatTurnCard
        v-for="msg in chat.messages.value"
        :key="msg.id"
        :msg="msg"
        :busy="chat.isStreaming.value || chat.isConnecting.value"
        :tab-label="tabLabelForMsg(msg)"
        @rollback="chat.rollbackTurn"
        @edit-turn="handleEditUserTurn"
        @retry="chat.retryTurn"
        @compare="(m) => (diffTurn = m)"
        @apply-draft="chat.applyDraftTurn"
        @discard-draft="chat.discardDraftTurn"
        @open-mockup="viewer.openViewer"
        @implement-mockup="viewer.implementMockup"
        @open-file="handleOpenFile"
        @select-node="handleSelectNode"
        @open-external="handleOpenExternal"
      />

      <AgentPermissionCard
        v-for="perm in chat.permissions.value"
        :key="perm.requestId"
        :perm="perm"
        @answer="chat.answerPermission"
        @open-file="handleOpenFile"
      />
    </div>

    <AgentChatComposer
      ref="composerRef"
      v-model:draft="draft"
      v-model:include-context="chat.includeContext.value"
      :adapter="adapter"
      :placeholder="chat.composerPlaceholder.value"
      :attachments="chat.attachments.value"
      :is-connecting="chat.isConnecting.value"
      :is-streaming="chat.isStreaming.value"
      :can-send="
        Boolean(
          draft.trim() &&
          chat.selectedAgentId.value &&
          !chat.isConnecting.value &&
          !chat.isStreaming.value
        )
      "
      :permission-policy="chat.permissionPolicy.value"
      :config-options="chat.configOptions.value"
      :commands="chat.commands.value"
      @attach="chat.addAttachment"
      @remove-attachment="chat.removeAttachment"
      @set-policy="chat.setPermissionPolicy"
      @set-config="chat.setConfigOption"
      @send="handleSend"
      @cancel="chat.cancel"
    />

    <Transition name="nw-fade">
      <div v-if="dragKind !== null" class="agent-panel__drop-mask">
        {{
          dragKind === 'file'
            ? t('studioEditor.agentChat.dropFileHint')
            : t('studioEditor.agentChat.dropNodeHint')
        }}
      </div>
    </Transition>

    <AgentCanvasDiffModal
      :show="diffTurn !== null"
      :before="diffTurn?.beforeSnapshot ?? null"
      :after="diffTurn?.afterSnapshot ?? null"
      :diffs="diffTurn?.diffs ?? []"
      :draft-pending="Boolean(diffTurn?.draftPending)"
      :can-rollback="
        Boolean(diffTurn && !diffTurn.draftPending && diffTurn.checkpointId && !diffTurn.rolledBack)
      "
      @close="diffTurn = null"
      @rollback="handleDiffRollback"
      @apply-draft="handleDiffApplyDraft"
      @discard-draft="handleDiffDiscardDraft"
    />

    <AgentMockupViewerModal
      :show="viewer.open.value"
      :summaries="viewer.summaries.value"
      :active-id="viewer.activeId.value"
      :load-mockup="viewer.loadMockup"
      :busy="chat.isStreaming.value || chat.isConnecting.value"
      @close="viewer.open.value = false"
      @select-id="(id) => (viewer.activeId.value = id)"
      @delete="viewer.removeMockup"
      @implement="viewer.implementMockup"
      @select-control="(ref) => handleSelectNode(ref, viewer.activeTabId.value ?? undefined)"
    />
  </aside>
</template>

<style scoped>
.agent-panel {
  position: relative;
  width: 400px;
  min-width: 300px;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--nw-bg-panel);
  flex-shrink: 0;
  overflow: hidden;
}
.agent-panel.is-dropping {
  box-shadow: inset 2px 0 0 var(--nw-primary);
}
.agent-panel__tip {
  padding: var(--nw-sp-2) var(--nw-sp-3) 0;
  flex-shrink: 0;
}
.tip-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--nw-fs-xs);
}
.tip-err {
  font-size: var(--nw-fs-xs);
  overflow-wrap: anywhere;
  max-height: 96px;
  overflow-y: auto;
}
.agent-panel__list {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: var(--nw-sp-3);
  display: flex;
  flex-direction: column;
  gap: var(--nw-sp-3);
  user-select: text;
}
.agent-panel__empty {
  margin: auto 0;
  padding: var(--nw-sp-4) var(--nw-sp-2);
  display: grid;
  justify-items: center;
  gap: 6px;
  text-align: center;
  color: var(--nw-text-3);
}
.agent-panel__empty-icon {
  color: var(--nw-primary);
  opacity: 0.85;
}
.agent-panel__empty-title {
  margin: 0;
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  color: var(--nw-text-2);
}
.agent-panel__empty-desc {
  margin: 0;
  font-size: var(--nw-fs-xs);
  line-height: 1.5;
}
.agent-panel__drop-mask {
  position: absolute;
  inset: 6px;
  display: grid;
  place-items: center;
  border-radius: var(--nw-radius-md);
  border: 1.5px dashed var(--nw-primary);
  background: color-mix(in srgb, var(--nw-bg-base) 86%, transparent);
  color: var(--nw-primary-hover);
  font-size: var(--nw-fs-sm);
  font-weight: 600;
  pointer-events: none;
}
</style>
