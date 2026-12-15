/** Agent 对话序列化与本地偏好持久化辅助：将消息转为轻量历史记录、从历史还原并生成断线续聊摘要。 */
import type {
  AgentChatConversationRecord,
  AgentChatDomain,
  AgentChatPermissionPolicy,
  AgentChatSavedAttachment,
  AgentChatSavedMessage
} from '../../../../../../shared/dto/agent-chat'
import type { ChatTurnMessage } from './agent-chat-state'
import type { EditorAgentAttachment } from '../adapter'

const POLICY_STORAGE_KEY = 'nw.agentChat.permissionPolicy'
const CLI_STORAGE_KEY = 'nw.agentChat.selectedAgentId'

export function loadSavedPolicy(): AgentChatPermissionPolicy {
  try {
    const raw = localStorage.getItem(POLICY_STORAGE_KEY)
    if (raw === 'ask' || raw === 'auto_safe' || raw === 'auto_all') return raw
  } catch {
    // 忽略存储读取异常
  }
  return 'ask'
}

export function savePolicyPref(policy: AgentChatPermissionPolicy): void {
  try {
    localStorage.setItem(POLICY_STORAGE_KEY, policy)
  } catch {
    // 忽略存储写入异常
  }
}

export function loadSavedAgentId(): string {
  try {
    return localStorage.getItem(CLI_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveAgentIdPref(agentId: string): void {
  try {
    if (agentId) localStorage.setItem(CLI_STORAGE_KEY, agentId)
  } catch {
    // 忽略存储写入异常
  }
}

function serializeAttachment(att: EditorAgentAttachment): AgentChatSavedAttachment {
  if (att.kind === 'node') {
    return {
      id: att.id,
      kind: 'node',
      label: att.label,
      path: att.path,
      ...(att.nodeType ? { nodeType: att.nodeType } : {}),
      ...(att.detail ? { detail: att.detail } : {})
    }
  }
  if (att.kind === 'diagnostic') {
    return {
      id: att.id,
      kind: 'diagnostic',
      label: att.label,
      path: att.path,
      severity: att.severity,
      message: att.message
    }
  }
  if (att.kind === 'file') {
    return { id: att.id, kind: 'file', label: att.label, relativePath: att.relativePath }
  }
  // 图像附件只保存轻量元信息，不把原始 PNG base64 写入历史 JSON
  return {
    id: att.id,
    kind: 'image',
    label: att.label,
    width: att.width,
    height: att.height,
    ...(att.hitNodes?.length ? { hitNodes: att.hitNodes } : {})
  }
}

function restoreNodeOrDiag(att: AgentChatSavedAttachment): EditorAgentAttachment | null {
  if (att.kind === 'node') {
    return {
      id: att.id,
      kind: 'node',
      label: att.label,
      path: att.path ?? '/',
      ...(att.nodeType ? { nodeType: att.nodeType } : {}),
      ...(att.detail ? { detail: att.detail } : {})
    }
  }
  if (att.kind === 'diagnostic') {
    return {
      id: att.id,
      kind: 'diagnostic',
      label: att.label,
      path: att.path ?? '/',
      severity: att.severity ?? 'warning',
      message: att.message ?? att.label
    }
  }
  return null
}

function restoreAttachment(att: AgentChatSavedAttachment): EditorAgentAttachment {
  const matched = restoreNodeOrDiag(att)
  if (matched) return matched
  if (att.kind === 'file') {
    return {
      id: att.id,
      kind: 'file',
      label: att.label,
      relativePath: att.relativePath ?? att.label
    }
  }
  return {
    id: att.id,
    kind: 'image',
    label: att.label,
    width: att.width ?? 0,
    height: att.height ?? 0,
    dataUrl: '',
    base64: '',
    ...(att.hitNodes?.length ? { hitNodes: att.hitNodes } : {})
  }
}

function deriveConversationTitle(
  messages: readonly ChatTurnMessage[],
  fallbackTitle: string
): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.text.trim())
  if (!firstUser) return fallbackTitle
  const line = firstUser.text.trim().split('\n')[0] ?? fallbackTitle
  return line.length > 36 ? `${line.slice(0, 35)}…` : line
}

const clamp = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

function sanitizeToolForSave(tool: ChatTurnMessage['tools'][number]) {
  return {
    id: clamp(tool.id, 160),
    title: clamp(tool.title, 512),
    kind: clamp(tool.kind, 64),
    status: tool.status,
    ...(tool.detail ? { detail: clamp(tool.detail, 512) } : {}),
    ...(tool.rawInput ? { rawInput: clamp(tool.rawInput, 4000) } : {}),
    ...(tool.rawOutput ? { rawOutput: clamp(tool.rawOutput, 4000) } : {}),
    ...(tool.locations?.length
      ? {
          locations: tool.locations
            .slice(0, 32)
            .map((l) => ({ path: clamp(l.path, 1024), ...(l.line ? { line: l.line } : {}) }))
        }
      : {}),
    ...(tool.autoApproved ? { autoApproved: true } : {})
  }
}

export function toConversationRecord(input: {
  readonly id: string
  readonly projectId: string
  readonly domain: AgentChatDomain
  readonly agentId: string
  readonly acpSessionId: string | null
  readonly permissionPolicy: AgentChatPermissionPolicy
  readonly configValues: Readonly<Record<string, string>>
  readonly createdAt: number
  readonly messages: readonly ChatTurnMessage[]
  readonly fallbackTitle?: string
}): AgentChatConversationRecord {
  const savedMessages: AgentChatSavedMessage[] = input.messages.slice(-120).map((m) => ({
    id: clamp(m.id, 128),
    role: m.role,
    text: clamp(m.text, 120_000),
    thought: clamp(m.thought, 120_000),
    tools: m.tools.slice(0, 128).map(sanitizeToolForSave),
    plan: m.plan.slice(0, 64).map((p) => ({
      content: clamp(p.content, 512),
      priority: clamp(p.priority, 32),
      status: clamp(p.status, 32)
    })),
    attachments: m.attachments.slice(0, 32).map(serializeAttachment),
    diffs: m.diffs.slice(0, 64),
    stopReason: m.stopReason ? clamp(m.stopReason, 64) : null,
    error: m.error ? clamp(m.error, 4000) : null,
    timestamp: m.timestamp
  }))
  const fallback = input.fallbackTitle || 'New conversation'
  return {
    id: input.id,
    projectId: input.projectId,
    domain: input.domain,
    title: clamp(deriveConversationTitle(input.messages, fallback), 160),
    agentId: clamp(input.agentId, 64),
    acpSessionId: input.acpSessionId ? clamp(input.acpSessionId, 256) : null,
    messageCount: savedMessages.length,
    createdAt: input.createdAt,
    updatedAt: Date.now(),
    permissionPolicy: input.permissionPolicy,
    configValues: { ...input.configValues },
    messages: savedMessages
  }
}

export function fromSavedMessages(saved: readonly AgentChatSavedMessage[]): ChatTurnMessage[] {
  return saved.map((m) => ({
    id: m.id,
    role: m.role,
    text: m.text,
    thought: m.thought,
    tools: [...m.tools],
    plan: [...m.plan],
    attachments: m.attachments.map(restoreAttachment),
    checkpointId: null,
    tabId: null,
    beforeSnapshot: null,
    afterSnapshot: null,
    diffs: [...m.diffs],
    mockups: [],
    draftId: null,
    draftPending: false,
    draftBaseChanged: false,
    draftApplied: false,
    draftDiscarded: false,
    rolledBack: false,
    streaming: false,
    stopReason: m.stopReason,
    error: m.error,
    timestamp: m.timestamp
  }))
}

function formatTurnCarryover(m: ChatTurnMessage): string {
  const role = m.role === 'user' ? 'User' : 'Assistant'
  const parts: string[] = []
  const body = m.text.trim().replace(/\s+/g, ' ')
  if (body) parts.push(clamp(body, 600))
  if (m.role === 'assistant' && m.tools.length > 0) {
    const tailTools = m.tools
      .slice(-8)
      .map((t) => `${t.title} [${t.status}]`)
      .join('; ')
    parts.push(`(工具调用共 ${m.tools.length} 次，最近：${clamp(tailTools, 420)})`)
  }
  if (m.role === 'assistant' && !body && m.thought.trim()) {
    const tail = m.thought.trim().replace(/\s+/g, ' ')
    const snippet = tail.length > 400 ? `…${tail.slice(-399)}` : tail
    parts.push(`(思考摘要：${snippet})`)
  }
  if (m.error) parts.push(`(中断原因：${clamp(m.error.replace(/\s+/g, ' '), 160)})`)
  if (m.role === 'assistant' && !body) parts.push('(上一轮在输出最终回复前中断)')
  return `${role}: ${parts.join(' ')}`
}

/** 当远端 ACP 未能恢复历史或新建了会话时，生成最近几轮摘要（含工具与思考轨迹）补全上下文。 */
export function buildCarryoverSummary(messages: readonly ChatTurnMessage[]): string {
  const recent = messages
    .filter((m) => m.text.trim() || m.thought.trim() || m.tools.length > 0)
    .slice(-8)
  if (recent.length === 0) return ''
  return `[Prior Conversation Context — 以下是前端保存的前序对话记录，请在此基础上继续响应]\n${recent.map(formatTurnCarryover).join('\n')}`
}
