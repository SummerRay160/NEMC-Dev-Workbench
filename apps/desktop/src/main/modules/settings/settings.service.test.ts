import { describe, expect, it, vi } from 'vitest'
import type { AppSettings } from '../../../shared/dto/settings'
import type { JsonStore } from '../../infra/json-store'
import { appSettingsPatchSchema, appSettingsSchema } from './settings.schema'
import { createSettingsService, defaultSettings } from './settings.service'

function memoryStore(initial: AppSettings): JsonStore<AppSettings> & { writes: AppSettings[] } {
  const writes: AppSettings[] = []
  return {
    writes,
    read: async () => initial,
    write: async (value) => void writes.push(value),
    update: async (change) => void writes.push(change(initial))
  }
}

const base: AppSettings = {
  locale: 'zh-CN',
  theme: 'dark',
  gitPath: null,
  libraryPath: null,
  devpackDownloadDir: null,
  devpackLaunchArgs: '',
  mcdkPath: null,
  tracyPath: null,
  pythonPath: null,
  storageRoot: null,
  projectStorage: {},
  updates: { autoCheck: true, prerelease: false },
  devpacks: { autoCheck: true, autoCleanup: false, keepCount: 3 }
}

describe('defaultSettings', () => {
  it('按系统语言选择默认界面语言', () => {
    expect(defaultSettings('zh-CN').locale).toBe('zh-CN')
    expect(defaultSettings('zh-TW').locale).toBe('zh-CN')
    expect(defaultSettings('en-US').locale).toBe('en-US')
    expect(defaultSettings('ja').locale).toBe('en-US')
  })

  it('默认使用深色主题', () => {
    expect(defaultSettings('zh-CN').theme).toBe('dark')
  })
})

describe('createSettingsService', () => {
  it('合并更新并持久化', async () => {
    const store = memoryStore(base)
    const service = createSettingsService({ store })
    expect(await service.update({ locale: 'en-US' })).toEqual({ ...base, locale: 'en-US' })
    expect(store.writes).toEqual([{ ...base, locale: 'en-US' }])
    expect(await service.get()).toEqual({ ...base, locale: 'en-US' })
  })

  it('保存后通知变化', async () => {
    const changed = vi.fn()
    const service = createSettingsService({ store: memoryStore(base), changed })
    await service.update({ theme: 'light' })
    expect(changed).toHaveBeenCalledWith({ ...base, theme: 'light' })
  })
})

describe('settings schema', () => {
  it('旧版本的设置文件没有主题字段时按深色读取', () => {
    expect(appSettingsSchema.parse({ locale: 'zh-CN' }).theme).toBe('dark')
  })

  it('界面可以改语言与主题，不能改其他字段或写入未知主题', () => {
    expect(appSettingsPatchSchema.safeParse({ theme: 'moss' }).success).toBe(true)
    expect(appSettingsPatchSchema.safeParse({ theme: 'system' }).success).toBe(true)
    expect(appSettingsPatchSchema.safeParse({ theme: 'neon' }).success).toBe(false)
    expect(appSettingsPatchSchema.safeParse({ gitPath: 'C:/git.exe' }).success).toBe(false)
  })

  it('旧版本的设置文件没有更新设置时默认自动检查且不接收测试版', () => {
    expect(appSettingsSchema.parse({ locale: 'zh-CN' }).updates).toEqual({
      autoCheck: true,
      prerelease: false
    })
    expect(
      appSettingsSchema.parse({ locale: 'zh-CN', updates: { autoCheck: false } }).updates
    ).toEqual({
      autoCheck: false,
      prerelease: false
    })
    expect(defaultSettings('zh-CN').updates).toEqual({ autoCheck: true, prerelease: false })
  })

  it('只改单个更新开关时保留另一项设置', async () => {
    const store = memoryStore(base)
    const service = createSettingsService({ store })
    const next = await service.update({ updates: { prerelease: true } })
    expect(next.updates).toEqual({ autoCheck: true, prerelease: true })
  })

  it('界面可以开关自动检查与接收测试版，不能写入其他字段', () => {
    const patch = (updates: unknown) => appSettingsPatchSchema.safeParse({ updates }).success
    expect(patch({ autoCheck: false })).toBe(true)
    expect(patch({ prerelease: true })).toBe(true)
    expect(patch({ autoCheck: false, prerelease: true })).toBe(true)
    expect(patch({ autoCheck: 'no' })).toBe(false)
    expect(patch({ autoCheck: true, channel: 'beta' })).toBe(false)
  })

  it('旧版本设置文件缺少开发包新字段时自动填充默认值，且拒绝经 patch 修改下载目录', () => {
    const parsed = appSettingsSchema.parse({ locale: 'zh-CN' })
    expect(parsed.devpackDownloadDir).toBeNull()
    expect(parsed.devpacks).toEqual({ autoCheck: true, autoCleanup: false, keepCount: 3 })
    expect(defaultSettings('zh-CN').devpackDownloadDir).toBeNull()
    expect(defaultSettings('zh-CN').devpacks).toEqual({
      autoCheck: true,
      autoCleanup: false,
      keepCount: 3
    })

    expect(
      appSettingsSchema.parse({ locale: 'zh-CN', devpacks: { keepCount: 5 } }).devpacks
    ).toEqual({
      autoCheck: true,
      autoCleanup: false,
      keepCount: 5
    })

    expect(appSettingsPatchSchema.safeParse({ devpackDownloadDir: 'D:/packs' }).success).toBe(false)
    expect(appSettingsPatchSchema.safeParse({ devpacks: { autoCheck: false } }).success).toBe(true)
    expect(appSettingsPatchSchema.safeParse({ devpacks: { autoCleanup: true } }).success).toBe(true)
    expect(appSettingsPatchSchema.safeParse({ devpacks: { keepCount: 1 } }).success).toBe(true)
    expect(appSettingsPatchSchema.safeParse({ devpacks: { keepCount: 20 } }).success).toBe(true)
    expect(appSettingsPatchSchema.safeParse({ devpacks: { keepCount: 0 } }).success).toBe(false)
    expect(appSettingsPatchSchema.safeParse({ devpacks: { keepCount: 21 } }).success).toBe(false)
    expect(appSettingsPatchSchema.safeParse({ devpacks: { keepCount: 1.5 } }).success).toBe(false)
  })

  it('只改开发包部分开关时保留其余子字段', async () => {
    const store = memoryStore(base)
    const service = createSettingsService({ store })
    const next = await service.update({ devpacks: { autoCleanup: true, keepCount: 5 } })
    expect(next.devpacks).toEqual({ autoCheck: true, autoCleanup: true, keepCount: 5 })
  })

  it('旧版本设置文件包含已移除的 devpackDirs 与 devpackDefault 时平滑兼容并忽略', () => {
    const parsed = appSettingsSchema.parse({
      locale: 'zh-CN',
      devpackDirs: ['D:/legacy-packs'],
      devpackDefault: { version: '3.9.0.1', path: 'D:/legacy-packs/3.9.0.1' }
    })
    expect(parsed.locale).toBe('zh-CN')
    expect(parsed.devpackDownloadDir).toBeNull()
    expect('devpackDirs' in parsed).toBe(false)
    expect('devpackDefault' in parsed).toBe(false)
  })
})
