# 插件系统

> 状态：生效 · 更新：2026-12-15
>
> 决策记录见 [ADR-0033](../project/decisions/0033-plugin-system.md)，开发测试联动细节见 [开发测试](dev-testing.md)。

## 1. 目标与边界

插件系统为工作台提供与核心模块解耦的扩展机制，覆盖纯声明式配置注入、按需隔离工作进程、宿主托管原生辅助工具、声明式与沙箱前端视图、Studio 编辑器插槽以及插件 MCP 工具。

各层严格遵循[目录编排 §7](source-layout.md#7-依赖规则总表)的依赖方向：

| 层级               | 位置                                                                                                                                      | 职责与边界                                                                                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 零依赖契约包       | `packages/plugin-contract`（`@workbench/plugin-contract`）                                                                                | 导出清单校验、12 态枚举、三层运行时常量、权限枚举、JSON-RPC v1 信封与 Declarative UI v1 Schema；零外部运行时依赖与 `node:*` 导入                                                                                  |
| 跨进程 DTO 与 IPC  | `apps/desktop/src/shared/dto/plugins.ts`、`shared/ipc/areas/plugins.ts`                                                                   | 纯类型与静态通道契约，严禁出现网易 Cookie、GitHub Token、`secrets.json` 键值                                                                                                                                      |
| 主进程业务模块     | `apps/desktop/src/main/modules/plugins/`（`lifecycle/`、`storage/`、`runtime/`、`market/`、`integrations/`）                              | 12 态生命周期、存储与回滚、市场/直连/侧载、运行时调度、任务聚合、项目资产扫描（`runtime/project-assets.ts`）、面板桥与跨模块端口适配；严禁直接导入 `electron` 或其他业务模块                                      |
| 主进程基础设施     | `main/infra/plugin-worker-host.ts`、`plugin-worker-rpc.ts`、`plugin-net.ts`、`plugin-net-stream.ts`、`plugin-sidecar.ts`、`worker-env.ts` | 分别托管 `UtilityProcess` 池与双向 RPC、零 Cookie GitHub 分发与跨源脱敏流式下载、Sidecar 整树清理及 Worker 环境变量净化                                                                                           |
| 主进程协议与窗口   | `main/windows/app-protocol.ts`、`plugin-protocol.ts`、`security.ts`、`quit-guard.ts`、`plugin-window.ts`                                  | 单次特权协议注册、`nw-plugin://`/`nw-plugin-icon://`/`nw-media://`、子帧导航拦截、联合退出守卫与独立工具窗                                                                                                        |
| Worker Harness     | `apps/desktop/src/main/workers/plugin-host-worker.ts`                                                                                     | 打包入 `app.asar` 的 `out/main/plugin-host-worker.js`，负责加载 ASAR 外部插件模块并调度 JSON-RPC                                                                                                                  |
| 渲染进程共享业务域 | `apps/desktop/src/renderer/src/domains/plugins/`                                                                                          | `PluginViewHost`、`use-plugin-view-panel.ts`、`DeclarativePluginView`、`DeclarativeNodeView`、`DeclarativeFormNode`、`DeclarativeProjectBridge`、`PluginSandboxFrame`、`PluginAttributionBar` 与 `plugins-api.ts` |
| 渲染进程功能与插槽 | `features/plugins/`、`features/projects/components/detail/ProjectPluginTab.vue`、`features/studio-editor/components/`                     | 插件中心（`PluginsView` / `PluginSidebarPageView` / `PluginToolWindowView` / `PluginInstallDialog` / `PluginDetailOverview` 等）、项目详情插件标签与编辑器宿主/停靠标签组件                                       |

---

## 2. 共享契约与清单校验

`@workbench/plugin-contract` 对外提供统一冻结契约（`PLUGIN_CONTRACT_VERSION = '1.0.0'`、`PLUGIN_SCHEMA_VERSION = 1`）：

1. **清单校验器（`validatePluginManifest(raw)`）**：
   - `id`：kebab-case 标识（`^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$`）；`name`：非空且不超过 64 字符；`version`：标准 SemVer。
   - `tier`：`'declarative' | 'worker' | 'sidecar'`；仅 `'worker'` / `'sidecar'` 需要相对路径 `main`（禁止 `..` 与绝对路径）。
   - `icon`：可选 `PluginIconManifest`（相对包内光栅图标路径 `path`，或 `gradientPreset` + `label`）。
   - `activationEvents`：显式事件枚举，包含 `onCommand:<id>`、`onView:<viewId>`（覆盖 `plugins-hub` / `project-tab` / `tool-window` / `editor-dock` / `editor-domain` / `sidebar-page`）、`onProjectOpen`、`onBeforeTestLaunch`、`onMcpTool:<name>`、`onEditorDomain:<domain>`、`onStartup`，拒绝滥用无意义通配符 `*`。
   - `permissions`：按 `<domain>:<action>` 声明（`testing:packs`、`testing:mcdk-dll`、`testing:mcdk-bridge`、`testing:mcdk-execute`、`testing:window-style`、`testing:options-txt`、`sidecar:spawn`、`network:github`、`network:http`、`fs:project-read`、`fs:data`、`mcp:tools`、`editor:slots`、`ui:webview`）。
   - `contributes`：按需声明 `commands`、`views`（支持 `declarative` 与 `iframe`；`slot` 枚举 `PLUGIN_VIEW_SLOTS` 包含 `'plugins-hub' | 'project-tab' | 'tool-window' | 'editor-dock' | 'editor-domain' | 'sidebar-page'`，其中 `'sidebar-page'` 支持可选排序权重 `order`〔缺省 `100`〕与局部图标路径 `icon`）、`packs`（含 `worldStateImpact: 'none' | 'ephemeral' | 'mutating'`）、`mcdk`（DLL 路径、`injectionMode: 'config' | 'env'`、SHA256、版本范围、多 ABI `variants`、白名单 `windowStyle`、`optionsTxt`）、`sidecar`、`sharedTools`、`mcpTools`（仅允许 `read | local | write` 风险，禁止 `platform`）与 `editor`（`domains` 与 `dockTabs`）。
   - `resources.memoryMb`：Tier 1 堆内存申请，默认 `96`，合法范围 `64..256`。
2. **版本化 JSON-RPC v1 信封与项目资产接口（`PluginProjectsApi`）**：
   - 消息格式为 `{ v: 1, id, kind: 'request' | 'response' | 'event', capability, method, payload }`。
   - 宿主暴露能力集：`context`、`projects`（受 `fs:project-read` 门控：`list()`、`getSnapshot(projectId)`、`listAssets(projectId, filter?)`、`resolveAssetMedia(projectId, relativePath)`，仅返回脱敏 `ProjectSnapshot` 与资产元数据，绝不含账号绑定 Cookie/token/secrets）、`testing`（`listInstances` 含 `gamePid`、`mcdkBridge.callTool` / `executeCode`、`registerLaunchHook`）、`tasks`、`ui`（`setViewSchema`、`postIframeMessage`、`registerMediaArtifact`）、`sidecar`、`storage`（持久化于 `data/<pluginId>/kv.json`）。
   - **项目元素资产扫描与安全校验（`runtime/project-assets.ts`）**：通过轻量无子进程项目快照直读（不触发 `git status` 或封面 Base64 编码）与有界遍历（最大深度 `12`、目录上限 `2000`、文件上限 `10_000`、`limit <= 1000`，强制跳过 `db/`、`node_modules/`、`.git/`、`.mcwb/`、`.mcs/`、隐藏 `.` 目录及符号链接）输出 10 类语义资产（`textures`、`models`、`animations`、`ui`、`entities`、`items`、`blocks`、`scripts`、`packs`、`other`）；`resolveAssetMedia` 先经安全相对路径与跳过目录校验，再经 `realpath` containment 与白名单媒体后缀（`.png`/`.jpg`/`.jpeg`/`.webp`/`.tga`/`.mp4`/`.webm`/`.ogg`/`.wav`/`.mp3`）校验后颁发受控 `nw-media://` 预览令牌。
3. **Declarative UI v1 Schema**：
   - 严格有限节点联合类型：`column`、`row`、`card`、`alert`、`stat`、`infoRows`、`progress`、`table`、`form`、`button`、`logTail`、`mediaPreview`、`tabs`、`divider`、`badge`、`empty`、`projectPicker`、`projectCard`、`assetGrid`。Schema 校验器在契约层与渲染层双侧阻断任意 HTML 或脚本字段。
   - 新增可复用项目/资产节点由 `DeclarativeProjectBridge.vue` 按需经受控 IPC 通道拉取数据并分别渲染为纯展示组件 `PluginProjectPicker`、`PluginProjectCard` 与 `PluginAssetGrid`：`projectPicker`/`assetGrid` 显式允许 `selectedProjectId`/`selectedPath` 为 `string | null`，`assetGrid` 校验 `columns`（`1..8`）与 `maxItems`（`1..500`）且仅对当前可见光栅资产（`.png`/`.jpg`/`.jpeg`/`.webp`）按 6 并发懒解析 `nw-media://` 缩略图，`.tga` 与其余非光栅文件回退语义图标。

---

## 3. 12 态生命周期状态机

系统定义精确 12 态常量元组 `PLUGIN_STATES`：

| 状态                 | 含义                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `discovered`         | 已发现安装源（市场、GitHub 直连、本地压缩包或开发目录），尚未完成清单与完整性校验        |
| `invalid`            | 清单语法、必填字段、压缩包安全性或 SHA256 校验失败，不可安装                             |
| `incompatible`       | `engines.pluginApi`、系统平台（如仅限 `win32`）或依赖环境不兼容，不可启用                |
| `staged`             | 校验通过并已解压至不可变版本目录 `versions/<ver>/`（或已建立本地开发目录映射）           |
| `pending_consent`    | 展示清单摘要、权限声明、原生 DLL / Sidecar 提示与信任徽章，等待用户确认                  |
| `installed_disabled` | 已安装但处于禁用状态（用户手动禁用、勾选暂不启用或回滚停用）                             |
| `enabled_dormant`    | 已启用但零进程驻留（Tier 0 常驻此态或激活绑定；Tier 1 等待命中 `activationEvents`）      |
| `activating`         | 命中激活事件，正在 `utilityProcess.fork()` 启动 Harness 并执行 `activate()`（10 秒超时） |
| `active`             | Worker、Sidecar、插件视图或测试钩子活跃运行中                                            |
| `deactivating`       | 60 秒空闲回收、用户禁用或卸载前停机（5 秒优雅退出超时后强杀并整树清理 Sidecar）          |
| `upgrading`          | 下载并暂存新版本；若权限新增则转 `pending_consent` 二次确认，激活失败自动回滚旧版本      |
| `faulted`            | 激活超时/异常或 60 秒内崩溃 ≥ 3 次触发熔断；UI 展示归因并支持“重置重试”或“回滚上一版本”  |

```mermaid
stateDiagram-v2
  [*] --> discovered
  discovered --> invalid: 校验失败
  discovered --> incompatible: 环境不兼容
  discovered --> staged: 校验通过并暂存
  staged --> pending_consent: 等待授权确认
  pending_consent --> enabled_dormant: 确认安装并启用
  pending_consent --> installed_disabled: 仅安装暂不启用
  installed_disabled --> enabled_dormant: 用户启用
  enabled_dormant --> activating: 命中 activationEvents
  activating --> active: activate() 成功
  activating --> faulted: 超时(10s)或异常
  active --> deactivating: 空闲(60s)/禁用/卸载
  active --> faulted: 60s内崩溃>=3次
  deactivating --> enabled_dormant: 空闲回收完成
  deactivating --> installed_disabled: 用户禁用
  faulted --> enabled_dormant: 重置重试
  faulted --> upgrading: 回滚至 previousVersion
  enabled_dormant --> upgrading: 升级新版本
  installed_disabled --> upgrading: 升级新版本
  upgrading --> pending_consent: 权限扩大需二次确认
  upgrading --> enabled_dormant: 原子切换完成
```

### 3.1 关键流转规则

- **安装确认一步启用**：在 `pending_consent` 确认安装与权限后默认直接进入 `enabled_dormant`（若当前已打开对应视图或命中自启事件，立即续流至 `activating` → `active`），无需先经过禁用态二次开启。
- **不可变版本切换与回滚**：每个插件在 `packages/<pluginId>/versions/` 下最多保留 `activeVersion` 与 `previousVersion` 两份不可变目录。升级在独立新版本目录完成暂存与迁移钩子，再原子切换控制面指针；新版本首次激活失败时自动回滚 `activeVersion` 指向 `previousVersion`。
- **卸载与 DLL 占用保护**：卸载前先经 `deactivating` 停机并整树清理 Sidecar；若检测到目标 DLL 正被运行中的测试实例占用，立即阻断卸载并提示先停止测试实例。

---

## 4. 三层运行时与资源治理

1. **Tier 0（声明式，零进程）**：
   - 仅包含 `packs`、`mcdk`（DLL/配置）、`windowStyle`、`optionsTxt`、静态 `commands` 或纯 JSON Schema 视图的插件不创建子进程，由宿主直接解析并调度。
2. **Tier 1（按需 `UtilityProcess` + ASAR 内置 Harness）**：
   - `main/infra/plugin-worker-host.ts` 通过 `utilityProcess.fork()` 启动打包在 `app.asar` 内的 `out/main/plugin-host-worker.js`，配合 `file:` URL 动态加载外部 `<storageRoot>/plugins/` 入口模块。
   - **并发与堆上限**：可配置 `maxActiveWorkers`（默认 `3`），满额时淘汰最久空闲的非繁忙 Worker 或返回队列繁忙提示；V8 堆上限通过 `execArgv: ['--js-flags=--max-old-space-size=<mb>']` 下发（默认 `96`，最高允许插件申报 `256`；Electron `utilityProcess.fork()` 忽略裸 `--max-old-space-size`，必须经 `--js-flags=` 传递方可实际约束 `heap_size_limit`）。
   - **环境变量净化**：与编辑器工作进程共用 `main/infra/worker-env.ts` 的 `filterWorkerEnv()`，剥离 `ELECTRON_*`、`NEMC_MCP_TOKEN`、`MCWB_MCP_TOKEN` 及所有匹配 `*TOKEN*`/`*SECRET*`/`*PASSWORD*`/`*API_KEY*`/`*COOKIE*`/`*CREDENTIAL*`/`*PRIVATE_KEY*` 的环境变量。
   - **空闲回收与熔断**：60 秒无活跃面板、无活跃任务且无挂起 RPC 时自动回收至 `enabled_dormant`；滑动 60 秒窗口内非正常退出 ≥ 3 次触发熔断进入 `faulted`。
   - **退出保护（`windows/quit-guard.ts`）**：应用关闭时同步合并检查 `testingControl.runningCount()` 与活跃插件长任务数 `pluginTaskCount`，在 `stop-and-quit` 时并发停止测试实例、取消插件长任务并整树清理 Sidecar。
3. **Tier 2（宿主托管声明式 Sidecar）**：
   - 插件仅能通过 `sidecar.spawn(specId, args)` 请求启动清单 `contributes.sidecar` 或 `sharedTools` 白名单中预先声明的可执行文件，禁止自由执行任意 shell 命令。
   - 宿主经 `infra/process-runner.ts`（`shell: false`、`windowsHide: true`、`argv` 数组、`realpath` containment 与可选 SHA256 校验）拉起进程；停用、崩溃、取消或退出时在 Windows 执行 `taskkill /PID <pid> /T /F` 整树终止，杜绝孤儿进程残留。

---

## 5. 统一存储布局与可迁移性

- **`userData` 控制面文件（不存 `<storageRoot>` 绝对前缀）**：
  - `pluginsStateFile`（`<userData>/plugins-state.json`）：持久化控制面指针（`activeVersion`、`previousVersion`、`state`、`enabled`、`grantedPermissions`、`source`、`devLinkPath`、`installedAt`），仅保存相对版本标识以确保存储根目录迁移零损坏。
  - `pluginsRegistryCacheFile`（`<userData>/cache/plugins-registry.json`）：市场索引缓存、`ETag` 与信任验签结果。
  - `pluginsIconsCacheDir`（`<userData>/cache/plugins-icons/`）：主进程抓取并校验魔数后的图标缓存。
- **`<storageRoot>/plugins/` 数据面目录（纳入 `storage` 可迁移清单，未配置 `storageRoot` 时回退 `<userData>/plugins/`）**：

```text
<storageRoot>/plugins/
├── packages/<pluginId>/versions/
│   ├── 1.0.0/                   # 不可变版本目录（最多保留 active + previous = 2 份）
│   └── 1.1.0/
├── data/<pluginId>/             # 插件私有数据与媒体产物目录（插件自由读写）
├── shared/<tool>/<ver>-<sha256>/ # 公共共享工具池（仅此处保留防覆写校验）
└── tmp/                         # 启动时清扫的暂存目录及 .pending-delete/<uuid>/
```

- **`shared/` 暂存与防覆写**：共享工具下载先在 `tmp/.shared-<tool>-<uuid>/` 完成解压与全量 SHA256 校验，通过后原子 `rename` 迁入 `shared/<tool>/<ver>-<sha256>/`；目标内容寻址目录已存在且完整时直接复用并拒绝覆写（`shared_tool_exists`）。插件自身的版本目录与 `data/<pluginId>/` 不受白名单限制，由插件自由读写。
- **迁移保护与 Windows 文件占用**：`storage.service.ts` 执行 `moveTo()` 前同时校验测试忙碌与 `pluginsBusy()`（存在活跃 Worker、Sidecar 或安装任务时返回 `plugins_busy`）；卸载遇到 Windows `EBUSY` / `EPERM` 时（且已确认无运行测试实例占用），先移入 `tmp/.pending-delete/<uuid>/` 并在下次应用启动时清理。

---

## 6. 开发测试与媒体联动能力

`modules/testing` 与 `modules/plugins` 严禁直接互导，双方通过 `late-bound.ts` 注入窄接口 `TestingPluginsPort`（`getLaunchContributions`、`notifyTestEnded`、`notifyBeforeWriteBack`）：

- **有界超时**：`saves.launch.ts` 触发 `onBeforeTestLaunch`、实例结束触发 `onInstanceEnded` 与写回校验触发 `onBeforeWriteBack` 对每个参与插件均施加 5 秒有界超时，超时或异常不阻塞测试启动或退出。
- **临时附加 Addon 包**：在 `collect()` 完成工程包校验后、`buildMcdkConfig()` 前拼入插件辅助包路径至 `included_mod_dirs`（默认 `hot_reload: false`），绝不拷贝至 `<projectDir>` 或写入 `workbench.json`。配合 `<saveDir>/runtime-plugins.json` 账本在下次启动或崩溃后自动清理 `world_behavior_packs.json` / `world_resource_packs.json`（含 `isolation === 'none'` 下的真实存档目录）残留条目。若本次运行使用过 `worldStateImpact: 'mutating'` 辅助包，执行 `writeBackWorld` 未传 `confirmMutating: true` 时返回 `testing_write_back_mutating` 二次确认码。
- **MCDK 原生插件注入、安全启动与闪退归因**：默认按“用户显式配置 > 插件贡献”合并进存档的 `mcdev.json` `plugins[]`（绝不修改 `mcdk-options.json`）；声明 `injectionMode: 'env'` 时经 `McdkRunArgs.env` 去重拼接传入 `MCDEV_PLUGINS`（禁止同一 DLL 同时走两种模式）。启动前执行 `mcdk.id` 冲突检测（`mcdk_plugin_conflict`）、`realpath` 与发布版 SHA256 校验及版本兼容性检查（`plugin_mcdk_incompatible`）。界面提供“无插件安全启动”（`testing:launch` 传入 `safeMode: true`），并在进入存档前异常退出时写入 `TestFailureView.injectedPlugins` 供归因与重启提示。
- **窗口样式白名单与 `full` 隔离 `options.txt`**：通过 `mcdk.options.mapper.ts` 导出的 `windowStyleOf` 合并强类型 `PluginWindowStyleOverride` 白名单字段，严禁透传原始 `mcdkSets` 数组；仅 `save.isolation === 'full'` 时允许对 Lane 内 `options.txt` 执行 `.nw-backup` / `.nw-created` 临时覆盖与自动恢复。
- **进程号与动态调试桥**：`LogSource` 持久化 `gamePid` 并在启动与 `logs.adopt.ts` 接回时同步变化；授权插件可调用 `testing.listInstances()`、`testing.mcdkBridge.callTool()` 与 `testing.mcdkBridge.executeCode()`。

---

## 7. 零后端 GitHub 分发与务实安全模型

### 7.1 网络分层与重定向脱敏（`main/infra/plugin-net.ts`）

- 使用独立无 Cookie 会话分区 `session.fromPartition('nw-plugins-net', { cache: false })`。
- 全程采用 Electron `net.request({ url, session, redirect: 'manual' })` 监听 `'redirect'` 事件手动重建跳转请求（最多 5 跳），强制 `https:` 协议并拒绝 userinfo 与 `..` / `%2e` 路径段，避免 Chromium `fetch(..., { redirect: 'manual' })` 隐藏 `Location` 头。
- **零默认 CDN 规则**：匿名模式下默认配置不包含 jsDelivr、其他第三方公共 CDN 或自建代理节点。市场索引默认源直连 `etrnex-studio/NEMC-Dev-Workbench-Plugins`（可选用户自定义镜像前缀 → GitHub Raw `dist/registry.v1.json` → GitHub Pages → GitHub API contents）。
- **Device Flow Token 自动携带、401 匿名降级与 302 跨源剥离**：
  - 仅当目标主机精确为 `api.github.com` 或 `github.com` 且 `githubService.token()` 返回有效令牌时附加 `Authorization: Bearer <token>`（不向 `raw.githubusercontent.com`、`*.github.io`、`objects.githubusercontent.com` 或镜像站携带）。
  - 未登录或遇 `HTTP 401` 时无感清除本次 `Authorization` 头以匿名方式重试一次。
  - 在 `'redirect'` 回调中，一旦重定向目标主机既非 `api.github.com` 也非 `github.com`（例如跳转至 `objects.githubusercontent.com` 或镜像站），新请求**强制剥离 `Authorization` 请求头**。

### 7.2 安装渠道与四条安全底线

- **三大渠道**：
  1. 静态市场：拉取 `registry.v1.json`（带 `ETag` 缓存）；Ed25519 签名仅用于区分 `official` / `verified` 与 `community` / `unverified` 信任徽章，**绝不作为安装或加载的硬阻断**。
  2. GitHub 直连（`owner/repo[@tag]`）：解析 GitHub Release 资产与 `.sha256` / `asset.digest`，流式校验 SHA256 后进入 `staged`。
  3. 本地侧载：支持 `.nwplugin` / `.zip` 压缩包（经 `zip-archive.ts` 校验）与本地开发目录链接（标记 `source: 'dev-dir'`，免复制并支持一键热重载 Worker）。
- **四条不可突破的实用底线**：
  1. 严禁向插件暴露网易 Cookie 分区与 `secrets.json`。
  2. 远端下载包、共享工具及发布版 MCDK DLL 强制校验 SHA256。
  3. 宿主渲染壳强制锁定不可移除、不可遮盖的 `插件 · <名称>` 归属标识与信任徽章。
  4. Tier 1 Worker 60 秒内 3 次崩溃熔断与测试“无插件安全启动”+ 闪退归因。

---

## 8. 自定义协议、沙箱视图与流式媒体

在 `main/windows/app-protocol.ts` 的 `registerAppSchemes()` 中，于 `app.whenReady()` 前单次合并注册 `app`、`nw-plugin`、`nw-plugin-icon` 与 `nw-media`（含 `stream: true`）：

1. **`nw-plugin://<pluginId>/<entry>`（v2 沙箱 iframe）**：
   - `PluginSandboxFrame.vue` 使用 `<iframe sandbox="allow-scripts allow-same-origin">`（禁用 `allow-popups`、`allow-top-navigation`、`allow-forms`、`allow-modals`）。
   - 协议响应仅放行已启用插件 `activeVersion`（或 dev 目录）内的静态资源，附带严格 CSP（`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'none'; object-src 'none'; frame-ancestors app://renderer http://localhost:* http://127.0.0.1:*`）。
   - `main/windows/security.ts` 的 `hardenWebContents` 监听 `will-frame-navigate`：子帧首次挂载仅放行合法已启用插件的 `nw-plugin://` 入口；帧内后续导航仅允许同源内跳转，跨插件或外部协议一律 `preventDefault()`；`setWindowOpenHandler` 对来自 `nw-plugin://` 的新窗口请求直接拒绝且不调用 `openExternalSafely`。
   - 宿主校验 `event.origin` 与 `event.source` 后建立 `nw:rpc` 桥，并在加载完成及主题切换时推送当前全部 `--nw-*` CSS Token 与 `colorScheme`（同步适配深色、浅色与苔藓主题）。`PluginSandboxFrame.vue` 对 `nw:rpc` 中的 `projects.list`、`projects.getSnapshot`、`projects.listAssets` 与 `projects.resolveAssetMedia` 路由至受控 IPC 通道（`plugins:project-list`、`plugins:project-snapshot`、`plugins:project-assets`、`plugins:project-asset-media`），并**强制忽略 iframe 载荷中的任何 `pluginId`/`viewId`**，始终硬绑定宿主侧 `props.pluginId` 与 `props.viewId`。
2. **`nw-plugin-icon://`（图标协议）**：
   - 主进程抓取市场/预览图标（限制 ≤ 64 KB，魔数校验 PNG/JPEG/WebP/ICO，拒绝 SVG）或经 `realpath` 读取本地包内图标；对于 `'sidebar-page'` 视图的局部 `icon`（`resolveLocalViewIcon`），无效或缺失时自动回退至插件主图标；仍无有效图标时由 `PluginIcon.vue` 回退渲染基于 `COVER_GRADIENTS` 的线性渐变与白色名称首字母。
3. **`nw-media://artifact/<token>`（RFC 9110 手动 `206 Range` 流式响应）**：
   - 主进程颁发 24 字节随机作用域令牌并校验文件位于插件 `data/`、`packages/` 或授权工作目录；按 `(pluginId, viewId ?? '', realFile)` 去重并维护有界 LRU（单插件上限 `1000`、全局上限 `4096`）；支持 `GET` / `HEAD`、0 字节边界（带 `Range` 返回 `416`）、单段闭区间/开放尾部/后缀区间返回 `206 Partial Content` 与 `Content-Range`、非法区间返回 `416`。`PluginViewHost.vue` 切换或卸载时触发 `plugins:panel-close`，连同 `plugin-window.ts` 关闭事件立即吊销该视图关联的所有媒体令牌。

---

## 9. 界面集成、编辑器插槽与 MCP 工具

- **工作台界面集成**：
  - `SideNav`（`layouts/nav.ts` 与 `SideNav.vue`）`tools` 分组提供单一“插件”入口；当已启用插件声明 `slot: 'sidebar-page'` 时，在 `NAV_GROUPS` 之后、`nav__foot` 之前按 `order` 排序渲染独立插件侧栏分组（支持收起态 `SideNavFlyout` 与精确高亮 `isSidebarPluginActive`），点击进入 `#/plugins/view/:pluginId/:viewId`（`PluginSidebarPageView.vue`，包裹于 `<PageLayout fill wide>` 并渲染 `PluginViewHost`，停用或卸载后降级为 `EmptyState`）。
  - `TitleBar` 右侧操作列挂载节流聚合（100–250ms）的 `TaskActivityPill` 任务中心；`ProjectDetailView`（通过 `ProjectPluginTab.vue`）在固定标签右侧动态追加 `project-tab`；`CommandPalette`（`palette-commands.ts`）合入插件命令；支持独立工具窗（`#/tools/plugin/:pluginId/:viewId`，`PluginToolWindowView.vue`）。
- **Studio 编辑器插槽**：
  - `EditorWindowState` 携带已启用插件的 `pluginDomains` 与 `pluginDockPanels`，并在 `plugins:changed` 时由 `studio-editor.service.ts` `refreshPluginSlots()` 主动刷新已打开编辑器窗口；`EditorDomainBar` 动态追加自定义域按钮切换至 `features/studio-editor/components/PluginEditorHost.vue`；`JsonUiDockSlot` 与 `ModelAnimDockSlot` 通过 `STUDIO_PLUGIN_SLOTS_KEY`（`plugin-slots.ts`）与 `features/studio-editor/components/PluginDockTabs.vue` 在四停靠槽位挂载插件面板且不破坏原有 `useDockLayout` 持久化。
- **插件 MCP 工具（`group: 'plugins'`）**：
  - `MCP_TOOL_GROUPS` 末尾新增 `'plugins'` 分组；工具名统一规范化为 `plugin_<sanitizedPluginId>_<toolName>`（超过 64 字符时附 8 位 SHA256 哈希截断以符合 MCP 工具名长度上限），不得与内置工具重名，且不写入静态 `tools/**/*.tools.ts`（由 `modules/mcp/mcp.plugins.ts` 的 `buildPluginMcpTools` 与 `mcp.host.ts` 的 `ToolHost.refresh()` 随启动加载与 `plugins:changed` 刷新并广播 `notifications/tools/list_changed`，通过 `McpTool.rawInputSchema` 与 `validateJsonSchema` 校验参数）。
  - **严格默认停用**：`mcp.permissions.ts` 的 `defaultPermissionOf` 对 `group === 'plugins'` 工具恒返回 `'deny'`（不因 `read` / `local` 风险或开启 `unrestricted` 而自动启用）；仅当用户显式将其设为 `'allow'` 或 `'ask'` 后才对 Agent 暴露，且开启全局 `unrestricted` 时与其他未停用工具一致跳过主界面确认弹窗。
  - **Prompt Injection 围栏**：工具描述自动附加 `[插件工具 · <pluginId>]` 标识，返回文本经 `wrapUntrustedPluginOutput` 包裹不可信插件数据隔离边界。
