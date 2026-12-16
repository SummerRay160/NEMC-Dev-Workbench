/** Agent 对话状态机纯辅助函数：CLI 筛选、附件摘要、工具列表更新、断线收敛与同标签差异计算。 */
import { markRaw, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type {
  AgentChatCliOption,
  AgentChatConfigOption,
  AgentChatConnectionState,
  AgentChatConversationSummary,
  AgentChatDomain,
  AgentChatImageAttachment,
  AgentChatMcpStatus,
  AgentChatPermissionPolicy,
  AgentChatPermissionRequest,
  AgentChatPlanItem,
  AgentChatSlashCommand,
  AgentChatStreamEvent,
  AgentChatToolCallState,
  AgentChatUsage
} from '../../../../../../shared/dto/agent-chat'
import type {
  EditorDesignMockup,
  EditorDesignMockupSummary
} from '../../../../../../shared/dto/studio-editor'
import type { useRequest } from '../../../../composables/use-request'
import type {
  EditorAgentAdapter,
  EditorAgentAttachment,
  EditorAgentCanvasSnapshot,
  EditorAgentDiffEntry
} from '../adapter'

export interface ChatRefs {
  readonly allClis: ShallowRef<readonly AgentChatCliOption[]>
  readonly selectedAgentId: Ref<string>
  readonly status: Ref<AgentChatConnectionState>
  readonly statusMessage: Ref<string | null>
  readonly conversationId: Ref<string>
  readonly conversationProjectId: Ref<string>
  readonly conversationDomain?: Ref<AgentChatDomain | null>
  readonly conversationCreatedAt: Ref<number>
  readonly acpSessionId: Ref<string | null>
  readonly history: ShallowRef<readonly AgentChatConversationSummary[]>
  readonly configOptions: ShallowRef<readonly AgentChatConfigOption[]>
  readonly savedConfigValues: Ref<Record<string, string>>
  readonly commands: ShallowRef<readonly AgentChatSlashCommand[]>
  readonly usage: ShallowRef<AgentChatUsage | null>
  readonly permissionPolicy: Ref<AgentChatPermissionPolicy>
  readonly messages: Ref<ChatTurnMessage[]>
  readonly permissions: Ref<AgentChatPermissionRequest[]>
  readonly attachments: Ref<EditorAgentAttachment[]>
  readonly includeContext: Ref<boolean>
  readonly mcpStatus: Ref<AgentChatMcpStatus | null>
  readonly enablingMcp: Ref<boolean>
  readonly mockups: ShallowRef<readonly EditorDesignMockupSummary[]>
}

export interface DomainConversationSlot {
  readonly conversationId: string
  readonly conversationProjectId: string
  readonly conversationDomain: AgentChatDomain
  readonly conversationCreatedAt: number
  readonly savedConfigValues: Record<string, string>
  messages: ChatTurnMessage[]
}

export interface ChatCtx {
  readonly getChatId: () => string
  readonly getAdapter: () => EditorAgentAdapter
  readonly fallbackTitle: () => string
  readonly run: ReturnType<typeof useRequest>['run']
  readonly s: ChatRefs
  readonly clis: ComputedRef<readonly AgentChatCliOption[]>
  readonly isStreaming: ComputedRef<boolean>
  readonly pendingTurnEvents: Map<string, AgentChatStreamEvent[]>
  readonly domainConversations?: Map<AgentChatDomain, DomainConversationSlot>
  readonly isPanelActive?: () => boolean
  connectSeq: number
  sendSeq?: number
  pendingConnectOrSend?: number
  initializedProject: string
}

export interface ChatTurnMessage {
  readonly id: string
  readonly role: 'user' | 'assistant'
  text: string
  thought: string
  tools: AgentChatToolCallState[]
  plan: AgentChatPlanItem[]
  attachments: readonly EditorAgentAttachment[]
  checkpointId: string | null
  tabId: string | null
  beforeSnapshot: EditorAgentCanvasSnapshot | null
  afterSnapshot: EditorAgentCanvasSnapshot | null
  diffs: readonly EditorAgentDiffEntry[]
  mockups: EditorDesignMockup[]
  draftId: string | null
  draftPending: boolean
  draftBaseChanged: boolean
  draftApplied: boolean
  draftDiscarded: boolean
  rolledBack: boolean
  streaming: boolean
  stopReason: string | null
  error: string | null
  timestamp: number
}

export function hasNativeModeOption(options: readonly AgentChatConfigOption[]): boolean {
  return options.some((opt) => (opt.category || opt.id).toLowerCase() === 'mode')
}

export function newConvId(): string {
  return `conv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

function upsertTool(list: AgentChatToolCallState[], next: AgentChatToolCallState): void {
  const idx = list.findIndex((t) => t.id === next.id)
  const prev = idx >= 0 ? list[idx] : undefined
  if (prev) {
    list[idx] = {
      ...prev,
      ...next,
      title: next.title || prev.title,
      detail: next.detail ?? prev.detail,
      rawInput: next.rawInput ?? prev.rawInput,
      rawOutput: next.rawOutput ?? prev.rawOutput,
      locations: next.locations?.length ? next.locations : prev.locations
    }
  } else {
    list.push(next)
  }
}

export function selectAvailableClis(
  all: readonly AgentChatCliOption[]
): readonly AgentChatCliOption[] {
  const marked = all.filter((c) => c.marked)
  return marked.length > 0 ? marked : all.filter((c) => c.available)
}

export function pickInitialAgentId(
  clis: readonly AgentChatCliOption[],
  current: string,
  saved = ''
): string {
  const candidates = [current, saved].filter(Boolean)
  for (const id of candidates) {
    if (clis.some((c) => c.id === id)) return id
  }
  const matchers: readonly ((c: AgentChatCliOption) => boolean)[] = [
    (c) => c.isDefault,
    (c) => c.marked && c.ready,
    (c) => c.ready
  ]
  for (const pred of matchers) {
    const hit = clis.find(pred)
    if (hit) return hit.id
  }
  return clis[0]?.id ?? ''
}

function serializeAttachmentNotes(items: readonly EditorAgentAttachment[]): string {
  if (items.length === 0) return ''
  const lines = items.map((item) => {
    if (item.kind === 'node')
      return `- Node: ${item.path}${item.nodeType ? ` (${item.nodeType})` : ''}`
    if (item.kind === 'diagnostic')
      return `- Diagnostic [${item.severity}] on ${item.path}: ${item.message}`
    if (item.kind === 'file') return `- File: ${item.relativePath}`
    const hits = item.hitNodes?.length ? ` | hit controls: ${item.hitNodes.join(', ')}` : ''
    return `- Screenshot: ${item.label} (${item.width}x${item.height})${hits}`
  })
  return `[Attached References]\n${lines.join('\n')}`
}

export function extractImagePayloads(
  items: readonly EditorAgentAttachment[]
): readonly AgentChatImageAttachment[] {
  return items
    .filter(
      (i): i is Extract<EditorAgentAttachment, { kind: 'image' }> =>
        i.kind === 'image' && Boolean(i.base64)
    )
    .map((img) => ({
      label: img.label,
      mimeType: 'image/png' as const,
      base64: img.base64,
      width: img.width,
      height: img.height,
      ...(img.hitNodes?.length ? { hitNodes: img.hitNodes } : {})
    }))
}

const MAX_IN_MEMORY_SNAPSHOT_TURNS = 6

export function pruneOldTurnSnapshots(messages: ChatTurnMessage[]): void {
  let kept = 0
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (!m || (!m.beforeSnapshot && !m.afterSnapshot)) continue
    kept += 1
    if (kept <= MAX_IN_MEMORY_SNAPSHOT_TURNS) continue
    m.beforeSnapshot = null
    m.afterSnapshot = null
  }
}

export function finalizeTurnDiff(msg: ChatTurnMessage, adapter: EditorAgentAdapter): void {
  if (!msg.beforeSnapshot || !adapter.captureSnapshot || !adapter.computeDiff) return
  if (msg.tabId && adapter.tabId() !== msg.tabId) return
  const after = adapter.captureSnapshot()
  if (!after) return
  msg.afterSnapshot = markRaw(after)
  msg.diffs = adapter.computeDiff(msg.beforeSnapshot, after)
}

export function settleActiveTurnsOnDisconnect(messages: ChatTurnMessage[], reason?: string): void {
  for (const m of messages) {
    if (!m.streaming) continue
    m.streaming = false
    if (!m.error && reason) m.error = reason
  }
}

export function makeTurnMessage(input: {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly text: string
  readonly attachments: readonly EditorAgentAttachment[]
  readonly tabId: string | null
  readonly checkpointId: string | null
  readonly beforeSnapshot: EditorAgentCanvasSnapshot | null
  readonly streaming: boolean
}): ChatTurnMessage {
  return {
    ...input,
    beforeSnapshot: input.beforeSnapshot ? markRaw(input.beforeSnapshot) : null,
    thought: '',
    tools: [],
    plan: [],
    afterSnapshot: null,
    diffs: [],
    mockups: [],
    draftId: null,
    draftPending: false,
    draftBaseChanged: false,
    draftApplied: false,
    draftDiscarded: false,
    rolledBack: false,
    stopReason: null,
    error: null,
    timestamp: Date.now()
  }
}

export function applyTurnStreamEvent(
  msg: ChatTurnMessage,
  event: Extract<
    AgentChatStreamEvent,
    { type: 'text_delta' | 'thought_delta' | 'tool_call' | 'plan' | 'turn_done' | 'error' }
  >,
  adapter: EditorAgentAdapter
): boolean {
  if (event.type === 'text_delta') return ((msg.text += event.text), false)
  if (event.type === 'thought_delta') return ((msg.thought += event.text), false)
  if (event.type === 'tool_call') return (upsertTool(msg.tools, event.tool), false)
  if (event.type === 'plan') return ((msg.plan = [...event.entries]), false)
  if (event.type === 'turn_done') {
    msg.streaming = false
    msg.stopReason = event.stopReason
    finalizeTurnDiff(msg, adapter)
    return true
  }
  msg.streaming = false
  msg.error = event.message
  return true
}

export interface FormattedDiffLine {
  readonly sign: '+' | '-'
  readonly text: string
}

/** 将节点结构差异格式化为紧凑 +/- 行列表，供消息卡片与画布对比弹窗共用。 */
export function formatAgentDiffLines(
  diffs: readonly EditorAgentDiffEntry[],
  limit = Infinity
): readonly FormattedDiffLine[] {
  const out: FormattedDiffLine[] = []
  for (const entry of diffs) {
    if (out.length >= limit) break
    if (entry.kind === 'added') {
      out.push({ sign: '+', text: `+ ${entry.path}` })
      continue
    }
    if (entry.kind === 'removed') {
      out.push({ sign: '-', text: `- ${entry.path}` })
      continue
    }
    for (const ch of entry.changes) {
      if (out.length >= limit) break
      if (ch.before !== undefined) {
        out.push({ sign: '-', text: `- "${entry.path}": { "${ch.key}": ${ch.before} }` })
      }
      if (out.length >= limit) break
      if (ch.after !== undefined) {
        out.push({ sign: '+', text: `+ "${entry.path}": { "${ch.key}": ${ch.after} }` })
      }
    }
  }
  return out
}

export function buildUserTurn(
  prompt: string,
  attachments: readonly EditorAgentAttachment[],
  tabId: string | null
): ChatTurnMessage {
  return makeTurnMessage({
    id: `u_${Date.now()}`,
    role: 'user',
    text: prompt,
    attachments: [...attachments],
    tabId,
    checkpointId: null,
    beforeSnapshot: null,
    streaming: false
  })
}

export function buildSendContextSummary(
  includeContext: boolean,
  adapter: EditorAgentAdapter,
  attachments: readonly EditorAgentAttachment[]
): string {
  const attachText = serializeAttachmentNotes(attachments)
  const baseCtx = includeContext ? adapter.buildContextSummary() : ''
  return [baseCtx, attachText].filter(Boolean).join('\n\n')
}
