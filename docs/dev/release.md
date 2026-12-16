# 发布流程

> 状态：生效 · 更新：2026-11-30

发布由 GitHub Actions 的 **Release** 工作流（`.github/workflows/release.yml`）完成：手动触发、填入版本号，之后的步骤全部自动进行。决策见 [ADR-0024](../project/decisions/0024-release-workflow.md)。

## 1. 版本号

- 遵循 SemVer：`X.Y.Z`，预发布版本为 `X.Y.Z-<标识>`（例如 `1.0.0-beta.1`）。开发期保持 `0.x`。
- 全仓库只有一个版本号：根目录与 `apps/*`、`packages/*` 的 `package.json` 都写同一个值。应用显示的版本、MCP 服务报告的版本、新项目记录的创建版本都取自 `apps/desktop/package.json`。
- 改版本号用 `pnpm version:set <版本>`，不手改单个文件。`pnpm check` 包含 `pnpm version:check`，各处不一致时检查失败。
- 平时不改版本号，由发布流程写入。

## 2. 准备（只需一次）

1. 创建一个 fine-grained personal access token：
   - Resource owner 选仓库的所有者。仓库属于组织时选这个组织；组织需要在 Settings › Personal access tokens 中允许 fine-grained token，开启了审批时要等组织管理员批准后令牌才生效。
   - Repository access 只选本仓库；
   - Permissions › Repository › **Contents: Read and write**（Metadata: Read 会自动带上）。版本号提交只改 `package.json`，不需要 Workflows 权限；
   - 设置有效期，到期前更换。
2. 在仓库 Settings › Secrets and variables › Actions 中新建机密 `RELEASE_TOKEN`，填入这个令牌。
3. `main` 开启了分支保护或规则集时，允许令牌所属的账号绕过（Allow specified actors to bypass / Bypass list），否则推送版本号会被拒绝。给标签设了规则集时，同样要让 GitHub Actions 能创建 `v*` 标签。

各令牌的用途：

| 步骤                 | 令牌                        | 需要的权限                                            |
| -------------------- | --------------------------- | ----------------------------------------------------- |
| 推送版本号提交       | `RELEASE_TOKEN`             | Contents 读写（分支有保护时还要绕过权限）             |
| 检查、打包           | 工作流自带的 `GITHUB_TOKEN` | Contents 读                                           |
| 创建 Release、打标签 | 工作流自带的 `GITHUB_TOKEN` | Contents 读写，由 `release.yml` 的 `permissions` 申请 |

## 3. 发布

在仓库的 Actions › Release › Run workflow 中选择目标分支（例如 `dev` 或 `main`），填入版本号（不带 `v`），运行。工作流只会在所选分支上写入版本号并推送，不再硬编码 `main`。各步骤：

| 步骤                   | 运行环境 | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 写入版本号并推送       | Ubuntu   | 校验版本号格式与标签 `vX.Y.Z` 不存在；若为正式版（不含 `-` 后缀）且所选分支为 `main`，先直接用 git 将 `dev` 合并到 `main`（不走 PR）；`set-version` 写入全部 `package.json`，提交 `chore(release): 发布 vX.Y.Z [skip ci]` 并推送到所选分支                                                                                                                                                                                                                                                       |
| 检查                   | Windows  | 对这个提交运行 CI（`ci.yml`，与推送和 PR 时相同的 `pnpm check` 与 `pnpm build`）                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 打包并发布             | Windows  | 先建好 `vX.Y.Z` 的草稿 Release（已有时沿用，同名草稿多于一个时停止）；`dist:release`：electron-builder 打包，按 `electron-builder.yml` 的 `publish` 找到这个草稿，上传 `NEMC-Workbench-Setup-X.Y.Z.exe`、`.blockmap` 与 `latest.yml`（预发布版按渠道命名，如 `beta.yml`）；三个文件都在这个草稿里才发布，在这个提交上打 `vX.Y.Z` 标签，说明按上次发布以来的提交生成。草稿由工作流先建，是因为 electron-builder 的几个上传任务同时查找草稿、找不到时会各建一个，文件就分散在两个同名的 Release 里 |
| 正式版合并 dev 到 main | Ubuntu   | 仅在正式版（不含 `-` 后缀）且所选分支不是 `main` 时于发布成功后执行：直接用 git 将 `dev` 合并并推送到 `main`（不创建 PR，避免无意义的合并 PR 进入 Release changelog，合并提交带 `[skip ci]`）                                                                                                                                                                                                                                                                                                    |

