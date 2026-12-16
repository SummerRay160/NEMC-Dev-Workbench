/** 测试存档的用例：总览、启动、停止、重载、删除、打开世界，以及快照、恢复与复制（游戏运行时不做）。 */
import { join } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  TestingOverview,
  TestLaunchInput,
  TestReloadKind,
  TestReloadOutcome,
  TestSaveView
} from '../../../../shared/dto/testing'
import { pathExists } from '../../../infra/fs-probe'
import { modpcPort } from '../inspect'
import { openSaves, withSave, type Opened, type TestingCtx } from '../testing.ctx'
import { worldDirOf } from '../testing.isolation'
import { mcdkProjectOf } from '../testing.paths'
import type { McdkCliPort, McdkTargetPort } from '../testing.ports'
import type { TestSave } from '../testing.schema'
import { removeSave } from './saves.files'
import { launchTest, type LaunchLocks } from './saves.launch'
import { reloadSave } from './saves.reload'
import { saveTest } from './saves.save'
import { copySave, createSnapshot, restoreSnapshot } from './worlds/saves.snapshots'
import { writeBackWorld } from './worlds/saves.write-back'
import { viewOf } from './saves.view'

export interface SavesService {
  overview(projectId: string | null): Promise<Result<TestingOverview>>
  /** 仅创建或编辑保存测试存档，不启动游戏。 */
  save(input: TestLaunchInput): Promise<Result<TestSaveView>>
  launch(input: TestLaunchInput): Promise<Result<TestSaveView>>
  stop(saveId: string): Promise<Result<null>>
  reload(saveId: string, kind: TestReloadKind): Promise<Result<TestReloadOutcome>>
  remove(saveId: string): Promise<Result<null>>
  openWorld(saveId: string): Promise<Result<null>>
  snapshot(saveId: string): Promise<Result<null>>
  restore(saveId: string, snapshotId: string): Promise<Result<null>>
  /** suffix 为副本名称的后缀（界面按语言给出）。 */
  copy(saveId: string, suffix: string): Promise<Result<TestSaveView>>
  /** 把测试世界写回项目的世界目录（世界类项目）。 */
  writeBack(saveId: string, confirmMutating?: boolean): Promise<Result<null>>
  /** 有测试正在运行（指定项目时只看这个项目）。 */
  busy(projectId?: string): boolean
}

/** 查看单个项目时的项目目录：是否地图项目、MCDK 的工程目录。 */
async function projectFacts(ctx: TestingCtx, projectId: string | null) {
  const project = projectId ? await ctx.deps.projects.packsOf(projectId) : null
  if (!project || !isOk(project)) return { mapProject: false, mcdkProject: null }
  return {
    mapProject: await pathExists(join(project.value.dir, 'level.dat')),
    mcdkProject: mcdkProjectOf(project.value.dir)
  }
}

async function overview(
  ctx: TestingCtx,
  projectId: string | null
): Promise<Result<TestingOverview>> {
  const opened = await openSaves(ctx)
  if (!isOk(opened)) return opened
  const recent = (s: TestSave) => s.lastLaunchedAt ?? s.createdAt
  const saves = (await opened.value.store.read()).saves
    .filter((s) => projectId === null || s.projectId === projectId)
    .sort((a, b) => recent(b) - recent(a))
  return ok({
    supported: true,
    mcdk: await ctx.deps.mcdk.status(),
    devpack: await ctx.deps.devpacks.defaultVersion(),
    ...(await projectFacts(ctx, projectId)),
    debuggerPort: modpcPort((await ctx.deps.mcdk.launch()).config),
    saves: await Promise.all(saves.map((s) => viewOf(ctx, opened.value.paths, s)))
  })
}

/** 对运行中的实例调用 MCDK；存档没有在运行时失败。 */
async function onLive<T>(
  ctx: TestingCtx,
  saveId: string,
  act: (cli: McdkCliPort, target: McdkTargetPort) => Promise<Result<T>>
): Promise<Result<T>> {
  const target = ctx.registry.liveOf(saveId)?.target
  if (!target) return fail('invalid', '这个测试存档没有在运行', { code: 'not_running' })
  const cli = await ctx.deps.mcdk.cli()
  return isOk(cli) ? act(cli.value, target) : cli
}

