import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, reactive, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ok } from '@workbench/shared'
import type {
  DevPackDownloadProgress,
  DevPacksOverview,
  DevPackVersion
} from '../../../shared/dto/devpacks'
import { useDevPacksStore } from '../stores/devpacks.store'
import { useUpdaterStore } from '../stores/updater.store'
import { pendingOfficialUpdate, useDevPackUpdateNotice } from './use-devpack-update-notice'

interface CreatedNotice {
  title: string
  content: string
  action?: () => unknown
  destroyed: boolean
  destroy: () => void
}

const mocks = vi.hoisted(() => ({
  route: { name: 'home' as string },
  push: vi.fn(),
  invoke: vi.fn(),
  storage: new Map<string, string>(),
  notices: [] as CreatedNotice[]
}))

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ push: mocks.push })
}))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, te: () => false })
}))
vi.mock('naive-ui', () => ({
  NButton: { name: 'NButton' },
  NSpace: { name: 'NSpace' },
  useMessage: () => ({ error: vi.fn(), success: vi.fn() }),
  useNotification: () => ({
    create: ({ title, content }: { title: string; content: string }) => {
      const record: CreatedNotice = {
        title,
        content,
        destroyed: false,
        destroy() {
          record.destroyed = true
        }
      }
      mocks.notices.push(record)
      return record
    }
  })
}))
vi.mock('../stores/settings.store', () => ({
  useSettingsStore: () => ({ settings: null })
}))
vi.mock('../ipc/invoke', () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...args)
}))
vi.mock('../ipc/client', () => ({
  subscribe: () => () => undefined
}))
vi.mock('../lib/web-storage', () => ({
  readStorageText: (key: string) => mocks.storage.get(key) ?? null,
  writeStorageText: (key: string, value: string) => void mocks.storage.set(key, value)
}))

const version = (name: string, patch: Partial<DevPackVersion> = {}): DevPackVersion => ({
  version: name,
  path: `D:\\workbench\\devpacks\\${name}`,
  source: 'workbench',
  status: 'ok',
  fileCount: 10,
  missing: 0,
  isDefault: false,
  isLatest: false,
  sizeBytes: 1024,
  ...patch
})

const overview = (patch: Partial<DevPacksOverview> = {}): DevPacksOverview => ({
  supported: true,
  sources: [],
  versions: [version('3.10.0.1', { isDefault: true })],
  defaultVersion: { version: '3.10.0.1', path: 'D:\\workbench\\devpacks\\3.10.0.1' },
  hint: null,
  launchArgs: '',
  officialLatest: '3.11.0.2',
  downloadDir: { path: 'D:\\workbench\\devpacks', custom: false },
  channels: null,
  activeDownload: null,
  ...patch
})

const progress = (patch: Partial<DevPackDownloadProgress> = {}): DevPackDownloadProgress => ({
  version: '3.11.0.2',
  track: 'stable',
  targetDir: 'D:\\workbench\\devpacks\\3.11.0.2',
  stage: 'downloading',
  filesTotal: 10,
  filesDone: 5,
  reusedFiles: 4,
  downloadedFiles: 1,
  bytesTotal: 1000,
  bytesDone: 500,
  speedBytesPerSec: 100,
  ...patch
})

