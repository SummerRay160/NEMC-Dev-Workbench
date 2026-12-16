/** 开发测试：由 MCDK 启动开发包，每个测试存档是一个 MCDK 会话（docs/architecture/dev-testing.md）。 */
import type { McdkStatus } from './mcdk'

export type TestGameMode = 'survival' | 'creative' | 'adventure'

/**
 * 隔离方式（新建时选定，之后不能改）：full 整个游戏数据目录独享；worlds 独享包目录、存档与日志，
 * 设置与缓存仍与真实目录共享；none 不隔离，直接使用真实的游戏数据目录，同一时间只能运行一个。
 */
export type TestIsolation = 'full' | 'worlds' | 'none'

/** infinite 无限世界；flat 超平坦；old 旧版有限世界。 */
export type TestWorldType = 'infinite' | 'flat' | 'old'

/** 世界与玩法设置，新建时填写，之后每次启动都按这里生成配置。 */
export interface TestWorldOptions {
  readonly gameMode: TestGameMode
  readonly worldType: TestWorldType
  /** null 为随机。 */
  readonly seed: number | null
  readonly cheats: boolean
  readonly keepInventory: boolean
  readonly daylightCycle: boolean
  readonly weatherCycle: boolean
}

/**
 * 运行状态：starting 进程已创建；ready 已进入存档；unavailable 不在存档内；
 * exited 已退出；lost 驱动进程意外消失。
 */
export type TestInstanceState = 'starting' | 'ready' | 'unavailable' | 'exited' | 'lost'

/** 实例还在运行（启动中、在存档内或不在存档内）；exited 与 lost 为已结束。 */
export const isRunning = (state: TestInstanceState | null | undefined): boolean =>
  state === 'starting' || state === 'ready' || state === 'unavailable'

/** 测试存档的一次运行。 */
export interface TestInstanceView {
  readonly id: string
  readonly saveId: string
  readonly projectId: string
  readonly state: TestInstanceState
  /** 进入存档的次数；重载存档后加一。 */
  readonly readyCount: number
  readonly startedAt: number
  readonly endedAt: number | null
  /** 识别为错误的日志行数。 */
  readonly errorCount: number
}

/** 存档快照：世界目录的副本；id 是创建时间（YYYYMMDD-HHmmss）。 */
export interface TestSnapshotView {
  readonly id: string
  readonly createdAt: number
}

/**
 * 记在存档上的失败：界面按 code 显示本地化的说明并填入 params；没有对应说明时显示 message（中文原文）。
 */
interface TestFailureView {
  readonly code: string
  readonly message: string
  readonly params?: Readonly<Record<string, string | number>>
  readonly injectedPlugins?: readonly string[]
}

/** 测试存档：一个 MCDK 会话，可以反复启动；隔离的存档可以同时运行。 */
export interface TestSaveView {
  readonly id: string
  readonly projectId: string
  readonly name: string
  readonly isolation: TestIsolation
  /** MCDK 的会话名（不隔离时为 default）；在 MCDK 命令行里用 --session 指定这个存档。 */
  readonly mcdkSession: string
  readonly options: TestWorldOptions
  /** 地图项目每次启动是否按源码重新部署世界。 */
  readonly resetWorld: boolean
  readonly devpackVersion: string | null
  /** 指定的开发包目录；null 表示使用默认开发包。 */
  readonly devpackPath: string | null
  readonly extraProjectIds: readonly string[]
  readonly createdAt: number
  readonly lastLaunchedAt: number | null
  /** 上一次启动失败的原因；成功或未知时为 null。 */
  readonly lastError: TestFailureView | null
  /** 游戏是否已经创建过这个存档的世界目录。 */
  readonly worldExists: boolean
  /** 世界缩略图（world_icon.jpeg）的 data: 地址；没有时为空字符串。 */
  readonly iconUrl: string
  /** 正在运行或最近一次运行；从没运行过时为 null。 */
  readonly instance: TestInstanceView | null
  /** 快照，新的在前。 */
  readonly snapshots: readonly TestSnapshotView[]
}

export interface TestLaunchInput {
  readonly projectId: string
  /** 启动已有的测试存档；为 null 时新建。 */
  readonly saveId: string | null
  readonly name: string
  /** 只对新建的存档有效；已有存档沿用自己的隔离方式。 */
  readonly isolation: TestIsolation
  readonly options: TestWorldOptions
  readonly resetWorld: boolean
  /** 一起装载的其他项目（例如前置依赖）。 */
  readonly extraProjectIds: readonly string[]
  /** null 使用默认开发包。 */
  readonly devpackPath: string | null
  /** 无插件安全启动：跳过插件附加包、MCDK DLL、窗口覆盖与生命周期钩子。 */
  readonly safeMode?: boolean
}

/** scripts 脚本；resources 资源（重载存档，玩家重新进入）；其余按文件重载资源包里的着色器、材质与粒子。 */
export type TestReloadKind = 'scripts' | 'resources' | 'shaders' | 'materials' | 'particles'

export interface TestReloadOutcome {
  readonly ok: boolean
  /** MCDK 返回的说明（重载了哪些模块、失败的 traceback）。 */
  readonly detail: string
}

export interface TestingOverview {
  /** 开发测试依赖 Windows 上的开发包；其他系统为 false。 */
  readonly supported: boolean
  readonly mcdk: McdkStatus
  /** 将要使用的默认开发包；没有时不能启动。 */
  readonly devpack: { readonly version: string; readonly path: string } | null
  /** 当前项目是地图项目（根目录有 level.dat）；查看全部存档时为 false。 */
  readonly mapProject: boolean
  /** 当前项目的 MCDK 工程目录（命令行的 --project）；查看全部存档时为 null。 */
  readonly mcdkProject: string | null
  /** MCDK 设置里开启了 ModPC 调试器时的端口；没开启时为 null。 */
  readonly debuggerPort: number | null
  readonly saves: readonly TestSaveView[]
}
