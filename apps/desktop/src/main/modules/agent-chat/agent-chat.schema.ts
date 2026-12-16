/** agent-chat IPC 入参 zod 校验。 */
import { z } from 'zod'
import { conversationRecordSchema } from './agent-chat.history'

const idSchema = z.string().trim().min(1).max(128)
const agentIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
const policySchema = z.enum(['ask', 'auto_safe', 'auto_all'])
const domainSchema = z.enum(['jsonui', 'model_anim', 'vfx', 'map', 'workspace'])

const imageAttachmentSchema = z
  .object({
    label: z.string().trim().min(1).max(160),
    mimeType: z.literal('image/png'),
    base64: z.string().min(16).max(6_000_000),
    width: z.number().int().min(1).max(4096),
    height: z.number().int().min(1).max(4096),
    hitNodes: z.array(z.string().max(240)).max(64).optional()
  })
  .strict()

export const listClisSchema = z.null()

export const connectSchema = z
  .object({
    chatId: idSchema,
    agentId: agentIdSchema,
    projectId: idSchema,
    domain: domainSchema,
    conversationId: idSchema.nullable().optional(),
    resumeSessionId: z.string().trim().min(1).max(256).nullable().optional(),
    permissionPolicy: policySchema.optional()
  })
  .strict()

export const sendPromptSchema = z
  .object({
    chatId: idSchema,
    agentId: agentIdSchema,
    projectId: idSchema,
    tabId: idSchema.nullable().optional(),
    domain: domainSchema,
    conversationId: idSchema.nullable().optional(),
    prompt: z.string().trim().min(1).max(16_000),
    contextSummary: z.string().max(24_000).optional(),
    priorContext: z.string().max(24_000).optional(),
    images: z.array(imageAttachmentSchema).max(4).optional(),
    resumeSessionId: z.string().trim().min(1).max(256).nullable().optional(),
    permissionPolicy: policySchema.optional()
  })
  .strict()

export const chatIdSchema = z.object({ chatId: idSchema }).strict()

export const setConfigSchema = z
  .object({
    chatId: idSchema,
    configId: z.string().trim().min(1).max(64),
    value: z.string().trim().min(1).max(160)
  })
  .strict()

export const setPolicySchema = z
  .object({
    chatId: idSchema,
    policy: policySchema
  })
  .strict()

export const permissionAnswerSchema = z
  .object({
    requestId: idSchema,
    optionId: z.string().trim().min(1).max(128).nullable(),
    chatId: idSchema.optional()
  })
  .strict()

export const rollbackSchema = z
  .object({
    tabId: idSchema,
    checkpointId: idSchema
  })
  .strict()

export const historyListSchema = z
  .object({
    projectId: idSchema,
    domain: domainSchema.optional(),
    chatId: idSchema.optional()
  })
  .strict()

export const conversationIdSchema = z.object({ conversationId: idSchema }).strict()

export const historySaveSchema = conversationRecordSchema
