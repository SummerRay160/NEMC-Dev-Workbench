/** 开发包业务服务：编排通道更新、Worker 扫描/统计/校验、在线下载与安全清理。 */
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  DevPackCleanupPreview,
  DevPackCleanupResult,
  DevPacksOverview,
  DevPackVerifyResult
} from '../../../shared/dto/devpacks'
import { createChannelsManager } from './devpacks.channels'
import {
  deleteWorkbenchVersion,
  previewWorkbenchCleanup,
  runWorkbenchCleanup,
  validateDownloadDirChoice
} from './devpacks.cleanup'
import type { SavedDefault } from './devpacks.default'
import { createDownloadManager } from './devpacks.download'
import { launchCommand, parseLaunchArgs, type LaunchCommand } from './devpacks.launch'
import { buildDevPacksOverview } from './devpacks.overview'
import { isInside, normalizePath } from './devpacks.scan'
import { createSizeRunner } from './devpacks.size'
import {
  createUnsupportedDevPacksService,
  type DevPacksCtx,
  type DevPacksDeps,
  type DevPacksService,
  type DownloadManager
} from './devpacks.types'
import { createVerifier } from './devpacks.verify'

export type { DevPacksDeps, DevPacksService } from './devpacks.types'

const MAX_DIRS = 20
const AUTO_CHECK_DELAY_MS = 8_000
type Ctx = DevPacksCtx

const unknownPath = () => fail('invalid', '路径不在最近一次扫描结果中', { code: 'unknown_path' })
const downloadRunning = () => fail('invalid', '已有开发包正在下载中', { code: 'download_running' })
const known = (ctx: Ctx, path: string) => ctx.scanned.find((v) => ctx.same(v.path, path)) ?? null

const resolveDownloadDir = async (ctx: Ctx, custom: string | null): Promise<string> =>
  custom ?? (await ctx.deps.defaultDownloadDir())

function overview(ctx: Ctx, forceRefresh = false): Promise<DevPacksOverview> {
  if (!forceRefresh && ctx.inflightOverview) return ctx.inflightOverview
  const gen = ++ctx.scanGen
  const task = buildDevPacksOverview({
    deps: ctx.deps,
    same: ctx.same,
    channels: ctx.channels,
    activeDownload: () => ctx.downloader.active()
  })
    .then((res) => {
      if (gen >= ctx.appliedGen) {
        ctx.appliedGen = gen
        ctx.scanned = res.scanned
        ctx.studio = res.studio
      }
      return res.overview
    })
    .finally(() => {
      if (ctx.inflightOverview === task) ctx.inflightOverview = null
    })
  ctx.inflightOverview = task
  return task
}

async function refreshAndPublish(ctx: Ctx): Promise<Result<DevPacksOverview>> {
  const next = await overview(ctx, true)
  ctx.deps.publishChanged(next)
  return ok(next)
}

async function addDir(ctx: Ctx): Promise<Result<DevPacksOverview>> {
  const chosen = await ctx.deps.chooseDir()
  if (!isOk(chosen)) return chosen
  const { devpackDirs } = await ctx.deps.settings.get()
  if (!devpackDirs.some((d) => ctx.same(d, chosen.value))) {
    if (devpackDirs.length >= MAX_DIRS) {
      return fail('invalid', `目录最多 ${MAX_DIRS} 个`, {
        code: 'too_many_dirs',
        params: { limit: MAX_DIRS }
      })
    }
    await ctx.deps.settings.update({ devpackDirs: [...devpackDirs, chosen.value] })
  }
  return refreshAndPublish(ctx)
}

async function removeDir(ctx: Ctx, path: string): Promise<Result<DevPacksOverview>> {
  const { deps, norm, same } = ctx
  const { devpackDirs, devpackDefault } = await deps.settings.get()
  const target = devpackDirs.find((d) => same(d, path))
  if (target === undefined) return unknownPath()
  await deps.settings.update({ devpackDirs: devpackDirs.filter((d) => d !== target) })
  const next = await overview(ctx, true)
  const lost =
    devpackDefault !== null &&
    isInside(norm(devpackDefault.path), norm(target)) &&
    !next.versions.some((v) => same(v.path, devpackDefault.path))
  if (!lost) {
    deps.publishChanged(next)
    return ok(next)
  }
  await deps.settings.update({ devpackDefault: null })
  return refreshAndPublish(ctx)
}

