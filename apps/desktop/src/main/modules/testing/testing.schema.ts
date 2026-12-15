/** <存储根目录>/testing/saves.json：测试存档。每个存档对应一个 MCDK 会话。 */
import { PROJECT_ID } from '@workbench/workspace-core'
import { z } from 'zod'
import { SAVE_ID } from './testing.ids'

export const projectId = z.string().regex(PROJECT_ID)
export const saveId = z.string().regex(SAVE_ID)

export const worldOptions = z.object({
  gameMode: z.enum(['survival', 'creative', 'adventure']),
  worldType: z.enum(['infinite', 'flat', 'old']),
  seed: z.number().int().safe().nullable(),
  cheats: z.boolean(),
  keepInventory: z.boolean(),
  daylightCycle: z.boolean(),
  weatherCycle: z.boolean()
})

const failureSchema = z.object({
  code: z.string().max(64),
  message: z.string().max(4000),
  params: z.record(z.string().max(32), z.union([z.string().max(1000), z.number()])).optional(),
  injectedPlugins: z.array(z.string().max(128)).max(64).optional()
})

/** 早先记的是中文原文：每次非零退出的“游戏以退出码 N 结束”丢掉，其余保留为原文。 */
const lastError = z
  .union([failureSchema, z.string()])
  .nullable()
  .default(null)
  .transform((v) => {
    if (typeof v !== 'string') return v
    return /^游戏以退出码 \d+ 结束$/.test(v) ? null : { code: 'text', message: v }
  })

const saveSchema = z.object({
  /** 也用作会话名的一部分（nw-<id>）。 */
  id: saveId,
  projectId,
  name: z.string().min(1).max(64),
  // 早先建的存档都是 worlds 级别
  isolation: z.enum(['full', 'worlds', 'none']).default('worlds'),
  options: worldOptions,
  resetWorld: z.boolean(),
  devpackVersion: z.string().nullable(),
  devpackPath: z.string().nullable(),
  extraProjectIds: z.array(projectId).max(20),
  createdAt: z.number(),
  lastLaunchedAt: z.number().nullable(),
  lastError
})

/** 逐条校验，不合格的记录单独丢掉，不连累整个文件被当作损坏。 */
export const savesFileSchema = z.object({
  version: z.literal(2),
  saves: z
    .array(z.unknown())
    .max(500)
    .transform((items) =>
      items.flatMap((item) => {
        const parsed = saveSchema.safeParse(item)
        return parsed.success ? [parsed.data] : []
      })
    )
})

export type TestSave = z.infer<typeof saveSchema>
export type SavesFile = z.infer<typeof savesFileSchema>
export type SaveFailure = z.infer<typeof failureSchema>

export const emptySavesFile = (): SavesFile => ({ version: 2, saves: [] })