- 提交信息带 `[skip ci]`：推送不会再触发一次 CI，检查由发布流程自己调用。
- 版本号含 `-` 时 Release 标为预发布，且不会触发 `dev` 到 `main` 的自动合并。
- Release 说明由 GitHub 按上次发布以来的提交与 PR 生成，发布后可以在网页上修改。说明中不写 Claude 署名与链接（[Git 工作流 §2](../conventions/git-workflow.md#2-提交信息)）。

### 3.1 CI 的触发

- 推送到 `main` 或 `dev`、提交或更新 PR 时自动运行 CI（`ci.yml`）；也可以在 Actions › CI › Run workflow 手动运行。
- 发布（`release.yml`）只能手动触发。它推送的版本号提交带 `[skip ci]`，不会再自动触发一次 CI，检查由发布流程自己调用。
- 私有仓库的 Actions 按分钟计费，Windows 运行器的分钟按 2 倍计算。

## 4. 失败与重跑

| 失败的步骤       | 状态                                         | 处理                                                                                            |
| ---------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 写入版本号并推送 | 没有推送                                     | 按报错处理（版本号格式、标签已存在、令牌缺失或没有权限）后重跑                                  |
| 检查             | `main` 上已有版本号提交，没有 Release 与标签 | 修复后推送到 `main`，再用**同一个版本号**重跑：版本号不变时不再提交，直接检查 `main` 的最新提交 |
| 打包并发布       | 同上；可能留下草稿 Release                   | 用同一个版本号重跑：沿用已有的草稿，重新上传；同名草稿多于一个时先在 Releases 页面删掉多余的    |

已经发布的版本不能重发：标签存在时第一步就会失败，换一个新的版本号。

## 5. 平台

- 只发布 Windows x64 安装程序（NSIS）。安装程序不做代码签名：从网页下载后第一次运行时，Windows SmartScreen 会提示“Windows 已保护你的电脑”，需要点“更多信息 › 仍要运行”；`README.md` 写明了这一点。
- 应用内更新由 electron-updater 完成（主进程 `modules/updater`，界面在 设置 › 关于 的“软件更新”）：
  - 打包时按 `publish` 写入 `app-update.yml`，应用据此读取最新 Release 的 `latest.yml`。发现新版本后由用户点“下载更新”（有 `.blockmap` 时只下载差异部分），下载完成后点“重启并更新”静默安装并重新启动；不点时在退出应用时安装。
  - `electron-builder.yml` 设置了 `win.verifyUpdateCodeSignature: false`，`app-update.yml` 中没有 `publisherName`，下载的安装程序不做签名校验。应用自己下载的安装程序不带网页下载的标记（Mark of the Web），安装更新时不会出现 SmartScreen 的提示，只有第一次从网页下载安装时会出现。
  - 启动约 10 秒后检查一次（设置项 `updates.autoCheck`，默认开启，可在“软件更新”中关闭），发现新版本时在主界面直接弹出更新日志窗口（标注稳定版或 Alpha / Beta / RC 测试版，按 Markdown 渲染发布说明，可立即更新、稍后提醒或跳过此版本；也可以在 设置 › 关于 手动检查或重新查看）；后台下载完成后右下角提示重启安装。只在打包后的 Windows 版中可用；开发模式与其他系统显示“不可用”及原因。
  - 检查需要仓库与 Release 公开。仓库私有、网络不通或发布页不可访问时，界面显示“无法检查更新”，只写日志，不弹对话框。
  - 只有已发布的 Release 会被检查到（草稿不会）。是否接收预发布版本由设置项 `updates.prerelease` 控制（默认关闭，只检查正式稳定版；开启后接收 Alpha / Beta / RC 等预发布版本，主进程显式覆写 `electron-updater` 的 `allowPrerelease`）。
- 本地打包用 `dist:win` 或 `dist:dir`（都不上传）；只有发布流程运行 `dist:release`。
- 其他系统上应用仍应能启动和浏览：Windows 专有的功能（MC Studio、开发包、MCDK、Tracy 等）按“没有找到”的状态显示，不另写其他系统的实现。
- `appId` 为 `land.eternia.etrnex-studio.nemc-dev-workbench`（`apps/desktop/electron-builder.yml`，与主进程的 AppUserModelID 一致）。它决定安装程序能否覆盖升级，第一个公开安装包之后不再修改。
