/** testing 模块的 IPC 契约：测试存档、日志窗口与调试工具；存档与日志来源以 ID 指定，开发包路径必须是扫描结果中的路径。 */
import type {
  CodeRunResult,
  CodeSide,
  JsonUiChildren,
  JsonUiNode,
  JsonUiScreens,
  LogChunk,
  LogHistoryEntry,
  LogSourceView,
  LogWaitResult,
  McdkToolCallResult,
  PerfAvailability,
  PerfDataset,
  PerfJob,
  PerfResultView
} from '../../dto/logs'
import type { ProjectCleanTarget, ProjectStorageView } from '../../dto/storage'
import type {
  TestingOverview,
  TestLaunchInput,
  TestReloadKind,
  TestReloadOutcome,
  TestSaveView
} from '../../dto/testing'

type Source = { sourceId: string }
type Job = { sourceId: string; jobId: string }
type JsonUiTarget = { sourceId: string; screen: string; path: string }

interface SavesContract {
  /** projectId 为 null 时列出全部存档（测试存档页）。 */
  'testing:overview': { request: { projectId: string | null }; response: TestingOverview }
  /** 仅创建（saveId 为 null）或保存已有测试存档的修改，不启动游戏。 */
  'testing:save': { request: TestLaunchInput; response: TestSaveView }
  'testing:launch': { request: TestLaunchInput; response: TestSaveView }
  'testing:stop': { request: { saveId: string }; response: null }
  'testing:reload': {
    request: { saveId: string; kind: TestReloadKind }
    response: TestReloadOutcome
  }
  /** 删除存档：记录、隔离目录与它的日志。 */
  'testing:remove': { request: { saveId: string }; response: null }
  'testing:open-world': { request: { saveId: string }; response: null }
  /** 给存档的世界拍快照（游戏没在运行时）。 */
  'testing:snapshot': { request: { saveId: string }; response: null }
  /** 把测试世界写回项目的世界目录（世界类项目；游戏没在运行时）。 */
  'testing:write-back': { request: { saveId: string; confirmMutating?: boolean }; response: null }
  /** 用快照替换存档的世界。 */
  'testing:restore': { request: { saveId: string; snapshotId: string }; response: null }
  /** 复制存档（连同世界）；suffix 为副本名称的后缀。 */
  'testing:copy': { request: { saveId: string; suffix: string }; response: TestSaveView }
  /** 项目测试数据的位置与占用。 */
  'testing:storage': { request: { projectId: string }; response: ProjectStorageView }
  /** 为项目选择新位置并迁移（以项目 ID 为子目录）。 */
  'testing:storage-choose': { request: { projectId: string }; response: ProjectStorageView }
  /** 迁回默认位置。 */
  'testing:storage-reset': { request: { projectId: string }; response: ProjectStorageView }
  'testing:storage-clean': {
    request: { projectId: string; target: ProjectCleanTarget }
    response: ProjectStorageView
  }
  'testing:storage-open-folder': { request: { projectId: string }; response: null }
}

interface LogsContract {
  'logs:sources': { request: null; response: readonly LogSourceView[] }
  /** 读取 since 之后的行（最多 5000 行）。 */
  'logs:read': { request: { sourceId: string; since: number }; response: LogChunk }
  /** 等待日志出现匹配 pattern 的行，直到命中、实例结束或超时。 */
  'logs:wait': {
    request: {
      sourceId: string
      pattern: string
      regex: boolean
      since?: number
      timeoutMs: number
    }
    response: LogWaitResult
  }
  'logs:history': { request: { projectId: string }; response: readonly LogHistoryEntry[] }
  'logs:open-history': { request: { projectId: string; file: string }; response: LogSourceView }
  /** 从日志窗口移除已结束的实例或历史日志（文件保留）。 */
  'logs:dismiss': { request: Source; response: null }
  'logs:export': { request: Source; response: { path: string } }
  'logs:open-folder': { request: Source; response: null }
  /** 打开（或聚焦）日志窗口；指定来源时切换到它。 */
  'logs:open-window': { request: { sourceId: string | null }; response: null }
  /** 打开或收起调试面板：日志窗口向右加宽或收回；resized 为是否改了窗口大小（最大化时不改）。 */
  'logs:debug-panel': { request: { open: boolean }; response: { resized: boolean } }
  /** 展开或收起左侧来源栏：同步更新窗口最小宽度，并在非最大化时按差值调整窗口宽度。 */
  'logs:sider': {
    request: { collapsed: boolean; resize?: boolean }
    response: { resized: boolean }
  }
  /** 固定或取消固定日志窗口在系统顶层。 */
  'logs:pin': { request: { pinned: boolean }; response: { pinned: boolean } }
}

