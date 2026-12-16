/** 编辑器 Agent 对话历史持久化：基于 JsonStore 原子写入，按项目隔离、落盘前统一脱敏并限制条数与体积。 */
import { redactText } from '@workbench/shared'
import { z } from 'zod'
import type {
  AgentChatConversationRecord,
  AgentChatConversationSummary,
  AgentChatDomain,
  AgentChatSavedMessage
} from '../../../shared/dto/agent-chat'
import { createJsonStore } from '../../infra/json-store'
import type { Logger } from '../../infra/logger'
import type { TextRedactor } from './agent-chat.protocol'

const MAX_CONVERSATIONS = 60
const MAX_MESSAGES_PER_CONVERSATION = 120
const MAX_CONFIG_KEYS = 32

const toolLocationSchema = z.object({
  path: z.string().max(1024),
  line: z.number().int().min(1).optional()
})

const toolCallSchema = z.object({
  id: z.string().max(160),
  title: z.string().max(512),
  kind: z.string().max(64),
  status: z.enum(['pending', 'in_progress', 'completed', 'failed']),
  detail: z.string().max(512).optional(),
  rawInput: z.string().max(4000).optional(),
  rawOutput: z.string().max(4000).optional(),
  locations: z.array(toolLocationSchema).max(32).optional(),
  autoApproved: z.boolean().optional()
})

const planItemSchema = z.object({
  content: z.string().max(512),
  priority: z.string().max(32),
  status: z.string().max(32)
})

const savedAttachmentSchema = z.object({
  id: z.string().max(240),
  kind: z.enum(['node', 'diagnostic', 'file', 'image']),
  label: z.string().max(240),
  detail: z.string().max(512).optional(),
  path: z.string().max(1024).optional(),
  nodeType: z.string().max(64).optional(),
  relativePath: z.string().max(1024).optional(),
  severity: z.enum(['error', 'warning', 'info']).optional(),
  message: z.string().max(1024).optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  hitNodes: z.array(z.string().max(240)).max(64).optional()
})

const savedDiffEntrySchema = z.object({
  path: z.string().max(1024),
  kind: z.enum(['added', 'removed', 'modified']),
  changes: z
    .array(
      z.object({
        key: z.string().max(128),
        before: z.string().max(1024).optional(),
        after: z.string().max(1024).optional()
      })
    )
    .max(64)
})

const savedMessageSchema = z.object({
  id: z.string().max(128),
  role: z.enum(['user', 'assistant']),
  text: z.string().max(120_000),
  thought: z.string().max(120_000),
  tools: z.array(toolCallSchema).max(128),
  plan: z.array(planItemSchema).max(64),
  attachments: z.array(savedAttachmentSchema).max(32),
  diffs: z.array(savedDiffEntrySchema).max(64),
  stopReason: z.string().max(64).nullable(),
  error: z.string().max(4000).nullable(),
  timestamp: z.number()
})

const configValuesSchema = z
  .record(z.string().max(64), z.string().max(160))
  .refine((rec) => Object.keys(rec).length <= MAX_CONFIG_KEYS, {
    message: 'configValues 键数量超出上限'
  })

export const conversationRecordSchema = z.object({
  id: z.string().trim().min(1).max(128),
  projectId: z.string().trim().min(1).max(128),
  domain: z.enum(['jsonui', 'model_anim', 'vfx', 'map', 'workspace']),
  title: z.string().trim().min(1).max(160),
  agentId: z.string().max(64),
  acpSessionId: z.string().max(256).nullable(),
  messageCount: z.number().int().min(0),
  createdAt: z.number(),
  updatedAt: z.number(),
  permissionPolicy: z.enum(['ask', 'auto_safe', 'auto_all']),
  configValues: configValuesSchema,
  messages: z.array(savedMessageSchema).max(MAX_MESSAGES_PER_CONVERSATION)
})

interface HistoryFile {
  readonly version: 1
  readonly conversations: readonly AgentChatConversationRecord[]
}

const historyFileSchema: z.ZodType<HistoryFile> = z.object({
  version: z.literal(1),
  conversations: z.array(conversationRecordSchema)
})

