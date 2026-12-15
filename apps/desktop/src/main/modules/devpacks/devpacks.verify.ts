/** 完整性校验：委托 Worker Thread 流式计算 MD5 并推送进度；支持单任务互斥与跨操作锁。 */
import { basename } from 'node:path'
import { fail, ok, type Result } from '@workbench/shared'
import type { DevPackVerifyProgress, DevPackVerifyResult } from '../../../shared/dto/devpacks'
import type { DevPacksWorkerHost } from '../../infra/devpacks-worker-host'

type Publish = (progress: DevPackVerifyProgress) => void

export interface VerifierDeps {
  readonly workerHost: DevPacksWorkerHost
  readonly publish: Publish
  readonly isDownloading?: (path: string) => boolean
}

export interface Verifier {
  run(dir: string): Promise<Result<DevPackVerifyResult>>
  cancel(): void
  activePath(): string | null
}

export function createVerifier(deps: VerifierDeps): Verifier {
  let seq = 0
  let running: { readonly id: string; readonly path: string } | null = null

  return {
    activePath: () => running?.path ?? null,
    async run(dir) {
      if (running) return fail('invalid', '已有完整性校验在进行', { code: 'verify_running' })
      if (deps.isDownloading?.(dir)) {
        return fail('invalid', '目标版本正在校验或下载中', {
          code: 'devpack_busy',
          params: { version: basename(dir) }
        })
      }
      const id = `verify-${++seq}`
      running = { id, path: dir }
      try {
        const res = await deps.workerHost.verifyMd5({ jobId: id, dir }, deps.publish)
        if (!res.foundManifest) {
          return fail('invalid', '没有可用的文件清单', { code: 'no_manifest' })
        }
        return ok(res.result)
      } finally {
        running = null
      }
    },
    cancel() {
      if (running) deps.workerHost.cancelJob(running.id)
    }
  }
}
