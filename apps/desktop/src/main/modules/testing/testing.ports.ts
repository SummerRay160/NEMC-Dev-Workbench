/** 开发测试模块需要的外部能力；项目、开发包、MCDK 与存储位置由组合根经端口注入，模块之间不互相导入。 */
import type { PluginWindowStyleOverride } from '@workbench/plugin-contract'
import type { Result } from '@workbench/shared'
import type { McdkStatus } from '../../../shared/dto/mcdk'
import type { JsonStore } from '../../infra/json-store'
import type { Logger } from '../../infra/logger'
import type { Publish } from '../../ipc/events'
import type { SavesFile } from './testing.schema'

interface PluginLaunchContextInput {
  readonly projectId: string
  readonly saveId: string
  readonly isolation: 'full' | 'worlds' | 'none'
  readonly mcdkVersion?: string | null
  readonly devpackVersion?: string | null
  readonly safeMode?: boolean
}

export interface ContributedAuxPack {
  readonly pluginId: string
  readonly packId: string
  readonly kind: 'behavior' | 'resource'
  readonly path: string
  readonly worldStateImpact: 'none' | 'ephemeral' | 'mutating'
  readonly hotReload: boolean
}

export interface ContributedMcdkPlugin {
  readonly pluginId: string
  readonly mcdkId: string | null
  readonly dllPath: string
  readonly injectionMode: 'config' | 'env'
  readonly priority: number
  readonly defaultConfig: Readonly<Record<string, unknown>>
}

export interface PluginLaunchContributions {
  readonly activePluginIds: readonly string[]
  readonly packs: readonly ContributedAuxPack[]
  readonly mcdkPlugins: readonly ContributedMcdkPlugin[]
  readonly windowStyle: PluginWindowStyleOverride | null
  readonly optionsTxt: Readonly<Record<string, string | number | boolean>>
}

interface PluginTestEndedInput {
  readonly projectId: string
  readonly saveId: string
  readonly instanceId: string
  readonly exitCode: number | null
  readonly readyCount: number
  readonly stopped: boolean
}

interface PluginWriteBackContextInput {
  readonly projectId: string
  readonly saveId: string
  readonly usedPluginIds?: readonly string[]
  readonly confirmMutating?: boolean
}

export interface TestingPluginsPort {
  getLaunchContributions(ctx: PluginLaunchContextInput): Promise<Result<PluginLaunchContributions>>
  notifyTestEnded(event: PluginTestEndedInput): Promise<void>
  notifyBeforeWriteBack(
    ctx: PluginWriteBackContextInput
  ): Promise<
    Result<{ readonly hasMutatingPlugin: boolean; readonly mutatingPluginIds: readonly string[] }>
  >
}

export interface ProjectPacksPort {
  readonly id: string
  readonly name: string
  readonly dir: string
  readonly packs: readonly { readonly path: string; readonly kind: 'behavior' | 'resource' }[]
  /** 世界类项目的世界目录（相对项目根）；其他类型或还没有世界时为 null。 */
  readonly world?: string | null
}

/** MCDK 会话信息中用到的字段（mcdk ps / run 的输出）。 */
export interface SessionPort {
  readonly name: string
  readonly state: string
  readonly readyCount: number
  readonly laneRoot: string
  readonly worldFolderName: string
  /** 游戏进程号；还没有启动或已退出时没有。 */
  readonly gamePid?: number | null | undefined
  readonly exitCode?: number | null | undefined
  /** 由 mcdk stop 结束。 */
  readonly stopped?: boolean | undefined
}

export interface McdkTargetPort {
  readonly project: string
  readonly session: string
}

/** MCDK 命令行（MCDK 文档 docs/cli.md 记载的命令）。 */
export interface McdkCliPort {
  run(args: {
    project: string
    config: string
    /** null 为不隔离（default 会话）。 */
    lane: { session: string; level: 'full' | 'worlds'; root: string } | null
    sets: readonly string[]
    hotReload: boolean
    background: boolean
    env?: Readonly<Record<string, string>>
  }): Promise<Result<SessionPort>>
  ps(project: string): Promise<Result<SessionPort[]>>
  call(
    target: McdkTargetPort,
    tool: string,
    args: object
  ): Promise<
    Result<{
      ok: boolean
      output: string
      text: string
      structured: unknown
      images?: readonly { readonly data: string; readonly mimeType: string }[]
    }>
  >
  stop(target: McdkTargetPort): Promise<Result<null>>
  laneRemove(target: McdkTargetPort, laneRoot: string): Promise<Result<null>>
}

export interface TestingDeps {
  readonly platform: NodeJS.Platform
  /** 真实的游戏数据目录（%APPDATA%\MinecraftPE_Netease）；不隔离的存档用它。 */
  readonly gameData: string | null
  readonly mcdk: {
    status(): Promise<McdkStatus>
    cli(): Promise<Result<McdkCliPort>>
    /** MCDK 设置：写进存档配置的部分，以及是否打开自动热更新。 */
    launch(): Promise<{ config: Record<string, unknown>; hotReload: boolean; background: boolean }>
    windowStyleOf?(style: PluginWindowStyleOverride): Record<string, unknown>
  }
  readonly plugins?: TestingPluginsPort
  /** 存放测试数据的根目录（默认资源库）与单独指定了位置的项目。 */
  readonly storage: {
    root(): Promise<Result<string>>
    overrides(): Promise<Record<string, string>>
    setOverride(projectId: string, dir: string | null): Promise<void>
  }
  readonly openStore: (file: string) => JsonStore<SavesFile>
  readonly projects: { packsOf(id: string): Promise<Result<ProjectPacksPort>> }
  readonly devpacks: {
    defaultVersion(): Promise<{ version: string; path: string } | null>
    command(
      path: string | null,
      leading: readonly string[]
    ): Promise<Result<{ exe: string; version: string }>>
  }
  readonly publish: Publish
  /** 本机一个空闲的 TCP 端口（不隔离的测试给 MCP 服务用）。 */
  readonly freePort: () => Promise<number>
  readonly openPath: (path: string) => Promise<void>
  readonly chooseDir: () => Promise<Result<string>>
  /** 经保存对话框选择导出位置；用户取消时失败。 */
  readonly chooseSave: (name: string) => Promise<Result<string>>
  readonly openLogWindow: (sourceId: string | null) => void
  /** 用 VS Code 打开项目目录并跳到文件的某一行（Traceback 定位）。 */
  readonly openInEditor: (dir: string, file: string, line: number) => Promise<Result<null>>
  /** 用 Tracy Profiler 打开一次 Native 采集的 capture.tracy。 */
  readonly openTracy: (file: string | null) => Promise<Result<null>>
  /** 用 Tracy Profiler 实时连接这个游戏进程。 */
  readonly connectTracy: (pid: number) => Promise<Result<{ port: number | null }>>
  /** 打开（或聚焦）性能分析窗口。 */
  readonly openPerfWindow: (sourceId: string) => void
  /** 调试面板打开或收起时加宽或收回日志窗口。 */
  readonly extendLogWindow: (open: boolean) => boolean
  /** 左侧来源栏收起或展开时更新日志窗口最小宽度与窗口尺寸。 */
  readonly setLogWindowSider: (collapsed: boolean, resize?: boolean) => boolean
  /** 固定或取消固定日志窗口在顶层，返回当前置顶状态。 */
  readonly setLogWindowPinned: (pinned: boolean) => boolean
  readonly logger: Logger
}