export interface AgentChatHistoryStore {
  list(
    projectId: string,
    domain?: AgentChatDomain
  ): Promise<readonly AgentChatConversationSummary[]>
  get(conversationId: string): Promise<AgentChatConversationRecord | null>
  save(record: AgentChatConversationRecord): Promise<AgentChatConversationSummary>
  remove(conversationId: string): Promise<string | null>
}

function toSummary(r: AgentChatConversationRecord): AgentChatConversationSummary {
  return {
    id: r.id,
    projectId: r.projectId,
    domain: r.domain,
    title: r.title,
    agentId: r.agentId,
    acpSessionId: r.acpSessionId,
    messageCount: r.messageCount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt
  }
}

function redactMessage(msg: AgentChatSavedMessage, redact: TextRedactor): AgentChatSavedMessage {
  return {
    ...msg,
    text: redact(msg.text),
    thought: redact(msg.thought),
    error: msg.error !== null ? redact(msg.error) : null,
    tools: msg.tools.map((t) => ({
      ...t,
      title: redact(t.title),
      ...(t.detail !== undefined ? { detail: redact(t.detail) } : {}),
      ...(t.rawInput !== undefined ? { rawInput: redact(t.rawInput) } : {}),
      ...(t.rawOutput !== undefined ? { rawOutput: redact(t.rawOutput) } : {})
    })),
    plan: msg.plan.map((p) => ({ ...p, content: redact(p.content) })),
    attachments: msg.attachments.map((a) => ({
      ...a,
      label: redact(a.label),
      ...(a.detail !== undefined ? { detail: redact(a.detail) } : {}),
      ...(a.message !== undefined ? { message: redact(a.message) } : {})
    })),
    diffs: msg.diffs.map((d) => ({
      ...d,
      changes: d.changes.map((c) => ({
        key: c.key,
        ...(c.before !== undefined ? { before: redact(c.before) } : {}),
        ...(c.after !== undefined ? { after: redact(c.after) } : {})
      }))
    }))
  }
}

function clampConfigValues(
  values: Readonly<Record<string, string>>,
  redact: TextRedactor
): Readonly<Record<string, string>> {
  const entries = Object.entries(values)
    .slice(0, MAX_CONFIG_KEYS)
    .map(([k, v]) => [k, redact(v)] as const)
  return Object.fromEntries(entries)
}

export function createAgentChatHistoryStore(
  file: string,
  logger: Logger,
  redact: TextRedactor = redactText
): AgentChatHistoryStore {
  const store = createJsonStore<HistoryFile>({
    file,
    schema: historyFileSchema,
    defaults: () => ({ version: 1, conversations: [] }),
    logger
  })

  return {
    async list(projectId, domain) {
      const data = await store.read()
      return data.conversations
        .filter((c) => c.projectId === projectId && (!domain || c.domain === domain))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map(toSummary)
    },

    async get(conversationId) {
      const data = await store.read()
      return data.conversations.find((c) => c.id === conversationId) ?? null
    },

    async save(record) {
      const messages = record.messages
        .slice(-MAX_MESSAGES_PER_CONVERSATION)
        .map((m) => redactMessage(m, redact))
      const trimmed: AgentChatConversationRecord = {
        ...record,
        title: redact(record.title),
        configValues: clampConfigValues(record.configValues, redact),
        messages,
        messageCount: messages.length
      }
      await store.update((data) => {
        const rest = data.conversations.filter((c) => c.id !== trimmed.id)
        const next = [trimmed, ...rest]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, MAX_CONVERSATIONS)
        return { version: 1, conversations: next }
      })
      return toSummary(trimmed)
    },

    async remove(conversationId) {
      let removedProjectId: string | null = null
      await store.update((data) => {
        const target = data.conversations.find((c) => c.id === conversationId)
        removedProjectId = target?.projectId ?? null
        return {
          version: 1,
          conversations: data.conversations.filter((c) => c.id !== conversationId)
        }
      })
      return removedProjectId
    }
  }
}
