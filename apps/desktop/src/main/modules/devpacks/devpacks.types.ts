/** 开发包模块依赖端口、服务契约与非 Windows 兜底实现。 */
import { fail, ok, type Result } from '@workbench/shared'
import type {
  DevPackCleanupPreview,
  DevPackCleanupResult,
  DevPackDownloadProgress,
  DevPacksOverview,
  DevPackTrack,
  DevPackVerifyProgress,
  DevPackVerifyResult,
  DevPackVersion
} from '../../../shared/dto/devpacks'
import type { DevPackSettings } from '../../../shared/dto/settings'
import type { DevPacksCdnClient } from '../../infra/devpacks-cdn'
import type { DevPacksWorkerHost } from '../../infra/devpacks-worker-host'
import type { JsonStore } from '../../infra/json-store'
import type { Logger } from '../../infra/logger'
import type { McStudioLocation, McStudioLocator } from '../../infra/mcstudio-locator'
import type { DetachedLauncher } from '../../infra/process-runner'
import type {
  CachedChannelVersion,
  ChannelsManager,
  DevPacksChannelsCache
} from './devpacks.channels'
import type { CleanupDeps, RunningDevPackRef } from './devpacks.cleanup'
import type { SavedDefault } from './devpacks.default'
import type { LaunchCommand } from './devpacks.launch'
import type { DevPacksScanCacheFile } from './devpacks.scan'
import type { SizeRunner } from './devpacks.size'
import type { Verifier } from './devpacks.verify'

export interface DownloadManagerDeps {
  readonly platform: NodeJS.Platform
  readonly cdn: Pick<DevPacksCdnClient, 'fetchPatch' | 'downloadFile'>
  readonly workerHost: DevPacksWorkerHost
  readonly norm: (path: string) => string
  readonly same: (a: string, b: string) => boolean
  readonly resolveTargetContext: () => Promise<{
    readonly downloadDir: string
    readonly mcstudio: McStudioLocation | null
    readonly customDirs: readonly string[]
    readonly versions: readonly DevPackVersion[]
  }>
  readonly findRemoteVersion: (
    version: string,
    track: DevPackTrack
  ) => Promise<CachedChannelVersion | null>
  readonly refreshChannels: () => Promise<unknown>
  readonly isVerifying: (path: string) => boolean
  readonly publishDownload: (progress: DevPackDownloadProgress) => void
  readonly onCompleted: () => Promise<void>
  readonly logger: Logger
  readonly now?: () => number
}

export interface DownloadManager {
  active(): DevPackDownloadProgress | null
  isRunning(): boolean
  isDownloading(path: string): boolean
  start(input: {
    readonly version: string
    readonly track: DevPackTrack
  }): Promise<Result<DevPackDownloadProgress>>
  cancel(): void
}

interface DevPackServiceSettings {
  readonly devpackDirs: string[]
  readonly devpackDownloadDir: string | null
  readonly devpackDefault: SavedDefault | null
  readonly devpackLaunchArgs: string
  readonly devpacks: DevPackSettings
}

export interface DevPacksDeps {
  readonly platform: NodeJS.Platform
  readonly locate: McStudioLocator
  readonly settings: {
    get(): Promise<DevPackServiceSettings>
    update(patch: {
      devpackDirs?: string[]
      devpackDownloadDir?: string | null
      devpackDefault?: SavedDefault | null
      devpackLaunchArgs?: string
    }): Promise<unknown>
  }
  readonly launch: DetachedLauncher
  readonly chooseDir: () => Promise<Result<string>>
  readonly chooseDownloadDir: () => Promise<Result<string>>
  readonly openPath: (path: string) => Promise<void>
  readonly publish: (progress: DevPackVerifyProgress) => void
  readonly publishDownload: (progress: DevPackDownloadProgress) => void
  readonly publishSizes: (sizes: Record<string, number>) => void
  readonly publishChanged: (overview: DevPacksOverview) => void
  readonly workerHost: DevPacksWorkerHost
  readonly cdn: DevPacksCdnClient
  readonly channelsStore: JsonStore<DevPacksChannelsCache | null>
  readonly scanStore: JsonStore<DevPacksScanCacheFile>
  readonly defaultDownloadDir: () => Promise<string>
  readonly storageRootDir: () => Promise<string | null>
  readonly userDataDir: string
  readonly runningDevpacks: () => readonly RunningDevPackRef[]
  readonly logger: Logger
}

