# ADR-0032：ModPC 开发包公开渠道下载、Worker 异步管线与安全清理护栏

> 状态：已接受 · 日期：2026-12-15

## 背景

开发包（MODPC，`Minecraft.Windows.exe`）是开发测试的必需前置，但此前存在三类约束与瓶颈：

1. **获取链路缺失**：过去官方工作站的版本接口与下载均走内部签名/令牌，工作台遵循平台安全红线未予复现，用户必须额外安装并登录官方工作站才能获取或更新开发包。现在上游公开元数据仓库（`etrnex-studio/nemc-devpack-update`）持续汇总官方公开静态 CDN 上的 ModPC 正式版与测试版清单（`patch.json` 与原始字节流 MD5），下载链路本身无需任何平台 Cookie、客户端令牌或 `dc_*` 参数。
2. **主进程阻塞与重复探测**：单个开发包包含 3 万余个文件，原有的同步/主进程扫描、目录体积遍历与 MD5 校验会阻塞事件循环，导致切换页面或触发扫描时界面卡顿；`mcstudio-locator` 每次调用均重新派生 `reg.exe` 子进程，进一步放大了延迟。
3. **只读保护与清理安全风险**：引入工作台直接下载与旧包清理能力后，必须确保 `MC Studio` 官方目录保持绝对只读，防止 OSS ETag 误用、重定向劫持、路径穿越、符号链接逃逸，以及误删默认版本或正在运行测试实例使用的版本。

## 决策

1. **基于公开元数据与官方静态 CDN 白名单的无凭据下载**：
   - 首选请求 GitHub API `data/modpc/channels.json?ref=main`（`Accept: application/vnd.github.raw+json`、`X-GitHub-Api-Version: 2022-11-28`、`ETag` / `If-None-Match`）；`304 Not Modified` 时直接刷新缓存时间，仅在请求失败或校验无效时降级查询 `data/pack-setting/latest.json?ref=main`；显式排除 `launcher_x64`、`PCLauncher_x64`、`PCLauncher`、`PcCpp` 与非四段数字版本号条目。
   - 通道抓取与文件下载分别使用独立的无 Cookie 内存会话分区（`nw-web-api` 与 `nw-public`），强制 `credentials: 'omit'` 与 `redirect: 'error'`，拒绝一切 HTTP 重定向。
   - `patch_url` 与单文件下载 URL 严格限制为 `https://g79.gdl.netease.com/` 与 `https://x19.gdl.netease.com/` 前缀，拒绝凭据、自定义端口、反斜杠与路径穿越片段（`..` / `%2e`）。
   - 全程校验真实内容摘要：下载 `patch.json`（上限 32 MB）先校验响应字节流 MD5，再先经 `.part` 原子落盘 `patch.json` 随后执行预检与下载，保证任何中断的半成品目录都必然带有清单而表现为 `incomplete`（不可启动）；单文件写入 `.part.<jobId>` 时同步计算流式 MD5 并核对一致后再重命名，严禁使用 OSS `ETag` 代替内容 MD5。

2. **`node:worker_threads` 独立工作线程、持久化缓存与两阶段无阻塞返回**：
   - 选用 `node:worker_threads`（`main/workers/devpacks-worker.ts` 与 `devpacks-worker-core.ts`，由 `main/infra/devpacks-worker-host.ts` 托管）承担 `scan-versions`、`dir-sizes`、`verify-md5` 与 `prepare-download`：开发包任务均为纯 Node `fs` 与 `crypto` I/O，无需独立 Chromium `UtilityProcess` 的进程与渲染引擎开销，且支持毫秒级硬中止与 Vitest 直接单测。
   - 将清单流式扫描器与数字版本比较纯函数提取至 `shared/devpacks-manifest.ts` 与 `shared/devpacks-version.ts`，由主进程与工作线程共享，满足模块与依赖边界。
   - 新增 `<userData>/cache/devpacks-channels.json` 与 `<userData>/cache/devpacks-scan.json` 两份持久化缓存；`devpacks:overview` 合并 `inflightOverview` 并发请求并以缓存体积执行两阶段渐进返回（`devpacks.store.ts` 随后触发单次 `devpacks:sizes` 并在后台推送 `devpacks:sizes-updated`）；`mcstudio-locator` 增加会话级内存缓存与并发去重，避免重复调用 `reg.exe`。
   - 下载前预检（`prepare-download`）在工作线程内完成断点续传核对与跨版本只读复用：按同主次版本与新版本优先顺序读取本地可用目录，采用单遍流式拷贝同步计算 MD5 后原子重命名，禁用硬链接以免跨版本或跨权限污染。

