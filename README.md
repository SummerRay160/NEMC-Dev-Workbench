<div align="center">

<img src="apps/desktop/build/icon.png" alt="NEMC Workbench" width="88" height="88" />

# NEMC Workbench

**网易《我的世界》基岩版模组开发者的本地桌面工作台**

把开发者平台网页端管理、本地项目工程、Git、MCDK 开发测试、模拟机审与 MCP 服务整合到同一个桌面应用里。

[![Release](https://img.shields.io/github/v/release/etrnex-studio/NEMC-Dev-Workbench?include_prereleases&label=Release&color=52a535)](https://github.com/etrnex-studio/NEMC-Dev-Workbench/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/etrnex-studio/NEMC-Dev-Workbench/ci.yml?branch=main&label=CI)](https://github.com/etrnex-studio/NEMC-Dev-Workbench/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078d4)](https://github.com/etrnex-studio/NEMC-Dev-Workbench/releases)
[![License](https://img.shields.io/github/license/etrnex-studio/NEMC-Dev-Workbench?color=blue)](LICENSE)

[界面预览](#界面预览) · [功能概览](#功能概览) · [下载安装](#下载安装) · [本地开发](#本地开发) · [文档](#文档)

</div>

<p align="center">
  <img src="docs/assets/screenshots/home-overview.png" alt="NEMC Workbench 首页概览" width="100%" />
</p>

> [!IMPORTANT]
> **非官方项目。** 本项目与网易、Mojang、微软均无关联，也未获得任何官方认可。
> 工作台仅调用用户登录后开发者平台网页端本身提供的接口；所有保存、上传、提审与上架操作都会真实提交至平台，请谨慎确认。

> [!NOTE]
> 当前处于 `0.x` 持续迭代阶段。本项目不接入官方 MC Studio 登录协议，因此**不支持**联机大厅多人测试；并且短期内仅考虑Windows端分发。

---

## 界面预览

> 以下截图均由工作台内置**演示账号**与本地示例项目生成，非实际账号演示。

### 本地项目与前置关系

支持卡片、列表与依赖关系图三种视图；选中项目时自动高亮关联的前置与依赖方，并在右侧面板查看 Git 状态、平台组件绑定与测试存档。

<p align="center">
  <img src="docs/assets/screenshots/projects-workspace.png" alt="本地项目工作台与关系高亮" width="100%" />
</p>

### 侧栏收起与 `Ctrl+K` 命令面板

侧栏支持收起为图标轨道（`Ctrl+B`）并配合侧边浮层展示状态；顶部命令框或全局 `Ctrl+K` 可跨本地项目、平台组件、深层设置标签、开发文档与快捷命令进行检索（支持 `>` / `@` / `?` 前缀过滤）。

<p align="center">
  <img src="docs/assets/screenshots/command-palette.png" alt="侧栏收起与 Ctrl+K 命令面板" width="100%" />
</p>

### 上架与资源管理

统一管理手机版组件、整合包、联机大厅商品与个性化皮肤，支持直接推送本地项目包；提审、自测、上架、删除等高风险动作均需在确认框中逐项核对。

<p align="center">
  <img src="docs/assets/screenshots/listing-management.png" alt="上架与资源管理" width="100%" />
</p>

### 数据分析与多套主题

内置**深色**、**石墨灰**、**浅色**、**苔藓**与**跟随系统**多套界面主题，切换后主窗口与日志/性能工具窗口实时同步。

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/screenshots/analytics-light.png" alt="数据分析看板（浅色主题）" width="100%" />
      <p align="center"><sub>数据分析看板（浅色主题）</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/screenshots/mcp-moss.png" alt="内置 MCP 服务与权限控制（苔藓主题）" width="100%" />
      <p align="center"><sub>内置 MCP 服务与工具权限（苔藓主题）</sub></p>
    </td>
  </tr>
</table>

---

## 功能概览

| 模块                    | 主要能力                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **本地项目**            | 从模板新建或导入文件夹、压缩包、MC Studio 作品、Git 仓库与平台组件；管理包信息、UUID、前置依赖、封面背景；打包导出 `.mcaddon` / `.mcworld` / `.zip` 并直接推送到平台。                     |
| **Git 与 GitHub**       | 复用本机 Git 查看改动、提交、推送；支持 GitHub Device Flow 登录，一键创建远程仓库或选择仓库克隆。                                                                                          |
| **开发测试（Windows）** | 接入 [MCDevTool (MCDK)](https://github.com/Zero123/MCDevTool) 驱动本机开发包，按存档隔离多开、独立日志与调试窗口、脚本/资源动态重载、JSON UI 检查、Tracy 性能分析与 VS Code 调试配置写入。 |
| **编辑器平台**          | 独立多窗口离线编辑器（同项目合页/分页），内置基岩版 JSON UI 引擎（节点树、属性编辑、高 DPR 画布实时渲染）与窗口级 ACP Agent 协同对话（设计稿预览、草稿对比与检查点回滚）。                 |
| **本地模拟审查**        | 在推送与提审前离线检查打包结构、manifest、JSON、贴图资源及 Python 脚本（含 Pylint 与白名单检查），提前暴露常见机审问题。                                                                   |
| **开发者平台**          | 多账号独立会话分区（Cookie / 官方登录窗口 / 内置演示账号）；覆盖首页、上架与编辑、玩家反馈、系统消息、数据分析、收益管理、作品榜单、开发者中心及平台活动功能。                             |
| **MCP 服务**            | 主进程内置本机 Streamable HTTP 服务与 `--mcp-stdio` 桥接，向 AI Agent 暴露项目、开发测试、文档与平台只读/受控工具，支持一键写入主流 Agent 配置与细粒度权限弹窗确认。                       |
| **开发文档与效率工具**  | 内嵌官网开发文档（目录、正文、页内查找、全文搜索与收藏）；`Ctrl+K` 全局命令面板；`Ctrl+B` 可收起侧栏；支持简体中文与英文界面。                                                             |

---

## 下载安装

前往 [GitHub Releases](https://github.com/etrnex-studio/NEMC-Dev-Workbench/releases) 下载最新的 Windows 安装包（`.exe`）。

- **体验交互界面**：安装后可在账号页直接添加**演示账号**，不联网即可浏览全部平台页面与交互流程。
- **SmartScreen/杀毒软件误报**：安装包目前未做商业代码签名，首次运行若触发 Windows SmartScreen 拦截，点击「更多信息 › 仍要运行」即可。
- **自动更新**：在「设置 › 关于」中可随时检查并下载新版本。

---

## 本地开发

环境要求：**Node.js >= 26**、**pnpm 12**、**Git**（完整步骤与国内镜像配置见 [开发环境搭建](docs/dev/setup.md)）。

```bash
# 安装依赖
pnpm install

# 启动桌面端开发模式
pnpm dev

# 提交前完整体检（lint / 注释与文案检查 / 格式 / 类型 / 端点生成 / 依赖边界 / 未使用代码 / 单测）
pnpm check

# 构建全部工作区包
pnpm build

# 打包 Windows 安装程序
pnpm --filter @workbench/desktop dist:win
```

### 目录结构

```text
apps/desktop/             Electron 桌面端（main / preload / renderer）
packages/nemc-api/        开发者平台网页端接口客户端与内置演示数据
packages/workspace-core/  本地项目模型：manifest、目录标记、导入与打包
packages/mcp-server/      MCP 协议层（由桌面端主进程宿主）
packages/shared/          跨包 Result 类型、脱敏与公共工具
tools/                    端点代码生成、注释体检、图标与发版脚本
docs/                     架构设计、组件规范、开发与发布文档
```

---

## 文档

- 文档总索引：[docs/README.md](docs/README.md)
- 架构与模块边界：[docs/architecture/overview.md](docs/architecture/overview.md) · [docs/architecture/source-layout.md](docs/architecture/source-layout.md)
- 组件规范（设计系统）：[docs/ui/design-system.md](docs/ui/design-system.md)
- 参与贡献：[CONTRIBUTING.md](CONTRIBUTING.md) · Agent 协作入口：[AGENTS.md](AGENTS.md)

---

## 致谢与许可证

- 开发测试与多开底层由 [Zero123/MCDevTool (MCDK)](https://github.com/Zero123/MCDevTool) 项目提供支持。
- 本项目基于 [MIT License](LICENSE) 开源 © 2026 wuming233qwq。
