# 工程规范

> 状态：生效 · 更新：2026-12-12

## 1. 语言

| 内容                           | 语言                                                           |
| ------------------------------ | -------------------------------------------------------------- |
| 标识符、文件名、目录名、分支名 | 英文                                                           |
| 代码注释、文档、界面文案       | 中文                                                           |
| 提交信息                       | 类型与作用域用英文，描述用中文，见 [Git 流程](git-workflow.md) |

注释用来解释约束、时序、失败语义和"为什么这样做"，不复述代码本身。

### 注释

注释以一行为主，典型写法是 `/** 校验并作废凭证；不一致时返回 false。 */`。入库源码（`apps/`、`packages/`、`tools/` 与根目录脚本中的 `.ts`、`.vue`、`.js`、`.css`，不含生成物）的当前基线用 `node tools/lint/check-comments.ts --stats` 查看。

规则：

1. **文件头注释可省略，写则不超过两行。** 文件的用途首先由目录、文件名和 [source-layout](../architecture/source-layout.md) 回答。包和模块的 `index.ts` 写一行职责；边界、不负责的事和设计理由写进包的 `README.md` 或 `docs/`，注释里只留指路，例如 `职责与边界见 docs/architecture/source-layout.md §4.2`。
2. **JSDoc 默认一行**，写"它是什么"，格式为 `/** 正文。 */`。确实需要时用块状，正文不超过三行。
3. **`⚠`、加粗、`>` 引用块、markdown 小标题不进源码。** 它们是文档的写法，写在代码里等于把文档放到了不会被更新的地方。
4. **行注释（`//`）最多连续两行**，只写代码表达不了的约束：时序、平台或引擎的陷阱、阈值的理由。两行说不清的写进 `docs/` 相应篇目，代码里只留一句指路：`// 见 docs/architecture/xxx.md §N`。
5. **事故经过、排查过程、被否定的假设一律写进 `docs/`。** 代码里留的是"现在必须遵守什么"，不是"当初怎么发现的"。
6. **源码不用分隔线。** 一个文件需要分节时，说明它该按职责拆分了（§5）。
7. **入库文件里不得出现本地禁用词表中的名称**，包括"参考 xxx""仿照 xxx"这类出处说明；代码、注释、JSON、`docs/`、`AGENTS.md` 一律适用。词表用于他人的模组名、未公开的项目名等不宜公开的名称，放在不入库的 `.local/forbidden-words.txt`（每行一个，`#` 开头为注释），所以词表本身也不进仓库。体检用 `pnpm lint:wording`，扫描已入库和将要入库的文件；没有词表时跳过。
8. **注释只解释代码，不写指向会话或计划的内容**：
   - 不写会话轮次（"本轮""第二版"）、里程碑和阶段编号（`M1.1`、`P2`、"第二阶段"）、日期、某天由谁决定或指出、"待验证"这类状态。它们只有当时的上下文才看得懂，应当写在 ADR、提交说明或内部文档（路线图、计划、平台知识库，见[文档规范 §1](documentation.md#1-文档分级与位置)）里。
   - 这一条同样适用于**代码中的字符串**，包括界面文案：界面不显示里程碑编号，规划中的功能统一说"规划中""尚未提供"。
   - 设计决定要留理由时，把理由写成规则本身，例如"移除账号只清本地分区：调用平台注销会让浏览器中的同一会话失效"，不写是谁、哪天定的。要说明"为什么不那样写"，就写那样写会怎样。
   - 引用文档章节（`source-layout.md §3.1`、`platform-safety.md §1`）是稳定的出处，可以写。技术含义的"轮"（轮询、轮播）和存储格式的版本号不受此限。

第 3、4、8 条及注释长度由 `pnpm lint:comments`（`tools/lint/check-comments.ts`）检查；第 7 条由 `pnpm lint:wording` 检查。两者都包含在 `pnpm check` 中。

## 2. TypeScript

- 继承 `tsconfig.base.json` 的严格配置，包括 `strict`、`noUncheckedIndexedAccess` 和 `verbatimModuleSyntax`。
- 禁止 `any`。外部数据先当作 `unknown`，经过收窄或 schema 校验后再使用。
- 非测试代码禁止使用非空断言 `!`。
- 导出函数写明返回类型；只作为类型使用的导入写成 `import type`。
- 不使用 `enum`，改用 `as const` 对象加联合类型。
- 平台原始字段（例如 `item_id`、`pri_type`）只出现在 `nemc-api` 的 `*.mapper.ts` 和 `endpoints/` 中；上层一律使用语义化的驼峰命名。

## 3. 命名

| 类别        | 规则                                    | 示例                       |
| ----------- | --------------------------------------- | -------------------------- |
| 目录        | kebab-case                              | `project-detail/`          |
| TS 模块     | kebab-case，按角色加后缀                | `session.service.ts`       |
| Vue 组件    | PascalCase                              | `ProjectCard.vue`          |
| 组合式函数  | 文件名 `use-*.ts`，导出 `useXxx`        | `use-project-filters.ts`   |
| Pinia store | 文件名 `*.store.ts`，导出 `useXxxStore` | `session.store.ts`         |
| IPC 通道    | `<域>:<动作>`                           | `platform:list-components` |

角色后缀是固定的，不另起新名：

| 后缀          | 角色                     |
| ------------- | ------------------------ |
| `.service.ts` | 用例逻辑                 |
| `.ipc.ts`     | IPC 路由（只做适配）     |
| `.mapper.ts`  | 外部格式 ↔ 语义模型      |
| `.types.ts`   | 模块内类型               |
| `.schema.ts`  | 运行时校验 schema（zod） |
| `.store.ts`   | Pinia store              |
| `.test.ts`    | 测试                     |
| `.gen.ts`     | 生成物                   |
| `.demo.ts`    | 演示平台的应答与虚构数据 |

禁止使用 `utils`、`common`、`helpers`、`misc`、`manager` 这类"杂物箱"式命名。`shared` 只用于两处已定义的位置：`packages/shared` 和 `apps/desktop/src/shared`。

## 4. 模块与边界

目录结构与依赖规则总表见 [source-layout.md](../architecture/source-layout.md)。核心规则：

1. **目录即边界。** 每个包、主进程模块、渲染进程功能目录，都只通过自己的 `index.ts` 对外暴露。外部只能从出口导入，禁止深层路径。
2. **依赖单向，禁止循环。** 方向以 [source-layout §7](../architecture/source-layout.md#7-依赖规则总表) 为准，由 dependency-cruiser 自动检查。
3. **分层各司其职：**
   - 适配层（`*.ipc.ts`、views）只做转换与组合；
   - 业务逻辑放在 service、composable 或 store；
   - 外部系统（Electron、网络、文件、Git）只在 `infra/`、`windows/`、`transport/` 或端口实现中访问。
4. **依赖显式注入。** 通过工厂函数的参数传入依赖。除入口的组合根外，禁止模块级的可变单例。
5. **就近放置，二次使用再提升。** 代码先放在唯一使用者的目录里，出现第二个使用者时再提升到共享位置，并在同一个 PR 中完成迁移。
6. **不做无语义的包装。** 不为改名而包装第三方组件或函数。
7. **生成代码与手写代码分离。** 生成物统一命名为 `*.gen.ts`，不手改、不参与 lint，由 `--check` 保证与源数据一致。
8. **公开出口即契约。** 修改包的公开出口时，同步更新包内 `README.md` 和相关文档。
9. **跨版本可分叉边界。** 正式版前产品界面聚焦基岩版（[ADR-0008](../project/decisions/0008-bedrock-only-before-1-0.md)），但编辑器核心引擎、资产中间表示（IR）、渲染管线与通用交互层不剔除 Java 版能力槽位：版本差异统一通过能力声明（Format Profile）与可插拔编解码器（Codec）隔离，避免将基岩版目录布局、坐标系、旋转约束或平台专有字段硬编码进公共核心，以支持后续向 Java 侧分叉复用。

## 5. 规模与复杂度

| 指标                   | 上限                   | 超出时                             |
| ---------------------- | ---------------------- | ---------------------------------- |
| 单个文件（含 `.vue`）  | 300 行警告，400 行报错 | 按职责拆分；不要通过删掉空行来凑数 |
| 单个函数               | 60 行                  | 抽出有名字的步骤函数               |
| 圈复杂度               | 12                     | 改用查表、提前返回，或拆分职责     |
| 函数参数               | 3 个                   | 改用具名的选项对象                 |
| 嵌套深度               | 3 层                   | 提前返回                           |
| 一个目录下的直接文件数 | 约 12 个               | 按子领域分组                       |

这些上限由 ESLint 的 `max-lines`、`max-lines-per-function`、`complexity`、`max-params`、`max-depth` 检查。生成物和测试夹具除外。

## 6. 代码放在哪里

| 要写的东西                           | 放在                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------- |
| 平台的一个新接口                     | `nemc-api/src/domains/<域>/`：service + mapper + 测试                  |
| 平台字段转换                         | 对应领域的 `*.mapper.ts`                                               |
| 本地工程能力（manifest、打包、关系） | `workspace-core/src/<领域>/`                                           |
| 主进程的一个新用例                   | `main/modules/<域>/<域>.service.ts`                                    |
| 暴露给界面的新能力                   | 先在 `shared/ipc/contract.ts` 增加通道，再在 `<域>.ipc.ts` 中注册路由  |
| Electron / 系统 API 调用             | `main/infra/` 或 `main/windows/`                                       |
| 一个新页面                           | `renderer/src/features/<功能>/views/`，并在该功能的 `routes.ts` 中注册 |
| 只有一个页面用的组件                 | 该功能的 `components/`                                                 |
| 多个功能共用的组件                   | `renderer/src/components/`，并先登记到组件规范                         |
| 跨页面共享的状态                     | `renderer/src/stores/`                                                 |
| 无业务含义的纯函数                   | 使用者目录中，或 `renderer/src/lib/<用途>.ts`                          |
| 颜色、尺寸等外观值                   | `renderer/src/theme/tokens.ts`                                         |

拿不准时，先放在离使用者最近的位置。

## 7. 防止堆积

- 不保留注释掉的代码；需要找回时查 Git 历史。
- 未使用的文件、导出和依赖由 knip 检查，直接删除。
- `TODO` 必须带 Issue 编号，例如 `// TODO(#12): …`，否则不允许合并。
- 一个 PR 只做一件事。重构和功能分开提交。
- 不提交临时脚本、调试输出和实验性代码。确实要保留的实验放到单独的分支。
- 新增目录时，在它的 `index.ts` 顶部写一行职责说明；边界和不负责的事写进 [source-layout](../architecture/source-layout.md) 或包的 `README.md`（§1「注释」）。

## 8. 错误与结果

平台调用与 IPC 调用统一返回以下结果之一，不允许把"未知"当成"成功"：

| kind              | 含义                                            | 处理                         |
| ----------------- | ----------------------------------------------- | ---------------------------- |
| `ok`              | HTTP 2xx 且包络 `status` 为成功                 | 正常返回                     |
| `rejected`        | 业务拒绝（HTTP 200 但 `status` 非成功，或 4xx） | 原样展示平台的 `msg`，不重试 |
| `unauthenticated` | `status: no_login`                              | 提示重新登录                 |
| `unknown`         | 超时、网络中断、响应无法解析                    | 写操作先回读确认，不自动重试 |
| `invalid`         | 调用参数未通过校验，请求没有发出                | 修正输入，不重试             |
| `internal`        | 程序缺陷，请求可能没有发出                      | 查看日志，按缺陷处理         |

- 写操作不自动重试。只读请求只重试网络中断这类临时错误，次数有上限，并采用指数退避。
- 不要用 `catch {}` 吞掉错误；确实需要忽略时，写注释说明原因。
- 错误跨越进程边界时一律序列化为 `Failure`（`{ kind, message, code?, params?, traceId? }`），不传原始异常对象。
- 失败码一码一义：同一个 `code` 只表示一种情况，说明里的可变部分（路径、名称、上限、状态码）放进 `params`，不拼进 `code`。含义不同就换一个码，即使说明相近。
- 主进程与平台接口包里出现的每个失败码，都要在 `renderer/src/i18n/locales/errors.<语言>.ts` 中有说明（`{名称}` 由 `params` 填入）。`i18n/error-codes.test.ts` 扫描源码检查这一条；原样显示原文的码（取消、平台与 Git 的业务拒绝）列在它的例外表里。
- `rejected` 只用于平台、Git 或外部工具自己的拒绝（说明是对方的原文）；工作台自己写的说明不标为 `rejected`。

## 9. 日志与脱敏

- 可以记录：阶段、耗时、HTTP 方法、脱敏后的路径、字节数、平台 `status`、追踪 ID。
- 默认不记录：请求体、响应正文、完整查询参数、请求头。
- 永远不记录：Cookie、令牌、上传签名、密码。
- 脱敏工具统一放在 `@workbench/shared`，日志统一经由 `main/infra/logger.ts` 输出。

## 10. Vue 与界面

- 一律使用 `<script setup lang="ts">` 加 Composition API。
- Naive UI 组件按需具名导入。
- 颜色、圆角、字号只能来自主题 token，不得硬编码。
- 样式默认 `scoped`，只有 `theme/` 可以写全局样式。
- 长列表使用虚拟滚动。
- 页面只能使用[组件规范](../ui/design-system.md)中登记的元素。
- 显示当前账号数据的页面按 `accountKey`（`session.view.activeId`）监听：切换账号时先清空（`useLoader().reset()`）再读取；绑定某个组件、活动等 ID 的子页面不用自己处理，由外壳换回列表页。自己维护异步结果的组合式函数与 store 按代丢弃切换前的响应。规则见[架构总览 §2.1](../architecture/overview.md#21-切换账号)。

### 实时刷新与响应性

- 折叠面板与动态内容不得依赖 Naive UI 编译为静态插槽（`_: 1`）的容器（`NCollapseTransition`、`NCollapse`、`NCollapseItem`）：展开/收起统一使用 Vue 原生 `<Transition name="nw-collapse" v-bind="collapseTransition">`（`renderer/src/lib/collapse-transition.ts`）配合 `v-if`，保证展开期间内部控件与状态随数据实时更新。
- 主进程的所有写操作（包括经 MCP 触发的写操作）完成后必须广播对应的变更事件（如 `testing:changed`、`projects:changed`、`mcdk:options-changed`、`settings:changed`），渲染进程相关视图与卡片在订阅后静默刷新并在 `onBeforeUnmount` 中退订，避免只在当前点击分支手动更新。
- 跨视图共享的渲染进程缓存（如 `item-briefs` store、`use-platform-info`、列表计数、`badges` store）在写操作完成后必须显式失效或刷新；被 `<KeepAlive>` 缓存的页面在 `onActivated` 中同步路由查询参数并重新拉取。
- 需要随 `props` 或界面语言变化的局部状态使用 `computed` 或配合 `watch` 同步，不在 `setup` 中用 `ref(props.x)` 拍一次性静态快照。

### 性能与主线程非阻塞

- 彼此独立的 HTTP / IPC 读取用 `Promise.all` 并发执行，按 ID 逐项查询的批处理使用有界并发（如 4–6 并发），不写串行 `for ... await` 瀑布流。
- 本地页面（如项目列表、项目详情）只读本地状态与缓存凭据，不在渲染路径中触发远端 OAuth 刷新等阻塞性网络请求；系统加密机密（`safeStorage`）首次解密后写入内存缓存，避免重复调用 DPAPI。
- 公共读缓存层（`read-cache`）只在结果写入缓存或被并发合并共享时做防御性 `structuredClone`，单次未缓存 GET 直接返回结果；IPC 请求脱代理（`plain()`）对不含 Vue 代理的普通对象直接透传。
- 图片尺寸与 MP4 元数据校验优先解析文件头或按盒头步进（跳过 `mdat` 负荷），避免在主进程全量解码大图或线性扫描大视频；`Buffer` 转 `Uint8Array` 使用零拷贝视图（`new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)`）。
- 流式下载与高频推送对进度回调做时间节流（例如 100ms 一次并在完成时补发终值）并附带超时或 `AbortSignal`；`Promise.race` 超时包装必须在 `finally` 中 `clearTimeout`；数据聚合与日志追加避免在循环中用 `[...arr, item]` 或重复 `concat` 产生 $O(N^2)$ 拷贝。

### 本地化

- 界面上的所有文字都经由 vue-i18n。模板中禁止直接写文本，由 ESLint 的 `vue/no-bare-strings-in-template` 检查；脚本里要显示给用户的文字同样用 `t()`。
- `zh-CN` 是源语言：新增文本先写进 `renderer/src/i18n/locales/zh-CN.ts`，再同步到其他语言。其他语言文件用 `MessageSchema` 约束结构，缺键、多键会在类型检查时报错；`locales.test.ts` 还会检查数组条目数与空文本。
- **机器翻译的语言必须标注"未经人工复审，不确定准确性"**：
  - 文件头统一写为“<内容>：机器翻译，未经人工复审，不确定准确性。”，由 `locales.test.ts` 检查；
  - 语言代码列入 `i18n/index.ts` 的 `MACHINE_TRANSLATED`，界面会显示提示；
  - 经过人工复审后，从列表中移除，并更新文件头。
- 主进程返回的 `Failure.message` 只用于日志与诊断。界面统一经 `useRequest().failureText` 显示：取消不提示；`rejected` 原样展示对方的原文；有失败码的说明时按它显示；平台失败按 `kind` 显示通用说明；都没有时才显示 `message`。不要在组件里直接显示 `failure.message`。
- 主进程弹出的系统对话框标题随界面语言：调用方传用途键（`main/infra/dialog-titles.ts`），不传文字。
- 产品名、平台名、技术名词（如 Electron、MCP、manifest）不翻译。
- 消息中避免直接使用 `@`、`|`、`{`、`}`，它们是 vue-i18n 的语法字符。

## 11. 测试

- 使用 Vitest，测试文件与源码放在一起，命名为 `*.test.ts`；夹具放在相邻的 `__fixtures__/` 中。`pnpm test` 运行 `apps/desktop` 与 `packages/*` 各自的测试；只跑一个包时用 `pnpm --filter <包名> test`。
- service、mapper、transport 必须有单测；`*.ipc.ts` 和 views 以集成测试或端到端测试覆盖。
- `nemc-api` 的单测通过注入 mock `fetch` 实现（`@workbench/nemc-api/testing`），必须覆盖：成功、未登录、业务失败、未知字段、超时。
- 涉及文件系统的测试在系统临时目录中生成夹具，结束后删除。
- 契约夹具必须脱敏，并人工检查，确保不含真实账号、组件 ID 或签名。
- **启动应用的测试**（冒烟测试、截图、界面核对）：先 `pnpm build`，再在 `apps/desktop` 下用 `pnpm exec electron . --user-data-dir=<临时目录>` 启动构建产物，结束后删除该目录；需要自动操作界面时加 `--remote-debugging-port=<端口>`，经 Chrome DevTools 协议驱动。临时数据目录里没有账号，应用启动时不会访问平台；需要有数据的页面时用演示账号（登录页“使用演示数据体验”，由内置的演示平台应答）。启动前先关闭已打开的工作台。
- `pnpm dev` 使用日常的数据目录。用真实账号登录后，界面上确认的写操作会真实发给平台（[平台安全规则 §7](platform-safety.md#7-写操作)）。
- CI 永远不访问真实平台。在线验证由用户手动触发，见 [平台安全规则](platform-safety.md)。
- **涉及 UI 的改动必须做极端模拟数据测试与视觉截图核对**：新增或修改页面、弹窗、侧栏、富文本/Markdown、表格或画布组件时，必须自行构造贴近真实且含边界压力的模拟数据（如超长中英文标题、无空格长路径/URL、多列宽表格与窄列代码标识、多方案标签页、窄/宽视口，以及深色、浅色与苔藓主题），执行对应的组件/纯逻辑单元测试（覆盖折行、裁剪、像素缩放等不变量）并通过独立临时目录启动渲染或离屏预览脚本截图目检，确认无文字超界、元素重叠、内容裁切、图片撕裂或边框/对比度过低后再交付；临时的预览脚手架与截图必须放在仓库外，严禁提交进仓库。
- **界面设计与评审子 Agent 门禁（多 Agent 协同必经环节）**：涉及渲染进程 UI 的改动，必须启用独立的**界面设计与评审子 Agent**执行实现前与实现后双阶段门禁（规则同步约束见[组件规范 §1](../ui/design-system.md#1-原则)）：
  - **实现前（设计期冻结）**：对照[组件规范](../ui/design-system.md)、`renderer/src/theme/tokens.ts` 与同域基准视图（例如编辑器平台的 `jsonui/`）核对布局比例、控件高度（`--nw-h-sm` / `--nw-h-md` / `--nw-h-lg`）、字号/间距/圆角 token 与已登记组件，明确禁止使用 `NCollapse*`（`NCollapse`、`NCollapseItem`、`NCollapseTransition`）或硬编码色值（例如未定义的 `--nw-danger`）。
  - **实现后（独立视觉与规范验收）**：由独立的界面设计与评审子 Agent 在隔离上下文中复核代码规范（已登记组件、禁用控件、`vue/no-bare-strings-in-template` 与 `--nw-*` token）与独立 `--user-data-dir` 实渲染截图（覆盖深色/浅色/苔藓主题、窄/宽视口与极端长名称/空态/缩略图数据），确认无文字超界、关键操作按钮滚出可视区、控件重叠或对比度不足后再交付。
- 修复缺陷时，先补一个能复现问题的测试。

## 12. 依赖

- 新增依赖要在 PR 中说明收益与替代方案；能用标准库或已有依赖解决的就不新增。
- 渲染进程依赖和工作区包都写在 `devDependencies` 中，由 Vite 打包。只有主进程在运行时需要外置的依赖才写进 `dependencies`。
- 不为 `minimumReleaseAge` 添加豁免。新依赖需要构建脚本时，在 `pnpm-workspace.yaml` 的 `allowBuilds` 中显式审批，并说明理由。

### 开源许可

- 随应用分发的依赖（会被打进主进程或渲染进程产物的包），许可必须在白名单内：`apps/desktop/scripts/license-policy.ts`，目前为 MIT、ISC、BSD-2/3-Clause、Apache-2.0、0BSD、Unlicense、CC0-1.0、BlueOak-1.0.0、Zlib、MPL-2.0。
- 构建时由 `scripts/license-collector.ts` 收集实际打包的依赖：不在白名单内的会让构建失败；通过的会生成 `third-party-licenses.json`，自动出现在"设置 → 关于"的许可列表中，点击可看正文。**不手工维护许可清单。**
- 引入新的分发依赖时，PR 中写明它的许可；没有许可正文的包会显示"未附带许可正文"，评审时确认这不违反其许可要求。
- 只在开发时使用的工具（lint、测试、构建）不随应用分发，不在"关于"中列出，但同样优先选择宽松许可。
- 修改白名单需要单独的 PR 说明理由；GPL、AGPL、LGPL、SSPL 等强 copyleft 许可不进入白名单。

## 13. 提交前检查

提交前运行 `pnpm check`，它按顺序执行以下步骤，任何一步失败即停止：

| 步骤         | 命令                            | 检查内容                                                                                       |
| ------------ | ------------------------------- | ---------------------------------------------------------------------------------------------- |
| 代码规则     | `pnpm lint`                     | ESLint：代码规则、规模上限（§5）、模板中的裸文本（§10）                                        |
| 注释体检     | `pnpm lint:comments`            | §1「注释」第 3、4、8 条与注释长度                                                              |
| 禁用词体检   | `pnpm lint:wording`             | §1「注释」第 7 条；没有本地词表时跳过                                                          |
| 格式         | `pnpm format:check`             | Prettier                                                                                       |
| 类型         | `pnpm typecheck`                | 各包的 `tsc` / `vue-tsc`，以及 `tools/`                                                        |
| 端点代码生成 | `pnpm codegen:check`            | `endpoints.gen.ts` 与 `catalog.json` 一致                                                      |
| 端点覆盖     | `pnpm coverage:endpoints:check` | `packages/nemc-api/endpoint-coverage.md` 是最新的                                              |
| 依赖规则     | `pnpm deps:check`               | dependency-cruiser，规则见 [source-layout §7](../architecture/source-layout.md#7-依赖规则总表) |
| 未使用代码   | `pnpm knip`                     | 未使用的文件、导出与依赖（§7）                                                                 |
| 单元测试     | `pnpm test`                     | 各包的 Vitest（§11）                                                                           |

改动涉及构建配置或分发依赖时，再运行 `pnpm build`：构建全部包，并执行第三方许可白名单检查（§12「开源许可」）。CI（`.github/workflows/ci.yml`，Windows）对每个 PR 与 `main`、`dev` 的推送运行 `pnpm check` 与 `pnpm build`，安装时跳过 Electron 二进制的下载。