interface InspectContract {
  /** 动态调试：在运行中的实例里执行代码；实例须已进入存档。 */
  'logs:execute': {
    request: { sourceId: string; code: string; side: CodeSide }
    response: CodeRunResult
  }
  /** 离箱调用运行中实例的任意 MCDK 工具（如 mc_input、wait、自定义插件工具）。 */
  'logs:mcdk-call': {
    request: { sourceId: string; tool: string; args: Record<string, unknown> }
    response: McdkToolCallResult
  }
  /** 截取运行中游戏窗口画面（封装 capture_game_window 并返回图片数据）。 */
  'logs:screenshot': {
    request: { sourceId: string; args: Record<string, unknown> }
    response: McdkToolCallResult
  }
  /** 从 Traceback 的文件行打开源码（在存档装载的项目里查找，用 VS Code 打开到这一行）。 */
  'logs:open-source': {
    request: { sourceId: string; file: string; line: number }
    response: null
  }
  /** JSON UI：游戏当前打开的界面。 */
  'logs:jsonui-screens': { request: Source; response: JsonUiScreens }
  'logs:jsonui-roots': { request: Omit<JsonUiTarget, 'path'>; response: readonly JsonUiNode[] }
  'logs:jsonui-children': { request: JsonUiTarget; response: JsonUiChildren }
  /** 控件的布局与内容（缩进的 JSON 文本）。 */
  'logs:jsonui-node': { request: JsonUiTarget; response: string }
  /** 把 ModPC 调试器的附加配置写入项目的 .vscode/launch.json。 */
  'testing:debug-config': { request: { projectId: string }; response: { path: string } }
  'perf:doctor': { request: Source; response: PerfAvailability }
  /** 开始 Native 性能分析，seconds 为采集时长（1–300 秒）。 */
  'perf:start': { request: { sourceId: string; seconds: number }; response: PerfJob }
  'perf:status': { request: Job; response: PerfJob }
  'perf:stop': { request: Job; response: PerfJob }
  /** 这个实例所属项目保存的性能分析结果，新的在前。 */
  'perf:results': { request: Source; response: readonly PerfResultView[] }
  /** 一次采集的完整结果。 */
  'perf:dataset': { request: Job; response: PerfDataset }
  /** 启动 Tracy Profiler 并实时连接这个实例的游戏；port 为 null 时游戏有多个监听，在 Tracy 里选择。 */
  'perf:tracy-live': { request: Source; response: { port: number | null } }
  /** 用 Tracy Profiler 打开一次 Native 采集。 */
  'perf:open-tracy': { request: Job; response: null }
  /** 打开（或聚焦）性能分析窗口并切到这个实例。 */
  'perf:open-window': { request: Source; response: null }
}

export type TestingContract = SavesContract & LogsContract & InspectContract

export interface TestingEvents {
  /** 某个存档或运行状态变化；界面据此刷新。 */
  'testing:changed': { readonly projectId: string }
  'logs:appended': LogChunk
  'logs:sources-changed': readonly LogSourceView[]
  /** 主窗口请求日志窗口切换到某个来源。 */
  'logs:focus': { readonly sourceId: string }
  /** 请求性能分析窗口切换到某个实例。 */
  'perf:focus': { readonly sourceId: string }
}

export const TESTING_CHANNELS = [
  'testing:overview',
  'testing:save',
  'testing:launch',
  'testing:stop',
  'testing:reload',
  'testing:remove',
  'testing:open-world',
  'testing:snapshot',
  'testing:write-back',
  'testing:restore',
  'testing:copy',
  'testing:storage',
  'testing:storage-choose',
  'testing:storage-reset',
  'testing:storage-clean',
  'testing:storage-open-folder',
  'testing:debug-config',
  'logs:sources',
  'logs:read',
  'logs:wait',
  'logs:history',
  'logs:open-history',
  'logs:dismiss',
  'logs:export',
  'logs:open-folder',
  'logs:open-window',
  'logs:debug-panel',
  'logs:sider',
  'logs:pin',
  'logs:execute',
  'logs:mcdk-call',
  'logs:screenshot',
  'logs:open-source',
  'logs:jsonui-screens',
  'logs:jsonui-roots',
  'logs:jsonui-children',
  'logs:jsonui-node',
  'perf:doctor',
  'perf:start',
  'perf:status',
  'perf:stop',
  'perf:results',
  'perf:dataset',
  'perf:open-tracy',
  'perf:tracy-live',
  'perf:open-window'
] as const satisfies readonly (keyof TestingContract)[]

export const TESTING_EVENT_CHANNELS = [
  'testing:changed',
  'logs:appended',
  'logs:sources-changed',
  'logs:focus',
  'perf:focus'
] as const satisfies readonly (keyof TestingEvents)[]
