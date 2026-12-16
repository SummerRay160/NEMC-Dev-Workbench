# 开发测试

> 状态：生效 · 更新：2026-12-15

由 MCDK 启动本机已安装的开发包（开发版游戏客户端），把项目的行为包与资源包装进测试存档。每个测试存档是一个 MCDK 隔离会话（Lane）：独享包目录与存档，可以同时运行多个。不登录、不连接官方工作站的启动器、不传账号与统计参数。

决策见 [ADR-0019](../project/decisions/0019-mcdk-exemption.md)（取代 [ADR-0017](../project/decisions/0017-dev-testing.md) 的联接与 `.cppconfig` 做法）与 [ADR-0033](../project/decisions/0033-plugin-system.md)（插件向开发测试注入辅助包、C++ 插件与外观控制）。工作台只使用 MCDK 文档（`docs/cli.md`）记载的命令、配置项与 JSON 输出。开发包的下载、检测与版本管理见 [开发包](devpacks.md)，测试数据的位置见[本地存储 §7](local-storage.md#7-存储根目录)，插件体系见[插件系统](plugins.md)。

## 1. 范围

- 支持：附加包、材质包、地图项目。地图项目的根目录有 `level.dat`，由 MCDK 的 `world_source_path` 部署为运行时世界，可以选择每次启动重新部署（`reset_world`）。
- 一起装载：可以选几个其他项目同时装入。项目的前置（[项目管理设计 §13](project-management.md#13-前置关系)）默认逐层带上；记录了但本机没有登记的前置会列出名称，无法装载。
- 多开：不同的测试存档可以同时运行；同一个存档正在运行时再次启动只是回到它。
- 系统：只支持 Windows。其他系统上界面显示说明，接口一律拒绝。
- 不做：联机测试、云端组件、MCDK 的 global 与 world 两种联接模式、MCDK 的 Safaia 日志（`log_protocol: 1`）；开发包的官方渠道检查、下载与版本管理由[开发包](devpacks.md)模块负责，开发测试只消费已就绪的开发包，自身不执行下载。

## 2. MCDK（必需前置）

设置 › 开发套件 › MCDK，与 Git 设置同构：

- **查找顺序**：设置中指定的路径 → 环境变量 `MCDK_PATH` 与 `PATH` → 工作台下载目录 `<存储>/toolkits/MCDevTool/<标签>/` → 扫描各盘根目录下的 `MCDevTool`、`mcdk`、`Tools` 等与用户目录（广度优先，深度 5，最多 4000 个目录、4 秒）。结果缓存，重新检测时刷新。
- **版本判定**：
  - 同目录没有 `mcdev-lane-shim.dll` 的视为低于 1.6.5，**不运行它**：旧版本收到不认识的参数会进入交互模式，甚至按所在目录的配置启动游戏。
  - 其余在空的临时目录里运行 `mcdk -v`（4 秒超时），低于 1.6.5 警告。
  - 不支持 `-v` 的版本（上游 v1.6.5 即是），看 `mcdk help run` 是否有 `--session`，有则视为可用、版本未知。
- **下载最新版**：读取 GitHub 发布页 `releases/latest`，只认官方仓库的 `mcdk_win32_x64.zip`，按发布页给出的 SHA256 摘要校验后解压到下载目录，写入 `install.json`。发布页没有摘要时拒绝。
- **下载目录**：开发套件都下载到存储根目录（默认资源库，见设置 › 通用 › 存储）的 `toolkits/<上游项目名>/<版本>/`，例如 `toolkits/MCDevTool/v1.6.5`、`toolkits/tracy/0.11.1`；迁移存储位置时和 `testing/` 一起搬走。缓存的查找结果所指的文件不存在时（迁移或手动删除后）自动重新查找。
- 缺少 MCDK、版本过低或指定路径不可用时，开发测试页给出说明与“前往设置”。

## 3. 启动

1. **存档**：新建时生成 ID（`s` 加 10 位十六进制），会话名为 `nw-<存档 ID>`；同一个存档已在运行时直接返回。新建存档时名称不能与同一项目的已有存档重复（忽略首尾空白与大小写；再次启动已有存档不检查），界面上的默认名称会自动顺延。
2. **收集包与插件注入**：收集主项目与一起装载的项目的包目录（绝对路径；主项目是地图时，它自己的包由地图源目录处理）。非安全启动（`safeMode` 不为 `true`）时，在工程包校验之后通过 `TestingPluginsPort`（5 秒有界超时）获取已启用插件贡献的临时辅助包目录（不拷贝到项目目录、不写入 `workbench.json`）、MCDK C++ DLL、白名单 `window_style` 覆盖及 `full` 隔离下的 `options.txt` 临时覆盖；同时核对 `<存档目录>/runtime-plugins.json` 账本，清理已停用、已卸载或上次异常退出遗留在 `world_behavior_packs.json` / `world_resource_packs.json` 中的陈旧插件包条目，并在 `full` 隔离下为 `options.txt` 建立 `.nw-backup` 备份或 `.nw-created` 新建标记。
3. **开发包**：使用存档单独指定的开发包，或自动选定的全局默认开发包（最新完整版本，同版本优先工作台下载目录），取 `Minecraft.Windows.exe` 的路径与版本；若存档记录的 `devpackPath` 已不存在，自动回退到默认开发包并将存档的指定路径重置为 `null`。
4. **写配置**：`<项目>/.mcwb/mcdk/configs/<存档 ID>.json`，内容为 MCDK 设置（§4.1，含按规则合并后的插件贡献项）加上存档自己的选项，只写 README 记载的配置项；确保 `.mcwb/.gitignore` 含 `mcdk/`。
5. **记录**：先把存档写进 `saves.json` 再启动，启动之后的任何失败都不会留下没有记录的存档目录与游戏（§7）。
6. **运行**：`mcdk run --project <项目>/.mcwb/mcdk --config <配置> --session nw-<存档 ID> --lane <full|worlds> --lane-root <存储>/testing/<项目>/<存档>/lane --detach --reuse --set mcp_server_config.server_ip=127.0.0.1`（不隔离时不带 `--session`、`--lane`、`--lane-root`，见 §3.1）；MCDK 设置里开了任一项自动热更新时加 `--hot-reload`（不加时 `run` 会全部关闭）。若插件贡献了 `injectionMode: 'env'` 的 DLL，经 `McdkRunArgs.env` 合并去重后传入 `MCDEV_PLUGINS` 环境变量。`--detach` 在游戏进程创建后返回会话信息，工作台不阻塞。
7. **登记实例**：打开本次运行的日志文件，记录 `gamePid` 与 `injectedPlugins` 到日志来源（`LogSource`），开始拉取日志与状态（§6），并打开日志窗口切到这个实例。启动失败时把原因（含注入插件列表）记到存档上。

开发测试界面“启动测试”旁同时提供“无插件安全启动”（`testing:launch` 传入 `safeMode: true`），跳过全部插件辅助包、MCDK DLL、窗口覆盖、游戏设置覆盖与生命周期钩子，用于排查异常闪退。

### 3.1 隔离方式

新建存档时选定，之后不能改（MCDK 规定同一个 Lane 建好后不能换级别）。记录中没有隔离方式的存档按“存档隔离”处理。

| 方式             | MCDK                       | 独享               | 与真实游戏共用                                                                                                                |
| ---------------- | -------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| 完全隔离（默认） | `--lane full`              | 整个游戏数据目录   | 无；首次启动从默认设置开始                                                                                                    |
| 存档隔离         | `--lane worlds`            | 包目录、存档与日志 | `minecraftpe`（设置）、`storge`、`internalStorage`、`ClientCache`、`packcache` 等，经联接指向 `%APPDATA%\MinecraftPE_Netease` |
| 不隔离           | 不带会话（`default` 会话） | 无                 | 全部；世界放在真实存档目录 `minecraftWorlds/nw_<存档 ID>`，包链接在存档里（`pack_link_mode: world`），不清空全局包目录        |

- 不隔离的测试同一时间只能运行一个。不带会话时 MCDK 不打开 MCP 服务（读取状态、进入存档的计数、重载与动态调试都靠它），也不分配端口：工作台用 `--set mcp_server_config.enabled=true` 打开它，并找一个空闲端口传入，避免与其他工具（例如 VS Code 插件的默认会话占用的 19133）冲突。
- 删除存档：隔离的先 `mcdk lane remove`；不隔离的删除它在真实存档目录里的世界（只删 `nw_<存档 ID>`，不跟随联接）。
- 存档隔离的存档与真实游戏共用设置与存储。Lane 的入口槽位 `%USERPROFILE%\.mcdk-lanes\<n>` 由 MCDK 用互斥量分配，同时运行的实例不会共用槽位。

## 4. 配置

| 配置项                                                                     | 内容                                                                                                     |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `included_mod_dirs`                                                        | 各项目包目录（`hot_reload: true`）及非安全启动时活跃插件贡献的临时辅助包目录（默认 `hot_reload: false`） |
| `game_executable_path`                                                     | 开发包的 `Minecraft.Windows.exe`                                                                         |
| `world_name`、`world_folder_name`                                          | 存档名称；世界目录名固定为 `nw_world`（每个存档有自己的 Lane）                                           |
| `world_type`、`game_mode`、`world_seed`                                    | 无限 / 超平坦 / 旧版有限；生存 / 创造 / 冒险；种子（空为随机）                                           |
| `enable_cheats`、`keep_inventory`、`do_daylight_cycle`、`do_weather_cycle` | 存档的规则                                                                                               |
| `world_source_path`、`reset_world`                                         | 地图项目的源目录与是否每次重新部署；其他项目为空与 `false`                                               |
| 其余                                                                       | 来自 MCDK 设置（§4.1）                                                                                   |

账号相关的字段一律不写，也不传 `dc_*` 参数。

### 4.1 MCDK 设置

设置 › 开发套件 › MCDK 设置，保存在 `<userData>/mcdk-options.json`（`modules/mcdk/mcdk.options`），每次启动时写进存档配置，存档自己的选项覆盖同名字段。缺少的字段按 MCDK 的默认值补上。

| 分组       | 配置项                                                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动与日志 | `auto_join_game`、后台模式（`run --background`）、`include_debug_mod`、`log_protocol`（管道 / 实验性的 Safaia 协议）                                                                                                  |
| 热更新     | `auto_hot_reload_mods` 及 ui、shaders、materials、particles；模组脚本默认关闭，与 `mcdk run` 一致（多开时一次保存会带动同一项目的所有实例）                                                                           |
| 快捷键     | `debug_options`：热更新、重载世界、重载 Addon、重载着色器的键码（按下即录入，可清除），以及是否在所有界面响应                                                                                                         |
| 玩家       | `user_name`、`skin_info`（皮肤贴图只能经系统对话框选择）                                                                                                                                                              |
| 游戏窗口   | `window_style`：置顶、隐藏标题栏与任务栏图标、标题栏颜色、不透明度（不低于约 10%）、锁定大小、位置或屏幕角；插件可经强类型白名单 `PluginWindowStyleOverride` 合并覆盖                                                 |
| 实验性玩法 | `experiment_options`，只在创建世界时写入                                                                                                                                                                              |
| 调试器     | `modpc_debugger`、`ptvsd_debugger`（端口固定，同一时间只能有一个实例启用）                                                                                                                                            |
| 网易功能   | `netease_config.chat_extension`                                                                                                                                                                                       |
| C++ 插件   | `plugins`：设置页条目路径只能经系统对话框添加，界面可改启用、期望 id、加载顺序与 JSON 对象配置；测试启动时亦合并已启用且获授权插件声明的 MCDK C++ DLL（`mcdev.json` `plugins[]` 或 `MCDEV_PLUGINS` 环境变量降级通道） |

后台模式不写进配置，而是启动时加 `--background`：游戏窗口以不激活的方式显示并放到其他窗口后面；启动与进出存档后 20 秒内它自己跳到前台会被放回去（刚用过键鼠时不干预）；置顶不生效。全局生效，对所有测试存档。

插件对 MCDK 与测试环境的合并规则：

- **C++ 插件合并与校验**：默认将已启用插件贡献的 DLL 与默认配置合并入本次存档的 `mcdev.json` `plugins[]`（**用户设置优先于插件贡献**，绝不改写全局 `mcdk-options.json`）；声明 `injectionMode: 'env'` 时经 `MCDEV_PLUGINS` 环境变量去重传递（禁止同一条目同时走配置文件与环境变量）。启动前强制执行 `mcdk.id` 冲突检测（冲突返回 `mcdk_plugin_conflict`）、`realpath` 目录 containment 与非开发目录链接下的 SHA256 校验，以及 MCDK / 开发包版本范围与多 ABI 变体匹配（不兼容返回 `plugin_mcdk_incompatible`）。
- **窗口样式白名单与 `options.txt` 隔离保护**：插件贡献的窗口样式仅允许 `PluginWindowStyleOverride` 白名单字段经 `windowStyleOf` 合并写入 `window_style`，严禁透传原始 `mcdkSets` 字符串数组；插件声明的 `options.txt` 临时覆盖**仅在 `save.isolation === 'full'` 时**写入 `<laneRoot>/MinecraftPE_Netease/minecraftpe/options.txt` 并在实例结束或下次启动前按 `.nw-backup` / `.nw-created` 自动恢复，`worlds` 与 `none` 隔离级别硬性跳过并记入审计日志。

不开放的项：`pack_link_mode` 与 `mcp_server_config` 在多开模式下由 MCDK 决定（链接到 Lane 的包目录、MCP 服务强制打开并自动分配端口）；世界相关的项在新建存档时设置。设置界面提交的路径字段不生效（皮肤只能清除，插件只保留已有条目），参数校验拒绝越界的端口等取值。

## 5. `.mcwb/mcdk` 与 VS Code 插件的共存

MCDK 为项目动态生成的内容放在项目的 `.mcwb/mcdk/` 下：

- MCDK 以 `--project` 为基准生成 `.mcdev/`（会话记录、会话日志、性能报告）。工作台把 `--project` 设为 `<项目>/.mcwb/mcdk`，所以这些都在 `.mcwb/mcdk/.mcdev/` 下；生成的配置在 `.mcwb/mcdk/configs/`。
- `.mcwb` 本身随仓库同步，但 `mcdk/` 是本机运行数据，由 `.mcwb/.gitignore` 排除，不会同步到其他电脑。
- VS Code 插件（如 `dofes.mcdev-tools`）使用项目根目录的 `.mcdev.json` 与 `.mcdev/`，与工作台的目录完全分开：会话记录互不可见，配置互不覆盖。会话名以 `nw-` 开头，便于辨认。
- 体积大的 Lane（世界与包目录）放在存储根目录（§7），不进项目。
- 仍可能互相影响的地方：插件默认的 global 模式每次启动都会清空全局包目录，但工作台的会话都在 Lane 里，不受影响；Lane 的入口槽位 `%USERPROFILE%\.mcdk-lanes\<槽位>` 由 MCDK 统一分配。

## 6. 运行中的实例与日志

- **登记表**（主进程）：每个运行中的实例每 0.7 秒追读 MCDK 的会话日志 `<项目>/.mcwb/mcdk/.mcdev/sessions/<会话>.log`（每次最多 1 MB；只交出完整的行，半行留到下次；文件超过 8 MB 时 MCDK 把它改名为 `.log.1` 再新开，按文件编号察觉后先读完旧文件剩下的部分）。`LogSource` 同步持久化 `gamePid` 与本次注入插件列表 `injectedPlugins`（接回运行中实例与状态更新时检测 `gamePid` 变更）。新行写入内存（每个来源最近 2 万行）与日志文件，并推送 `logs:appended`。每 3 次刷新一次状态（`mcdk ps --all`）：`process_started` 启动中、`game_ready` 已进入存档、`game_unavailable` 不在存档内、`exited` 已结束、`lost` 已断开。
- **为什么不用 `mcdk logs`**：MCDK 给每行分类，只有未分类的普通行进入 `mcdk logs` 读取的缓冲；`[INFO][Developer]`（模组的大部分输出）以及含 success、error、warn、debug 字样的行只写会话日志与控制台，`[INFO][Engine]` 行它自己就丢掉了。只读这个缓冲会看不到大部分模组输出，错误数也不准。
- **拉取**：各实例的日志并行读取，各项目的状态并行刷新，一个慢的调用不会拖住其他实例。
- **接回**：应用启动 1.5 秒后按存档所属的项目执行 `mcdk ps`，把仍在运行的会话重新登记为实例（应用重启后不会把旧游戏当成新启动，日志窗口也能继续看到它）。
- **结束**：再读一次剩余日志，关闭日志文件。只有“还没进入存档就退出”（启动失败）才把退出码记到存档上，按十六进制显示并给出常见含义（例如 `0xC0000409` 为程序自行快速终止）；由“停止”结束、正常退出或进入过存档之后的退出都不记，原因看日志。开发包关闭窗口时也常以 `0xC0000409` 退出，记下来没有意义。先记下原因再通知界面刷新，界面看到的总是最新的退出原因。实例与它的日志留在登记表里，直到用户在日志窗口移除。
- **日志文件**：`<存储>/testing/<项目>/<存档>/logs/<YYYYMMDD-HHmmss>.log`，原样保存每一行；每个存档保留最近 20 份。项目的“运行日志”卡片列出它们，可以在日志窗口中打开。
- **动态重载**（日志窗口顶部的下拉按钮）：脚本（`mcdk call reload_scripts`）；资源（`reload_game`，带 `reload_addons`，玩家会离开并重新进入存档：记下当时的进入次数，界面显示“正在重新进入存档”，次数增加后提示完成）；着色器、材质、粒子：列出存档装载的各项目资源包里的文件，用 `execute_code` 在客户端逐个调用 `clientlevel.reload_one_shader`、`clientlevel.reload_one_material_file`、`_particle_system.load`（与 MCDK 热更新相同的接口与命名规则）。JSON UI 的重载 MCDK 没有提供命令，需要在游戏里按 Ctrl+R。
- **停止**：`mcdk stop`（直接结束游戏进程，不走正常保存）。
- **删除项目与退出应用保护**：项目有运行中的测试时，删除项目与移除项目内的包默认拒绝（`project_running`），避免游戏或 MCDK 占用目录导致移入回收站失败；项目删除弹窗检测到运行中实例时提示并允许“停止测试并删除”。关闭主窗口或退出应用时若有运行中的测试，主进程拦截并在主窗口弹出应用内确认框（主窗口不可用时退回系统对话框兜底），供用户选择“停止测试并退出”“直接退出”或“取消”。
- **仅创建与编辑存档**：新建时可点“仅创建”写入存档记录而不启动游戏；非地图项目（且未运行）的测试存档支持在 `⋯` 菜单中点“编辑”（地图项目与已移除项目置灰），开发测试页直接复用左侧表单并切换为“仅保存 / 保存并启动”，测试存档页弹出二级编辑弹窗。隔离方式始终锁定；世界已创建时锁定世界类型与种子，并同步改写 `level.dat` 与 `levelname.txt`。
- **删除存档**：先用 `mcdk lane remove` 摘掉 Lane 的入口与联接，再删除存档目录（不跟随联接）与配置；运行中拒绝删除。

## 7. 存储

- **存档记录**：`<存储>/testing/saves.json`（格式版本 2）。读改写排成一队（`testing.records`），启动、结束与删除同时发生时不会互相覆盖。
- **写入**：JSON 文件先写临时文件（文件名唯一）再改名；同一文件的写入排队。Windows 上目标文件正被其他句柄打开（例如界面正在读取）时改名会报 `EPERM`，此时稍等重试（共约 1.3 秒），仍失败才报错（`main/infra/json-store.ts`）。
- **没有记录的存档目录**（记录写入失败时可能留下）：“删除全部测试存档”会一并删除（先用 `mcdk lane remove` 摘掉 Lane）。
- **存储根目录**：默认资源库，可在设置 › 通用 › 存储中迁移到别处（移动 `testing/`）或迁回；项目可以在概览的“存储”卡片中单独指定位置（只在本机有效，记在设置的 `projectStorage` 中）。迁移与清理在有测试运行时拒绝。
- **清理**：设置中可以清理全部运行日志、缓存（开发文档缓存与 Chromium 缓存）与应用自身的旧日志；测试存档属于用户资产，只能在项目中逐个删除或删除某个项目的全部存档。
- 目录树的统计、迁移与删除都不跟随联接（`main/infra/fs-tree.ts`），不会波及源码。

## 8. 日志与调试窗口

独立的系统窗口（`main/windows/log-window.ts`，只开一个，加载渲染入口的 `#/tools/logs`，不带应用外壳）：

- 左侧：全部来源按项目分组——运行中的实例带状态点，已结束的与打开的历史日志可以移除（日志文件保留）。底部按钮与 `Ctrl+B` 可将来源栏收起为图标轨（状态记在本机），收起态悬停或聚焦时以浮层展示实例全名、状态、错误数与项目时间；展收采用与动态调试面板相同的零挤压窗口联动节奏，收起时窗口最小宽度与当前宽度同步按侧栏差值减小（900px ↔ 696px）。
- 顶部标题栏：右侧提供“固定窗口在顶层”按钮（状态记在本机），开启后通过系统置顶（`alwaysOnTop`）防止被游戏窗口覆盖。
- 右侧：所选来源的名称与状态；运行中可以重载脚本、重载资源与停止。
- 工具栏：查找（文本或正则、区分大小写、Enter / Shift+Enter 跳转）、只看错误（Traceback 的后续行算作错误）、只显示命中行、语法着色、跟随最新（向上翻看时自动暂停）、复制显示的行、导出日志文件、打开所在目录、清空显示、字号。
- 着色：整行按级别着色（错误、警告、调试、成功）；语法着色再区分行首的来源（`[Python]`、`[MCDK]`）、时间戳、级别与紧随的来源标签、其他方括号标签、数字、字符串与对象表示（`features/logs/log-tokens.ts`），只对正在显示的行分段；日志很多时可以关闭，选择记在本机。判断级别前先去掉 `[Python]` 前缀。
- 启动测试后自动打开并切到这个实例。
- 动态调试：顶部“动态调试”按钮（在重载脚本左侧，和重载、停止一样只在实例运行时显示；实例结束或切到历史日志时面板自动收起）在窗口最右侧打开调试面板，窗口向右加宽 400px（右侧放不下时整体左移，收起时恢复；最大化时面板占用日志区域）。打开时先加宽窗口，在新尺寸生效的那一帧（resize 事件）再让出列并滑入面板；收起时面板滑出期间仍保留它的列，滑出结束后收回窗口，窗口变窄的那一帧再释放列，日志区域宽度始终不变。选择客户端或服务端执行 Python 2 代码（MCDK 的 `execute_code`：表达式返回它的值，语句可以给 `_result` 赋值），实例须已进入存档；结果按时间倒序列出。常用代码可存为快捷指令（记在本机）。代码较长时经 `--args-file` 传给 MCDK。
- `mcdk call` 的输出是工具结果的 JSON，工作台取出其中的文本显示（重载失败的说明也是）。
- JSON UI：调试面板的第二页。列出游戏当前打开的界面（`jsonui_debugger` 的 `/screens`，最上层的界面默认选中）。选中界面后先取根控件：`/overview` 在原版界面的几个候选根中探测到的，加上 `/mod-ui` 列出的、属于这个界面的模组自定义界面（`native_component_path`）。`/` 不能列出子控件，不作为根。之后逐层展开（`/children --detail`，子控件带类型、可见性与子控件数，数为 0 的是叶子），选中控件显示类型、尺寸位置、布局与文本（`/node --fields=basic,layout,text`）。界面名与路径会拼进调试器命令，不允许空白、引号、反斜杠与 `#`。
- Traceback：日志里的 `File "<路径>", line N` 可以点击；在存档装载的各项目的包目录与项目根目录下，按路径从长到短的后缀找到第一个存在的文件，用 VS Code 打开项目目录并跳到这一行（`Code.exe <项目> -g <文件>:<行>`）。
- 性能监测：顶部的下拉按钮，有“Native 性能分析”（打开单独的性能分析窗口 `#/tools/perf`）与“Tracy Profiler（实时连接）”，见 §8.2。
- 拼写检查：日志窗口与性能分析窗口关闭拼写检查（代码里的标识符会被标红）。
- 断开不清空：实例结束后它的日志仍在，切换来源时其他来源的缓存保留。

### 8.1 存档快照、复制与调试配置

- 快照：存档的更多菜单“创建快照”把世界目录复制到 `<存档目录>/snapshots/<YYYYMMDD-HHmmss>`（每个存档保留 10 份）；“恢复到快照”确认后用快照整体替换世界。游戏运行时不做。
- **写回项目世界（只对地图与联机大厅）**：确认后用测试世界的 `db/`、`level.dat`、`level.dat_old` 替换项目世界目录中的，包、包列表、`levelname.txt` 与世界图标以项目为准，`level.dat` 的世界名称改回项目的。若 `runtime-plugins.json` 记录本次运行使用了声明 `worldStateImpact: 'mutating'` 的插件辅助包，未传入 `confirmMutating: true` 时返回 `testing_write_back_mutating` 确认错误码，界面与 MCP 需二次确认后再执行写回。游戏运行时不做。
- 复制存档：新记录（名称加后缀，后缀由界面按语言给出，如“副本”；隔离方式不变）带上世界的副本。复制都不跟随联接，包的链接由 MCDK 下次启动时重建。
- 存档上记下的失败（`lastError`）是结构化的 `{ code, message, params, injectedPlugins? }`：进入存档前退出按常见的状态码各有失败码（`exit_fast_fail` 等，退出码在 `params.exitCode`），若本次启动注入了插件则同步记录 `injectedPlugins` 供界面归因并提示“以安全模式重启”；启动失败记下当时的失败码；界面按失败码显示本地化的说明。只有文字说明的记录读取为 `code: 'text'`，原样显示。
- VS Code 调试：MCDK 设置里开启 ModPC 调试器时，开发测试页提示并提供“写入 .vscode/launch.json”：按 MCDK README 的格式（`debugpy` attach，端口取设置）写入一条名为“Minecraft ModPC 调试器（NEMC Workbench）”的配置；同名替换，其余保留；文件含注释无法解析时不改，提示手动添加。ptvsd 调试器 MCDK 没有给出配置，不生成。
- MCDK 更新：设置里的 MCDK 卡片每次运行应用查一次发布页，有更新的版本时提示，由用户点“下载最新版”。

### 8.2 性能分析窗口与 Tracy Profiler

- **采集**：选择运行中的实例与采集时长，经 `mc_profiler` 的 `/start`（`storage: disk`）、`/status` 采集；`/doctor` 说明这台机器能不能做。
- **结果**：MCDK 把每次采集保存在 `<项目>/.mcwb/mcdk/.mcdev/profiles/<任务>/`（`manifest.json`、`data.json`、`capture.tracy`）。窗口直接读 `data.json` 的完整数据（`inspect/inspect.profiles`），不经 `/query` 分页（每页最多 50 条）。数据集超过 64 MB、调用树超过 96 层或 6 万个节点的部分不读。
- **视图**：
  - 热点：各函数区段的位置、线程、调用次数、自身耗时（带占比条）、总耗时、平均与最长，可筛选、排序，虚拟滚动；
  - 调用树：按线程查看（默认耗时最多的线程），树形表格，默认沿热路径（每层耗时最多的子节点）展开 12 层；
  - 火焰图：自上而下，宽度为总耗时占比，同名函数同色，画在 canvas 上；悬停显示详情，点击放大，路径导航返回；
  - 线程：各线程的调用次数与总耗时，点一行跳到它的调用树。
- **记录**：每次采集都保留，窗口按完成时间列出；来源列表除了运行中的实例，还有其余各项目的一个来源（已结束的实例或打开过的历史日志），选它们只能查看记录。
- **Tracy Profiler**：完整的时间线（逐帧的调用、各线程并排）在 Tracy 里看。设置 › 开发套件 › Tracy Profiler 管理：版本锁定 0.11.1（与 MCDK 采集用的协议一致），从上游发布页下载 `windows-0.11.1.zip`，按内置的 SHA256 校验（这个版本的发布页不给摘要）后解压到 `<存储>/toolkits/tracy/0.11.1`；也可以手动指定 `tracy-profiler.exe`。性能分析窗口的“在 Tracy Profiler 中打开”用它打开这次采集的 `capture.tracy`。
- **实时连接**：性能监测下拉的“Tracy Profiler（实时连接）”。用 `mcdk ps` 取这个实例的游戏进程号，读本机 IPv4 TCP 表（`netstat -ano -p tcp`，`infra/tcp-table`），按 MCDK 的规则找游戏的 Tracy 监听（`modules/tracy/tracy.endpoint`）：只认这个进程在 8086–8105 的监听端口；只有一个时用 `tracy-profiler.exe -a 127.0.0.1 -p <端口>` 直接连接；有多个时不猜，只打开 Tracy，由它的发现列表选择；端口上已有连接（MCDK 正在采集或已有 Tracy 连着）时提示被占用。游戏的 Tracy 客户端同一时间只接受一个连接，所以实时连接与 Native 性能分析不能同时进行。
- **MCDK 与 Tracy 的关系**：游戏引擎里内置了 Tracy 0.11.1 的客户端（埋点与监听端口）；MCDK 的 `mcdev-tracy-bridge.dll` 内嵌的是 Tracy 0.11.1 的服务端采集部分（与 `tracy-capture` 同一套代码），负责连接、录制 `capture.tracy` 并整理成热点与调用树，不带 Tracy 的图形界面。查看界面靠单独的 `tracy-profiler.exe`。
- **调用树深度**：两条路线收到的是同样的 zone。MCDK 采集时不在游戏里打开任何额外埋点，只作为一个 Tracy 服务端连上同一个端口；Python 层的 zone 由引擎自己发出。差别在展示方式：
  - MCDK 把整段采集中的全部 zone 按“父路径 + 源码位置”合并成一棵调用树（最深 64 层），采集期间出现过的每条路径都在树里。
  - Tracy 0.11.1 的实时视图默认跟随最新几帧；时间轴上不到 3 像素宽的 zone 折叠成一块，不再展开子 zone。这个版本没有整段合并的调用树，也没有火焰图。
  - 在 Tracy 里看深层调用：暂停后放大到单帧；或打开某个 zone 的 Zone info，逐层看 Child zones；Find zone 可以按 Parent 分组看调用者。要看合并后的完整调用树，用 Native 性能分析，再用“在 Tracy Profiler 中打开”看同一次采集的时间线。
- **为什么不在界面里嵌 Tracy**：Tracy 的界面是原生的 ImGui 程序，没有可嵌入的组件；网页版需要自己用 Emscripten 编译同一版本，而且只能打开文件、不能连接游戏。工作台改为用 MCDK 已经整理好的数据自己画热点、调用树与火焰图，完整时间线交给 Tracy 窗口。

## 9. 模块与接口

- **主进程** `modules/mcdk`：查找（`mcdk.locate`）、探测（`mcdk.probe`）、发布页下载（`mcdk.release`，安装经 `infra/archive-install`）、命令行封装（`mcdk.cli`，只用 docs/cli.md 记载的命令与 JSON 输出）、MCDK 设置（`mcdk.options.schema` 校验与默认值、`mcdk.options.mapper` 写进配置文件的形式、`mcdk.options.service`）。
- **主进程** `modules/testing`：根目录为各子领域共用的部分——外部端口（`testing.ports`）、上下文（`testing.ctx`：打开存档记录、按 ID 找存档）、测试数据的路径（`testing.paths`）、存档 ID 与时间戳（`testing.ids`）、存档记录的格式与读改写（`testing.schema`、`testing.records`）、隔离方式（`testing.isolation`）与运行控制（`testing.control`：供项目删除、退出应用检查以及开发包清理安全护栏查询 `runningDevpacks()` 使用）。四个子目录各有 `index.ts`：
  - `saves/`：存档的用例（总览、启动、停止、重载、删除、快照、复制与写回项目世界）、配置、退出原因、动态重载；
  - `logs/`：实例登记表、会话日志跟踪、日志文件与历史日志、接回运行中的测试、日志窗口的服务；
  - `inspect/`：动态执行代码、JSON UI、Native 性能分析（MCDK 工具结果在 `inspect.envelope` 里转成类型化的结果，界面不解析原始字段）、性能分析结果、Tracy 实时连接、Traceback 定位、VS Code 调试配置；
  - `storage/`：项目的测试数据位置、占用与清理，以及交给存储总览的 `TestData` 端口。
    MCDK 的命令行、Tracy Profiler、项目的包、开发包、空闲端口、存储根目录与 `TestingPluginsPort`（向插件模块查询启动注入并派发 `onBeforeTestLaunch` / `onInstanceEnded` / `onBeforeWriteBack` 钩子）都由组合根经端口注入。
- **主进程** `modules/tracy`：Tracy Profiler 的查找、锁定版本的下载与启动。MCDK 与 Tracy 的下载目录、对话框与发布页访问在组合根 `bootstrap-toolkits.ts` 里接好。
- **主进程** `modules/python-env`：模拟审查的 Python 环境（[ADR-0025](../project/decisions/0025-machine-review-simulation.md)），用用户自己的 Python 2.7，工作台不附带、不下载。
  - 查找：设置中指定的解释器；没有指定时，依次为 Python 2.7 的默认安装位置（系统盘根目录、`Program Files` 与 `LOCALAPPDATAProgramsPython` 下的 `Python27`）、PATH 中的 `python2.exe` 与 `python.exe`、`py -0p` 列出的解释器，最多 8 个，同时确认版本后按这个顺序取第一个 2.7.x。应用商店的 `python.exe`、`py.exe` 是别名，不运行。
  - 探测：先运行一行代码读版本（Python 2 把 `--version` 打到 stderr）；是 2.7 时同时运行 `python -E -m pylint --rcfile=<空配置> --version`（读 pylint 的版本）与 `python -E -m pip show mc-netease-sdk`（读 `Version:`，不导入包本身；输出 `No module named pip` 时说明没有 pip）。都在同一个新建的空临时目录里运行，结束后删除；`-E` 忽略 `PYTHON*` 环境变量，`PYLINTRC`、`PYLINTHOME` 指向临时目录，不读项目与用户目录里的 pylintrc。
  - 状态：环境为可用、缺少模块（是 2.7 但缺少模块或 pip）、不可用（不是 2.7 或无法运行）、未找到；每个模块为已安装、版本不同（pylint 不是校准的 1.9.x，只提示，不阻止使用）、未安装、未知（没有可用的 2.7，或没有 pip）。选择的文件不是可以运行的 Python 2.7 时拒绝，不保存。结果缓存，重新检测、改设置或结果所指的文件不存在时刷新。
  - 安装（`python-env.install.ts`）：用户确认后，用检测确认过的 Python 2.7 运行 `python -E -u -m pip install pylint==1.9.5 astroid==1.6.6` 或 `python -E -u -m pip install --upgrade mc-netease-sdk`（最新版，不固定版本），没有 pip 时可先运行 `python -E -u -m ensurepip`。与探测相同的隔离；stdout 与 stderr 逐行经 `python-env:install-output` 推给界面；可以取消（结束进程），10 分钟超时；同一时间只运行一个；结束后重新检测。
- **主进程** `modules/storage`：存储根目录的占用、迁移（`testing/` 与 `toolkits/`，嵌套判断按路径段、Windows 不区分大小写）与清理；测试数据经 testing 的 `TestData` 端口统计与清理，不读测试目录的结构。
- **IPC**：`testing:*`（总览、仅创建与编辑保存、启动、停止、重载、删除、打开存档目录）、`testing:storage*`（项目的测试数据位置）、`logs:*`（来源、读取、历史、打开历史、移除、导出、打开目录、打开窗口、动态执行、Traceback、JSON UI 的 `jsonui-screens` / `jsonui-roots` / `jsonui-children` / `jsonui-node`）、`perf:*`（`doctor`、`start`、`status`、`stop`、记录、数据集、用 Tracy 打开、实时连接）、`mcdk:*`（含 `mcdk:options*`）、`tracy:*`、`python-env:*`（状态、重新检测、选择与恢复、安装模块与 pip、取消）、`storage:*`；事件 `testing:changed`、`logs:appended`、`logs:sources-changed`、`logs:focus`、`mcdk:download-progress`、`tracy:download-progress`、`python-env:install-output`、`perf:focus`。
- **界面**：项目详情的“开发测试”（新建存档、测试存档、运行日志）与概览的“存储”；侧栏“创作 › 测试存档”；设置的“开发套件”与“存储”；`features/logs` 日志窗口。
- **MCP**：Agent 经 MCP 服务的 `testing_*` 工具使用同一批路由（[MCP 服务 §4](mcp.md#4-工具)）。存档视图带 `mcdkSession`（MCDK 的会话名，不隔离时为 `default`），查看单个项目时总览带 `mcdkProject`（`<项目>/.mcwb/mcdk`），Agent 据此对工作台的存档直接调用 `mcdk call`。新建存档的默认设置与重名规则在 `shared/test-save.ts`，界面与 MCP 工具共用。

## 10. 测试

- 单元测试：`pnpm --filter @workbench/desktop test`。覆盖 MCDK 的查找、版本判定与命令行参数（`modules/mcdk`），存档记录、启动参数与配置、隔离方式、日志追读与级别、性能结果的解析、Tracy 监听端口的判断（`modules/testing`、`modules/tracy`），Python 环境的版本解析（含 `pip show`）、状态、各模块的安装参数与隔离的运行目录（`modules/python-env`），以及存储的迁移与清理（`modules/storage`）。不需要游戏、MCDK 与 Python。
- 在真实环境中检查（需要 Windows、本机开发包与 MCDK 1.6.5 以上）：
  1. 设置 › 开发套件：检测或下载 MCDK，状态为“可用”；开发包页有完整的默认版本。
  2. 项目详情 › 开发测试：新建存档（分别试三种隔离方式）并启动，日志窗口自动打开并切到这个实例，状态从启动中变为已进入存档。
  3. 在日志窗口重载脚本与资源、执行一段代码、查看 JSON UI、做一次 Native 性能分析。
  4. 同时启动两个存档；停止后状态各自正确，重启应用后仍在运行的实例被接回。
  5. 删除存档后，存档目录与 Lane 的入口不留残留；不隔离的存档只删除它自己的世界目录。
