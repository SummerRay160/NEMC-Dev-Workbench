/** 不可变版本目录管理：暂存落盘、最多保留 2 份历史版本、Windows 占用延迟删除与启动清扫。 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { ok, type Result } from '@workbench/shared'
import { pathExists } from '../../../infra/fs-probe'
import { copyTree, removeTemp, removeTree, sweepTemp } from '../../../infra/fs-tree'
import { PENDING_DELETE_DIR, pluginVersionDir, pluginVersionsDir } from './paths'
import type { PersistedPluginRecord } from './state.store'

const LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

export function resolvePluginRootDir(
  baseRoot: string,
  record: Pick<PersistedPluginRecord, 'id' | 'activeVersion' | 'sourceKind' | 'devLinkPath'>
): string {
  if (record.sourceKind === 'dev-dir' && record.devLinkPath) {
    return record.devLinkPath
  }
  return pluginVersionDir(baseRoot, record.id, record.activeVersion)
}

async function moveOrCopyDir(src: string, dest: string): Promise<void> {
  try {
    await rename(src, dest)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await copyTree(src, dest)
    await removeTemp(src)
  }
}

/** Windows 下若目标被短时占用，改移入 tmp/.pending-delete/<uuid>/ 留待下次启动清扫。 */
export async function safeDeleteOrDefer(
  targetDir: string,
  pendingDeleteRoot: string
): Promise<{ readonly deferred: boolean }> {
  if (!(await pathExists(targetDir))) return { deferred: false }
  try {
    await removeTree(targetDir)
    return { deferred: false }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (!LOCK_CODES.has(code)) throw error
  }
  await mkdir(pendingDeleteRoot, { recursive: true })
  const trashPath = join(pendingDeleteRoot, randomUUID())
  try {
    await rename(targetDir, trashPath)
  } catch {
    // 若目录内文件句柄仍未释放，保留记录等待下次启动重新清扫
  }
  return { deferred: true }
}

/** 将暂存目录原子落盘到不可变版本目录 versions/<ver>/。 */
export async function commitVersionDir(input: {
  readonly baseRoot: string
  readonly pluginId: string
  readonly version: string
  readonly stagedDir: string
  readonly tmpRoot: string
  readonly pendingDeleteRoot: string
}): Promise<Result<string>> {
  const versionsDir = pluginVersionsDir(input.baseRoot, input.pluginId)
  const dest = pluginVersionDir(input.baseRoot, input.pluginId, input.version)
  await mkdir(versionsDir, { recursive: true })
  if (await pathExists(dest)) {
    await safeDeleteOrDefer(dest, input.pendingDeleteRoot)
  }
  const staging = join(input.tmpRoot, `.ver-${input.pluginId}-${randomUUID()}`)
  await mkdir(input.tmpRoot, { recursive: true })
  await copyTree(input.stagedDir, staging)
  try {
    await moveOrCopyDir(staging, dest)
    return ok(dest)
  } finally {
    await removeTemp(staging)
  }
}

/** 仅保留 activeVersion 与 previousVersion（最多 2 份），清理更早的版本目录。 */
export async function pruneOldVersions(input: {
  readonly baseRoot: string
  readonly pluginId: string
  readonly activeVersion: string
  readonly previousVersion: string | null
  readonly pendingDeleteRoot: string
}): Promise<void> {
  const dir = pluginVersionsDir(input.baseRoot, input.pluginId)
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const keep = new Set([input.activeVersion])
  if (input.previousVersion) keep.add(input.previousVersion)
  for (const entry of entries) {
    if (!entry.isDirectory() || keep.has(entry.name)) continue
    await safeDeleteOrDefer(join(dir, entry.name), input.pendingDeleteRoot)
  }
}

/** 应用启动时清扫上次残留的临时目录与待删除占用目录。 */
export async function sweepPluginTmp(tmpRoot: string, pendingDeleteRoot: string): Promise<void> {
  await sweepTemp(pendingDeleteRoot, '')
  const pendingEntries = await readdir(pendingDeleteRoot, { withFileTypes: true }).catch(() => [])
  for (const entry of pendingEntries) {
    await removeTemp(join(pendingDeleteRoot, entry.name))
  }
  const tmpEntries = await readdir(tmpRoot, { withFileTypes: true }).catch(() => [])
  for (const entry of tmpEntries) {
    if (entry.name === PENDING_DELETE_DIR) continue
    await removeTemp(join(tmpRoot, entry.name))
  }
}

/** 同版本覆盖前将已有版本目录复制到 tmp 备份目录；目录不存在时返回 null。 */
export async function backupPluginVersionDir(input: {
  readonly baseRoot: string
  readonly tmpRoot: string
  readonly pluginId: string
  readonly version: string
}): Promise<string | null> {
  const srcDir = pluginVersionDir(input.baseRoot, input.pluginId, input.version)
  if (!(await pathExists(srcDir))) return null
  const backupDir = join(input.tmpRoot, `.backup-${input.pluginId}-${randomUUID()}`)
  await copyTree(srcDir, backupDir)
  return backupDir
}
