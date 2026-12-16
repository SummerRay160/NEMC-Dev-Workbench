# 开发包管理

> 状态：生效 · 更新：2026-12-15
>
> 模块边界见[目录与边界 §10](source-layout.md#10-本地资源与开发测试的模块边界)，相关架构决策见 [ADR-0032](../project/decisions/0032-devpacks-download-and-worker.md)。

## 1. 概念

**开发包**指网易提供给开发者测试用的开发版游戏客户端（MODPC，`Minecraft.Windows.exe` 与数据文件），每个版本独立一个目录，内含 `patch.json`（文件清单与 MD5）与可执行文件。工作台支持：

- 通过公开版本渠道清单检查 ModPC 正式版与测试版，直接从官方静态 CDN 无凭据下载、跨版本复用、断点续传与修复，提供全局更新弹窗与后台下载完成通知，并管理工作台下载目录与旧版本安全清理；
- 将官方工作站（`MC Studio`）作为被动只读兼容与跨版本复用源进行扫描与校验，不改写或删除其中的任何文件；
- 自动选择全局默认版本（同时支持在[开发测试](dev-testing.md)中为单个测试存档指定开发包），并经 MCDK 启动测试存档。

开发包是 Windows 程序；非 Windows 系统上页面显示“当前系统不支持”，侧栏不显示提示，所有写操作与下载接口返回 `windows_only`。

## 2. 来源与下载目录

工作台扫描两类来源，`workbench` 优先级始终高于 `mcstudio`（来源列表、同版本去重与自动默认版本均优先 `workbench`）；官方工作站目录作为被动只读兼容与跨版本复用源，保护边界如下：

| 来源           | 标识        | 位置                                                                                                                                                      | 工作台的权限                                                               |
| -------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 工作台下载目录 | `workbench` | 默认 `<存储根目录>/devpacks/<版本号>/`（未配置资源库与存储根目录时回退 `<userData>/devpacks/<版本号>/`）；可单独更改位置                                  | 读写：在线下载、断点续传、补全修复、受五重安全护栏保护的清理删除           |
| 官方工作站目录 | `mcstudio`  | 经 `infra/mcstudio-locator.ts` 查注册表 `HKCU\SOFTWARE\Netease\MCStudio` (`DownloadPath`) 或各盘根目录 `MCStudioDownload` 下的 `game\MinecraftPE_Netease` | 永远只读：被动兼容扫描、校验、启动、打开目录、跨版本复用源；绝不改写或删除 |

### 2.1 下载目录策略

- **独立于存储迁移**：默认指向 `<存储根目录>/devpacks`，但**不随**「设置 › 通用 › 存储」的存储位置迁移静默搬运（[本地存储 §7](local-storage.md#7-存储根目录)）。若 `devpackDownloadDir === null` 时用户配置了新的存储根目录，默认下载目录随之解析到新位置。
- **选择校验**：`devpackDownloadDir` 不可通过 `settings:update` 提交修改，只能经系统目录选择对话框路由 `devpacks:choose-download-dir` 更改或 `devpacks:reset-download-dir` 恢复默认。下载进行中禁止切换（返回 `download_running`）。主进程强校验拒绝以下位置（返回 `devpack_unsafe_path`）：
  1. 目标路径为符号链接/目录联接或非目录；
  2. 与 `MC Studio` 下载目录或安装目录重合或互为父子；
  3. 位于 `<存储根目录>/testing`、`<存储根目录>/toolkits`、`<存储根目录>/review` 或 `<userData>` 内部或与之重合。

## 3. 版本扫描、Worker Thread 与两阶段缓存

单个开发包通常包含 3 万余个文件，所有扫描、目录体积遍历、流式 MD5 校验与下载前跨版本复用均在独立的 `node:worker_threads` 工作线程（`main/workers/devpacks-worker.ts` + `devpacks-worker-core.ts`，由 `main/infra/devpacks-worker-host.ts` 托管）中执行，避免阻塞主进程事件循环。主进程退出时（`bootstrap-local.ts` 的 `stop()`）主动取消活动任务并调用 `workerHost.dispose()` 销毁线程。

### 3.1 `mcstudio-locator` 会话缓存

`main/infra/mcstudio-locator.ts` 在首次探测时执行 `reg.exe query` 与盘符扫描，并将结果缓存在会话内存中，同时合并并发探测请求（`inflight`）。后续调用先用轻量的 `isDirectory(cached.downloadPath)` 验证目录仍存在即直接返回，仅当缓存目录失效或显式传入 `forceRefresh: true` 时重新探测。

### 3.2 扫描缓存与两阶段无阻塞返回

- **持久化扫描缓存**：`<userData>/cache/devpacks-scan.json`（`AppPaths.devpacksScanFile`，由 `createJsonStore` 原子读写）。每条记录以规范化路径为键，保存 `stamp`（`patch.json | Minecraft.Windows.exe` 的 `size:mtimeMs` 拼接）、版本状态、文件数、缺失数、目录体积 `sizeBytes` 及 `sizeStamp`（目录与 `patch.json` 的 `mtimeMs`）。超过 30 天未见的失效条目会在扫描后清理（上限 200 条）。该文件不属于「设置 › 存储」清理缓存的范围。
- **阶段 1（快速列表）**：`devpacks:overview` 经 `inflightOverview` 合并并发调用，通过 Worker 的 `scan-versions` 任务执行扫描。命中 `stamp` 时直接复用缓存状态；未命中时在 Worker 中用 `readdir(..., { recursive: true })` 与共享流式扫描器 `shared/devpacks-manifest.ts`（零大对象分配）统计文件数与缺失数。`workbench` 来源在枚举目录时严格拒绝符号链接与路径越界，同版本去重与排序时优先保留 `workbench`。阶段 1 直接带出缓存的 `sizeBytes`，毫秒级返回列表。
- **阶段 2（后台体积补全）**：渲染进程全局 store（`stores/devpacks.store.ts`）在收到概览后触发一次 `devpacks:sizes`。Worker 的 `dir-sizes` 任务跳过 `sizeStamp` 命中项，对脏目录以非跟随链接方式（`lstat` 忽略符号链接，64 并发分批 `stat`）计算字节数，回写 `devpacks-scan.json` 并通过 `devpacks:sizes-updated` 推送增量映射（渲染端仅原地更新 `sizes`，不再反向触发 `devpacks:sizes`）。若上一次体积任务尚未完成，新请求会先取消旧任务。

### 3.3 版本状态与完整性校验

- **状态判定**：`ok`（`Minecraft.Windows.exe` 存在且 `patch.json` 中全部文件存在）、`incomplete`（缺可执行文件或清单中的文件缺失）、`unknown`（没有可解析的 `patch.json`）。
- **占用标记（`inUse`）**：由注入的 `runningDevpacks()` 端口查询 `testing` 模块所有存活测试实例（含重启接回的会话），标记当前正在运行的版本，用于界面展示与删除拦截。
- **手动完整性校验**：用户触发 `devpacks:verify` 后在 Worker 的 `verify-md5` 任务中执行（同一时刻只允许 1 个校验任务，与同一目标的下载互斥并返回 `devpack_busy`）。以 `HASH_LIMIT = 4` 并发流式计算文件 MD5，拒绝越界路径与符号链接文件；每 100 个文件或 250ms 推送 `devpacks:verify-progress`；支持经 `devpacks:cancel-verify` 中止可读流并立即返回。

## 4. 默认版本、自动检查、更新提示与侧栏提示

- **默认版本**：全局默认版本始终自动选择版本号最新的 `status === 'ok'` 版本（按四段数字版本 `shared/devpacks-version.ts` 降序比较，同版本优先 `workbench` 来源）；不提供全局手动固定默认版本。需要针对特定测试存档使用其他版本时，可在[开发测试](dev-testing.md)中按存档单独指定。
- **侧栏提示（`DevPackHint`）**：按优先级判定：
  - `none`：本机没有任何开发包（侧栏显示“未安装”）；
  - `attention`：本机有版本但没有任何 `status === 'ok'` 的完整版本（侧栏显示“需处理”）；
  - `update`：存在官方推荐正式版（`officialLatest`）且本机尚未完整安装该版本（侧栏显示 `Update!`）。
- **启动自动检查更新**：受 `settings.devpacks.autoCheck`（默认 `true`）控制。`bootstrap-local.ts` 在 `start()` 阶段通过 `startAutoCheck()` 调度一次 8 秒延迟检查（仅 Windows，`setTimeout(..., 8_000).unref()`），静默拉取公开渠道元数据；请求成功时刷新概览并广播 `devpacks:changed`，失败仅记日志并保留本地缓存。
- **全局更新弹窗与后台下载完成通知**：由 `layouts/use-devpack-update-notice.ts` 挂载在 `AppShell` 中统一调度，并与应用更新通知（`layouts/use-update-notice.ts`）共用按钮渲染辅助 `layouts/notice-actions.ts`：
  - **自动与手动触发**：当存在尚未完整安装的 `officialLatest`、当前未处于活动下载阶段且用户不在开发包页时，自动弹出 `layouts/DevPackUpdateDialog.vue`（`AppDialog size="md"`），展示版本变更对比（当前默认版本 → 官方推荐正式版，或首次安装引导）、正式版轨道标签、预估体积、工作台下载目录与本地复用说明；弹窗内直接支持“立即下载”（内联 `NProgress` 进度条、阶段、文件数、复用数、字节进度与下载速率）、“后台下载”、完成后“前往开发包 / 立即启动”；
  - **跳过版本持久化**：点击“跳过此版本”将版本号写入 `localStorage`（键 `nw.devpack-update-skipped`，由 `stores/devpacks.store.ts` 维护），自动检查不再对该版本重复弹窗；手动点击“检查更新”时设置 `manualCheck` 绕过已跳过记录；
  - **防叠层协调**：若应用更新日志弹窗（`UpdateChangelogDialog`）当前打开（`updater.changelogOpen === true`），开发包更新弹窗自动延后至其关闭后再决定是否弹出，避免双弹窗叠加；
  - **后台下载完成通知**：当下载从活动阶段进入 `done` 且弹窗已关闭、用户不在开发包页时，在主窗口右下角展示 `useNotification` 通知，提供“前往开发包”与“立即启动”。

## 5. 页面与设置

### 5.1 `工具 › 开发包`（路由 `devpacks`）

页面状态（`overview`、`sizes`、`activeDownload`、`checkingUpdates`、`cleanupPreview`、`skippedVersion`、`updatePromptOpen`、`manualCheck`）集中由全局 `stores/devpacks.store.ts` 维护，并统一订阅 `devpacks:download-progress`、`devpacks:sizes-updated`、`devpacks:changed`、`settings:changed` 与 `testing:changed`，切出页面后返回不丢失下载进度。

- **页头**：标题与渠道管理说明；右侧操作（Windows 下显示）为次要按钮“检查更新”“重新扫描”，主按钮焦点留给下方 `DevPackHero`。
- **顶部摘要卡（`DevPackHero.vue`）**：左侧为精简两行焦点区——有默认版本时首行展示 `StatusDot` 状态点、状态文案、来源标签与 `--nw-gold`“最新”标签，次行同行展示大号版本号（悬停查看路径）与主按钮“启动开发包”；尚无默认或空态时展示引导标题、工作台下载目录（`MarqueeText` + “更改位置…”）与唯一主按钮“一键下载最新版”（或无渠道数据时的“检查官方版本”）。右侧为 3 列等宽对齐、可点击切换页签的实时状态计数（`本机版本` / `官方最新` / `工作台占用或保留策略`）。
- **下载进度面板（`DevPackDownloadPanel.vue`）**：位于摘要卡下方，活动阶段（`manifest` / `preflight` / `copying` / `downloading` / `verifying`）展示版本号、轨道标签、阶段文案、`NProgress` 进度条、文件进度、已复用文件数、字节进度、下载速率与目标路径，支持“取消”；到达终态（`done` / `cancelled` / `error`）后以可关闭的 `NAlert` 保留摘要，提供快速“启动”/“打开目录”（完成）、断点续传说明（取消）或本地化错误原因与“重试”（失败）。
- **官方更新提示条（`DevPackNotices.vue`）**：存在尚未完整安装的 `officialLatest` 且当前未处于活动下载阶段时，在页顶展示 `official` 警告提示条并提供一键下载到工作台目录的按钮。
- **三页签工作区（`NTabs type="line"`）**：分为 `本机版本`、`官方版本渠道` 与 `存储与启动设置`（已安装本地版本时默认停留在 `本机版本`，尚未安装时默认打开 `官方版本渠道`），配合 `nw-fade` 切换：
  - **本机版本（`DevPackRow.vue` + 内联 `DevPackVerifyPanel.vue`）**：放在带描边圆角的嵌入式列表容器中，行间以细分隔线隔开，按版本号降序排列（同版本 `workbench` 在前）；默认行以浅主色底与左侧 3px 主色竖条标出，异常行带左侧 3px 错误色竖条。每行从左到右为版本号（主号醒目、补丁号淡化；缺文件或校验失败标红）、固定顺序标签（来源 `工作台下载`/`MC Studio` → 最高优先级问题标签“缺失”/“校验未通过”/“无清单” → 运行中/下载中状态 → 默认 → 金色 `--nw-gold`“最新”）、占用空间（阶段 1 显示缓存值或“统计中…”）、“启动”按钮与 `⋯` 菜单（打开目录、完整性校验、分隔线、删除版本）。“删除版本”仅对非运行中、非校验中、非下载中的 `workbench` 版本可用（禁用时悬停提示原因）；删除需二次确认，删除默认版本后将自动切换为剩余最新的完整版本。空态时提供“一键下载最新版”（已知 `officialLatest` 时）、“官方版本渠道”与“重新扫描”按钮。
  - **官方版本渠道（`DevPackChannelsCard.vue`）**：独立页签内的 `NCard`，顶部工具栏左侧为 `正式版 (stable)` / `测试版 (beta)` 分段切换，右侧展示“离线缓存”标签（`stale === true` 时）、上次检查相对时间与 `HelpTip`；上方为当前轨道推荐版本横幅（`stable` 使用 `--nw-gold-soft` 渐变，`beta` 使用 `--nw-info-soft` 渐变，含预估体积与主下载/修复动作）；下方嵌入式列表展示每轨前 10 个版本、版本号、渠道标签（金色 `--nw-gold`“最新正式版”、“上一正式版”、蓝色“官方推荐”（测试版推荐指针，悬停 `NTooltip` 说明渠道指针与列表更高版本号构建实体的区别）、“暂不可用”；推荐行带左侧 3px `--nw-gold` / `--nw-info` 竖条高亮）、预估体积与操作/状态（“下载中 X%”、“已安装”、“补全修复”或“下载”；对 `mcstudio` 的残缺版本提示将下载完整副本至工作台目录而不改动只读源）。
  - **存储与启动设置（`DevPackOverviewCard.vue`）**：拆分为三张子卡片——`下载目录与旧版本清理`（`默认`/`自定义` 标签、路径展示、“更改位置…”、“恢复默认”、“打开目录”与旧版本清理策略摘要、“清理旧版本”预览确认弹窗 `DevPackCleanupDialog.vue` 及“清理设置”跳转入口）、`默认版本与启动参数`（展示自动选择的默认版本与启动参数 `LaunchArgsField`）与 `MC Studio 兼容目录`（简洁展示只读探测路径、只读/未下载标签与探测来源提示）。

### 5.2 启动与额外参数

- **“启动”**：以版本目录为工作目录运行 `Minecraft.Windows.exe`（不经 shell），在独立工作线程（`infra/launch-detached.ts`）中创建进程，避免杀毒软件同步扫描阻塞主线程。命令行仅追加用户设置的额外参数，不带账号与统计参数，也不写 `netease_data.json`。正在下载中的版本拒绝启动（`devpack_busy`）。
- **额外参数（`settings.devpackLaunchArgs`）**：按空白拆分（保留双引号内空白），最多 32 个参数、2000 个字符，禁止任何以 `dc_` 开头的参数。

### 5.3 设置页联动

- **设置 › 开发套件 › 开发包（`DevPacksCard.vue`）**：配置“启动后自动检查更新”（`autoCheck`，默认开启）、“下载后自动清理旧版本”（`autoCleanup`，默认关闭）、“保留版本数量”（`keepCount`，整数 `1–20`，默认 `3`），以及开发包下载目录的展示，提供“检查更新”“更改位置…”“恢复默认”“打开目录”与前往开发包页入口。
- **设置 › 关于 › 软件更新（`UpdateCard.vue`）**：底部提供前往设置 › 开发套件管理 ModPC 开发包更新与清理设置的快捷跳转。

## 6. 渠道元数据、下载管线与安全护栏

### 6.1 官方版本渠道与降级镜像

- **首选渠道清单**：请求 GitHub API 公开接口 `https://api.github.com/repos/etrnex-studio/nemc-devpack-update/contents/data/modpc/channels.json?ref=main`，经独立无 Cookie 分区（`nw-web-api` / `createWebApi`，上限 4 MB、超时 20s、`credentials: 'omit'`、`redirect: 'error'`）发送，携带 `Accept: application/vnd.github.raw+json`、`X-GitHub-Api-Version: 2022-11-28` 与本地缓存的 `If-None-Match`。
  - 返回 `304 Not Modified` 时刷新 `fetchedAt` 与 `etag` 并直接沿用缓存，不触发降级。
  - 解析时显式排除 `tracks.launcher_x64`、`active_channels.launcher_x64`、`entity_key` 为 `PCLauncher_x64`/`PCLauncher`/`PcCpp`/`launcher_x64` 以及不符合数字版本规范（`/^\d+(?:\.\d+){1,3}$/`）的条目，且每条 `patch_url` 必须通过 CDN 白名单校验。
- **降级镜像**：仅当 `channels.json` 请求失败（非 `304`）或未通过 schema 校验时，回退请求 `data/pack-setting/latest.json?ref=main`。按 `Haldra` 与 `netease_mcs_`（`stable`）/ `netease_release2_`（`beta`）路径特征及指针键（`stable_new_haldra_x64`、`stable_haldra_x64`、`beta_haldra_x64`）归类并排除启动器实体，每轨按版本号降序保留最多 10 条。
- **本地通道缓存**：保存在 `<userData>/cache/devpacks-channels.json`（`AppPaths.devpacksChannelsFile`），新鲜窗口为 6 小时；若远端拉取失败且本地已有缓存，返回缓存并标记 `stale: true`。缓存读写均通过 zod 剔除非法条目。

### 6.2 在线下载管线与跨版本复用

下载请求由 `devpacks.download.ts` 与 `infra/devpacks-cdn.ts` 编排，同一时刻仅允许 1 个下载任务（`download_running`），支持经 `devpacks:cancel-download` 协作中止：

1. **URL 白名单与无重定向**：`patch_url` 与全部单文件 URL 必须严格匹配 `https://g79.gdl.netease.com/` 或 `https://x19.gdl.netease.com/`，拒绝凭据、自定义端口、反斜杠、`..` 与 `%2e`。经 `publicSession()`（`nw-public` 内存无 Cookie 分区）发送，强制 `credentials: 'omit'` 与 `redirect: 'error'`，拒绝任何 HTTP 重定向。
2. **清单校验与原子落盘顺序**：以 32 MB 上限、60s 超时拉取 `patch.json`，流式计算原始响应字节流真实 MD5（禁止拿 OSS `ETag` 充当内容 MD5）并与渠道元数据声明的 `md5` 比对；随后扫描 `md5` 表与 `dirs` 数组并校验全部相对路径不含 `..`、盘符或控制字符。校验目标目录与下载根目录均为非符号链接且满足路径 containment 后，**先将 `patch.json` 经 `.part.<jobId>` 原子写入目标目录**，确保任何中断的半成品目录都带有清单而呈现为 `incomplete`（不会变成允许启动的 `unknown`）。
3. **Worker 断点续传预检与单遍跨版本复用**：调用 Worker 的 `prepare-download`：
   - 递归清理目标目录内遗留的 `*.part.*` 临时文件；
   - 对目标目录已存在的目标文件校验路径 containment 与非符号链接后，以 `HASH_LIMIT = 4` 流式校验 MD5，已一致的文件直接跳过；
   - 收集本地可用版本作为只读 `donorDirs`（按同主次版本系列 `majorMinorOf` 优先、`ok` 状态优先、新版本优先排序），在校验源路径树无符号链接越界后执行**单遍流式拷贝 + 同步计算 MD5**，写入 `<dest>.part.<jobId>` 并在流结束后核对 MD5 一致再原子重命名（普通文件拷贝，禁止硬链接）。
4. **8 并发 CDN 下载与重试**：对剩余缺失文件以 `DOWNLOAD_CONCURRENCY = 8` 并发下载。构造 URL 时对清单相对路径按 `/` 分段逐段 `encodeURIComponent`（适配含空格的路径键），流式写入 `.part.<jobId>` 并同步计算 MD5 核对后原子重命名。网络中断、超时、HTTP 429 与 5xx 最多指数退避重试 3 次（`500ms`、`1500ms`、`3500ms`）；4xx、重定向、URL 非法或取消立即停止。
5. **收尾与自动清理**：补建经 containment 校验的空目录 `dirs`，刷新概览并广播 `devpacks:changed`；若开启 `settings.devpacks.autoCleanup`，自动执行一次旧版本清理。

### 6.3 五重安全清理与删除护栏

所有批量清理（`cleanup` / `previewCleanup`）与手动删除单个版本（`deleteVersion`）均经过 `devpacks.cleanup.ts` 的五重硬性守卫：

1. **来源守卫**：仅允许删除 `source === 'workbench'` 且位于当前工作台下载根目录直接子目录下的版本；`mcstudio` 永远拒绝（`devpack_readonly_source`）。
2. **默认版本守卫**：批量清理跳过当前有效默认版本（`v.isDefault`）；手动删除当前默认版本后，后续扫描自动改选剩余最新的完整版本。
3. **运行中测试实例守卫**：通过注入的 `runningDevpacks()` 端口检查所有存活测试实例，正在被占用的版本一律跳过或拒绝（`devpack_in_use`）。
4. **忙碌锁守卫**：正在执行完整性校验或下载的版本目录互锁，一律跳过或拒绝（`devpack_busy`）。
5. **路径 Containment 与符号链接防护**：删除前通过 `lstat` 与 `realpath` 确认下载根目录与目标版本目录均真实存在、非符号链接/目录联接且目标严格为下载目录的直接子目录，随后以不跟随链接的 `removeTree` 删除并清理 `devpacks-scan.json` 对应条目。

保留策略：对 `workbench` 版本按版本号降序排列，保留排序最靠前的 `keepCount`（1–20，默认 3）个 `status === 'ok'` 的版本，加上受默认、运行中与忙碌锁保护的版本；其余未受保护的旧版本与残缺版本纳入清理候选。

## 7. 模块与接口

- **共享纯逻辑**：`shared/devpacks-manifest.ts`（`scanPatchManifest`、`scanMd5ObjectEntries`、`normalizeManifestRelParts`、`normalizeManifestDirParts`、`isAllowedDevpackCdnUrl`）、`shared/devpacks-version.ts`（`isVersionName`、`majorMinorOf`、`newestFirst`）、`shared/dto/devpacks.ts` 与 `shared/dto/settings.ts`（`DevPackSettings`、`devpackDownloadDir`）。
- **基础设施适配器**：`main/infra/mcstudio-locator.ts`（带会话缓存与并发去重）、`main/infra/devpacks-cdn.ts`（GitHub 渠道拉取、CDN 白名单校验与流式 MD5 下载）、`main/infra/devpacks-worker-host.ts`（托管 `out/main/devpacks-worker.js`）。
- **工作线程**：`main/workers/devpacks-worker.ts` 与 `main/workers/devpacks-worker-core.ts`。
- **业务模块 `main/modules/devpacks`**：
  - `devpacks.channels.ts`（通道解析、`ETag` 缓存与 `latest.json` 降级）、`devpacks.download.ts`（下载管线）、`devpacks.paths.ts`（目标校验、原子写清单、复用源排序）、`devpacks.progress.ts`（速率统计与节流推送）、`devpacks.cleanup.ts`（五重护栏清理与下载目录校验）；
  - `devpacks.scan.ts`、`devpacks.size.ts`、`devpacks.verify.ts`、`devpacks.overview.ts`、`devpacks.default.ts`、`devpacks.launch.ts`、`devpacks.service.ts`、`devpacks.ipc.ts`；
  - 对开发测试提供只读消费端口：`command(path, leading)`、`current()`。
- **IPC 通道（`shared/ipc/areas/devpacks.ts`，16 个调用 + 4 个事件）**：
  - 查询与扫描：`devpacks:overview`、`devpacks:check-updates`、`devpacks:sizes`；
  - 下载与取消：`devpacks:download`、`devpacks:cancel-download`；
  - 清理与删除：`devpacks:preview-cleanup`、`devpacks:cleanup`、`devpacks:delete-version`；
  - 下载目录：`devpacks:choose-download-dir`、`devpacks:reset-download-dir`、`devpacks:open-download-dir`；
  - 校验与启动：`devpacks:verify`、`devpacks:cancel-verify`、`devpacks:open-folder`、`devpacks:launch`、`devpacks:set-launch-args`；
  - 推送事件：`devpacks:verify-progress`、`devpacks:download-progress`、`devpacks:sizes-updated`、`devpacks:changed`。
- **渲染进程**：`stores/devpacks.store.ts`（跨路由状态、事件订阅与跳过版本持久化）、`layouts/`（`DevPackUpdateDialog.vue`、`use-devpack-update-notice.ts`、`notice-actions.ts`）、`features/devpacks/`（`DevPacksView.vue`、`DevPackHero.vue`、`DevPackChannelsCard.vue`、`DevPackDownloadPanel.vue`、`DevPackOverviewCard.vue`、`DevPackCleanupDialog.vue`、`DevPackNotices.vue`、`DevPackRow.vue`、`DevPackVerifyPanel.vue`、`LaunchArgsField.vue`、`devpacks-api.ts`、`devpack-notices.ts`）、`features/settings/components/DevPacksCard.vue` 与 `UpdateCard.vue`。
