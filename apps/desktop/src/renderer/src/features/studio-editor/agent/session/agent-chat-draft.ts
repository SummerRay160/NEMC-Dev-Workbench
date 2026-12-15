/** Agent 对话草稿提案、视觉设计稿同步与 MCP 运行态辅助操作（按 tabId 精准隔离）。 */
import { markRaw, type Ref, type ShallowRef } from 'vue'
import type { AgentChatMcpStatus } from '../../../../../../shared/dto/agent-chat'
import type {
  EditorDesignMockup,
  EditorDesignMockupSummary,
  EditorMockupChangedEvent
} from '../../../../../../shared/dto/studio-editor'
import { agentChatApi } from './agent-chat-api'
import type { ChatTurnMessage } from './agent-chat-state'
import type { EditorAgentAdapter } from '../adapter'

function upsertTurnMockup(msg: ChatTurnMessage, mockup: EditorDesignMockup): void {
  const idx = msg.mockups.findIndex((m) => m.id === mockup.id || m.variantId === mockup.variantId)
  if (idx >= 0) msg.mockups[idx] = mockup
  else msg.mockups.push(mockup)
}

export function removeMockupFromTurns(messages: Ref<ChatTurnMessage[]>, mockupId: string): void {
  for (const m of messages.value) {
    if (m.mockups.some((item) => item.id === mockupId)) {
      m.mockups = m.mockups.filter((item) => item.id !== mockupId)
    }
  }
}

export async function refreshMockupsOp(
  target: ShallowRef<readonly EditorDesignMockupSummary[]>,
  adapter: EditorAgentAdapter,
  tabId?: string
): Promise<void> {
  if (!adapter.listMockups) {
    target.value = []
    return
  }
  target.value = await adapter.listMockups(tabId)
}

function findTargetTurnForMockup(
  messages: readonly ChatTurnMessage[],
  tabId: string
): ChatTurnMessage | undefined {
  const rev = [...messages].reverse()
  return (
    rev.find((m) => m.role === 'assistant' && m.streaming && m.tabId === tabId) ??
    rev.find((m) => m.role === 'assistant' && m.streaming && m.tabId === null) ??
    rev.find((m) => m.role === 'assistant' && m.streaming) ??
    rev.find((m) => m.role === 'assistant' && m.tabId === tabId) ??
    rev.find((m) => m.role === 'assistant')
  )
}

async function attachLatestMockupToActiveTurn(
  messages: Ref<ChatTurnMessage[]>,
  ev: { readonly tabId: string; readonly latestId: string },
  adapter: EditorAgentAdapter
): Promise<void> {
  if (!adapter.getMockup) return
  const active = findTargetTurnForMockup(messages.value, ev.tabId)
  if (!active) return
  const full = await adapter.getMockup(ev.latestId, ev.tabId)
  if (!full) return
  if (!active.tabId) active.tabId = ev.tabId
  upsertTurnMockup(active, full)
}

export async function refreshDraftForTurn(
  messages: Ref<ChatTurnMessage[]>,
  msg: ChatTurnMessage,
  adapter: EditorAgentAdapter
): Promise<boolean> {
  if (!adapter.fetchDraftComparison) return false
  const cmp = await adapter.fetchDraftComparison(msg.tabId ?? undefined)
  if (!cmp) return false
  for (const m of messages.value) {
    if (m.id !== msg.id && m.draftPending && m.tabId === msg.tabId) {
      m.draftPending = false
      m.draftBaseChanged = false
    }
  }
  msg.beforeSnapshot = cmp.before ? markRaw(cmp.before) : cmp.before
  msg.afterSnapshot = cmp.after ? markRaw(cmp.after) : cmp.after
  msg.diffs = cmp.diffs
  msg.draftId = cmp.draftId
  msg.draftPending = true
  msg.draftBaseChanged = cmp.baseChanged
  msg.draftApplied = false
  msg.draftDiscarded = false
  return true
}

export type ApplyDraftOutcome = 'applied' | 'cancelled' | 'failed'

export async function applyDraftTurnOp(
  msg: ChatTurnMessage,
  adapter: EditorAgentAdapter,
  confirmOverwrite?: () => Promise<boolean>
): Promise<ApplyDraftOutcome> {
  if (!msg.draftPending || !adapter.applyDraft) return 'failed'
  const fresh = adapter.fetchDraftComparison
    ? await adapter.fetchDraftComparison(msg.tabId ?? undefined)
    : null
  const baseChanged = fresh ? fresh.baseChanged : Boolean(msg.draftBaseChanged)
  if (fresh) {
    msg.draftBaseChanged = fresh.baseChanged
    msg.diffs = fresh.diffs
    msg.draftId = fresh.draftId
  }
  if (baseChanged && confirmOverwrite) {
    const confirmed = await confirmOverwrite()
    if (!confirmed) return 'cancelled'
  }
  const ok = await adapter.applyDraft(msg.tabId ?? undefined, baseChanged)
  if (!ok) return 'failed'
  msg.draftPending = false
  msg.draftBaseChanged = false
  msg.draftApplied = true
  return 'applied'
}

export async function discardDraftTurnOp(
  msg: ChatTurnMessage,
  adapter: EditorAgentAdapter
): Promise<boolean> {
  if (!msg.draftPending || !adapter.discardDraft) return false
  const ok = await adapter.discardDraft(msg.tabId ?? undefined)
  if (!ok) return false
  msg.draftPending = false
  msg.draftBaseChanged = false
  msg.draftDiscarded = true
  return true
}

export async function fetchMcpStatusOp(target: Ref<AgentChatMcpStatus | null>): Promise<void> {
  const res = await agentChatApi.mcpStatus()
  if (res.kind === 'ok') target.value = res.value
}

export async function enableMcpOp(input: {
  readonly status: Ref<AgentChatMcpStatus | null>
  readonly busy: Ref<boolean>
  readonly reconnect: () => Promise<boolean>
}): Promise<boolean> {
  if (input.busy.value) return false
  input.busy.value = true
  try {
    const res = await agentChatApi.enableMcp()
    if (res.kind !== 'ok') return false
    input.status.value = res.value
    if (res.value.running) await input.reconnect()
    return res.value.running
  } finally {
    input.busy.value = false
  }
}

export function handleMockupChangedOp(
  s: {
    readonly mockups: ShallowRef<readonly EditorDesignMockupSummary[]>
    readonly messages: Ref<ChatTurnMessage[]>
  },
  ev: EditorMockupChangedEvent,
  adapter: EditorAgentAdapter
): void {
  const activeTabId = adapter.tabId()
  const relevant =
    ev.tabId === activeTabId ||
    Boolean(adapter.hasTab?.(ev.tabId)) ||
    s.messages.value.some((m) => m.tabId === ev.tabId)
  if (!relevant) return
  if (ev.tabId === activeTabId) s.mockups.value = ev.mockups
  if (ev.latestId) {
    void attachLatestMockupToActiveTurn(
      s.messages,
      { tabId: ev.tabId, latestId: ev.latestId },
      adapter
    )
  }
}