async function setDefault(
  ctx: Ctx,
  target: SavedDefault | null
): Promise<Result<DevPacksOverview>> {
  const version = target && known(ctx, target.path)
  if (target && !version) return unknownPath()
  await ctx.deps.settings.update({
    devpackDefault: version ? { version: version.version, path: version.path } : null
  })
  return refreshAndPublish(ctx)
}

async function command(
  ctx: Ctx,
  input: { path: string | null; leading: readonly string[] }
): Promise<Result<LaunchCommand>> {
  if (!ctx.scanned.length) await overview(ctx)
  const settings = await ctx.deps.settings.get()
  const target = input.path ?? ctx.scanned.find((v) => v.isDefault)?.path ?? null
  if (target === null) return fail('invalid', '没有可用的开发包', { code: 'no_devpack' })
  const version = known(ctx, target)
  if (!version) return unknownPath()
  if (ctx.downloader.isDownloading(version.path)) {
    return fail('invalid', `开发包 ${version.version} 正在下载中`, {
      code: 'devpack_busy',
      params: { version: version.version }
    })
  }
  return launchCommand(version, { extraArgs: settings.devpackLaunchArgs, leading: input.leading })
}

async function launch(ctx: Ctx, path: string): Promise<Result<null>> {
  const cmd = await command(ctx, { path, leading: [] })
  if (!isOk(cmd)) return cmd
  const started = await ctx.deps.launch(cmd.value.exe, cmd.value.args, { cwd: cmd.value.cwd })
  if (started.pid === null) {
    return fail('internal', '无法启动开发包', { code: 'devpack_launch_failed' })
  }
  ctx.deps.logger.info('devpacks', `已启动开发包 ${cmd.value.version}`)
  return ok(null)
}

async function runCleanup(ctx: Ctx): Promise<Result<DevPackCleanupResult>> {
  if (!ctx.scanned.length) await overview(ctx)
  const settings = await ctx.deps.settings.get()
  const downloadDir = await resolveDownloadDir(ctx, settings.devpackDownloadDir)
  const res = await runWorkbenchCleanup(ctx.cleanupDeps, {
    versions: ctx.scanned,
    downloadDir,
    savedDefault: settings.devpackDefault,
    keepCount: settings.devpacks.keepCount
  })
  if (res.deleted.length > 0) {
    ctx.deps.logger.info(
      'devpacks',
      `已清理 ${res.deleted.length} 个旧开发包，释放 ${res.freedBytes} 字节`
    )
    await refreshAndPublish(ctx)
  }
  return ok(res)
}

async function deleteVersion(ctx: Ctx, path: string): Promise<Result<DevPacksOverview>> {
  const target = known(ctx, path)
  if (!target) return unknownPath()
  const settings = await ctx.deps.settings.get()
  const downloadDir = await resolveDownloadDir(ctx, settings.devpackDownloadDir)
  const res = await deleteWorkbenchVersion(ctx.cleanupDeps, { target, downloadDir })
  if (!isOk(res)) return res
  if (settings.devpackDefault && ctx.same(settings.devpackDefault.path, target.path)) {
    await ctx.deps.settings.update({ devpackDefault: null })
  }
  return refreshAndPublish(ctx)
}

async function chooseDownloadDir(ctx: Ctx): Promise<Result<DevPacksOverview>> {
  if (ctx.downloader.isRunning()) return downloadRunning()
  const chosen = await ctx.deps.chooseDownloadDir()
  if (!isOk(chosen)) return chosen
  const [settings, mcstudio, storageRoot] = await Promise.all([
    ctx.deps.settings.get(),
    ctx.deps.locate().catch(() => null),
    ctx.deps.storageRootDir()
  ])
  const valid = await validateDownloadDirChoice({
    chosen: chosen.value,
    mcstudio,
    storageRoot,
    userDataDir: ctx.deps.userDataDir,
    customDirs: settings.devpackDirs,
    norm: ctx.norm
  })
  if (!isOk(valid)) return valid
  await ctx.deps.settings.update({ devpackDownloadDir: chosen.value })
  return refreshAndPublish(ctx)
}

