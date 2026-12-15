/** 开发包存储安全与并发锁探针：子目录联接逃逸、下载竞态与父级符号链接别名。 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DevPacksWorkerHost } from '../../infra/devpacks-worker-host'
import { runDirSizes, runScanVersions } from '../../workers/devpacks-worker'
import { runPrepareDownload, runVerifyMd5 } from '../../workers/devpacks-worker-core'
import { validateDownloadDirChoice } from './devpacks.cleanup'
import { createDownloadManager, type DownloadManagerDeps } from './devpacks.download'
import { normalizePath } from './devpacks.scan'

const md5Hex = (data: string | Buffer): string => createHash('md5').update(data).digest('hex')
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nw-devpacks-sec-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function createWorkerHost(): DevPacksWorkerHost {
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

describe('devpacks 存储安全与并发锁回归探针', () => {
  it('目标版本存在指向外部只读目录的子目录联接时，无 donor 下载也必须拒绝写入外部目录', async () => {
    const dlDir = join(root, 'devpacks')
    const versionDir = join(dlDir, '3.10.0.99')
    const mcStudioData = join(root, 'MCStudioDownload', 'game', '3.10.0.1', 'data')
    await mkdir(versionDir, { recursive: true })
    await mkdir(mcStudioData, { recursive: true })

    let linked = true
    try {
      await symlink(mcStudioData, join(versionDir, 'data'), 'junction')
    } catch {
      linked = false
    }
    if (!linked) return

    const patchText = JSON.stringify({
      dirs: ['data'],
      md5: { 'data/pwned.txt': md5Hex('evil') }
    })
    const norm = (p: string) => normalizePath(p, process.platform)
    const mgr = createDownloadManager({
      platform: 'win32',
      cdn: {
        fetchPatch: vi.fn(async () => ok({ text: patchText, bytes: patchText.length })),
        downloadFile: vi.fn(async (req) => {
          await mkdir(dirname(req.dest), { recursive: true })
          await writeFile(req.dest, 'evil')
          return ok({ bytes: 4 })
        })
      },
      workerHost: createWorkerHost(),
      norm,
      same: (a, b) => norm(a) === norm(b),
      resolveTargetContext: async () => ({
        downloadDir: dlDir,
        mcstudio: null,
        customDirs: [],
        versions: []
      }),
      findRemoteVersion: async () => ({
        version: '3.10.0.99',
        track: 'stable',
        activeChannels: [],
        md5: md5Hex(patchText),
        size: 10,
        patchUrl: 'https://g79.gdl.netease.com/3.10.0.99/patch.json',
        available: true
      }),
      refreshChannels: async () => ok(null),
      isVerifying: () => false,
      publishDownload: vi.fn(),
      onCompleted: async () => undefined,
      logger
    })

    const res = await mgr.start({ version: '3.10.0.99', track: 'stable' })
    expect(res).toMatchObject({ kind: 'invalid', code: 'devpack_unsafe_path' })
    await expect(stat(join(mcStudioData, 'pwned.txt'))).rejects.toThrow()
  })

  it('并发调用 download.start 在前置异步解析期间应锁定，第二个调用返回 download_running', async () => {
    const dlDir = join(root, 'devpacks')
    const patchText = JSON.stringify({ md5: { 'a.bin': md5Hex('a') } })
    let releaseLookup!: () => void
    const lookupGate = new Promise<void>((resolve) => {
      releaseLookup = resolve
    })
    const norm = (p: string) => normalizePath(p, process.platform)
    const downloadSpy: DownloadManagerDeps['cdn']['downloadFile'] = vi.fn(async (req) => {
      await mkdir(dirname(req.dest), { recursive: true })
      await writeFile(req.dest, 'a')
      return ok({ bytes: 1 })
    })

    const mgr = createDownloadManager({
      platform: 'win32',
      cdn: {
        fetchPatch: vi.fn(async () => ok({ text: patchText, bytes: patchText.length })),
        downloadFile: downloadSpy
      },
      workerHost: createWorkerHost(),
      norm,
      same: (a, b) => norm(a) === norm(b),
      resolveTargetContext: async () => ({
        downloadDir: dlDir,
        mcstudio: null,
        customDirs: [],
        versions: []
      }),
      findRemoteVersion: async (version) => {
        await lookupGate
        return {
          version,
          track: 'stable',
          activeChannels: [],
          md5: md5Hex(patchText),
          size: 10,
          patchUrl: `https://g79.gdl.netease.com/${version}/patch.json`,
          available: true
        }
      },
      refreshChannels: async () => ok(null),
      isVerifying: () => false,
      publishDownload: vi.fn(),
      onCompleted: async () => undefined,
      logger
    })

    const first = mgr.start({ version: '3.10.0.10', track: 'stable' })
    const second = mgr.start({ version: '3.10.0.11', track: 'stable' })
    releaseLookup()
    const [r1, r2] = await Promise.all([first, second])

    expect(r1.kind).toBe('ok')
    expect(r2).toMatchObject({ kind: 'invalid', code: 'download_running' })
    expect(downloadSpy).toHaveBeenCalledTimes(1)
  })

  it('validateDownloadDirChoice 应通过 realpath 拒绝父级为指向 MC Studio 符号链接的路径', async () => {
    const mcDownload = join(root, 'MCStudioDownload')
    const mcSub = join(mcDownload, 'game')
    const aliasParent = join(root, 'alias-link')
    await mkdir(mcSub, { recursive: true })

    let linked = true
    try {
      await symlink(mcDownload, aliasParent, 'junction')
    } catch {
      linked = false
    }
    if (!linked) return

    const norm = (p: string) => normalizePath(p, process.platform)
    const res = await validateDownloadDirChoice({
      chosen: join(aliasParent, 'game'),
      mcstudio: { downloadPath: mcDownload, source: 'registry', installPath: null },
      storageRoot: join(root, 'storage'),
      userDataDir: join(root, 'userData'),
      customDirs: [],
      norm
    })
    expect(res).toMatchObject({ kind: 'invalid', code: 'devpack_unsafe_path' })
    expect(await readFile(join(mcDownload, 'game', 'marker.txt')).catch(() => null)).toBeNull()
  })
})
