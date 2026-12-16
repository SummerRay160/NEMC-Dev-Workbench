# ADR-0033 插件系统架构、务实信任模型、零后端分发与开发测试集成

- 状态：已接受
- 日期：2026-12-15
- 决策者：项目所有者

## 背景

工作台需要在不破坏既有核心模块边界与安全基线的前提下，开放第三方与自研插件扩展能力，涵盖项目附加包注入、MCDK 原生插件注入、长任务与媒体流预览、窗口与游戏外观控制、声明式面板、沙箱 Web 视图、编辑器插槽及 MCP 工具接入：

1. **进程隔离与打包兼容性**：桌面端启用 Electron Fuses（`onlyLoadAppFromAsar: true`、`runAsNode: false`、`enableNodeOptionsEnvironmentVariable: false`），同时插件可能携带纯声明式配置、JS/TS 运行时逻辑，或需调用外部原生二进制工具（如 FFmpeg 音视频处理），需要兼顾零进程开销、可回收内存隔离与崩溃容错。
2. **务实安全边界**：工作台既要支持社区插件、GitHub 仓库直连与本地开发目录侧载使用 MCDK 原生 DLL、Sidecar 进程与 `mcdk.executeCode`，又必须守住用户凭据隔离、下载完整性、UI 归属清晰与游戏启动兜底等实用底线，避免因过度门禁阻塞生态或因完全无防护导致凭据泄露与反复闪退。
3. **零后端分发与 GitHub 网络**：插件市场无需自建服务端；匿名访问应直连 GitHub 公开端点而非依赖第三方公共 CDN 或自建代理节点，同时在用户已登录 GitHub Device Flow 时利用现有授权令牌避免 API 限流，并在跨源重定向至对象存储或镜像时避免令牌泄露。
4. **与现有 `ADR-0019` 及开发测试模块的衔接**：[ADR-0019](0019-mcdk-exemption.md) 规定 MCDK `plugins` 仅由用户在设置中手动添加。为支持插件自动挂载辅助资源包、MCDK C++ DLL、窗口样式与测试存档隔离配置，需要明确增补 `ADR-0019` 与[开发测试 §4.1](../../architecture/dev-testing.md#41-mcdk-设置)。

## 备选

1. **所有插件均在主进程内 `require()` 加载**：零进程通信开销，但插件异常或内存泄漏会直接拖垮主进程、绕过环境变量与凭据隔离，且难以执行独立内存上限与崩溃熔断。不采用。
2. **仅允许官方签名插件使用原生 DLL / Sidecar / `executeCode`，强制安装后默认禁用**：安全性最高但对社区生态与本地开发联调摩擦过大，用户安装确认后仍需二次手动启用体验割裂。不采用。
3. **插件市场默认通过 jsDelivr 等公共 CDN 分发、并要求 Ed25519 强制阻断未签名包**：引入第三方 CDN 缓存延迟与不可控节点风险，且在无中心化私钥基础设施时强制验签阻断会阻塞直连与本地侧载。不采用。
4. **仅先交付静态声明式面板，延后沙箱 iframe、编辑器插槽与 MCP 工具**：会造成插件作者缺少完整视图与编辑器扩展接口，界面与插件体系仍需二次重构。不采用。

## 决策

### 1. 零外部依赖契约、三层运行时与 12 态生命周期

1. **契约与边界隔离**：
   - 建立零外部运行时依赖且无 `node:*` 导入的契约包 `packages/plugin-contract`（`@workbench/plugin-contract`），统一导出清单校验器、12 态常量、三层执行枚举、权限声明、JSON-RPC 信封及 Declarative UI v1 Schema。
   - 主进程业务模块 `main/modules/plugins/` 严禁直接导入 `electron` 或其他业务模块，外部能力（Worker 宿主、网络、Sidecar、文件对话框、测试端口、编辑器端口、MCP 注册）均通过组合根注入端口接入。
2. **三层运行时模型**：
   - **Tier 0（声明式，0 进程）**：仅声明 `packs`、`mcdk`（DLL/配置）、`windowStyle`、`optionsTxt`、静态 `commands` 或纯 JSON Schema 面板的插件不启动子进程，由宿主直接读取清单并编排。
   - **Tier 1（按需 `UtilityProcess`）**：由 `main/infra/plugin-worker-host.ts` 通过 `utilityProcess.fork()` 启动打入 `app.asar` 的 `out/main/plugin-host-worker.js` Harness；支持配置 `maxActiveWorkers`（默认 `3`）、默认 `96 MB` / 最高 `256 MB` V8 堆上限（Electron `utilityProcess.fork()` 须通过 `execArgv: ['--js-flags=--max-old-space-size=<mb>']` 传递以使 V8 堆限制生效，裸 `--max-old-space-size` 会被忽略）、公共 `filterWorkerEnv()` 环境变量净化（同时剥离 `ELECTRON_*` 与敏感凭据环境变量）、`60s` 无活动自动空闲回收、滑动 `60s` 内崩溃达 `3` 次触发熔断转入 `faulted`，以及在 `windows/quit-guard.ts` 中对运行中长任务执行退出确认与取消清理（`quitGuard`）。
   - **Tier 2（宿主托管声明式 Sidecar）**：插件不可自由执行 shell，仅可通过 RPC 请求 `sidecar.spawn` 启动清单或共享工具池白名单中声明的可执行文件；宿主经 `process-runner`（`shell: false`、`windowsHide: true`、显式 `argv` 与 `realpath` containment）启动，并在停用、崩溃、取消或退出时在 Windows 执行 `taskkill /PID <pid> /T /F` 整树清理。
3. **12 态生命周期与存储规则**：
   - 定义规范 12 态：`discovered`、`invalid`、`incompatible`、`staged`、`pending_consent`、`installed_disabled`、`enabled_dormant`、`activating`、`active`、`deactivating`、`upgrading`、`faulted`。
   - **安装确认一步启用**：用户在 `pending_consent` 确认安装与权限后，默认直接进入 `enabled_dormant`（若命中即刻激活条件则立即 `activating` → `active`），不强制先落入 `installed_disabled` 再二次开启（用户仍可手动勾选暂不启用或事后禁用）。
   - **不可变版本存储与原子回滚**：插件代码解压至 `<存储根目录>/plugins/packages/<pluginId>/versions/<version>/`（保留 `active` 与 `previous` 最多 2 个不可变版本），升级先暂存新版本并在激活失败时自动原子回滚至 `previousVersion`；卸载若遇 DLL 被运行中测试占用则先提示阻断。
   - **公共池防覆盖与私有目录自由度**：仅公共共享工具池 `shared/<tool>/<ver>-<sha256>/` 保留临时目录暂存、SHA256 核验与禁止已有内容寻址目录被覆写的校验；插件自身版本目录与 `data/<pluginId>/` 供插件自由读写。

### 2. 务实信任模型与四条实用底线

全面放行市场插件、GitHub 直连（`owner/repo[@tag]`）与本地侧载（`.nwplugin` / `.zip` / 本地开发目录链接）在用户权限确认后使用 MCDK C++ DLL、Sidecar 进程与 `mcdk.executeCode`，不按来源渠道硬性封锁能力；同时严格执行以下四条实用底线：

1. **凭据隔离**：绝不向插件或 Worker 暴露网易平台 Cookie 会话分区、`userData/secrets.json` 及敏感环境变量；`projects` 快照接口仅返回脱敏后的项目语义信息与本地包路径。
2. **下载与发行版 DLL 完整性校验**：远端 `.nwplugin` 压缩包、共享工具及发布版 MCDK DLL 在安装与测试启动前均强制校验 SHA256；本地开发目录链接跳过文件复制并标注开发态提示。
3. **UI 归属标识不可移除**：所有声明式面板、项目动态标签页、独立工具窗、编辑器宿主与沙箱 iframe 顶部由宿主外壳强制渲染 `插件 · <名称>` 与信任徽章（`official` / `verified` / `community` / `local`），插件无法移除或遮盖。
4. **运行时熔断与无插件安全启动兜底**：Tier 1 Worker `60s` 内崩溃达 `3` 次自动熔断；开发测试支持一键“无插件安全启动”（`safeMode: true`），在进入存档前异常退出时记录并展示 `injectedPlugins` 闪退归因。

客户端**不将 Ed25519 签名作为安装或加载的硬阻断条件**，仅用于计算与展示市场条目的信任徽章（`verified` / `official` 与未验签时的 `community` / `unverified`）。

### 3. 零后端 GitHub 分发

1. **仓库与静态索引**：市场索引仓库为 `etrnex-studio/NEMC-Dev-Workbench-Plugins`，仅存轻量元数据与聚合静态 `dist/registry.v1.json`，不存放编译产物；配合模板仓库 `etrnex-studio/NEMCWB-Plugin-Template` 与测试插件仓库结构形成完整发版链路。
2. **零 CDN 直连策略**：匿名模式下严禁默认接入 jsDelivr、其他第三方公共 CDN 或自建代理节点，直接请求 GitHub Raw、GitHub Pages、GitHub Releases 与 GitHub API（支持用户可选手动配置自定义镜像前缀）。
3. **Device Flow 令牌自动携带与重定向脱敏**：
   - 使用独立无 Cookie 会话分区 `nw-plugins-net` 配合 Electron `net.request(..., { redirect: 'manual' })` 显式控制重定向。
   - 仅当目标主机精确为 `api.github.com` 或 `github.com` 且 `githubService.token()` 有效时自动附带 `Authorization: Bearer <token>`；未登录或遇 `HTTP 401` 时无感降级为匿名请求重试一次。
   - 遇 `301`/`302`/`303`/`307`/`308` 跳转至 `objects.githubusercontent.com` 或用户配置的镜像站时，新请求**强制剥离 `Authorization` 请求头**，防止令牌跨源泄露。

### 4. 声明式 UI v1、v2 沙箱、自定义协议、编辑器插槽与 MCP 工具

1. **双代 UI 与图标体系**：
   - **v1 声明式 UI**：Worker 通过受限节点 Schema（不含任意 HTML/script）描述界面，由共享域组件 `DeclarativePluginView` 映射为宿主已登记组件渲染；内置支持 `projectPicker`、`projectCard`、`assetGrid` 声明式节点，经 `DeclarativeProjectBridge` 按需拉取脱敏项目摘要与元素资产并映射到纯展示组件（`PluginProjectPicker`、`PluginProjectCard`、`PluginAssetGrid`）。
   - **v2 沙箱 iframe**：`<iframe sandbox="allow-scripts allow-same-origin" src="nw-plugin://<pluginId>/<entry>">` 由 `PluginSandboxFrame` 承载；`hardenWebContents` 增补 `will-frame-navigate` 拦截（仅放行首次合法挂载及同源跳转）与 `setWindowOpenHandler` 子帧拒绝外链；宿主通过 `postMessage` 桥接当前主题全部 `--nw-*` CSS Token，同步适配深色、浅色与苔藓主题；支持通过 `nw:rpc` 受控转发 `projects.*` 只读查询（强制硬绑定宿主侧 `pluginId`/`viewId`）。
   - **图标与媒体协议**：主进程下载或从本地包读取插件及视图级光栅图标（`<= 64 KB`、魔数校验、拒绝 SVG；视图 `icon` 缺省或无效时回退至插件主图标），经 `nw-plugin-icon://` 提供，缺省或无效时回退至工作台 `COVER_GRADIENTS` 渐变背景加白色首字母样式；音视频与工程光栅媒体预览经 `nw-media://artifact/<token>` 提供手动 RFC 9110 `206 Partial Content` Range 流式响应，维护去重与有界 LRU 上限并在视图关闭或窗口关闭时立即吊销。`app.whenReady()` 前由 `registerAppSchemes()` 单次合并注册全部自定义特权协议。
2. **编辑器插槽、独立侧栏视图与项目资产访问**：
   - 侧栏 `tools` 组新增单一“插件”入口；已启用插件可通过 `slot: 'sidebar-page'`（支持 `order` 排序权重与局部 `icon` 回退）在侧栏独立分组注册专属页面（`#/plugins/view/:pluginId/:viewId`，支持收起态浮层与停用/卸载降级）。
   - `ProjectDetailView` 在固定标签页右侧动态追加 `project-tab`；`CommandPalette` 接入插件命令；`TitleBar` 挂载节流聚合的 `TaskActivityPill`；支持独立插件工具窗（`#/tools/plugin/:pluginId/:viewId`）。
   - Studio 编辑器扩展 `EditorDomainBar`（自定义 `editorDomains`）与四停靠槽位标签（`DockPanel`）。
   - 面向持 `fs:project-read` 权限的插件暴露 `PluginProjectsApi`（`list`、`getSnapshot`、`listAssets`、`resolveAssetMedia`），通过轻量无子进程索引直读与有界目录扫描提供项目摘要、10 类语义资产列表与受控 `nw-media://` 预览令牌，严格屏蔽任何账号、Cookie、Token 或 `secrets.json` 凭据并执行 `realpath` containment 与跳过目录校验。
3. **插件 MCP 工具（`group: 'plugins'`）**：
   - 在 `MCP_TOOL_GROUPS` 新增 `'plugins'` 分组；工具名规范化为 `plugin_<sanitizedPluginId>_<toolName>`（超长按 SHA256 短哈希稳定截断至 64 字符以内），禁止 `'platform'` 风险等级。
   - 该分组默认权限恒为 `'deny'` 且不会因全局 `unrestricted` 自动启用（用户需显式设为 `'allow'` 或 `'ask'` 后才可用；开启 `unrestricted` 后与其余未停用工具一致免弹窗执行）；工具描述附加 `[插件工具 · <pluginId>]` 来源标识，返回值经隔离边界包裹以防御 Prompt Injection。

### 5. 对 `ADR-0019` 与 `开发测试 §4.1` 的增补

明确增补 [ADR-0019](0019-mcdk-exemption.md) 与[开发测试 §4.1](../../architecture/dev-testing.md#41-mcdk-设置)：

1. **MCDK C++ 插件合并注入**：除用户在“设置 › 开发套件 › MCDK 设置”通过系统文件对话框手动添加外，已启用且获授权的插件可声明 MCDK C++ DLL 与默认配置；测试启动时按**用户显式设置优先于插件贡献**的原则合并写入本次存档的 `mcdev.json` `plugins[]` 数组（或经插件声明的 `injectionMode: 'env'` 透传至 `MCDEV_PLUGINS` 环境变量，严禁改写用户全局 `mcdk-options.json`）。所有发布版插件 DLL 注入前均须校验路径 containment、SHA256 与版本兼容性，冲突时快速失败。
2. **临时辅助包与污染隔离**：插件声明的辅助行为包/资源包可由测试启动编排拼入 `mcdev.json` `included_mod_dirs`（默认 `hot_reload: false`），禁止拷贝进 `<projectDir>` 或写入 `workbench.json`；配合 `<saveDir>/runtime-plugins.json` 账本在后续启动或崩溃恢复时清理残留世界包列表，并在地图写回时对 `mutating` 级辅助包触发二次确认。
3. **窗口样式白名单与 `full` 隔离 `options.txt` 覆盖**：插件仅可通过强类型 `PluginWindowStyleOverride` 白名单字段经 `windowStyleOf` 合并覆盖 `mcdev.json` `window_style`，严禁透传原始参数数组；仅当 `save.isolation === 'full'` 时允许临时覆盖该 Lane 下的 `options.txt`，并在启动前备份、结束后自动恢复，防止污染真实游戏目录设置。
4. **安全启动与闪退归因**：开发测试支持 `safeMode: true` 跳过全部插件注入以供故障排查；记录 `LogSource.gamePid` 与 `injectedPlugins`，在进入存档前非正常退出时归因展示本次加载插件列表。

## 后果

- **正面**：工作台获得与核心进程隔离、可按需弹性扩缩且覆盖声明式/Worker/Sidecar/沙箱/编辑器/MCP 的完整插件体系；社区与自研插件可直接参与开发测试增强与多开录制等场景，同时无中心化服务器维护成本。
- **权衡与约束**：主进程需维护自定义协议头、重定向剥离、Worker 生命周期、测试启动钩子超时与 Windows 进程树/文件占用清理等边界逻辑；后续凡涉及插件与测试、编辑器、MCP 交互的新增能力，均须保持通过契约包与端口解耦，不得绕过四条实用底线。