export interface DevPacksCtx {
  readonly deps: DevPacksDeps
  readonly norm: (path: string) => string
  readonly same: (a: string, b: string) => boolean
  readonly channels: ChannelsManager
  readonly verifier: Verifier
  readonly sizer: SizeRunner
  readonly downloader: DownloadManager
  readonly cleanupDeps: CleanupDeps
  scanned: readonly DevPackVersion[]
  studio: string | null
  inflightOverview: Promise<DevPacksOverview> | null
  scanGen: number
  appliedGen: number
  autoCheckTimer: ReturnType<typeof setTimeout> | null
  disposed: boolean
}

export interface DevPacksService {
  overview(): Promise<DevPacksOverview>
  checkUpdates(): Promise<Result<DevPacksOverview>>
  download(input: {
    readonly version: string
    readonly track: DevPackTrack
  }): Promise<Result<DevPackDownloadProgress>>
  cancelDownload(): void
  previewCleanup(): Promise<Result<DevPackCleanupPreview>>
  cleanup(): Promise<Result<DevPackCleanupResult>>
  deleteVersion(path: string): Promise<Result<DevPacksOverview>>
  chooseDownloadDir(): Promise<Result<DevPacksOverview>>
  resetDownloadDir(): Promise<Result<DevPacksOverview>>
  openDownloadDir(): Promise<Result<null>>
  addDir(): Promise<Result<DevPacksOverview>>
  removeDir(path: string): Promise<Result<DevPacksOverview>>
  setDefault(target: SavedDefault | null): Promise<Result<DevPacksOverview>>
  verify(path: string): Promise<Result<DevPackVerifyResult>>
  cancelVerify(): void
  openFolder(path: string): Promise<Result<null>>
  launch(path: string): Promise<Result<null>>
  setLaunchArgs(args: string): Promise<Result<DevPacksOverview>>
  command(path: string | null, leading: readonly string[]): Promise<Result<LaunchCommand>>
  current(): Promise<{ version: string; path: string } | null>
  sizes(): Promise<Record<string, number>>
  openStudio(): Promise<Result<null>>
  startAutoCheck(): void
  dispose(): void
}

const UNSUPPORTED_OVERVIEW: DevPacksOverview = {
  supported: false,
  sources: [],
  versions: [],
  defaultVersion: null,
  hint: null,
  launchArgs: '',
  officialLatest: null,
  downloading: [],
  studioAvailable: false,
  downloadDir: { path: '', custom: false },
  channels: null,
  activeDownload: null
}

const windowsOnly = () => fail('invalid', '开发包只支持 Windows', { code: 'windows_only' })
const unknownPath = () => fail('invalid', '路径不在最近一次扫描结果中', { code: 'unknown_path' })

export function createUnsupportedDevPacksService(): DevPacksService {
  const okUnsupported = async () => ok(UNSUPPORTED_OVERVIEW)
  return {
    overview: async () => UNSUPPORTED_OVERVIEW,
    checkUpdates: okUnsupported,
    download: async () => windowsOnly(),
    cancelDownload: () => undefined,
    previewCleanup: async () => ok({ candidates: [], keepCount: 3 }),
    cleanup: async () => ok({ deleted: [], freedBytes: 0, skipped: [] }),
    deleteVersion: okUnsupported,
    chooseDownloadDir: okUnsupported,
    resetDownloadDir: okUnsupported,
    openDownloadDir: async () => windowsOnly(),
    addDir: okUnsupported,
    removeDir: okUnsupported,
    setDefault: okUnsupported,
    verify: async () => unknownPath(),
    cancelVerify: () => undefined,
    openFolder: async () => unknownPath(),
    launch: async () => unknownPath(),
    setLaunchArgs: okUnsupported,
    command: async () => windowsOnly(),
    current: async () => null,
    sizes: async () => ({}),
    openStudio: async () => fail('invalid', '官方工作站只有 Windows 版', { code: 'windows_only' }),
    startAutoCheck: () => undefined,
    dispose: () => undefined
  }
}
