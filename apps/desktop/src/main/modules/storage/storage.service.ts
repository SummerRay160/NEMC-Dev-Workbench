/** 存储总览：根目录的位置与各类占用，迁移到新位置或迁回资源库，按类别清理；测试存档属于用户资产，这里不批量删除。 */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { StorageCleanable, StorageOverview } from '../../../shared/dto/storage'
import { moveTree, removeTree, treeSize } from '../../infra/fs-tree'
import { isWithin, samePath, storageRootOf, type RootDeps } from './storage.paths'

export interface StorageDeps extends RootDeps {
  readonly settings: RootDeps['settings'] & {
    update(patch: { storageRoot: string | null }): Promise<unknown>
  }
  readonly chooseDir: () => Promise<Result<string>>
  readonly openPath: (path: string) => Promise<void>
  /** 测试数据（由 testing 模块统计与清理）。 */
  readonly testData: {
    usage(): Promise<{ saves: number; logs: number }>
    cleanLogs(): Promise<void>
    busy(): boolean
  }
  /** 插件运行状态（有活跃 Worker、Sidecar 或安装下载任务时为 true）。 */
  readonly pluginsBusy?: () => boolean
  /** 根目录下随存储位置迁移的目录名（测试数据、开发套件）。 */
  readonly movable: readonly string[]
  /** 开发套件的目录名（统计占用用）。 */
  readonly toolkitsDir: string
  readonly appLogsDir: string
  /** 可以随时清空的缓存目录。 */
  readonly cacheDirs: () => Promise<string[]>
  /** Chromium 自己的 HTTP 缓存。 */
  readonly chromiumCache: { size(): Promise<number>; clear(): Promise<void> }
  /** 当前正在写的应用日志文件名，清理时保留。 */
  readonly currentAppLog: () => string
}

export interface StorageService {
  overview(): Promise<Result<StorageOverview>>
  chooseRoot(): Promise<Result<StorageOverview>>
  resetRoot(): Promise<Result<StorageOverview>>
  clean(category: StorageCleanable): Promise<Result<StorageOverview>>
  open(): Promise<Result<null>>
}

const subdirs = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter((d) => d.isDirectory())
    .map((d) => join(dir, d.name))

const sumOf = async (paths: readonly string[]): Promise<number> =>
  (await Promise.all(paths.map(treeSize))).reduce((a, b) => a + b, 0)

const TESTS_RUNNING = () => fail('invalid', '有测试正在运行，请先结束', { code: 'tests_running' })
const PLUGINS_BUSY = () =>
  fail('invalid', '有插件任务或工作进程正在运行，请先停止', { code: 'plugins_busy' })

async function usageOf(deps: StorageDeps, root: string): Promise<StorageOverview['usage']> {
  const [tests, cache, chromium, appLogs, toolkits] = await Promise.all([
    deps.testData.usage(),
    deps.cacheDirs().then(sumOf),
    deps.chromiumCache.size(),
    treeSize(deps.appLogsDir),
    treeSize(join(root, deps.toolkitsDir))
  ])
  return { saves: tests.saves, logs: tests.logs, cache: cache + chromium, appLogs, toolkits }
}

async function cleanCategory(deps: StorageDeps, category: StorageCleanable): Promise<void> {
  if (category === 'logs') return deps.testData.cleanLogs()
  if (category === 'cache') {
    for (const dir of await deps.cacheDirs()) {
      for (const sub of await subdirs(dir)) await removeTree(sub)
    }
    return deps.chromiumCache.clear()
  }
  const keep = deps.currentAppLog()
  for (const name of await readdir(deps.appLogsDir).catch(() => [])) {
    if (name !== keep) await removeTree(join(deps.appLogsDir, name))
  }
}

/** 把可迁移的目录从当前根目录移到新根目录，然后记下新位置（与资源库相同时记为默认）。 */
async function migrate(deps: StorageDeps, from: string, to: string): Promise<Result<null>> {
  if (samePath(from, to)) return ok(null)
  if (deps.movable.some((dir) => isWithin(join(from, dir), to))) {
    return fail('invalid', '新位置不能在原来的测试数据或开发套件目录里面', { code: 'nested' })
  }
  try {
    const present = await subdirs(from)
    for (const dir of deps.movable) {
      const source = join(from, dir)
      if (present.some((p) => samePath(p, source))) await moveTree(source, join(to, dir))
    }
  } catch (error) {
    const reason = (error as Error).message
    return fail('invalid', `迁移失败：${reason}`, { code: 'migrate_failed', params: { reason } })
  }
  const library = await deps.libraryRoot()
  const isLibrary = isOk(library) && samePath(library.value, to)
  await deps.settings.update({ storageRoot: isLibrary ? null : to })
  return ok(null)
}

export function createStorageService(deps: StorageDeps): StorageService {
  const rootOf = storageRootOf(deps)

  async function overview(): Promise<Result<StorageOverview>> {
    const root = await rootOf()
    if (!isOk(root)) return root
    const custom = (await deps.settings.get()).storageRoot !== null
    return ok({
      root: root.value,
      custom,
      usage: await usageOf(deps, root.value),
      busy: deps.testData.busy() || Boolean(deps.pluginsBusy?.())
    })
  }

  async function moveTo(target: () => Promise<Result<string>>): Promise<Result<StorageOverview>> {
    if (deps.testData.busy()) return TESTS_RUNNING()
    if (deps.pluginsBusy?.()) return PLUGINS_BUSY()
    const [from, to] = [await rootOf(), await target()]
    if (!isOk(from)) return from
    if (!isOk(to)) return to
    const moved = await migrate(deps, from.value, to.value)
    return isOk(moved) ? overview() : moved
  }

  return {
    overview,
    chooseRoot: () => moveTo(deps.chooseDir),
    resetRoot: () => moveTo(deps.libraryRoot),
    async clean(category) {
      if (category === 'logs' && deps.testData.busy()) return TESTS_RUNNING()
      await cleanCategory(deps, category)
      return overview()
    },
    async open() {
      const root = await rootOf()
      if (!isOk(root)) return root
      await deps.openPath(root.value)
      return ok(null)
    }
  }
}