/** 游戏没在运行时执行，完成后通知界面。 */
function whenStopped<T>(
  ctx: TestingCtx,
  locks: LaunchLocks,
  input: {
    readonly saveId: string
    readonly act: (save: TestSave, opened: Opened) => Promise<Result<T>>
  }
): Promise<Result<T>> {
  return withSave(ctx, input.saveId, async (save, opened) => {
    if (ctx.registry.liveOf(save.id) || locks.saves.has(save.id)) {
      return fail('invalid', '游戏正在运行，请先停止', { code: 'save_running' })
    }
    const done = await input.act(save, opened)
    if (isOk(done)) ctx.deps.publish('testing:changed', { projectId: save.projectId })
    return done
  })
}

/** 启动后打开日志窗口并切到这个存档正在运行的实例。 */
function showLogs(ctx: TestingCtx, saveId: string): void {
  const live = ctx.registry.liveOf(saveId)
  if (!live) return
  ctx.deps.openLogWindow(live.id)
  ctx.deps.publish('logs:focus', { sourceId: live.id })
}

async function saveRecord(ctx: TestingCtx, input: TestLaunchInput): Promise<Result<TestSaveView>> {
  const opened = await openSaves(ctx)
  if (!isOk(opened)) return opened
  const done = await saveTest({ ...ctx, ...opened.value }, input)
  if (!isOk(done)) return done
  return ok(await viewOf(ctx, opened.value.paths, done.value))
}

async function launch(
  ctx: TestingCtx,
  locks: LaunchLocks,
  input: TestLaunchInput
): Promise<Result<TestSaveView>> {
  const opened = await openSaves(ctx)
  if (!isOk(opened)) return opened
  const done = await launchTest({ ...ctx, ...opened.value, locks }, input)
  if (!isOk(done)) return done
  showLogs(ctx, done.value.id)
  return ok(await viewOf(ctx, opened.value.paths, done.value))
}

function openWorld(ctx: TestingCtx, saveId: string): Promise<Result<null>> {
  return withSave(ctx, saveId, async (save, { paths }) => {
    const world = worldDirOf(paths, save)
    if (!world || !(await pathExists(world))) {
      return fail('invalid', '游戏还没有创建这个测试世界', { code: 'world_missing' })
    }
    await ctx.deps.openPath(world)
    return ok(null)
  })
}

const UNSUPPORTED = () => fail('invalid', '开发测试只支持 Windows', { code: 'windows_only' })

/** 其他系统：概览照常返回（界面显示“只支持 Windows”），其余操作都拒绝。 */
function unsupported(ctx: TestingCtx): SavesService {
  const no = async () => UNSUPPORTED()
  return {
    overview: async () =>
      ok({
        supported: false,
        mcdk: await ctx.deps.mcdk.status(),
        devpack: null,
        mapProject: false,
        mcdkProject: null,
        debuggerPort: null,
        saves: []
      }),
    save: no,
    launch: no,
    stop: no,
    reload: no,
    remove: no,
    openWorld: no,
    snapshot: no,
    restore: no,
    copy: no,
    writeBack: no,
    busy: () => false
  }
}

export function createSavesService(ctx: TestingCtx): SavesService {
  if (ctx.deps.platform !== 'win32') return unsupported(ctx)
  const locks: LaunchLocks = { saves: new Set(), shared: false }
  return {
    overview: (projectId) => overview(ctx, projectId),
    save: (input) => saveRecord(ctx, input),
    launch: (input) => launch(ctx, locks, input),
    stop: (saveId) => onLive(ctx, saveId, (cli, target) => cli.stop(target)),
    reload: (saveId, kind) => withSave(ctx, saveId, (save) => reloadSave(ctx, save, kind)),
    remove: (saveId) => removeSave(ctx, saveId),
    openWorld: (saveId) => openWorld(ctx, saveId),
    snapshot: (saveId) =>
      whenStopped(ctx, locks, { saveId, act: (save, { paths }) => createSnapshot(paths, save) }),
    restore: (saveId, snapshotId) =>
      whenStopped(ctx, locks, {
        saveId,
        act: (save, { paths }) => restoreSnapshot(paths, save, snapshotId)
      }),
    copy: (saveId, suffix) =>
      whenStopped(ctx, locks, {
        saveId,
        act: async (save, { paths, store }) => {
          const copy = await copySave(paths, store, { save, suffix })
          return isOk(copy) ? ok(await viewOf(ctx, paths, copy.value)) : copy
        }
      }),
    writeBack: (saveId, confirmMutating) =>
      whenStopped(ctx, locks, {
        saveId,
        act: async (save, { paths }) => {
          const project = await ctx.deps.projects.packsOf(save.projectId)
          return isOk(project)
            ? writeBackWorld(paths, save, {
                project: project.value,
                plugins: ctx.deps.plugins,
                confirmMutating
              })
            : project
        }
      }),
    busy: (projectId) => ctx.registry.hasLive(projectId)
  }
}
