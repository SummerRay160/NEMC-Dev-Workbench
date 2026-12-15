# 工程目录编排与模块边界

> 状态：生效 · 更新：2026-12-15
>
> 配套规则见 [工程规范 §3–§7](../conventions/engineering.md#4-模块与边界)。进程模型与安全基线见 [架构总览](overview.md)。

## 1. 目标

- **按领域划分，不按技术类型堆放。** 目录就是边界：每个包、模块、功能都有唯一的公开出口和明确职责。
- **三条线互不渗透：**
  - 平台字段不出 `nemc-api`；
  - Electron 和 Node 不进渲染进程；
  - 界面元素只来自[组件规范](../ui/design-system.md)。
- **规则交给工具检查。** 依赖方向、循环依赖、文件规模、未使用的代码，都在 `pnpm check` 和 CI 中自动拦截。
- **只建需要的目录。** 没有内容的目录与占位文件不入库。

## 2. 总览

```text
NEMC_Dev_Workbench/
├─ apps/
│  └─ desktop/              Electron 应用（main / preload / renderer / shared / scripts）
├─ packages/
│  ├─ shared/               结果模型、脱敏、纯 JSONC、CRC32 与版本比较。零运行时依赖
│  ├─ plugin-contract/      插件系统零依赖共享契约：清单校验、12 态生命周期、RPC 信封与声明式 UI Schema
│  ├─ nemc-api/             开发者平台客户端。不依赖 Electron、Node 文件系统与界面库
│  ├─ workspace-core/       本地模组工程的纯逻辑：manifest、.mcwb、识别、模板、导入、打包
│  ├─ mc-model-anim-engine/ 跨版本纯 TS 模型与动作核心引擎：场景 IR、能力档案、无 eval Molang、IK/物理端口与 Unbaking、多格式 Codec 与纯几何数据
│  └─ mcp-server/           MCP 协议层：方法分派、本机 Streamable HTTP 传输与 stdio 桥（只依赖 Node 内置模块）
├─ tools/
│  ├─ codegen/              端点目录 → endpoints.gen.ts；端点覆盖统计
│  ├─ lint/                 注释与禁用词体检
│  ├─ brand/                应用图标生成
│  └─ tsconfig.json         工具脚本的类型检查
├─ docs/
├─ .dependency-cruiser.cjs  依赖规则（§7 的可执行版本）
├─ knip.json                未使用代码检查
└─ .github/
```

## 3. 桌面端 `apps/desktop`

### 3.1 `src/shared/`：三端共享的契约

```text
shared/
├─ ipc/
│  ├─ contract.ts      契约表：合并各区的通道 → { 请求类型, 响应类型 } 与事件 → 载荷；WorkbenchBridge 类型
│  ├─ channels.ts      preload 的通道与事件白名单：合并各区的列表，编译期保证与契约表一致
│  └─ areas/           一个区对应一个主进程模块：app、settings、session、marketing、listing、editor、shell、resources、
│                      analytics、income、community、developer、incentive、devdocs、vcs、devpacks、projects、testing、
│                      tools（mcdk、tracy 与 python-env）、review、storage、mcp、updater、studio-editor（含 studio-editor.model-anim.ts）、agent-chat、plugins；每个文件导出 XxxContract、XXX_CHANNELS（有事件时还有事件表）
├─ dto/                跨进程传输的视图模型，按领域分文件；download.ts 为通用的下载进度；plugins.ts 为插件列表/市场/任务/面板视图；studio-editor 模型动作协同 DTO 拆分为
│                      studio-editor.rig.ts、studio-editor.model-anim.ts、studio-editor.model-anim-shared.ts、studio-editor.model-anim-agent.ts 与 studio-editor.model-anim-ops.ts
├─ theme.ts            主题名（dark / light / moss）、跟随系统时的换算
├─ window-chrome.ts    标题栏高度与各主题的原生窗口配色，主进程与渲染进程共用
├─ tool-routes.ts      独立工具窗口（日志、性能分析、编辑器、插件工具窗）的路由，主进程开窗口与渲染进程注册页面共用
├─ analytics-rules.ts  数据分析各页的指标与可选日期范围（与网页端一致），界面的日期选择与 MCP 数据工具的校验共用
├─ log-level.ts        日志行的级别判断（levelsOf 让 Traceback 的后续行随前一行算错误），主进程、日志窗口与 MCP 工具共用
├─ rich-link.ts        富文本链接允许的域名，主进程校验与界面编辑共用
├─ editor-package.ts   编辑页资源包槽位的规则（次类别配置的查找与回退、格式列表、宽高限制），主进程上传校验与界面共用
├─ devpacks-manifest.ts  开发包 `patch.json` 流式扫描器、相对路径安全校验与 128-bit 指纹计算，主进程与工作线程共用
├─ devpacks-version.ts   开发包数字版本号识别、主次系列提取与降序比较，主进程与工作线程共用
└─ test-save.ts        测试存档的纯规则：默认世界设置、再次启动的参数、名称是否重复，界面与 MCP 工具共用
```

只允许放类型和纯常量（及无副作用的纯函数），可以引用 `@workbench/shared` 的类型；不依赖 `electron`、`vue`、`node:*`。只在主进程使用的常量（目录布局、文件名）放在对应模块里，不放在这里。

IPC 契约的约定：

- 通道名为 `<域>:<动作>`；没有请求参数时约定为 `null`，保证可结构化克隆。打开目录的动作统一叫 `open-folder`；只读的查询不用 `update` 一类会被误读为写操作的动词。
- 所有响应都包装成 `Result`，异常不跨越进程边界。失败带 `code` 与可选的 `params`，界面按失败码显示本地化的说明（见 [engineering §8](../conventions/engineering.md#8-错误与结果)）。
- 新增通道：在对应模块的区文件（`areas/<区>.ts`）登记并加入该区的通道列表 → 在模块的 `*.ipc.ts` 中注册路由。新增区时在 `contract.ts` 与 `channels.ts` 中合并它（漏加会在类型检查时报错）。
- 主进程推送事件：在区文件的 `XxxEvents` 登记并加入事件列表 → 模块通过注入的 `publish` 发送（`main/ipc/events.ts`，只发给应用自身的页面）；渲染进程用 `ipc/client.ts` 的 `subscribe` 订阅。
- DTO 一律放在 `dto/`，区文件只引用，不定义。

### 3.2 `src/main/`：主进程

```text
main/
├─ index.ts                入口：带 --mcp-stdio 时启动 stdio 桥（bootstrap-stdio），否则调用 bootstrap()
├─ bootstrap.ts            组合根：设置与窗口、汇总各部分的模块 → 注册 IPC → 打开窗口；应用生命周期
├─ bootstrap-platform.ts   组合根的开发者平台部分：账号会话、网页端功能与营销；读写门槛由会话模块按日志分类生成
├─ bootstrap-local.ts      组合根的本地资源部分：Git 与 GitHub、资源库、项目、开发包、开发测试、模拟审查与存储总览
├─ bootstrap-devtest.ts    组合根的开发测试部分：开发套件、测试存档与日志、性能分析窗口
├─ bootstrap-toolkits.ts   组合根的开发套件部分：MCDK 与 Tracy Profiler 的查找、下载（<存储>/toolkits）与设置；
│                          Python 环境的检测与模块安装
├─ bootstrap-mcp.ts        组合根的 MCP 部分：其他模块的路由（进程内调用）、本机监听、剪贴板与主窗口
├─ bootstrap-editor.ts     组合根的编辑器平台部分：多编辑器窗口池、UtilityProcess 渲染工作进程、文件监听与 studio-editor 模块
├─ bootstrap-plugins.ts    组合根的插件系统部分：自定义协议桥、零 Cookie GitHub 分发、Sidecar、独立插件窗与 plugins 模块
├─ bootstrap-agent-chat.ts 组合根的编辑器 Agent 对话部分：把 ACP 子进程、MCP 凭据、项目目录与编辑器检查点注入 agent-chat 模块
├─ bootstrap-stdio.ts      以 --mcp-stdio 启动时的组合根：不开窗口、不占单实例锁，标准输入输出转发给正在运行的工作台
├─ workers/                独立工作线程 / UtilityProcess 入口（与主进程分离，不阻塞事件循环）
│  ├─ editor-worker.ts         离线 JSON UI 渲染工作进程（调用 @etrnex-studio/jsonui-engine）
│  ├─ plugin-host-worker.ts    插件 Tier 1 UtilityProcess Harness：加载外部插件模块并调度 JSON-RPC
│  ├─ devpacks-worker.ts       开发包 `node:worker_threads` 工作线程入口：版本扫描、目录体积统计与消息分派
│  └─ devpacks-worker-core.ts  开发包 Worker 核心：流式 MD5 校验、路径 containment 校验与跨版本单遍流式复用预检
├─ late-bound.ts           组合根里两个互相需要的模块（项目 ↔ 网页端）：先交出引用，创建完再填上
├─ infra/                  外部系统适配器，不含业务规则
│  ├─ paths.ts                 userData 下的路径
│  ├─ json-store.ts            原子写入的 JSON 持久化；同一文件的写入与读改写排队；内存实现供测试
│  ├─ logger.ts                分级日志，统一脱敏，按天写入 userData/logs
│  ├─ fs-probe.ts              路径是否存在、是否目录、是否文件
│  ├─ fs-tree.ts               目录树的统计、复制、移动与删除，不跟随链接与联接
│  ├─ zip-archive.ts           解压 zip：越界路径、加密、zip64 与超额一律拒绝；额度可在多次解压间共用
│  ├─ archive-install.ts       下载压缩包并安装到 <根>/<名称>（先解到临时目录再改名）
│  ├─ download-file.ts         流式下载：大小上限、SHA256 校验、先写 .part
│  ├─ public-session.ts        公开请求用的无 Cookie 会话分区
│  ├─ public-fetch.ts          公开地址的文本请求：前缀白名单、拒绝重定向、正文上限
│  ├─ response-body.ts         按上限读取响应正文
│  ├─ web-api.ts               受限的外部 JSON 请求（GitHub）：前缀白名单、不带 Cookie、正文上限
│  ├─ image-fetch.ts           下载平台 CDN 上的图片：只限平台图片域名、无 Cookie、限大小与格式
│  ├─ image-url.ts             可交给界面显示的平台图片地址
│  ├─ image-size.ts / image-codec.ts  图片像素尺寸；缩放与重新编码
│  ├─ html-text.ts / rich-html.ts / rich-html-clean.ts  平台 HTML 转纯文本；富文本白名单校验与清洗
│  ├─ write-log.ts             写操作日志的一行文字（端点与结果，不含请求体与凭据）
│  ├─ process-runner.ts        子进程：不经 shell 运行可执行文件，超时与输出上限；流式运行（克隆、安装 Python 模块），可中止
│  ├─ launch-detached.ts       在工作线程里启动独立进程（开发包、VS Code、Tracy）
│  ├─ executables.ts           在 PATH 与常见安装位置中查找可执行文件
│  ├─ free-port.ts / tcp-table.ts  本机空闲端口；本机 TCP 表（netstat，找游戏的 Tracy 监听）
│  ├─ http-listener.ts         只在 127.0.0.1 上监听的 HTTP 服务（MCP）；端口不可用时返回失败
│  ├─ file-dialogs.ts          系统文件对话框；标题按用途键与界面语言取（dialog-titles.ts）
│  ├─ shell-paths.ts           用系统文件管理器打开目录、移到回收站
│  ├─ secret-store.ts          机密的加密存储（safeStorage），只在主进程
│  ├─ platform-session.ts      每账号的持久分区：session.fetch、Cookie 的写入、复制与清理
│  ├─ mcstudio-locator.ts / vscode-locator.ts / vscode-launcher.ts  官方工作站下载目录探测（会话级缓存与并发去重）；查找并启动 VS Code
│  ├─ devpacks-cdn.ts          开发包 GitHub 通道元数据抓取与官方静态 CDN 清单/文件流式 MD5 下载（白名单域名、拒绝重定向）
│  ├─ devpacks-worker-host.ts  开发包 `node:worker_threads` 工作线程宿主：进度转发、任务取消与崩溃重建
│  ├─ blockbench-locator.ts / blockbench-launcher.ts  按标准安装目录、PATH 与系统注册表探测 Blockbench，并通过工作线程无 shell 脱离启动
│  ├─ app-updater.ts           electron-updater 的适配：只在打包后的 Windows 版中创建，不自动下载，不校验安装程序签名
│  ├─ acp-process.ts           ACP 子进程无 shell 启动器：环境变量过滤、PATH 绝对路径校验与 Windows 进程树清理
│  ├─ editor-worker-host.ts    UtilityProcess 托管器：分派 JSON UI 离线渲染请求、超时重启、并发队列上限与崩溃自动拉起
│  ├─ worker-env.ts            UtilityProcess 公共环境变量净化器（剥离 ELECTRON_* 与敏感凭据键），editor 与 plugin Worker 共用
│  ├─ plugin-worker-host.ts / plugin-worker-rpc.ts  插件 Tier 1 UtilityProcess 池、并发与堆上限（--js-flags=--max-old-space-size）、空闲回收、熔断与双向 RPC
│  ├─ plugin-net.ts / plugin-net-stream.ts  插件零 Cookie 会话请求器：net.request 手动重定向、Device Flow 主机白名单注入、401 匿名降级与跨源剥离 Authorization
│  ├─ plugin-sidecar.ts        插件 Tier 2 Sidecar 托管器：基于 process-runner 无 shell 启动，停用/退出时整树终止（taskkill /T /F）
│  ├─ file-watcher.ts          按目录引用计数的文件变更监听：防抖、自写忽略窗口与异常兜底
│  ├─ html-preview-capture.ts  零脚本离屏 HTML 设计稿截图工厂：串行队列、离线无权限分区与全流程超时控制
│  └─ app-info.ts / license-report.ts  应用与运行时版本；构建生成的许可清单
├─ ipc/                    IPC 框架层，与业务无关
│  ├─ router.ts                defineRoute / createIpcRouter：来源校验 → zod 校验 → 调用 → Result；createRouteCaller 在主进程内调用同一批路由（MCP 工具）
│  ├─ events.ts                createPublisher：主进程 → 渲染进程的事件
│  └─ errors.ts                未预期异常 → internal
├─ windows/                窗口工厂与安全策略
│  ├─ app-protocol.ts          应用退出前统一单次注册特权协议（app、nw-plugin、nw-plugin-icon、nw-media）与 app://renderer/ 处理器
│  ├─ plugin-protocol.ts       插件协议处理器：nw-plugin:// 沙箱静态资源与 CSP、nw-plugin-icon:// 光栅图标、nw-media:// 手动 206 Range 流
│  ├─ main-window.ts           主窗口：自绘标题栏 + 原生窗口按钮覆盖层；渲染入口与可信页面判定
│  ├─ tool-window.ts           独立工具窗口的共同部分；log-window.ts、perf-window.ts、plugin-window.ts 由组合根创建
│  ├─ plugin-window.ts         独立插件工具窗（#/tools/plugin/:pluginId/:viewId）工厂与跨窗刷新
│  ├─ editor-windows.ts        多编辑器窗口池：按 windowId 建窗、定向推送事件、支持合页/分页与未保存关闭拦截
│  ├─ window-theme.ts          原生窗口随主题换色；跟随系统时监听系统深浅色
│  ├─ quit-guard.ts            退出应用前检查运行中的开发测试与插件长任务：主窗口可用时推送 app:quit-confirm 由应用内弹窗确认，不可用时退回系统对话框兜底
│  ├─ security.ts              窗口共用的网页偏好、外链白名单、主帧与子帧（will-frame-navigate）导航拦截、权限策略、打包后的菜单
│  └─ login-window.ts / login-navigation.ts  官方登录窗口（独立分区、无 preload）与它的导航白名单
└─ modules/                业务模块，一个领域一个目录
   ├─ app/                     应用信息、许可清单、打开外链
   ├─ settings/                应用设置
   ├─ updater/                 应用内更新：状态、检查（启动后按设置检查一次）、下载与重启安装；electron-updater 经端口注入，
   │                           状态经 updater:changed 推送；检查与下载的失败只是 error 状态（[发布流程 §5](../dev/release.md#5-平台)）
   ├─ session/                 平台登录、多账号、会话状态；gate.service 为平台读写门槛，按日志分类生成并注入网页端与营销
   ├─ marketing/               平台功能页：推广位、周末秒杀、批量赠送、活动；门槛由 session 注入
   ├─ webapp/                  网页端其余功能：子目录与 IPC 区一一对应（shell、listing、editor、resources/{combo,lobby,persona}、
   │                           analytics、income、community、developer、incentive）；根目录放 webapp.context（依赖与端口）、
   │                           webapp.schema（平台 ID 校验）、webapp.approve 与两个供项目模块使用的下载器
   ├─ devdocs/                 开发文档：读取官网公开文档的目录与正文（转成 Markdown），全文搜索（官网接口），缓存与收藏
   ├─ git/ · github/           系统 Git 的检测与调用（ADR-0015）；GitHub 授权与远程仓库（ADR-0016）
   ├─ library/                 资源库：位置、清单、分类目录（§10）
   ├─ storage/                 存储根目录（默认资源库）的位置、占用、迁移与清理；测试数据经 testing 的端口统计
   ├─ devpacks/                开发包（开发版客户端）的通道检查、在线下载、后台扫描校验与安全清理（§10）
   ├─ projects/                项目登记、新建、导入、外观、关系、绑定、打包与推送（§10）：根目录为服务、IPC、端口、索引与标记；
   │                           create/（新建与导入）、info/（信息、外观、Git）、packaging/（打包、推送的 UUID、绑定与
   │                           重新生成 UUID）、world/（世界与包列表）、relations/（前置关系）
   ├─ mcdk/ · tracy/           开发套件：MCDK 的查找、下载与设置；Tracy Profiler 的查找、下载与启动
   ├─ python-env/              开发套件：模拟审查的 Python 环境（用户自己的 Python 2.7 与其中的模块）的检测、设置与模块安装
   ├─ review/                  模拟审查（[模拟审查](review.md)）：按推送的方式打包到临时目录、解压、调用 workspace-core 的检查、
   │                           运行随应用发布的 Python 启动脚本（resources/review/），保存上次结果；项目与 Python 环境经端口注入
   ├─ mcp/                     MCP 服务（[MCP 服务](mcp.md)）：设置与令牌、权限、调用确认与记录、启停监听；tools/ 为工具定义（按分组分为 projects/、studio-ui/、studio-anim/、testing/、platform/、data/），
   │                           mcp.plugins.ts 为插件动态 MCP 工具适配器与隔离围栏；经进程内的 IPC 路由完成工作；agents/ 把服务写进各 Agent 的用户级配置并探测本机 CLI
   ├─ plugins/                 插件系统（[插件系统](plugins.md)）：根目录为服务、核心上下文、IPC、端口与视图映射；
   │                           lifecycle/（12 态状态机、兼容性、安装来源与安装/卸载/回滚用例）、storage/（路径解析、控制面状态、不可变版本目录、kv 存储与 shared/ 暂存防覆写）、
   │                           runtime/（Worker 池管理、RPC 桥、节流任务中心、声明式面板桥与项目元素资产轻量扫描 `project-assets.ts`）、market/（静态市场索引、GitHub Releases 直连、本地压缩包/dev-dir 侧载与光栅图标缓存）、
   │                           integrations/（TestingPluginsPort、McpPluginsPort 与 StudioEditorPluginsPort 适配层）
   ├─ agent-chat/              编辑器共用 ACP 对话：基于官方 SDK 管理每窗口热会话（按编辑域绑定 MCP 作用域并在切域时淘汰重建）、只读鉴权策略、消息脱敏、多窗历史互斥与定向流式推送
   ├─ studio-editor/           编辑器平台（[编辑器平台](studio-editor.md)）：windows/（多窗口合页分页与同项目约束）、sessions/（编辑会话、JSON UI 与草稿提案、检查点、源控件穿透、渲染进程双向 RPC 桥 `sessions/sessions.rpc.ts`，以及 `sessions.registry.ts` / `sessions.open.ts` / `sessions.draft.ts` / `sessions.node-preview.ts` / `sessions.agent.ts` / `sessions.source.ts` / `sessions.state.ts` / `sessions.records.ts` / `sessions.preview.ts` / `sessions.extras.ts`）、
   │                           anim-ops/（会话列举/检视/FBIK/物理/时间轴/骨架与离线动作批量编辑用例 `anim-ops.sessions.ts` / `anim-ops.inspect.ts` / `anim-ops.ik.ts` / `anim-ops.pose.ts` / `anim-ops.physics.ts` / `anim-ops.physics-tracks.ts` / `anim-ops.timeline.ts` / `anim-ops.timeline-events.ts` / `anim-ops.rig.ts` / `anim-ops.rig-props.ts` / `anim-ops.service.ts`）、audio/（项目音频扫描与导入 `audio.ops.ts` / `audio.defs.ts`）、model-anim/（路由与校验 `model-anim.ipc.ts` / `model-anim.schema.ts` / `model-anim.agent-schema.ts`，预览载体、贴图侧车、内置虚拟人偶会话 `model-anim.virtual.ts` 与挂载动画编排 `model-anim.context.ts` / `model-anim.diff.ts` / `model-anim.draft.ts` / `model-anim.load.ts` / `model-anim.preview-rig.ts` / `model-anim.save.ts` / `model-anim.scene.ts`）、rig-meta/（骨架装配元数据、弯折导出与战斗帧 `rig-meta.store.ts` / `rig-meta.bend-export.ts` / `rig-meta.combat.ts`）、textures/（解码纹理缓存与像素读写 `textures.ops.ts` / `textures.bind.ts` / `textures.model.ts`）、
   │                           mockup/（零脚本 HTML 视觉设计稿净化与控件合成）、assets/（资产扫描、符号链接逃逸校验、实体短名解析、字库贴图与异步 PNG 编码）
   └─ testing/                 开发测试（[开发测试](dev-testing.md)）：根目录为共用的端口、上下文、路径、ID、存档记录与运行控制（testing.control）；
                               saves/（存档与启动；worlds/ 为快照与写回项目世界）、logs/（实例登记表与日志）、inspect/（调试工具与性能分析）、
                               storage/（项目的测试数据位置与给存储总览的端口）
```

模块内部结构，以 `settings/` 为例：

```text
modules/settings/
├─ index.ts                  对外出口：createSettingsModule(deps) → { service, routes }
├─ settings.service.ts       用例逻辑（依赖通过参数注入）
├─ settings.ipc.ts           IPC 路由：schema + 调用 service
├─ settings.schema.ts        zod schema
└─ settings.service.test.ts
```

文件超过约 12 个时按子领域分子目录（如 `testing/`、`webapp/`）。子目录有自己的 `index.ts`（第一行写职责），同一模块的其他子目录经它导入。文件名为 `<子域>.<角色>.ts` 或 `<子域>.<部分>.ts`，子域即所在目录名（模块根目录的子域为模块名），不出现三段式。

分层与调用方向：

```mermaid
flowchart LR
  R[渲染进程] -- invoke --> RT[ipc/router.ts]
  RT --> I["modules/x/x.ipc.ts<br/>校验 · 调用"]
  I --> S["modules/x/x.service.ts<br/>用例 · 视图映射"]
  S --> P["@workbench/* 包"]
  S -. 构造参数注入 .-> INF[infra/* · windows/*]
```

- `*.ipc.ts` 只做三件事：声明 schema、调用 service、返回 Result。不写业务分支，也不做视图清洗与结果映射（`htmlToText`、`safeImageUrl`、`cleanRichHtml` 等放在 service）。只把平台客户端的结果原样透传的路由可以经门槛直接调用。
- `*.service.ts` 的依赖全部通过工厂参数传入，不 `import 'electron'`，可以在 Vitest 中用假实现测试。
- 模块之间不互相导入。需要协作时，在组合根中把 A 的 service（或它的一部分）作为端口传给 B；真正互相需要的两个模块用 `late-bound.ts` 显式延后，不用可变变量补引用。
- 除组合根外不保留模块级的可变状态；窗口实例、缓存等由组合根创建的工厂持有。
- `infra/` 和 `windows/` 是主进程中仅有的两个可以 `import 'electron'` 的地方。
- infra 的注入规则：模块在运行时可以直接使用纯函数与文件读写的 infra（`fs-probe`、`fs-tree`、`json-store`、`zip-archive`、`archive-install`、`html-text`、`rich-html`、`rich-html-clean`、`image-url`、`write-log`）；子进程、网络、对话框、系统壳等有副作用的能力一律经端口注入，模块只导入它们的类型。dependency-cruiser 的 `main-modules-infra-injected` 检查这一条。

### 3.3 `src/preload/`

```text
preload/
├─ index.ts      暴露 window.workbench.invoke；只放行白名单中的通道
└─ index.d.ts
```

新增 IPC 通道时不需要改 preload。

### 3.4 `src/renderer/src/`：渲染进程

```text
renderer/src/
├─ main.ts                装配 Vue、Pinia、Router、i18n；先读设置再挂载，首帧即为保存的主题
├─ app/
│  ├─ App.vue             全局 provider：主题、语言、消息、对话框
│  ├─ router.ts           只汇总 features/*/routes
│  └─ route-meta.d.ts     路由元信息类型
├─ theme/
│  ├─ tokens.ts           设计 token → Naive 主题（naiveTheme）与 --nw-* CSS 变量（applyTheme）
│  ├─ themes/             各主题配色：dark.ts（键名基准）、light.ts、moss.ts、palettes.ts；theme/ 是唯一允许出现色值的地方
│  └─ global.css          基础重置、全局动效类与页内查找的高亮（`motion-guard.test.ts` 静态守卫折叠动效规则）
├─ i18n/
│  ├─ index.ts            vue-i18n 实例；MACHINE_TRANSLATED 列表
│  ├─ locales/            zh-CN（源语言）、en-US（机器翻译，未经人工复审），按功能分文件
│  └─ *.test.ts           各语言键一致、无空文本、无保留字符；失败码与 MCP 工具都有对应文案
├─ layouts/               AppShell、TitleBar、SideNav、PageLayout、QuitConfirmDialog、UpdateChangelogDialog；nav.ts 为侧栏数据，app-api.ts 为退出确认与外链调用，changelog-markdown.ts 为更新日志渲染，use-account-menu.ts 为账号下拉，
│                         use-update-notice.ts 为更新日志弹窗触发与后台下载完成提醒
├─ components/            在组件规范中登记过的共享组件
│  ├─ base/               与业务无关：AppDialog、AsyncReveal、CardTitle、CollapsibleCard、EmptyState、FilterChip、HelpTip、
│  │                      InfoRows + InfoRow、LoadingSkeleton、LogTail、MarqueeText、OptionCard、PageHeader、StatCard、StatusDot、TranslationNotice、
│  │                      TrendChart、icons/；chart-scale、format-bytes、table-width、use-virtual-grid
│  └─ domain/             业务组件：ImageField + ImageCropper、ItemThumb、McpApprovalDialog、MediaPreview、PlaceholderButton + placeholder-media、
│                         PluginAssetGrid、PluginIcon、PluginProjectCard、PluginProjectPicker、ProjectCover、SessionStateTag、TaskActivityPill、UploadSlot、WeekCalendar、game-mockup/（游戏画面示意）、rich/（富文本）
├─ features/              功能域，一个页面族一个目录：home、projects、listing（含编辑页与资源页）、feedback、messages、
│  │                      marketing、analytics、income、incentive、rank、developer、devdocs、devpacks、mcp、plugins、logs（独立窗口）、
│  │                      studio-editor（独立编辑器窗口）、settings、login、accounts
│  └─ <feature>/
│     ├─ index.ts             对外出口：routes
│     ├─ routes.ts
│     ├─ <feature>-api.ts     本功能对主进程的调用
│     ├─ views/               路由页面，只负责组合（plugins/ 下包含 PluginsView、PluginSidebarPageView、PluginToolWindowView）
│     ├─ components/          仅本功能使用的组件；plugins/ 下包含 PluginCardItem、PluginDetailPanel、PluginDetailOverview、PluginInstallDialog、PluginMarketTab、PluginSourceTab；studio-editor/ 下按子域划分为 views/（EditorWindowView.vue、editor-window-tabs.ts、editor-window-rpc.ts）、components/（含 plugin-slots.ts、PluginEditorHost.vue、PluginDockTabs.vue）、agent/（AgentChatPanel.vue、adapter/、components/、markdown/、modals/、session/）与 editors/：jsonui/（canvas/ + math/、inspector/ + sections/、rendering/、tree/）与 model-anim/（components/ + {outliner,popovers,texture}/、composables/ + {ik,pointer,rig,session,timeline,viewport-eval,viewport-runtime}/、display/、gizmo/、inspector/、physics/ + sim/、rendering/ + {encoders,nodes,shaders}/、rig/、state-machine/、texture-inspector/、timeline/ + {dope-sheet,effects,graph}/、viewport/ + {ik,motion-trail}/、model-anim-agent-adapter.ts）
│     ├─ composables/         use-*.ts：本功能的状态与逻辑
│     └─ <feature>.store.ts   只有状态需要跨视图共享时才建
├─ domains/               跨功能共享的业务模块（ADR-0027）：出现第二个使用者的业务逻辑连同弹窗与主进程调用一起放这里
│  ├─ listing/            上架管理的主进程调用（listing-api）、文案格式化、价格规则；actions/ 为组件操作的显隐规则（row-actions）、
│  │                      各动作的流程与弹窗（ListingDialogs、dialogs/）、行操作按钮 RowActions 与按 ID 读取上架行（use-component-rows）。
│  │                      上架管理页与项目平台页共用
│  └─ plugins/            插件共享宿主（plugins-api.ts、use-plugin-view-panel.ts、PluginViewHost.vue、PluginAttributionBar.vue、DeclarativePluginView.vue、DeclarativeNodeView.vue、
│                         DeclarativeFormNode.vue、DeclarativeProjectBridge.vue、PluginSandboxFrame.vue）；插件中心、独立侧栏视图、独立工具窗、项目详情插件标签页与 Studio 编辑器共用
├─ composables/           跨功能复用的组合式函数：use-request（请求、加载状态与失败提示；失败码查本地化说明）、use-confirm（二次确认）、use-placeholders（一键生成占位素材）、use-height-tween
├─ lib/                   无业务含义的纯函数：date-format（日期与时间的显示）、collapse-transition（折叠高度过渡钩子）
├─ stores/                跨功能的全局状态：settings、session（账号、会话、登录进度）、badges（侧栏提醒）、devpacks（侧栏的开发包提示）、plugins（已安装插件、侧栏页面投影 `sidebarPages`、活跃长任务与视图状态）、item-briefs（组件图标、类别与状态）、mcp-approvals（等待确认的 Agent 调用）、updater（应用内更新的状态）
├─ ipc/
│  ├─ invoke.ts           类型化的 invoke；只有各功能的 *-api.ts 与 stores 可以导入
│  └─ client.ts           类型化的 subscribe（主进程推送的事件）
└─ assets/
```

- 只有各功能的 `*-api.ts` 与 `stores/` 调用 `invoke`（dependency-cruiser 的 `renderer-invoke-only-in-api` 检查）；视图与组合式函数经它们访问主进程。
- 功能之间不互相导入。出现第二个使用者时，再提升到 `components/`、`stores/` 或 `domains/`（带流程、弹窗与主进程调用的业务逻辑）。跨功能的跳转只经路由。
- `domains/` 不导入 `features/`，各领域之间互不导入，`components/` 不导入 `domains/`（dependency-cruiser 的 `domains-not-features`、`domains-isolated`、`components-are-presentational`）。
- `components/` 是纯展示层：数据从 props 进，事件从 emit 出，不导入 `features/`、`stores/`、`ipc/`。
- 不为改名而包装 Naive 组件，只在绑定了语义时才封装。

### 3.5 `scripts/`：构建插件

```text
scripts/
├─ license-collector.ts      收集实际打包的依赖许可，生成 third-party-licenses.json；不合规则构建失败
├─ license-policy.ts         许可白名单与 SPDX 表达式判定
└─ license-policy.test.ts
```

只在 `build` 时运行。开发模式下渲染进程不打包，没有清单，"关于"页会提示清单不完整。

## 4. 工作区包

### 4.1 `packages/shared`

```text
src/
├─ index.ts
├─ result.ts            Result / Failure：ok、rejected、unauthenticated、unknown、invalid、internal
├─ redact.ts            文本、请求头、URL 的脱敏
├─ cookie-header.ts     Cookie 请求头文本解析（渲染进程预览与主进程登录共用）
├─ session-cookies.ts   平台会话 Cookie 的名称与必需项
├─ project-kinds.ts     项目类型档案：各类型的包位置、上传包结构、导出格式、平台资源类别等（项目模型 §7.1）
├─ crc32.ts             纯 TypeScript CRC32 校验与查表（供主进程 PNG 与渲染进程 APNG 编码共用）
├─ jsonc/               零 Node 依赖的 JSONC 解析、Span 定位局部改写（含重叠校验与注释安全插入）与安全读取
└─ version.ts           点分数字版本的比较
```

零运行时依赖。主进程、preload、渲染进程与所有包都可以引用。

### 4.2 `packages/nemc-api`

```text
src/
├─ index.ts                唯一出口
├─ client.ts               createNemcClient：组合 transport、审批登记处与各领域服务
├─ platform.ts             平台地址、会话 Cookie 域与续期时长、登录窗口白名单等常量
├─ transport/
│  ├─ transport.ts         注入的 fetch、超时、HTTP 状态与包络映射；相对基址解析，拒绝换协议、换域名、越出基址的地址，去掉片段
│  ├─ envelope.ts          {status, msg, data} 的解析
│  ├─ read-cache.ts        读请求的合并与缓存（平台常量、配置、users/me；组件详情不缓存）
│  └─ review-guard.ts      审核类请求的识别（第二层门禁）：按最终地址解码后的路径段判断，拒绝编码的分隔符与点段
├─ approval/approval.ts    一次性审批凭证，绑定（渠道, 组件, 动作）
├─ endpoints/
│  ├─ endpoint.ts          端点类型
│  ├─ catalog.json         网页端端点目录（静态审计得到的事实数据）
│  ├─ endpoints.gen.ts     生成物，不手改
│  └─ studio.ts            网页端不调用、单独定义的端点（组件资源包下载）
├─ mapping/read.ts         mapper 共用的收窄函数（readString、readNumber 等）与分页类型
├─ files/filepicker.ts     filepicker：取令牌、multipart 上传、上传凭证（body + 签名）
├─ domains/                类型化领域服务，一个领域一个目录：identity、site-config、agreements、listing、editor、resources、
│  │                       analytics、income、community、developer、incentive、coupons、promotion、flash-sale、batch-gift、activities
│  └─ <域>/                <域>.service.ts · <域>.mapper.ts · <域>.types.ts · <域>.demo.ts · 测试
├─ demo/                   演示平台：按端点路径应答各领域的 *.demo.ts；子路径 @workbench/nemc-api/demo
└─ testing/                mock 传输；子路径 @workbench/nemc-api/testing，只供测试使用
```

- 不依赖 `electron`、`node:fs` 与界面库。文件以 `Blob` / `ReadableStream` 传入，主进程、MCP 和测试共用同一套客户端。
- 平台原始字段只出现在 `*.mapper.ts`、`endpoints/` 与演示数据 `*.demo.ts`。
- 演示平台不访问网络，只在内存中应答；每个实例一份独立状态，写操作只改变这份状态（ADR-0010）。
- 不负责会话与 Cookie 的保存（由注入的 `fetch` 所在的环境负责），也不包含界面逻辑。
- 审批凭证本身不含秘密：能否通过取决于它是否由同一个登记处签发且尚未使用，伪造的同形对象无法通过 `consume`。

### 4.3 `packages/workspace-core`

```text
src/
├─ index.ts
├─ ports.ts       只读文件访问的端口（FileSystemPort），实现由调用方注入
├─ project/       项目识别（工作台项目 / 包 / MC Studio 作品）、状态检查、跨平台目录名、Node 文件系统实现
├─ manifest/      带注释 JSON 的读取（重导出 `@workbench/shared` 的 `jsonc`/`json-span`/`json-read` 保持兼容）、manifest 解析与按包类型分类；按位置改写依赖、header 与 UUID（保留键序与注释）
├─ config/        .mcwb 目录布局、workbench.json 的读写与校验（关联、外观、推送设置）、字段上限、项目 ID 的生成与格式
├─ templates/     新建项目的文件模板（纯文件生成，不依赖官方编辑器）：包（pack-files，“添加包”也用）、新世界与包列表（world-files）
├─ world/         level.dat：小端 NBT 的完整读写（nbt）、摘要、修改与新建（level-dat、level-defaults）
├─ packs/         包列表文件 world_*_packs.json 的合并与同步
├─ mcstudio/      MC Studio 作品的扫描与 work.mcscfg 的读取
├─ import/        导入：按跳过规则列出要复制的文件、安全复制、由来源生成 workbench.json
├─ packaging/     打包：按类型档案的上传包结构收集文件（含空目录）、zip 写入、按组件的 UUID 改写表
└─ review/        模拟审查的纯逻辑：规则表与出处、各阶段检查、包的识别与路径映射、白名单、差异表、启动脚本的配置与输出
```

- 只依赖 Node 内置模块（`node:fs/promises`、`node:path`、`node:crypto`、`node:zlib`）与 `@workbench/shared`，不运行子进程；Git、解压等能力在主进程。测试在系统临时目录中生成夹具。
- 项目之间的关系（前置）的求值在主进程 `modules/projects/relations/projects.relations.ts`。
- manifest 一律按位置改写，不重新序列化：键序、注释与缩进保持不变。

### 4.4 `packages/mcp-server`

```text
src/
├─ protocol.ts    JSON-RPC 消息、错误码与支持的协议版本
├─ server.ts      方法分派：initialize、ping、tools/list、tools/call；工具列表与调用由使用方注入
├─ sessions.ts    会话表（上限 32，淘汰最久未用的；没有通知流且闲置 30 分钟的自动结束）与通知流
├─ stdio-bridge.ts / bridge-upstream.ts  stdio 桥：按行转发到本机服务，离线时代答并重连
├─ http.ts        Streamable HTTP：路径、Host、Origin 与令牌的校验，POST 回复 JSON，GET 通知流，DELETE 结束会话
└─ tools.ts       工具描述与结果（textResult、errorResult）
```

只依赖 Node 内置模块（dependency-cruiser 的 `mcp-server-is-protocol-only`），不知道有哪些工具。工具、权限与调用确认在桌面端主进程的 `modules/mcp`（[MCP 服务](mcp.md)、[ADR-0020](../project/decisions/0020-mcp-in-app-http.md)）。

约束（详见[平台安全规则](../conventions/platform-safety.md)）：不提供任意 HTTP 请求工具；游戏内执行代码与 MCDK 工具调用仅作用于本机测试实例；工具输出不含 Cookie、令牌、文件签名；平台写入与受限高风险工具默认每次由主窗口确认，仅在用户主动经冷静期开启“强制解禁权限”后才允许放开。

### 4.5 `packages/mc-model-anim-engine`

```text
src/
├─ index.ts      唯一公开出口
├─ ir/           版本中立场景 IR（BoneGroup/Cube/Mesh/Armature/Locator/NullObject/TextureMesh/BoundingBox、DisplaySlot[9]、TextureResource、AnimationClip、AnimationController、RigPhysicsMeta 与快照 Diff）与空节点判定
├─ profile/      ModelFormatProfile（35+ 能力位）与 8 个预置格式档案（Bedrock 与 Java 槽位）
├─ animation/    动画求值与编辑内核（贝塞尔/欧拉角解缠/多层叠播/控制器运行时/骨骼匹配诊断与短名自动映射）
├─ rig/          标准玩家参考模型程序化生成、Auto-Rig、运动学诊断（`kinematics-diagnostics.ts`）、双轨躯干/肢体弯折（`bend/`）、战斗站姿基准、侧车与姿态库校验（`meta/rig-pose-validate.ts`）与 5 态战斗帧导出格式化
├─ ik/           解析 2-Bone IK、Swing-Twist 限位投影与零堆分配全身 FBIK（含上胸协同牵引 `FbikChestPullConstraint`）
├─ physics/      与第三方物理库隔离的纯 TS 物理端口契约（`PhysicsWorldPort`）、抛物线弧顶逆向瞄准、姿态连续空间切换与次级弹簧链（不含 `@dimforge/rapier3d-compat`）
├─ unbake/       密集物理采样轨道的连续欧拉解缠、保留碰撞反弹尖峰的 RDP 抽稀与 Clamped Bezier 切线拟合
├─ molang/       CSP 安全纯 TS 无 eval 词法/AST 解析与求值器（q.*/v.*/t.*/c.*/math.*、短路/多语句 return、invertMolang 与变量提取）
├─ math/         四元数/ZYX·XYZ 欧拉角/矩阵、前向运动学（`scene-fk.ts`）、Bezier/Catmull-Rom 曲线、Box UV/Per-Face UV 展开与旋转枢轴补偿
├─ codec/        Bedrock（.geo.json 1.8–1.21.110、.animation.json 含 JSONC Span 保留式写回、animation_controllers、.entity.json、attachables）、.bbmodel 与 Java（java_block 32 层 parent/环路检测、java_modded_entity、geckolib4、player_animator）编解码
└─ render-data/  纯 TypedArray 几何构建（Cube 24 顶点/Box UV/mirror/inflate/stretch/退化保护、DQS 连续细分体素蒙皮、Mesh 蒙皮、TextureMesh Alpha 轮廓挤出），不导入 three
```

仅依赖 `@workbench/shared` 与纯 TypeScript 标准库（ES2023），零 Electron、Vue、Naive UI、Pinia、Three.js、`@dimforge/rapier3d-compat` 与 Node 内置模块依赖（dependency-cruiser 的 `mc-model-anim-engine-boundary` 与 `mc-model-anim-engine-no-node`），主进程与渲染进程均可直接导入公开出口；Rapier3D WASM 适配器由桌面端 `renderer/src/features/studio-editor/editors/model-anim/physics/` 按 `PhysicsWorldPort` 隔离实现。

### 4.6 `packages/plugin-contract`

```text
src/
├─ index.ts                         唯一公开出口
├─ dto.ts                           冻结跨端共享 DTO（ProjectSnapshot、TestInstanceInfo、TaskUpdate、PluginIconSpec 等）
├─ lifecycle.ts                     12 态生命周期常量（PLUGIN_STATES）、三层运行时（PLUGIN_TIERS）与权限/信任等级枚举
├─ manifest.ts / manifest-validate.ts / manifest-contributes-validate.ts  清单类型与零依赖运行时校验器（validatePluginManifest）
├─ rpc.ts                           版本化 JSON-RPC v1 信封（PluginRpcRequest / Response / Event）与宿主回调能力集类型
├─ ui-schema.ts / ui-schema-validate.ts  Declarative UI v1 有限节点联合类型与校验器（阻断 HTML/script 注入）
└─ validate-helpers.ts              无外部依赖基础类型收窄辅助
```

零外部运行时依赖与零 `node:*` 导入（dependency-cruiser 的 `plugin-contract-is-leaf`），供主进程、UtilityProcess、渲染进程及外部插件工程共用。

## 5. `tools/`

```text
tools/
├─ codegen/
│  ├─ generate-endpoints.ts      catalog.json → endpoints.gen.ts；--check 只比对（pnpm check 使用）
│  ├─ import-legacy-catalog.ts   一次性脚本：从旧项目的端点表导入数据
│  └─ endpoint-coverage.ts       端点覆盖统计 → packages/nemc-api/endpoint-coverage.md；--check 只比对
├─ lint/
│  ├─ check-comments.ts          注释体检（engineering §1「注释」）；--stats 输出基线
│  ├─ check-wording.ts           禁用词体检，词表在不入库的 .local/forbidden-words.txt
│  ├─ collect-text.ts            从源码提取注释与字符串字面量
│  └─ tracked-files.ts           已入库与将要入库的文件列表
├─ brand/
│  ├─ icon-design.ts             正式图标的设计数据：三个面的像素图、配色与等距投影
│  ├─ raster.ts                  光栅化（超采样抗锯齿）与 PNG、ICO 编码
│  └─ icon.ts                    生成 SVG、各尺寸 PNG 与 Windows 多尺寸 ICO（pnpm brand:icon）
└─ tsconfig.json
```

脚本直接用 Node 26 运行 TypeScript（类型擦除），不需要额外的构建步骤。

端点代码生成只接受网页前端静态审计得到的路径表达式：字符串字面量、位置参数 `e`/`t`/`n`/`i`，以及 `+`、`?:`、`||` 和括号。出现其他内容时拒绝生成，避免把任意代码写进产物。拼进路径的参数一律经 `encodeURIComponent` 编码，作条件的参数不编码；参数本身带斜杠的几个数据分析端点登记在 `PATH_FRAGMENTS` 白名单里，按段编码。

## 6. 测试与夹具

| 类型     | 位置                             | 工具                                     |
| -------- | -------------------------------- | ---------------------------------------- |
| 单元测试 | 与源码同目录，命名为 `*.test.ts` | Vitest                                   |
| 脱敏夹具 | 测试旁的 `__fixtures__/`         | 人工检查后入库                           |
| 文件系统 | 系统临时目录中生成，结束后删除   | Vitest（`workspace-core`、主进程 infra） |

`pnpm test` 运行全部包的单元测试；单个包用 `pnpm --filter <包名> test`。

## 7. 依赖规则总表

由 `.dependency-cruiser.cjs` 在 `pnpm check` 中检查，违反即失败。

| 来源                                   | 允许导入                                                                                                                                                          | 禁止导入                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared`（测试除外）          | 只有类型与同目录源码                                                                                                                                              | Node 内置模块、任何工作区包、任何第三方运行时包                                                                                                     |
| `packages/plugin-contract`（测试除外） | 只有类型与同目录源码                                                                                                                                              | Node 内置模块、任何工作区包、任何第三方运行时包（`plugin-contract-is-leaf`）                                                                        |
| `packages/nemc-api`                    | `shared`                                                                                                                                                          | `electron`、`node:fs`、`vue`、`naive-ui`、`pinia`、`workspace-core`、`apps/*`                                                                       |
| `packages/workspace-core`              | `shared`                                                                                                                                                          | `electron`、`vue`、`naive-ui`、`pinia`、`nemc-api`、`apps/*`                                                                                        |
| `packages/mc-model-anim-engine`        | `shared`                                                                                                                                                          | `electron`、`three`、`@types/three`、`@dimforge/rapier3d-compat`、`vue`、`naive-ui`、`pinia`、`apps/*`、其他工作区包、Node 内置模块（`core`）       |
| `packages/mcp-server`（测试除外）      | 只有 Node 内置模块与类型                                                                                                                                          | 任何工作区包、任何第三方运行时包                                                                                                                    |
| `nemc-api/src/testing`                 | —                                                                                                                                                                 | 只能被 `*.test.ts` 引用                                                                                                                             |
| `desktop/src/shared`                   | `@workbench/shared`、`@workbench/plugin-contract`；`dto/` 可 `import type` `@workbench/nemc-api`                                                                  | `electron`、`vue`、`naive-ui`、`node:*`、其他工作区包、`main`/`preload`/`renderer`；`shared/ipc/` 不直接导入 `nemc-api`（`desktop-shared-is-pure`） |
| `desktop/src/main`                     | 包的公开出口、`src/shared`                                                                                                                                        | `src/renderer`、`src/preload`                                                                                                                       |
| `main/infra`                           | Node 内置、包、`src/shared`                                                                                                                                       | `modules/`、`windows/`、`ipc/`、`bootstrap*`                                                                                                        |
| `main/workers`                         | Node 内置、包、`src/shared`                                                                                                                                       | `electron`、`modules/`、`windows/`、`ipc/`、`bootstrap*`                                                                                            |
| `main/modules/A`                       | 自身、`ipc/`、包；`infra/` 与 `windows/` 的类型，以及允许的纯函数/文件读写 infra                                                                                  | 其他模块；`electron`；`windows/`、`bootstrap*` 与有副作用 infra 的运行时导入                                                                        |
| `desktop/src/preload`                  | `electron`、`src/shared`、`@workbench/shared`                                                                                                                     | `node:*`、其他工作区包、`main` / `renderer`                                                                                                         |
| `desktop/src/renderer`                 | `vue`、`naive-ui`、`pinia`、`vue-i18n`、`three` 等界面/渲染库、`src/shared`、`@workbench/shared`、`@workbench/mc-model-anim-engine`、`@workbench/plugin-contract` | `electron`、`node:*`、除 `shared`、`mc-model-anim-engine` 与 `plugin-contract` 外的其他工作区包、`main` / `preload`（`renderer-boundary`）          |
| `renderer/features/A`                  | `components/`、`domains/`、`stores/`、`ipc/`、`i18n/`、`layouts/`、`theme/`                                                                                       | `features/B`                                                                                                                                        |
| `renderer/domains/A`                   | `components/`、`composables/`、`stores/`、`lib/`、`ipc/`（经 `*-api.ts`）、`i18n/`                                                                                | `features/`、`domains/B`                                                                                                                            |
| `renderer/components`                  | `theme/`、`i18n/`、`src/shared` 的类型                                                                                                                            | `features/`、`domains/`、`stores/`、`ipc/`                                                                                                          |
| `renderer` 共享层（`layouts/` 等）     | `components/`、`domains/`、`stores/`、`ipc/`、`i18n/`、`theme/`、`lib/`                                                                                           | `features/`（路由汇总只在 `app/router.ts`）                                                                                                         |
| `renderer` 中的其他文件                | `ipc/client.ts`（订阅事件）                                                                                                                                       | `ipc/invoke.ts`（只有 `*-api.ts` 与 `stores/` 可以导入）                                                                                            |
| 所有代码                               | 包的公开出口与允许的子路径桶（`mc-model-anim-engine/src/*/index.ts`、`nemc-api/{demo,testing}`）                                                                  | `packages/x/src/...` 未声明深层路径；循环依赖；无法解析的导入（未声明的依赖）；孤立文件                                                             |

## 8. 守护工具

`pnpm check` 依次运行以下检查，CI 运行同一组：

| 检查               | 命令                                                  | 内容                                                                                |
| ------------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 代码规则与规模     | `pnpm lint`                                           | ESLint：文件与函数规模、复杂度、模板中的裸文本（`vue/no-bare-strings-in-template`） |
| 注释与禁用词       | `pnpm lint:comments`、`pnpm lint:wording`             | `tools/lint/`                                                                       |
| 格式               | `pnpm format:check`                                   | Prettier                                                                            |
| 类型               | `pnpm typecheck`                                      | 各包与 `tools/`                                                                     |
| 生成物             | `pnpm codegen:check`、`pnpm coverage:endpoints:check` | 端点代码与覆盖报告与目录一致                                                        |
| 依赖方向           | `pnpm deps:check`                                     | dependency-cruiser，规则见 §7                                                       |
| 未使用的代码与依赖 | `pnpm knip`                                           | knip                                                                                |
| 单元测试           | `pnpm test`                                           | Vitest                                                                              |

阈值与规则说明见[工程规范](../conventions/engineering.md)。

## 9. 技术选择

| 事项           | 选择                                                  |
| -------------- | ----------------------------------------------------- |
| 边界检查工具   | dependency-cruiser 18 + knip 6                        |
| IPC 运行时校验 | zod 4                                                 |
| 规模阈值       | 工程规范 §5                                           |
| 主进程日志     | 自写薄封装（`main/infra/logger.ts`）                  |
| 窗口标题栏     | 自绘无边框，加原生窗口按钮覆盖层（`titleBarOverlay`） |
| Git            | 系统已安装的 Git（ADR-0015）                          |

## 10. 本地资源与开发测试的模块边界

设计见[项目管理](project-management.md)、[本地存储](local-storage.md)、[开发包](devpacks.md)与[开发测试](dev-testing.md)。

### 10.1 职责

| 位置                         | 职责                                                                                                                                                                                                                                                                                                                                                                                                                        | 不负责                                                                                               |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages/workspace-core`    | 项目模型的纯逻辑：识别、manifest、`.mcwb`、模板、导入计划、打包                                                                                                                                                                                                                                                                                                                                                             | 资源库位置、Electron、子进程、网络、界面                                                             |
| `main/modules/library`       | 资源库根目录的确定、`library.json` 与分类目录                                                                                                                                                                                                                                                                                                                                                                               | 项目内容                                                                                             |
| `main/modules/projects`      | 项目登记与索引、新建 / 导入 / 移除的用例编排（调用 workspace-core 与 Git 端口）、外观、关系、绑定、打包与推送用的 UUID、世界的读写与创建、包的添加移除与包列表同步（world/）                                                                                                                                                                                                                                                | 直接拼平台请求、直接运行 git                                                                         |
| `main/modules/git`           | 查找与校验系统 Git、读取版本与全局身份；仓库操作（状态、提交、推送、克隆、远程）                                                                                                                                                                                                                                                                                                                                            | 安装 Git；保存凭据                                                                                   |
| `main/modules/github`        | 设备码授权、令牌的加密保存与吊销提示、账号信息、仓库列表与创建                                                                                                                                                                                                                                                                                                                                                              | 把令牌交给渲染进程或写入日志                                                                         |
| `main/modules/devpacks`      | 检测与管理本机开发包（MC Studio 只读目录、用户添加的只读目录与工作台下载目录）、公开通道元数据抓取与缓存、官方 CDN 流式 MD5 下载与跨版本复用、默认版本、Worker 扫描/体积统计/完整性校验、五重护栏旧包清理与侧栏提示                                                                                                                                                                                                         | 改写或删除官方工作站及用户自定义目录的文件；复现官方客户端令牌或传入 `dc_*` 参数；绕过白名单或重定向 |
| `main/modules/testing`       | 开发测试：测试存档、经 MCDK 以隔离会话启动、实例与日志的跟踪、调试与性能分析、项目级的测试数据存储                                                                                                                                                                                                                                                                                                                          | 下载或分发官方程序；写入账号信息、传统计参数；绕过客户端保护                                         |
| `main/modules/mcdk`          | 查找、探测与下载 MCDK，命令行的类型化封装，MCDK 设置（[ADR-0019](../project/decisions/0019-mcdk-exemption.md)）                                                                                                                                                                                                                                                                                                             | 运行没有多开组件的旧版本；修改 MCDK 的注入机制                                                       |
| `main/modules/tracy`         | Tracy Profiler 的查找、锁定版本的下载与启动、找游戏的 Tracy 监听端口                                                                                                                                                                                                                                                                                                                                                        | —                                                                                                    |
| `main/modules/python-env`    | 检测 Python 2.7（设置中指定的解释器，或默认安装位置、PATH、py 启动器登记的解释器）与其中的模块（pylint 的版本、`pip show` 读出的 mc-netease-sdk 版本），在空的临时目录里隔离运行；指定或恢复自动检测；用户确认后用这个 Python 的 pip 安装模块（pylint 为校准的版本，mc-netease-sdk 为最新版；没有 pip 时经 ensurepip 补上），输出逐行推给界面，可取消（[ADR-0025](../project/decisions/0025-machine-review-simulation.md)） | 下载或附带 Python 与模块；未经确认运行 pip                                                           |
| `main/modules/review`        | 模拟审查：经 projects 的端口按推送的方式打出上传包（不改写 UUID），解压到资源库的 `tmp/`，调用 `workspace-core` 的检查，隔离运行随应用发布的 Python 启动脚本（超时、取消、进度），保存上次结果（[模拟审查](review.md)）                                                                                                                                                                                                     | 改动项目文件；下载或附带 Python 与模块；规则表之外的平台规则                                         |
| `main/modules/storage`       | 存储根目录的占用、迁移与清理                                                                                                                                                                                                                                                                                                                                                                                                | 读测试目录的内部结构（经 testing 的端口）                                                            |
| `renderer/features/settings` | 设置页：通用（语言、主题、资源库、存储）、开发套件、版本控制、关于（版本、软件更新与许可）                                                                                                                                                                                                                                                                                                                                  | —                                                                                                    |
| `renderer/features/projects` | 项目列表、新建 / 导入向导、MC Studio 批量导入、项目详情、测试存档页                                                                                                                                                                                                                                                                                                                                                         | —                                                                                                    |
| `renderer/features/devpacks` | 开发包页；侧栏提示来自 `stores/devpacks.store.ts`                                                                                                                                                                                                                                                                                                                                                                           | —                                                                                                    |
| `renderer/features/logs`     | 日志与调试窗口、性能分析窗口（独立系统窗口）                                                                                                                                                                                                                                                                                                                                                                                | —                                                                                                    |

### 10.2 依赖方向

```mermaid
flowchart LR
  subgraph main
    PRJ[modules/projects] -->|端口| GITP((Git 端口))
    PRJ -->|端口| LIB[modules/library]
    GIT[modules/git] -.实现.-> GITP
    GH[modules/github]
    TST[modules/testing] -->|端口| PRJ
    TST -->|端口| DP[modules/devpacks]
    STO[modules/storage] -->|TestData 端口| TST
    RV[modules/review] -->|端口| PRJ
    RV -->|端口| PYE[modules/python-env]
  end
  PRJ --> WC[workspace-core]
  GIT --> RUN[infra/process-runner]
  GH --> WEB[infra/web-api]
  GH --> SEC[infra/secret-store]
```

- 实线表示经组合根注入后的调用关系。模块之间仍然不互相导入：`projects` 需要的 Git 能力与资源库路径、`testing` 需要的项目与开发包，都由组合根以端口对象的形式传入。
- 推送时 webapp 模块需要项目的打包结果，由组合根把 `projects` 服务的 `packageForPush` 作为端口交给它（项目模块在之后创建，经 `late-bound.ts` 延后取用）；项目模块需要的组件资源包与图标同样经端口取自 webapp 模块。
- 模拟审查需要的上传包由组合根把 `projects` 服务的 `packageForReview` 作为端口交给 review 模块；Python 解释器取自 `python-env` 服务的检测结果。
- 本地资源相关的外部网络：GitHub 的登录与 API（经 `infra/web-api.ts` 按前缀放行）、GitHub 发布页的开发套件下载（按摘要校验）、开发包公开通道元数据与官方静态 CDN（`infra/devpacks-cdn.ts`，按白名单前缀放行、拒绝重定向并校验流式 MD5）、平台 CDN 上的组件图标（`infra/image-fetch.ts`，只限平台图片域名）。都不带平台 Cookie。
- 子进程一律经 `infra/process-runner.ts`：不经 shell、参数数组传递、超时、输出上限；子进程继承当前进程的环境变量（git、Python 等需要 `PATH`、`SystemRoot`），调用方只追加自己需要的变量（如 `GIT_CONFIG_*`、`PYLINTRC`）；启动失败也返回结果，不抛出。
