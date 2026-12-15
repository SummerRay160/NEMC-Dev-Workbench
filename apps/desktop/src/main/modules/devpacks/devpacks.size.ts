/** 版本目录的后台体积统计：委托 Worker 计算脏目录大小、回写缓存并广播 devpacks:sizes-updated。 */
import type { DevPackVersion } from '../../../shared/dto/devpacks'
import type { DevPacksWorkerHost } from '../../infra/devpacks-worker-host'
import type { JsonStore } from '../../infra/json-store'
import type { DirSizeTarget } from '../../workers/devpacks-worker'
import type { DevPacksScanCacheFile } from './devpacks.scan'

export interface SizeRunnerDeps {
  readonly workerHost: DevPacksWorkerHost
  readonly scanStore: JsonStore<DevPacksScanCacheFile>
  readonly publishSizes: (sizes: Record<string, number>) => void
  readonly norm: (path: string) => string
}

export interface SizeRunner {
  run(versions: readonly DevPackVersion[]): Promise<Record<string, number>>
  cancel(): void
}

export function createSizeRunner(deps: SizeRunnerDeps): SizeRunner {
  let seq = 0
  let activeJobId: string | null = null

  function cancel(): void {
    if (!activeJobId) return
    deps.workerHost.cancelJob(activeJobId)
    activeJobId = null
  }

  async function persistSizes(
    sizes: Readonly<Record<string, number>>,
    stamps: Readonly<Record<string, string>>
  ): Promise<void> {
    await deps.scanStore.update((latest) => {
      let changed = false
      const next = { ...latest.entries }
      for (const [dirPath, bytes] of Object.entries(sizes)) {
        const key = deps.norm(dirPath)
        const existing = next[key]
        if (!existing) continue
        next[key] = {
          ...existing,
          sizeBytes: bytes,
          sizeStamp: stamps[dirPath] ?? existing.sizeStamp
        }
        changed = true
      }
      return changed ? { version: 1, entries: next } : latest
    })
  }

  return {
    cancel,
    async run(versions) {
      cancel()
      if (versions.length === 0) return {}
      const cache = await deps.scanStore.read()
      const dirs: DirSizeTarget[] = versions.map((v) => {
        const entry = cache.entries[deps.norm(v.path)]
        return {
          path: v.path,
          cachedStamp: entry?.sizeStamp ?? null,
          cachedBytes: entry?.sizeBytes ?? null
        }
      })
      const jobId = `sizes-${++seq}`
      activeJobId = jobId
      const res = await deps.workerHost.dirSizes({ jobId, dirs })
      if (activeJobId === jobId) activeJobId = null
      if (res.cancelled) return {}
      await persistSizes(res.sizes, res.stamps)
      const out = { ...res.sizes }
      deps.publishSizes(out)
      return out
    }
  }
}
