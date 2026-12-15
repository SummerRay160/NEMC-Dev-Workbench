import { z } from 'zod'
import { LOCALES } from '../../../shared/dto/settings'
import { THEME_PREFERENCES } from '../../../shared/theme'

/** 设置文件与 IPC 输入的运行时校验。字段变化时同步更新 shared/dto/settings.ts。 */
// 新增字段带默认值，旧版本写下的设置文件仍能通过校验
export const appSettingsSchema = z.object({
  locale: z.enum(LOCALES),
  theme: z.enum(THEME_PREFERENCES).default('dark'),
  gitPath: z.string().max(1024).nullable().default(null),
  libraryPath: z.string().max(1024).nullable().default(null),
  devpackDirs: z.array(z.string().max(1024)).max(20).default([]),
  devpackDownloadDir: z.string().max(1024).nullable().default(null),
  devpackDefault: z
    .object({ version: z.string().max(64), path: z.string().max(1024) })
    .nullable()
    .default(null),
  devpackLaunchArgs: z.string().max(2000).default(''),
  mcdkPath: z.string().max(1024).nullable().default(null),
  tracyPath: z.string().max(1024).nullable().default(null),
  pythonPath: z.string().max(1024).nullable().default(null),
  storageRoot: z.string().max(1024).nullable().default(null),
  projectStorage: z
    .record(z.string().max(64), z.string().max(1024))
    .refine((r) => Object.keys(r).length <= 500)
    .default({}),
  updates: z
    .object({
      autoCheck: z.boolean().default(true),
      prerelease: z.boolean().default(false)
    })
    .default({ autoCheck: true, prerelease: false }),
  devpacks: z
    .object({
      autoCheck: z.boolean().default(true),
      autoCleanup: z.boolean().default(false),
      keepCount: z.number().int().min(1).max(20).default(3)
    })
    .default({ autoCheck: true, autoCleanup: false, keepCount: 3 })
})

// 界面只能改语言、主题与更新/开发包选项；git 与开发包下载路径只能经系统对话框选择
export const appSettingsPatchSchema = z
  .object({
    locale: z.enum(LOCALES).optional(),
    theme: z.enum(THEME_PREFERENCES).optional(),
    updates: z
      .object({
        autoCheck: z.boolean().optional(),
        prerelease: z.boolean().optional()
      })
      .strict()
      .optional(),
    devpacks: z
      .object({
        autoCheck: z.boolean().optional(),
        autoCleanup: z.boolean().optional(),
        keepCount: z.number().int().min(1).max(20).optional()
      })
      .strict()
      .optional()
  })
  .strict()
