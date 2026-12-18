import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fail, ok, type Result } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DevPackDownloadProgress, DevPackVersion } from '../../../shared/dto/devpacks'
import type { DevPacksWorkerHost } from '../../infra/devpacks-worker-host'
import { runDirSizes, runScanVersions } from '../../workers/devpacks-worker'
import { runPrepareDownload, runVerifyMd5 } from '../../workers/devpacks-worker-core'
import { createDownloadManager, type DownloadManagerDeps } from './devpacks.download'
import { normalizePath } from './devpacks.scan'

const md5Hex = (data: string | Buffer): string => createHash('md5').update(data).digest('hex')
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nw-download-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function createTestWorkerHost(
  onPrepare?: (targetDir: string) => Promise<void> | void
): DevPacksWorkerHost {
  const cancelled = new Set<string>()
  return {
    scanVersions: (input) => runScanVersions(input),
    dirSizes: (input, onProgress) =>
      runDirSizes(input, { isCancelled: () => cancelled.has(input.jobId) }, onProgress),
    verifyMd5: (input, onProgress) =>
      runVerifyMd5(input, { isCancelled: () => cancelled.has(input.jobId) }, onProgress),
    prepareDownload: async (input, onProgress) => {
      await onPrepare?.(input.targetDir)
      return runPrepareDownload(
        input,
        { isCancelled: () => cancelled.has(input.jobId) },
        onProgress
      )
    },
    cancelJob: (jobId) => void cancelled.add(jobId),
    dispose: () => undefined
  }
}