async function verifyVersion(ctx: Ctx, path: string): Promise<Result<DevPackVerifyResult>> {
  const version = known(ctx, path)
  if (!version) return unknownPath()
  const res = await ctx.verifier.run(version.path)
  if (isOk(res)) {
    const { total, mismatched, missing, cancelled } = res.value
    const tail = cancelled ? '，已取消' : ''
    ctx.deps.logger.info(
      'devpacks',
      `完整性校验 ${version.version}：${total} 个文件，不一致 ${mismatched.length}，缺失 ${missing.length}${tail}`
    )
  }
  return res
}

function scheduleAutoCheck(ctx: Ctx): void {
  if (ctx.disposed || ctx.autoCheckTimer) return
  ctx.autoCheckTimer = setTimeout(() => {
    ctx.autoCheckTimer = null
    if (ctx.disposed) return
    void (async () => {
      if (
        (await ctx.deps.settings.get()).devpacks.autoCheck &&
        isOk(await ctx.channels.refresh()) &&
        !ctx.disposed
      ) {
        await refreshAndPublish(ctx)
      }
    })().catch((e: unknown) => ctx.deps.logger.warn('devpacks', `自动检查更新失败：${String(e)}`))
  }, AUTO_CHECK_DELAY_MS)
  ctx.autoCheckTimer.unref?.()
}

async function openStudioApp(ctx: Ctx): Promise<Result<null>> {
  if (!ctx.studio) await overview(ctx)
  if (!ctx.studio) return fail('invalid', '没有找到官方工作站', { code: 'studio_missing' })
  const started = await ctx.deps.launch(ctx.studio, [], { cwd: dirname(ctx.studio) })
  return started.pid === null
    ? fail('internal', '无法启动官方工作站', { code: 'studio_launch_failed' })
    : ok(null)
}

async function computeSizes(ctx: Ctx): Promise<Record<string, number>> {
  const nextSizes = await ctx.sizer.run(ctx.scanned)
  if (Object.keys(nextSizes).length > 0) {
    ctx.scanned = ctx.scanned.map((v) =>
      nextSizes[v.path] !== undefined ? { ...v, sizeBytes: nextSizes[v.path] ?? v.sizeBytes } : v
    )
  }
  return nextSizes
}

async function previewCleanup(ctx: Ctx): Promise<Result<DevPackCleanupPreview>> {
  if (!ctx.scanned.length) await overview(ctx)
  const s = await ctx.deps.settings.get()
  return ok(
    await previewWorkbenchCleanup(ctx.cleanupDeps, {
      versions: ctx.scanned,
      downloadDir: await resolveDownloadDir(ctx, s.devpackDownloadDir),
      savedDefault: s.devpackDefault,
      keepCount: s.devpacks.keepCount
    })
  )
}

function disposeContext(ctx: Ctx): void {
  ctx.disposed = true
  if (ctx.autoCheckTimer) clearTimeout(ctx.autoCheckTimer)
  ctx.autoCheckTimer = null
  ctx.downloader.cancel()
  ctx.verifier.cancel()
  ctx.sizer.cancel()
  ctx.deps.workerHost.dispose()
}

function buildDownloader(ctx: Ctx): DownloadManager {
  const { deps } = ctx
  return createDownloadManager({
    platform: deps.platform,
    cdn: deps.cdn,
    workerHost: deps.workerHost,
    norm: ctx.norm,
    same: ctx.same,
    resolveTargetContext: async () => {
      const s = await deps.settings.get()
      if (!ctx.scanned.length) await overview(ctx)
      return {
        downloadDir: await resolveDownloadDir(ctx, s.devpackDownloadDir),
        mcstudio: await deps.locate().catch(() => null),
        customDirs: s.devpackDirs,
        versions: ctx.scanned
      }
    },
    findRemoteVersion: (v, track) => ctx.channels.findVersion(v, track),
    refreshChannels: () => ctx.channels.refresh(),
    isVerifying: (p) =>
      ctx.verifier.activePath() !== null && ctx.same(ctx.verifier.activePath() ?? '', p),
    publishDownload: deps.publishDownload,
    onCompleted: async () => {
      await refreshAndPublish(ctx)
      if ((await deps.settings.get()).devpacks.autoCleanup) await runCleanup(ctx)
    },
    logger: deps.logger
  })
}

