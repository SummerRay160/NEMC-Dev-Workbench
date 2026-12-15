/** 测试存档的 IPC 输入校验。 */
import { z } from 'zod'
import { STAMP } from '../testing.ids'
import { projectId, saveId, worldOptions } from '../testing.schema'

export const launchSchema = z
  .object({
    projectId,
    saveId: saveId.nullable(),
    name: z.string().trim().min(1).max(64),
    isolation: z.enum(['full', 'worlds', 'none']),
    options: worldOptions.strict(),
    resetWorld: z.boolean(),
    extraProjectIds: z.array(projectId).max(20),
    devpackPath: z.string().min(1).max(1024).nullable(),
    safeMode: z.boolean().optional()
  })
  .strict()

export const overviewSchema = z.object({ projectId: projectId.nullable() }).strict()
export const saveIdSchema = z.object({ saveId }).strict()
export const writeBackSchema = z
  .object({ saveId, confirmMutating: z.boolean().optional() })
  .strict()
export const reloadSchema = z
  .object({ saveId, kind: z.enum(['scripts', 'resources', 'shaders', 'materials', 'particles']) })
  .strict()
export const restoreSchema = z.object({ saveId, snapshotId: z.string().regex(STAMP) }).strict()
export const copySchema = z.object({ saveId, suffix: z.string().trim().min(1).max(16) }).strict()
