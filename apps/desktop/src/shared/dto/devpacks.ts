/** 开发包（开发版游戏客户端）的视图模型（docs/architecture/devpacks.md）。 */

/** ok 为可执行文件与清单齐全；incomplete 为缺可执行文件或清单中的文件；unknown 为没有清单。 */
export type DevPackStatus = 'ok' | 'incomplete' | 'unknown'

export type DevPackSourceKind = 'workbench' | 'mcstudio'

export type DevPackTrack = 'stable' | 'beta'

export interface DevPackVersion {
  /** 版本目录名，例如 3.10.0.467018。 */
  readonly version: string
  readonly path: string
  readonly source: DevPackSourceKind
  readonly status: DevPackStatus
  /** patch.json 中的文件数；没有清单时为 null。 */
  readonly fileCount: number | null
  /** 清单中列出但不存在的文件数（只检查是否存在，不计算 MD5）。 */
  readonly missing: number
  readonly isDefault: boolean
  /** 与官方当前发布的最新版本相同；官方最新版本未知时为 false。 */
  readonly isLatest: boolean
  /** 目录占用的字节数（来自缓存或后台统计）；尚未统计时为 null。 */
  readonly sizeBytes: number | null
  /** 当前有测试实例正在运行此版本。 */
  readonly inUse?: boolean
}

export interface DevPackSource {
  readonly kind: DevPackSourceKind
  readonly path: string
  /** 工作台下载目录为 workbench，官方工作站目录为 registry 或 drive。 */
  readonly detectedBy: 'workbench' | 'registry' | 'drive'
  /** 目录当前是否存在。 */
  readonly present: boolean
}

export interface DevPackRemoteVersion {
  readonly version: string
  readonly track: DevPackTrack
  readonly activeChannels: readonly string[]
  readonly size: number
  readonly available: boolean
  readonly isRecommended: boolean
}

export interface DevPackRemoteTrack {
  readonly track: DevPackTrack
  readonly recommendedVersion: string | null
  readonly previousVersion: string | null
  readonly versions: readonly DevPackRemoteVersion[]
}

export interface DevPackChannelsView {
  readonly fetchedAt: number
  readonly updatedAt: string
  readonly stale: boolean
  readonly source: 'channels' | 'latest'
  readonly tracks: {
    readonly stable: DevPackRemoteTrack
    readonly beta: DevPackRemoteTrack
  }
}

export type DevPackDownloadStage =
  | 'manifest'
  | 'preflight'
  | 'copying'
  | 'downloading'
  | 'verifying'
  | 'done'
  | 'cancelled'
  | 'error'

export interface DevPackDownloadProgress {
  readonly version: string
  readonly track: DevPackTrack
  readonly targetDir: string
  readonly stage: DevPackDownloadStage
  readonly filesTotal: number
  readonly filesDone: number
  readonly reusedFiles: number
  readonly downloadedFiles: number
  readonly bytesTotal: number
  readonly bytesDone: number
  readonly speedBytesPerSec: number
  readonly errorCode?: string
  readonly errorMessage?: string
  readonly errorParams?: Readonly<Record<string, string | number>>
}

export interface DevPackCleanupCandidate {
  readonly version: string
  readonly path: string
  readonly sizeBytes: number | null
}

export interface DevPackCleanupPreview {
  readonly candidates: readonly DevPackCleanupCandidate[]
  readonly keepCount: number
}

export interface DevPackCleanupResult {
  readonly deleted: readonly {
    readonly version: string
    readonly path: string
    readonly bytes: number
  }[]
  readonly freedBytes: number
  readonly skipped: readonly { readonly version: string; readonly reason: string }[]
}

/** 侧栏提示：none 未安装；attention 没有可用的完整版本；update 官方推荐正式版本尚未在本机完整安装。 */
export type DevPackHint = 'none' | 'update' | 'attention'

export interface DevPacksOverview {
  /** 开发包是 Windows 程序；其他系统为 false，其余字段为空。 */
  readonly supported: boolean
  readonly sources: readonly DevPackSource[]
  /** 新版本在前（同版本工作台目录优先于官方工作站目录）。 */
  readonly versions: readonly DevPackVersion[]
  /** 自动选择的最新完整版本（同版本优先工作台目录）。 */
  readonly defaultVersion: {
    readonly version: string
    readonly path: string
  } | null
  readonly hint: DevPackHint | null
  /** 启动时追加的参数（原样保存的文本，启动时按空格与引号拆分）。 */
  readonly launchArgs: string
  /** 官方当前推荐正式版本号；尚未获取到通道清单时为 null。 */
  readonly officialLatest: string | null
  /** 工作台下载根目录及是否自定义。 */
  readonly downloadDir: { readonly path: string; readonly custom: boolean }
  /** 远程通道版本视图；尚未拉取或不可用时为 null。 */
  readonly channels: DevPackChannelsView | null
  /** 当前活动的在线下载进度；无下载时为 null。 */
  readonly activeDownload: DevPackDownloadProgress | null
}

export interface DevPackVerifyProgress {
  readonly path: string
  readonly done: number
  readonly total: number
}

export interface DevPackVerifyResult {
  readonly path: string
  readonly total: number
  /** 相对版本目录的路径，最多各列 50 个。 */
  readonly mismatched: readonly string[]
  readonly missing: readonly string[]
  readonly cancelled: boolean
}