3. **独立工作台下载目录、来源收敛与五重安全清理护栏**：
   - 新增 `workbench` 来源（默认 `<存储根目录>/devpacks/<版本号>/`，无存储根目录时回退 `<userData>/devpacks/<版本号>/`）；下载目录可经系统目录对话框单独更改（拒绝符号链接、`userData` 根、MC Studio 目录以及 `testing`/`toolkits`/`review` 重叠），**不随**「设置 › 通用 › 存储」的存储位置迁移静默搬运，且禁止经 `settings:update` 传入路径。
   - 将 `MC Studio` 降级为被动只读兼容与跨版本复用源：同版本时 `workbench` 优先于 `mcstudio`，移除 `open-studio` 联动及基于 `current.json` / `gamecache` 的 MC Studio 更新态推断。同时移除自定义只读目录（`custom` / `devpackDirs`）与全局手动固定默认版本（`set-default` / `devpackDefault`；既有 `settings.json` 中的旧字段由 Zod 静默忽略以保持向后兼容）：全局默认版本始终自动选择最新的完整版本（同版本优先 `workbench`），单测试存档的自定义开发包选择保留在开发测试模块（路径失效时自动回退默认）。侧栏 `Update!` 提示由 `officialLatest`（官方推荐正式版在本机尚未完整安装）驱动。
   - 所有自动清理与手动删除统一经过五重护栏：来源守卫（仅 `workbench` 直接子目录，禁止操作只读 `mcstudio`）、默认版本守卫（批量清理跳过默认版本；手动删除默认版本后自动切换为剩余最新完整版本）、运行中测试实例守卫（通过 `testing` 模块注入的 `runningDevpacks()` 排除占用版本）、忙碌锁守卫（与活跃 `verify` / `download` 互斥并返回 `devpack_busy`）、以及路径 containment 与 `lstat`/`realpath` 符号链接/联接防护。

4. **全局更新弹窗、后台通知与开发包页面重构**：
   - 将下载进度、阶段 2 体积映射、通道刷新状态与跳过版本持久化（`localStorage` 键 `nw.devpack-update-skipped`）集中保存在全局 `stores/devpacks.store.ts` 中，跨路由切换不丢失状态。
   - 新增挂载于 `AppShell` 的全局开发包更新弹窗与通知协调机制（`layouts/DevPackUpdateDialog.vue`、`layouts/use-devpack-update-notice.ts`，与 `use-update-notice.ts` 共用 `layouts/notice-actions.ts`）：检测到尚未完整安装的 `officialLatest` 时自动弹出（手动检查可绕过跳过记录），若应用更新日志弹窗（`UpdateChangelogDialog`）正打开则延后展示避免双弹窗叠层；支持弹窗内直接下载与切为后台下载，后台下载完成后若弹窗已关闭且用户不在开发包页则在右下角通知并提供“前往开发包 / 立即启动”。
   - 重做 `DevPacksView.vue`：采用精简两行焦点区的 `DevPackHero`（默认版本聚焦启动或首次一键下载引导 + 3 列等宽可点击 KPI 切换计数器）、实时下载与复用进度面板 `DevPackDownloadPanel`、页顶 `official` 一键更新提示条 `DevPackNotices`，以及三页签工作区（`本机版本` / `官方版本渠道` / `存储与启动设置`）；渠道卡包含推荐版本横幅（`stable` `--nw-gold-soft` / `beta` `--nw-info-soft`）与嵌入式版本列表，概览拆分为下载目录与清理、默认版本与启动参数、MC Studio 兼容目录三张子卡片；并在「设置 › 开发套件」新增 `DevPacksCard.vue` 配置启动自动检查（延迟 8 秒静默刷新）、手动检查更新、下载后自动清理与保留数量（1–20，默认 3）。

## 影响

- 用户无需依赖或登录官方工作站即可在工作台内检查、下载、跨版本复用、修复、校验与安全清理 ModPC 开发包；原有 `MC Studio` 目录作为被动只读兼容与复用源无缝共存，工作台目录在同版本下优先。
- 主进程在扫描、体积统计、MD5 校验与下载预检期间保持无阻塞响应，侧栏与开发包页实时同步进度与运行占用状态。
- 所有外网前缀、重定向拒绝、流式 MD5、路径 containment、符号链接防护与五重清理护栏均有对应单元测试与安全检查覆盖；平台交互安全边界与「不分发二进制、不复现官方令牌、不传 `dc_*`」红线保持不变。
