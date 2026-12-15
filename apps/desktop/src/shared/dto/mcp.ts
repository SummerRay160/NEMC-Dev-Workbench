/** MCP 服务：让 Agent 经本机 HTTP 使用工作台的工具（docs/architecture/mcp.md）。访问令牌不跨进程传输。 */

/** 工具分组，与设置页的分组一致。 */
export const MCP_TOOL_GROUPS = [
  'workbench',
  'projects',
  'studio_ui',
  'studio_anim',
  'testing',
  'platform',
  'data',
  'docs',
  'plugins'
] as const
export type McpToolGroup = (typeof MCP_TOOL_GROUPS)[number]

/**
 * 风险：read 只读；local 操作本机运行中的测试游戏（启动、重载、执行代码）；
 * write 修改本地文件或记录；platform 向开发者平台写入（公开或不可撤销）。
 */
export type McpRisk = 'read' | 'local' | 'write' | 'platform'

/** allow 直接执行；ask 每次在工作台弹窗确认；deny 停用（不出现在工具列表里）。 */
export const MCP_PERMISSIONS = ['allow', 'ask', 'deny'] as const
export type McpPermission = (typeof MCP_PERMISSIONS)[number]

/** 工具暴露模式：compact 仅直出少量高频入口与双元工具防超限截断；full 直出全部未停用工具。 */
export const MCP_EXPOSURE_MODES = ['compact', 'full'] as const
export type McpExposureMode = (typeof MCP_EXPOSURE_MODES)[number]

export interface McpToolView {
  readonly name: string
  readonly group: McpToolGroup
  readonly risk: McpRisk
  /** 高风险受限工具：未开启强制解禁权限时不能设为 allow。 */
  readonly restricted: boolean
  readonly permission: McpPermission
  /** 这个工具可选的权限；未强制解禁时受限工具没有 allow。 */
  readonly choices: readonly McpPermission[]
  readonly defaultPermission: McpPermission
}

/** 连接过的 Agent 会话。 */
export interface McpClientView {
  readonly id: string
  /** 客户端在 initialize 中报的名称；没有报时为 null。 */
  readonly name: string | null
  readonly version: string
  readonly startedAt: number
  readonly lastSeen: number
  readonly calls: number
  /** 打开着通知流（大多数客户端连接期间一直打开）。 */
  readonly connected: boolean
}

/** 服务启动失败的原因：界面按 code 显示本地化的说明。 */
interface McpFailureView {
  readonly code: string
  readonly message: string
  readonly params?: Readonly<Record<string, string | number>>
}

/**
 * 一次工具调用的结果：ok 成功；failed 执行了但失败；invalid 参数不合要求；disabled 工具已停用；
 * denied 用户拒绝；timeout 等待确认超时；busy 等待确认的调用过多；accountChanged 确认期间切换了账号，没有执行。
 */
export type McpCallOutcome =
  'ok' | 'failed' | 'invalid' | 'disabled' | 'denied' | 'timeout' | 'busy' | 'accountChanged'

/** 调用记录：只记工具、调用方、结果与耗时，不记参数与输出。 */
export interface McpCallView {
  readonly at: number
  readonly client: string | null
  readonly tool: string
  readonly outcome: McpCallOutcome
  readonly ms: number
}

export interface McpOverview {
  readonly enabled: boolean
  /** 强制解禁权限：解除受限工具的 allow 锁定，且不再弹出主界面确认框。 */
  readonly unrestricted: boolean
  /** 外部客户端默认工具暴露模式（URL ?mode= 可按会话覆盖）。 */
  readonly exposureMode: McpExposureMode
  /** stopped 未启用；running 正在监听；error 启用了但没能监听（原因见 error）。 */
  readonly state: 'stopped' | 'running' | 'error'
  readonly error: McpFailureView | null
  readonly port: number
  /** Agent 连接的地址。 */
  readonly url: string
  readonly clients: readonly McpClientView[]
  /** 本次运行中最近的调用，新的在前。 */
  readonly calls: readonly McpCallView[]
}

/** http：Agent 直接连本机地址；stdio：Agent 启动工作台自带的桥（只支持本地命令的 Agent）。 */
export type McpTransport = 'http' | 'stdio'

/** absent 未安装；installed 已写入当前的地址与令牌；outdated 写过但地址或令牌已变化。 */
export type McpAgentStatus = 'absent' | 'installed' | 'outdated'

/** ACP 接入方式：native 原生支持 --acp/acp；bridge 使用官方 ACP 桥接包；custom 自定义启动参数。 */
export type AgentAcpMode = 'native' | 'bridge' | 'custom'

/** Agent 的本机 CLI 能力与登记状态。 */
export interface AgentCliView {
  /** 主命令名（如 claude、codex、gemini、agy、copilot、opencode、cursor-agent）。 */
  readonly command: string
  readonly acpMode: AgentAcpMode
  /** 官方桥接包名（仅 bridge 模式有值，如 @agentclientprotocol/claude-agent-acp）。 */
  readonly bridgePackage: string | null
  /** 自动探测到的可执行路径；未找到时为 null。 */
  readonly detectedPath: string | null
  /** 手动填写的自定义可执行路径；为空时回退自动探测路径。 */
  readonly customPath: string | null
  /** 当前生效的可执行路径（优先 customPath，否则 detectedPath）。 */
  readonly resolvedPath: string | null
  /** 最近一次探测到的版本文本；未探测或未检出时为 null。 */
  readonly version: string | null
  /** 是否已标记为编辑器对话可用的 CLI。 */
  readonly marked: boolean
  /** 是否设为编辑器对话默认 CLI。 */
  readonly isDefault: boolean
}

/** 更新某个 Agent 的 CLI 标记、默认项或自定义路径。 */
export interface AgentCliPatch {
  readonly id: string
  readonly marked?: boolean
  readonly isDefault?: boolean
  readonly customPath?: string | null
}

export interface McpAgentView {
  readonly id: string
  /** 产品名，不翻译。 */
  readonly name: string
  readonly transport: McpTransport
  /** 在这台电脑上找到了它（配置目录存在或已探测到 CLI 可执行文件）。 */
  readonly detected: boolean
  readonly status: McpAgentStatus
  /** 写入的配置文件。 */
  readonly configPath: string
  /** 支持本机 CLI 对话时非 null；仅 IDE/桌面宿主为 null。 */
  readonly cli: AgentCliView | null
}

/** 等待用户确认的一次工具调用。 */
export interface McpApprovalView {
  readonly id: string
  readonly tool: string
  readonly risk: McpRisk
  /** 发起调用的 Agent；没有报名称时为 null。 */
  readonly client: string | null
  /** 发起调用时的开发者账号（显示名）；没有登录时为 null。确认前切换了账号，调用不会执行。 */
  readonly account: string | null
  /** 调用参数：键为参数名，值已转成文本（过长时截断）。 */
  readonly args: readonly { readonly key: string; readonly value: string }[]
  readonly createdAt: number
  readonly expiresAt: number
}
