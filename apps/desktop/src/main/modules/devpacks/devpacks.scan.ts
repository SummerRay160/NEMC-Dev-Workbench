/** 开发包来源枚举与版本扫描：通过 Worker Thread 执行扫描并持久化至 devpacks-scan.json。 */
import { join, resolve, sep } from 'node:path'
import { z } from 'zod'
import type { DevPackSource, DevPackVersion } from '../../../shared/dto/devpacks'
import type { DevPacksWorkerHost } from '../../infra/devpacks-worker-host'
import { isDirectory } from '../../infra/fs-probe'
import type { JsonStore } from '../../infra/json-store'
import type { McStudioLocator } from '../../infra/mcstudio-locator'
import type { DevPackScanCacheEntry } from '../../workers/devpacks-worker'

export type ScannedVersion = Omit<DevPackVersion, 'isDefault' | 'isLatest'>

const devPackScanCacheEntrySchema = z.object({
  path: z.string(),
  source: z.enum(['mcstudio', 'workbench', 'custom']),
  stamp: z.string(),
  status: z.enum(['ok', 'incomplete', 'unknown']),
  fileCount: z.number().int().nonnegative().nullable(),
  missing: z.number().int().nonnegative(),
  updating: z.boolean(),
  sizeBytes: z.number().nonnegative().nullable(),
  sizeStamp: z.string().nullable(),
  updatedAt: z.number()
})

export const devPacksScanCacheSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), devPackScanCacheEntrySchema)
})

export type DevPacksScanCacheFile = z.infer<typeof devPacksScanCacheSchema>

export const emptyScanCache = (): DevPacksScanCacheFile => ({ version: 1, entries: {} })

/** 比较用的路径：绝对化、去掉末尾分隔符；Windows 不区分大小写。 */
export function normalizePath(path: string, platform: NodeJS.Platform): string {
  const full = resolve(path).replace(/[\\/]+$/, '')
  return platform === 'win32' ? full.toLowerCase() : full
}

/** child 是否就是 parent 或在它之下（两者都已经过 normalizePath）。 */
export const isInside = (child: string, parent: string): boolean =>
  child === parent || child.startsWith(parent + sep)

/** 官方工作站目录、工作台下载目录与用户添加的目录；present 为目录当前是否存在。 */
export async function listSources(
  found: Awaited<ReturnType<McStudioLocator>>,
  userDirs: readonly string[],
  downloadDir?: string
): Promise<DevPackSource[]> {
  const sources: Omit<DevPackSource, 'present'>[] = [
    ...(found
      ? [
          {
            kind: 'mcstudio' as const,
            path: join(found.downloadPath, 'game', 'MinecraftPE_Netease'),
            detectedBy: found.source
          }
        ]
      : []),
    ...(downloadDir
      ? [{ kind: 'workbench' as const, path: downloadDir, detectedBy: 'workbench' as const }]
      : []),
    ...userDirs.map((path) => ({ kind: 'custom' as const, path, detectedBy: 'user' as const }))
  ]
  return Promise.all(sources.map(async (s) => ({ ...s, present: await isDirectory(s.path) })))
}

export interface ScanVersionsOptions {
  readonly platform: NodeJS.Platform
  readonly workerHost: DevPacksWorkerHost
  readonly scanStore: JsonStore<DevPacksScanCacheFile>
}

/** 委托工作线程扫描各来源版本，并把增量快照原子写回持久化缓存。 */
export async function scanVersions(
  sources: readonly DevPackSource[],
  options: ScanVersionsOptions
): Promise<ScannedVersion[]> {
  const cache = await options.scanStore.read()
  const res = await options.workerHost.scanVersions({
    sources,
    cachedEntries: cache.entries,
    platform: options.platform
  })
  await options.scanStore.update((latest) => {
    const merged: Record<string, DevPackScanCacheEntry> = {}
    for (const [k, entry] of Object.entries(res.updatedEntries)) {
      const prev = latest.entries[k]
      merged[k] =
        prev && prev.stamp === entry.stamp && prev.sizeBytes !== null
          ? { ...entry, sizeBytes: prev.sizeBytes, sizeStamp: prev.sizeStamp }
          : entry
    }
    return { version: 1, entries: merged }
  })
  return res.versions.map((v) => ({ ...v }))
}

/** 从扫描缓存中移除已删除版本的条目。 */
export async function removeScanCacheEntry(
  scanStore: JsonStore<DevPacksScanCacheFile>,
  key: string
): Promise<void> {
  await scanStore.update((latest) => {
    if (!(key in latest.entries)) return latest
    const { [key]: _removed, ...rest } = latest.entries
    return { version: 1, entries: rest }
  })
}