describe('devpacks.download', () => {
  it('原子落盘 patch.json 先于 prepareDownload，复用 workbench 与 mcstudio 只读本地文件并编码空格 URL 下载缺失文件', async () => {
    const dlDir = join(root, 'devpacks')
    const donorWb = join(dlDir, '3.10.0.100')
    const donorMc = join(root, 'mcstudio', 'game', 'MinecraftPE_Netease', '3.10.0.90')
    await mkdir(donorWb, { recursive: true })
    await mkdir(join(donorMc, 'data'), { recursive: true })
    await writeFile(join(donorWb, 'Minecraft.Windows.exe'), 'exe-bytes')
    await writeFile(join(donorMc, 'data/shared.txt'), 'shared-data')

    const manifestObj = {
      dirs: ['empty/sub', ''],
      md5: {
        'Minecraft.Windows.exe': md5Hex('exe-bytes'),
        'data/shared.txt': md5Hex('shared-data'),
        'data/gui/Launch Animated.gif': md5Hex('gif-bytes')
      }
    }
    const patchText = JSON.stringify(manifestObj)
    const patchMd5 = md5Hex(patchText)

    const downloadedUrls: string[] = []
    const cdn: DownloadManagerDeps['cdn'] = {
      fetchPatch: vi.fn(async () => ok({ text: patchText, bytes: Buffer.byteLength(patchText) })),
      downloadFile: vi.fn(async (req) => {
        downloadedUrls.push(req.url)
        await mkdir(dirname(req.dest), { recursive: true })
        await writeFile(req.dest, 'gif-bytes')
        req.onProgress?.(9, 9)
        return ok({ bytes: 9 })
      })
    }

    let manifestExistedBeforePrepare = false
    const workerHost = createTestWorkerHost(async (targetDir) => {
      const content = await readFile(join(targetDir, 'patch.json'), 'utf8').catch(() => null)
      manifestExistedBeforePrepare = content === patchText
    })

    const progressEvents: DevPackDownloadProgress[] = []
    const onCompleted = vi.fn(async () => undefined)
    const norm = (p: string) => normalizePath(p, process.platform)
    const donorVersions: DevPackVersion[] = [
      {
        version: '3.10.0.100',
        path: donorWb,
        source: 'workbench',
        status: 'ok',
        fileCount: 1,
        missing: 0,
        isDefault: false,
        isLatest: false,
        sizeBytes: 10
      },
      {
        version: '3.10.0.90',
        path: donorMc,
        source: 'mcstudio',
        status: 'ok',
        fileCount: 1,
        missing: 0,
        isDefault: false,
        isLatest: false,
        sizeBytes: 10
      }
    ]

    const mgr = createDownloadManager({
      platform: 'win32',
      cdn,
      workerHost,
      norm,
      same: (a, b) => norm(a) === norm(b),
      resolveTargetContext: async () => ({
        downloadDir: dlDir,
        mcstudio: { downloadPath: join(root, 'mcstudio'), source: 'registry', installPath: null },
        versions: donorVersions
      }),
      findRemoteVersion: async () => ({
        version: '3.10.0.467018',
        track: 'stable',
        activeChannels: [],
        md5: patchMd5,
        size: 100,
        patchUrl: 'https://g79.gdl.netease.com/pack/3.10.0.467018/patch.json',
        available: true
      }),
      refreshChannels: async () => ok(null),
      isVerifying: () => false,
      publishDownload: (p) => progressEvents.push(p),
      onCompleted,
      logger
    })

    const res = await mgr.start({ version: '3.10.0.467018', track: 'stable' })
    expect(res.kind).toBe('ok')
    expect(manifestExistedBeforePrepare).toBe(true)
    expect(downloadedUrls).toEqual([
      'https://g79.gdl.netease.com/pack/3.10.0.467018/data/gui/Launch%20Animated.gif'
    ])
    expect((await stat(join(dlDir, '3.10.0.467018', 'empty', 'sub'))).isDirectory()).toBe(true)
    expect(await readFile(join(dlDir, '3.10.0.467018', 'Minecraft.Windows.exe'), 'utf8')).toBe(
      'exe-bytes'
    )
    expect(onCompleted).toHaveBeenCalledOnce()
    const terminal = progressEvents.at(-1)
    expect(terminal).toMatchObject({
      stage: 'done',
      filesTotal: 3,
      filesDone: 3,
      reusedFiles: 2,
      downloadedFiles: 1
    })
  })

  it('校验非 win32、非法 URL、MC Studio 路径冲突、校验互斥以及清单路径穿越', async () => {
    const norm = (p: string) => normalizePath(p, process.platform)
    const baseDeps = (overrides: Partial<DownloadManagerDeps> = {}): DownloadManagerDeps => ({
      platform: 'win32',
      cdn: {
        fetchPatch: vi.fn(async () =>
          ok({ text: JSON.stringify({ md5: { '../evil.txt': md5Hex('x') } }), bytes: 10 })
        ),
        downloadFile: vi.fn()
      },
      workerHost: createTestWorkerHost(),
      norm,
      same: (a, b) => norm(a) === norm(b),
      resolveTargetContext: async () => ({
        downloadDir: join(root, 'devpacks'),
        mcstudio: { downloadPath: join(root, 'mcstudio'), source: 'registry', installPath: null },
        versions: []
      }),
      findRemoteVersion: async () => ({
        version: '3.10.0.1',
        track: 'stable',
        activeChannels: [],
        md5: md5Hex('x'),
        size: 10,
        patchUrl: 'https://g79.gdl.netease.com/3.10.0.1/patch.json',
        available: true
      }),
      refreshChannels: async () => ok(null),
      isVerifying: () => false,
      publishDownload: vi.fn(),
      onCompleted: async () => undefined,
      logger,
      ...overrides
    })

    const linuxMgr = createDownloadManager(baseDeps({ platform: 'linux' }))
    expect(await linuxMgr.start({ version: '3.10.0.1', track: 'stable' })).toMatchObject({
      code: 'windows_only'
    })

    const badUrlMgr = createDownloadManager(
      baseDeps({
        findRemoteVersion: async () => ({
          version: '3.10.0.1',
          track: 'stable',
          activeChannels: [],
          md5: md5Hex('x'),
          size: 10,
          patchUrl: 'https://evil.example.com/patch.json',
          available: true
        })
      })
    )
    expect(await badUrlMgr.start({ version: '3.10.0.1', track: 'stable' })).toMatchObject({
      code: 'url_not_allowed'
    })

    const mcConflictMgr = createDownloadManager(
      baseDeps({
        resolveTargetContext: async () => ({
          downloadDir: join(root, 'mcstudio', 'game'),
          mcstudio: { downloadPath: join(root, 'mcstudio'), source: 'registry', installPath: null },
          versions: []
        })
      })
    )
    expect(await mcConflictMgr.start({ version: '3.10.0.1', track: 'stable' })).toMatchObject({
      code: 'devpack_unsafe_path'
    })

    const verifyingMgr = createDownloadManager(baseDeps({ isVerifying: () => true }))
    expect(await verifyingMgr.start({ version: '3.10.0.1', track: 'stable' })).toMatchObject({
      code: 'devpack_busy'
    })

    const events: DevPackDownloadProgress[] = []
    const traversalMgr = createDownloadManager(baseDeps({ publishDownload: (p) => events.push(p) }))
    expect(await traversalMgr.start({ version: '3.10.0.1', track: 'stable' })).toMatchObject({
      code: 'devpack_unsafe_path'
    })
    expect(events.at(-1)).toMatchObject({
      stage: 'error',
      errorCode: 'devpack_unsafe_path'
    })
  })

  it('下载失败推送 errorCode/errorMessage/errorParams；取消全新下载清理残余目录，取消修补则保留既有目录', async () => {
    const dlDir = join(root, 'devpacks')
    const patchText = JSON.stringify({ md5: { 'a.bin': md5Hex('a') } })
    const norm = (p: string) => normalizePath(p, process.platform)
    const events: DevPackDownloadProgress[] = []

    const failCdn: DownloadManagerDeps['cdn'] = {
      fetchPatch: vi.fn(async () => ok({ text: patchText, bytes: 10 })),
      downloadFile: vi.fn(async () =>
        fail('unknown', 'HTTP 404', { code: 'download_http', params: { status: 404 } })
      )
    }
    const failMgr = createDownloadManager({
      platform: 'win32',
      cdn: failCdn,
      workerHost: createTestWorkerHost(),
      norm,
      same: (a, b) => norm(a) === norm(b),
      resolveTargetContext: async () => ({
        downloadDir: dlDir,
        mcstudio: null,
        versions: []
      }),
      findRemoteVersion: async () => ({
        version: '3.10.0.2',
        track: 'stable',
        activeChannels: [],
        md5: md5Hex(patchText),
        size: 10,
        patchUrl: 'https://x19.gdl.netease.com/3.10.0.2/patch.json',
        available: true
      }),
      refreshChannels: async () => ok(null),
      isVerifying: () => false,
      publishDownload: (p) => events.push(p),
      onCompleted: async () => undefined,
      logger
    })
    const errRes = await failMgr.start({ version: '3.10.0.2', track: 'stable' })
    expect(errRes.kind).toBe('unknown')
    expect(events.at(-1)).toMatchObject({
      stage: 'error',
      errorCode: 'download_http',
      errorMessage: 'HTTP 404',
      errorParams: { status: 404 }
    })

    // 取消场景：正在下载时调用 cancel()，并发起第二个下载被 download_running 拒绝
    const cancelEvents: DevPackDownloadProgress[] = []
    const mgrRef: { current: ReturnType<typeof createDownloadManager> | null } = { current: null }
    const slowCdn: DownloadManagerDeps['cdn'] = {
      fetchPatch: vi.fn(async () => ok({ text: patchText, bytes: 10 })),
      downloadFile: vi.fn(
        (req) =>
          new Promise<Result<{ readonly bytes: number }>>((resolve) => {
            req.signal?.addEventListener('abort', () =>
              resolve(fail('unknown', '下载已取消', { code: 'cancelled' }))
            )
            void mgrRef.current?.start({ version: '3.10.0.3', track: 'stable' }).then((dup) => {
              expect(dup).toMatchObject({ code: 'download_running' })
              mgrRef.current?.cancel()
            })
          })
      )
    }
    const onCancelled = vi.fn(async () => undefined)
    const mgr = createDownloadManager({
      platform: 'win32',
      cdn: slowCdn,
      workerHost: createTestWorkerHost(),
      norm,
      same: (a, b) => norm(a) === norm(b),
      resolveTargetContext: async () => ({
        downloadDir: dlDir,
        mcstudio: null,
        versions: []
      }),
      findRemoteVersion: async () => ({
        version: '3.10.0.3',
        track: 'stable',
        activeChannels: [],
        md5: md5Hex(patchText),
        size: 10,
        patchUrl: 'https://x19.gdl.netease.com/3.10.0.3/patch.json',
        available: true
      }),
      refreshChannels: async () => ok(null),
      isVerifying: () => false,
      publishDownload: (p) => cancelEvents.push(p),
      onCompleted: async () => undefined,
      onCancelled,
      logger
    })
    mgrRef.current = mgr
    const cancelRes = await mgr.start({ version: '3.10.0.3', track: 'stable' })
    expect(cancelRes).toMatchObject({ code: 'cancelled' })
    expect(cancelEvents.at(-1)).toMatchObject({ stage: 'cancelled', errorCode: 'cancelled' })
    await expect(stat(join(dlDir, '3.10.0.3'))).rejects.toThrow()
    expect(onCancelled).toHaveBeenCalledOnce()

    // 若目标目录在下载前已存在（补全修复场景），取消时不删除原有目录
    const existingDir = join(dlDir, '3.10.0.3')
    await mkdir(existingDir, { recursive: true })
    await writeFile(join(existingDir, 'keep.txt'), 'existing')
    const repairCancelRes = await mgr.start({ version: '3.10.0.3', track: 'stable' })
    expect(repairCancelRes).toMatchObject({ code: 'cancelled' })
    expect(await readFile(join(existingDir, 'keep.txt'), 'utf8')).toBe('existing')
  })
})
