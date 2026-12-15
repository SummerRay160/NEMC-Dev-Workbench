import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DevPacksWorkerHost } from '../../infra/devpacks-worker-host'
import { createJsonStore } from '../../infra/json-store'
import { runDirSizes, runScanVersions } from '../../workers/devpacks-worker'
import { runPrepareDownload, runVerifyMd5 } from '../../workers/devpacks-worker-core'
import {
  devPacksScanCacheSchema,
  emptyScanCache,
  listSources,
  normalizePath,
  scanVersions
} from './devpacks.scan'

let root: string | null = null
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
  root = null
})

function createInProcessWorkerHost(): DevPacksWorkerHost {
  const cancelled = new Set<string>()
  return {
    scanVersions: (input) => runScanVersions(input),
    dirSizes: (input, onProgress) =>
      runDirSizes(input, { isCancelled: () => cancelled.has(input.jobId) }, onProgress),
    verifyMd5: (input, onProgress) =>
      runVerifyMd5(input, { isCancelled: () => cancelled.has(input.jobId) }, onProgress),
    prepareDownload: (input, onProgress) =>
      runPrepareDownload(input, { isCancelled: () => cancelled.has(input.jobId) }, onProgress),
    cancelJob: (jobId) => void cancelled.add(jobId),
    dispose: () => undefined
  }
}

async function versionDir(): Promise<{ root: string; dir: string }> {
  root = await mkdtemp(join(tmpdir(), 'nw-devpack-'))
  const dir = join(root, '3.6.0.1')
  await mkdir(dir)
  await writeFile(join(dir, 'Minecraft.Windows.exe'), 'exe')
  await writeFile(join(dir, 'a.dat'), 'a')
  await writeFile(join(dir, 'patch.json'), JSON.stringify({ md5: { 'a.dat': 'x', 'b.dat': 'y' } }))
  return { root, dir }
}

describe('devpacks.scan 与 Worker 持久化缓存', () => {
  it('清单与可执行文件没有变化时沿用 devpacks-scan.json 缓存，变化后重新检查', async () => {
    const { root: tmp, dir } = await versionDir()
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const scanStore = createJsonStore({
      file: join(tmp, 'devpacks-scan.json'),
      schema: devPacksScanCacheSchema,
      defaults: emptyScanCache,
      logger
    })
    const workerHost = createInProcessWorkerHost()
    const source = {
      kind: 'custom' as const,
      path: dir,
      detectedBy: 'user' as const,
      present: true
    }
    const scan = () => scanVersions([source], { platform: process.platform, workerHost, scanStore })

    expect((await scan())[0]).toMatchObject({ status: 'incomplete', missing: 1 })
    const savedKey = normalizePath(dir, process.platform)
    expect((await scanStore.read()).entries[savedKey]?.missing).toBe(1)

    await writeFile(join(dir, 'b.dat'), 'b')
    expect((await scan())[0]?.missing).toBe(1)

    const later = new Date(Date.now() + 5_000)
    await utimes(join(dir, 'patch.json'), later, later)
    expect((await scan())[0]).toMatchObject({ status: 'ok', missing: 0 })
    expect((await scanStore.read()).entries[savedKey]?.status).toBe('ok')
  })

  it('listSources 包含 workbench 下载目录并保持 mcstudio/custom 来源顺序', async () => {
    root = await mkdtemp(join(tmpdir(), 'nw-devpack-src-'))
    const dlDir = join(root, 'devpacks')
    await mkdir(dlDir)
    const sources = await listSources(
      { downloadPath: join(root, 'mc'), source: 'registry', installPath: null },
      [join(root, 'custom')],
      dlDir
    )
    expect(sources.map((s) => [s.kind, s.detectedBy, s.present])).toEqual([
      ['mcstudio', 'registry', false],
      ['workbench', 'workbench', true],
      ['custom', 'user', false]
    ])
  })
})