describe('use-devpack-update-notice', () => {
  let scope: EffectScope | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.route = reactive({ name: 'home' })
    mocks.push.mockReset()
    mocks.invoke.mockReset()
    mocks.invoke.mockResolvedValue(ok(null))
    mocks.storage.clear()
    mocks.notices.length = 0
  })

  afterEach(() => {
    scope?.stop()
    scope = null
  })

  function mountNotice() {
    scope = effectScope()
    const devpacks = useDevPacksStore()
    const updater = useUpdaterStore()
    scope.run(() => useDevPackUpdateNotice())
    return { devpacks, updater }
  }

  it('pendingOfficialUpdate 仅在官方推荐正式版未完整安装且未下载中时返回版本号', () => {
    expect(pendingOfficialUpdate(null, null)).toBeNull()
    expect(pendingOfficialUpdate(overview({ supported: false }), null)).toBeNull()
    expect(pendingOfficialUpdate(overview({ officialLatest: null }), null)).toBeNull()
    expect(pendingOfficialUpdate(overview(), null)).toBe('3.11.0.2')
    expect(
      pendingOfficialUpdate(overview({ versions: [version('3.11.0.2', { status: 'ok' })] }), null)
    ).toBeNull()
    expect(
      pendingOfficialUpdate(
        overview({ versions: [version('3.11.0.2', { status: 'incomplete', missing: 1 })] }),
        null
      )
    ).toBe('3.11.0.2')
    expect(pendingOfficialUpdate(overview(), progress({ stage: 'downloading' }))).toBeNull()
  })

  it('检测到官方推荐新版本时自动弹窗，同会话不重复弹出，在开发包页时不弹出', async () => {
    const { devpacks } = mountNotice()
    devpacks.overview = overview()
    await nextTick()
    expect(devpacks.updatePromptOpen).toBe(true)

    devpacks.closeUpdatePrompt()
    devpacks.overview = overview()
    await nextTick()
    expect(devpacks.updatePromptOpen).toBe(false)

    mocks.route.name = 'devpacks'
    devpacks.overview = overview({ officialLatest: '3.12.0.0' })
    await nextTick()
    expect(devpacks.updatePromptOpen).toBe(false)
  })

  it('跳过版本会持久化到本地存储并抑制跨会话自动弹窗，手动检查可绕过跳过', async () => {
    const first = mountNotice()
    first.devpacks.skipUpdateVersion('3.11.0.2')
    expect(mocks.storage.get('nw.devpack-update-skipped')).toBe('3.11.0.2')
    scope?.stop()

    setActivePinia(createPinia())
    const { devpacks } = mountNotice()
    expect(devpacks.skippedVersion).toBe('3.11.0.2')
    devpacks.overview = overview({ officialLatest: '3.11.0.2' })
    await nextTick()
    expect(devpacks.updatePromptOpen).toBe(false)

    mocks.invoke.mockResolvedValueOnce(ok(overview({ officialLatest: '3.11.0.2' })))
    await devpacks.checkUpdates()
    expect(devpacks.updatePromptOpen).toBe(true)
  })

  it('应用更新日志弹窗打开时延后弹出，待其关闭后再弹出', async () => {
    const { devpacks, updater } = mountNotice()
    updater.openChangelog()
    devpacks.overview = overview({ officialLatest: '3.11.0.2' })
    await nextTick()
    expect(devpacks.updatePromptOpen).toBe(false)

    updater.closeChangelog()
    await nextTick()
    expect(devpacks.updatePromptOpen).toBe(true)
  })

  it('后台下载完成且不在开发包页与弹窗关闭时发出右下角通知，并可执行前往与启动', async () => {
    const { devpacks } = mountNotice()
    devpacks.overview = overview()
    await nextTick()
    devpacks.closeUpdatePrompt()

    devpacks.activeDownload = progress({ stage: 'downloading' })
    await nextTick()
    devpacks.activeDownload = progress({ stage: 'done' })
    await nextTick()

    expect(mocks.notices).toHaveLength(1)
    expect(mocks.notices[0]?.title).toBe('devpacks.updateNotice.downloadedTitle')
    const rendered = mocks.notices[0]?.action?.() as {
      children: { default: () => { props: { onClick: () => void } }[] }
    }
    const buttons = rendered.children.default()
    expect(buttons).toHaveLength(2)

    buttons[0]?.props.onClick()
    expect(mocks.notices[0]?.destroyed).toBe(true)
    expect(mocks.push).toHaveBeenCalledWith({ name: 'devpacks' })

    buttons[1]?.props.onClick()
    expect(mocks.invoke).toHaveBeenCalledWith('devpacks:launch', {
      path: 'D:\\workbench\\devpacks\\3.11.0.2'
    })
  })

  it('弹窗开启或在开发包页时下载完成不发重复通知', async () => {
    const { devpacks } = mountNotice()
    devpacks.openUpdatePrompt()
    devpacks.activeDownload = progress({ stage: 'verifying' })
    await nextTick()
    devpacks.activeDownload = progress({ stage: 'done' })
    await nextTick()
    expect(mocks.notices).toHaveLength(0)

    devpacks.closeUpdatePrompt()
    mocks.route.name = 'devpacks'
    devpacks.activeDownload = progress({ stage: 'downloading' })
    await nextTick()
    devpacks.activeDownload = progress({ stage: 'done' })
    await nextTick()
    expect(mocks.notices).toHaveLength(0)
  })
})