function createModuleContext(deps: DevPacksDeps): Ctx {
  const norm = (path: string): string => normalizePath(path, deps.platform)
  const same = (a: string, b: string): boolean => norm(a) === norm(b)
  const channels = createChannelsManager({
    cdn: deps.cdn,
    store: deps.channelsStore,
    logger: deps.logger
  })
  const sizer = createSizeRunner({
    workerHost: deps.workerHost,
    scanStore: deps.scanStore,
    publishSizes: deps.publishSizes,
    norm
  })
  let checkDownloading = (_p: string): boolean => false
  const verifier = createVerifier({
    workerHost: deps.workerHost,
    publish: deps.publish,
    isDownloading: (p) => checkDownloading(p)
  })
  const ctx: Ctx = {
    deps,
    norm,
    same,
    channels,
    verifier,
    sizer,
    downloader: null as unknown as DownloadManager,
    cleanupDeps: {
      norm,
      same,
      scanStore: deps.scanStore,
      runningDevpacks: deps.runningDevpacks,
      isBusy: (p) =>
        checkDownloading(p) ||
        (verifier.activePath() !== null && same(verifier.activePath() ?? '', p)),
      logger: deps.logger
    },
    scanned: [],
    studio: null,
    inflightOverview: null,
    scanGen: 0,
    appliedGen: 0,
    autoCheckTimer: null,
    disposed: false
  }
  const downloader = buildDownloader(ctx)
  checkDownloading = (p) => downloader.isDownloading(p)
  return Object.assign(ctx, { downloader })
}

export function createDevPacksService(deps: DevPacksDeps): DevPacksService {
  if (deps.platform !== 'win32') return createUnsupportedDevPacksService()
  const ctx = createModuleContext(deps)
  return {
    overview: () => overview(ctx),
    checkUpdates: async () => {
      const res = await ctx.channels.refresh()
      return isOk(res) ? refreshAndPublish(ctx) : res
    },
    download: (input) => ctx.downloader.start(input),
    cancelDownload: () => ctx.downloader.cancel(),
    previewCleanup: () => previewCleanup(ctx),
    cleanup: () => runCleanup(ctx),
    deleteVersion: (path) => deleteVersion(ctx, path),
    chooseDownloadDir: () => chooseDownloadDir(ctx),
    resetDownloadDir: async () =>
      ctx.downloader.isRunning()
        ? downloadRunning()
        : (await deps.settings.update({ devpackDownloadDir: null }), refreshAndPublish(ctx)),
    openDownloadDir: async () => {
      const dir = await resolveDownloadDir(ctx, (await deps.settings.get()).devpackDownloadDir)
      await mkdir(dir, { recursive: true }).catch(() => undefined)
      return (await deps.openPath(dir), ok(null))
    },
    addDir: () => addDir(ctx),
    removeDir: (path) => removeDir(ctx, path),
    setDefault: (target) => setDefault(ctx, target),
    verify: (path) => verifyVersion(ctx, path),
    cancelVerify: () => ctx.verifier.cancel(),
    openFolder: async (path) => {
      const v = known(ctx, path)
      return v ? (await deps.openPath(v.path), ok(null)) : unknownPath()
    },
    launch: (path) => launch(ctx, path),
    setLaunchArgs: async (args) => {
      const parsed = parseLaunchArgs(args)
      if (!isOk(parsed)) return parsed
      await deps.settings.update({ devpackLaunchArgs: args.trim() })
      return refreshAndPublish(ctx)
    },
    command: (path, leading) => command(ctx, { path, leading }),
    current: async () => {
      if (!ctx.scanned.length) await overview(ctx)
      const found = ctx.scanned.find((v) => v.isDefault)
      return found ? { version: found.version, path: found.path } : null
    },
    sizes: () => computeSizes(ctx),
    openStudio: () => openStudioApp(ctx),
    startAutoCheck: () => scheduleAutoCheck(ctx),
    dispose: () => disposeContext(ctx)
  }
}
