import type {
  AppSettings,
  DevPackSettings,
  Locale,
  UpdateSettings
} from '../../../shared/dto/settings'
import type { JsonStore } from '../../infra/json-store'

type SettingsUpdate = Omit<Partial<AppSettings>, 'updates' | 'devpacks'> & {
  updates?: Partial<UpdateSettings>
  devpacks?: Partial<DevPackSettings>
}

export interface SettingsService {
  get(): Promise<AppSettings>
  /** 主进程内部可以改任意字段；界面能改哪些由 IPC 的 schema 限制。 */
  update(patch: SettingsUpdate): Promise<AppSettings>
}

export interface SettingsDeps {
  store: JsonStore<AppSettings>
  /** 设置保存后调用：组合根据此给窗口换色、通知各窗口。 */
  changed?: (settings: AppSettings) => void
}

/** 首次启动的默认设置：系统语言为中文时用中文，否则用英文。 */
export function defaultSettings(systemLocale: string): AppSettings {
  const locale: Locale = systemLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
  return {
    locale,
    theme: 'dark',
    gitPath: null,
    libraryPath: null,
    devpackDirs: [],
    devpackDownloadDir: null,
    devpackDefault: null,
    devpackLaunchArgs: '',
    mcdkPath: null,
    tracyPath: null,
    pythonPath: null,
    storageRoot: null,
    projectStorage: {},
    updates: { autoCheck: true, prerelease: false },
    devpacks: { autoCheck: true, autoCleanup: false, keepCount: 3 }
  }
}

export function createSettingsService({ store, changed }: SettingsDeps): SettingsService {
  let cache: AppSettings | undefined
  const get = async (): Promise<AppSettings> => (cache ??= await store.read())
  return {
    get,
    async update(patch) {
      const prev = await get()
      const updates = patch.updates ? { ...prev.updates, ...patch.updates } : prev.updates
      const devpacks = patch.devpacks ? { ...prev.devpacks, ...patch.devpacks } : prev.devpacks
      const next: AppSettings = { ...prev, ...patch, updates, devpacks }
      await store.write(next)
      cache = next
      changed?.(next)
      return next
    }
  }
}
