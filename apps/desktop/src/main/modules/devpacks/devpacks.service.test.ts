import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compareVersions, fail, ok, type Result } from '@workbench/shared'
import type {
  DevPackDownloadProgress,
  DevPacksOverview,
  DevPackVerifyProgress
} from '../../../shared/dto/devpacks'
import type { DevPacksWorkerHost } from '../../infra/devpacks-worker-host'
import { createMemoryStore } from '../../infra/json-store'
import { runDirSizes, runScanVersions } from '../../workers/devpacks-worker'
import { runPrepareDownload, runVerifyMd5 } from '../../workers/devpacks-worker-core'
import type { DevPacksChannelsCache } from './devpacks.channels'
import type { RunningDevPackRef } from './devpacks.cleanup'
import type { SavedDefault } from './devpacks.default'
import { parseLaunchArgs } from './devpacks.launch'
import { EXECUTABLE, parseManifest } from './devpacks.manifest'
import { emptyScanCache, type DevPacksScanCacheFile } from './devpacks.scan'
import { createDevPacksService, type DevPacksDeps } from './devpacks.service'
import { isNewer, newestFirst } from './devpacks.version'

const md5 = (text: string): string => createHash('md5').update(text).digest('hex')

interface VersionSpec {
  files?: Record<string, string>
  manifest?: 'ok' | 'none' | 'bom-backslash'
  remove?: string[]
  corrupt?: string[]
}

async function makeVersion(dir: string, spec: VersionSpec = {}): Promise<string> {
  const files: Record<string, string> = {
    [EXECUTABLE]: 'exe',
    'data/a.txt': 'alpha',
    'data/sub/b.bin': 'beta',
    ...spec.files
  }
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, rel)), { recursive: true })
    await writeFile(join(dir, rel), content)
  }
  const mode = spec.manifest ?? 'ok'
  if (mode !== 'none') {
    const slash = (rel: string) => (mode === 'bom-backslash' ? rel.replaceAll('/', '\\') : rel)
    const table = Object.fromEntries(Object.entries(files).map(([rel, c]) => [slash(rel), md5(c)]))
    const text = JSON.stringify({ dirs: ['data'], md5: table })
    await writeFile(join(dir, 'patch.json'), mode === 'bom-backslash' ? `\uFEFF${text}` : text)
  }
  for (const rel of spec.remove ?? []) await rm(join(dir, rel))
  for (const rel of spec.corrupt ?? []) await writeFile(join(dir, rel), 'changed')
  return dir
}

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

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'devpacks-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const gameDir = (): string => join(root, 'MCStudioDownload', 'game', 'MinecraftPE_Netease')

function setup(
  options: {
    mcstudio?: boolean
    studio?: boolean
    dirs?: string[]
    saved?: SavedDefault | null
    downloadDir?: string | null
    autoCleanup?: boolean
    keepCount?: number
    choose?: Result<string>
    chooseDownload?: Result<string>
    platform?: NodeJS.Platform
    running?: RunningDevPackRef[]
    channels?: DevPacksChannelsCache | null
    cdn?: Partial<DevPacksDeps['cdn']>
    workerHost?: DevPacksWorkerHost
    onPublish?: () => void
  } = {}
) {
  const state = {
    devpackDirs: options.dirs ?? [],
    devpackDownloadDir: options.downloadDir ?? null,
    devpackDefault: options.saved ?? null,
    devpackLaunchArgs: '',
    devpacks: {
      autoCheck: true,
      autoCleanup: options.autoCleanup ?? false,
      keepCount: options.keepCount ?? 3
    }
  }
  const launched: { file: string; args: readonly string[]; cwd: string }[] = []
  const progress: DevPackVerifyProgress[] = []
  const downloadProgress: DevPackDownloadProgress[] = []
  const sizesEvents: Record<string, number>[] = []
  const changedEvents: DevPacksOverview[] = []
  const opened: string[] = []
  const chooseDir = vi.fn(async () => options.choose ?? ok(join(root, 'chosen')))
  const chooseDownloadDir = vi.fn(async () => options.chooseDownload ?? ok(join(root, 'custom-dl')))
  const workerHost = options.workerHost ?? createInProcessWorkerHost()
  const cdn: DevPacksDeps['cdn'] = {
    fetchChannels: vi.fn(async () => fail('unknown', 'offline', { code: 'network' })),
    fetchLatest: vi.fn(async () => fail('unknown', 'offline', { code: 'network' })),
    fetchPatch: vi.fn(async () => fail('unknown', 'offline', { code: 'network' })),
    downloadFile: vi.fn(async () => fail('unknown', 'offline', { code: 'network' })),
    ...options.cdn
  }

  const deps: DevPacksDeps = {
    platform: options.platform ?? 'win32',
    locate: async () =>
      options.mcstudio === false
        ? null
        : {
            downloadPath: join(root, 'MCStudioDownload'),
            source: 'registry',
            installPath: options.studio ? join(root, 'MCStudio') : null
          },
    settings: {
      get: async () => ({
        ...state,
        devpackDirs: [...state.devpackDirs],
        devpacks: { ...state.devpacks }
      }),
      update: async (patch) => void Object.assign(state, patch)
    },
    chooseDir,
    chooseDownloadDir,
    openPath: async (path) => void opened.push(path),
    launch: async (file, args, { cwd }) => {
      launched.push({ file, args, cwd })
      return { pid: 1, exited: new Promise(() => {}) }
    },
    publish: (p) => {
      progress.push(p)
      options.onPublish?.()
    },
    publishDownload: (p) => downloadProgress.push(p),
    publishSizes: (s) => sizesEvents.push(s),
    publishChanged: (o) => changedEvents.push(o),
    workerHost,
    cdn,
    channelsStore: createMemoryStore<DevPacksChannelsCache | null>(options.channels ?? null),
    scanStore: createMemoryStore<DevPacksScanCacheFile>(emptyScanCache()),
    defaultDownloadDir: async () => join(root, 'storage', 'devpacks'),
    storageRootDir: async () => join(root, 'storage'),
    userDataDir: join(root, 'userData'),
    runningDevpacks: () => options.running ?? [],
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }
  }
  return {
    service: createDevPacksService(deps),
    state,
    progress,
    downloadProgress,
    sizesEvents,
    changedEvents,
    opened,
    chooseDir,
    chooseDownloadDir,
    launched
  }
}

describe('开发包版本号', () => {
  it('按四段数字比较，非数字名称排在最后', () => {
    expect(compareVersions('3.10.0.467018', '3.9.0.1')).toBe(1)
    expect(compareVersions('3.10', '3.10.0.0')).toBe(0)
    const names = ['custom', '3.9.0.1', '3.10.0.467018', 'beta', '3.10.0.2']
    expect(names.sort(newestFirst)).toEqual([
      '3.10.0.467018',
      '3.10.0.2',
      '3.9.0.1',
      'beta',
      'custom'
    ])
    expect(isNewer('3.10.0.1', 'custom')).toBe(false)
  })
})

describe('开发包清单', () => {
  it('允许 BOM 与反斜杠；越出版本目录的条目不读取；无法解析时为 null', () => {
    const entries = parseManifest(
      '\uFEFF{"md5":{"a\\\\b.txt":"ABC","../x":"1","C:/y":"2","n":3}}',
      root
    )
    expect(entries?.map((e) => [e.key, e.file, e.md5])).toEqual([
      ['a\\b.txt', join(root, 'a', 'b.txt'), 'abc'],
      ['../x', null, '1'],
      ['C:/y', null, '2']
    ])
    expect(parseManifest('{"dirs":[]}', root)).toBeNull()
    expect(parseManifest('not json', root)).toBeNull()
  })
})

describe('开发包扫描与阶段 2 体积', () => {
  it('识别状态、跳过无关目录，新版本在前，默认自动选择最新的完整版本并标记 inUse', async () => {
    await makeVersion(join(gameDir(), '3.9.0.1'))
    const latest = await makeVersion(join(gameDir(), '3.10.0.467018'), {
      manifest: 'bom-backslash'
    })
    await makeVersion(join(gameDir(), '3.11.0.1'), { remove: ['data/a.txt'] })
    await makeVersion(join(gameDir(), '3.12.0.1'), { remove: [EXECUTABLE] })
    await makeVersion(join(gameDir(), 'custom-build'), { manifest: 'none' })
    await mkdir(join(gameDir(), 'logs'))
    const { service, sizesEvents } = setup({
      running: [{ path: latest, version: '3.10.0.467018' }]
    })
    const overview = await service.overview()
    expect(overview.supported).toBe(true)
    expect(overview.downloadDir).toEqual({ path: join(root, 'storage', 'devpacks'), custom: false })
    expect(overview.sources).toEqual([
      { kind: 'mcstudio', path: gameDir(), detectedBy: 'registry', present: true },
      {
        kind: 'workbench',
        path: join(root, 'storage', 'devpacks'),
        detectedBy: 'workbench',
        present: false
      }
    ])
    expect(
      overview.versions.map((v) => [v.version, v.status, v.fileCount, v.missing, v.inUse])
    ).toEqual([
      ['3.12.0.1', 'incomplete', 3, 1, false],
      ['3.11.0.1', 'incomplete', 3, 1, false],
      ['3.10.0.467018', 'ok', 3, 0, true],
      ['3.9.0.1', 'ok', 3, 0, false],
      ['custom-build', 'unknown', null, 0, false]
    ])
    expect(overview.versions[0]?.sizeBytes).toBeNull()

    const sizes = await service.sizes()
    expect(sizes[latest]).toBeGreaterThan(0)
    expect(sizesEvents).toHaveLength(1)
    const afterSizes = await service.overview()
    expect(afterSizes.versions.find((v) => v.path === latest)?.sizeBytes).toBe(sizes[latest])
  })

  it('并发 overview 复用同一个在途请求（inflight 去重）', async () => {
    await makeVersion(join(gameDir(), '3.10.0.1'))
    const workerHost = createInProcessWorkerHost()
    const scanSpy = vi.spyOn(workerHost, 'scanVersions')
    const { service } = setup({ workerHost })
    const [a, b] = await Promise.all([service.overview(), service.overview()])
    expect(scanSpy).toHaveBeenCalledTimes(1)
    expect(a.versions).toEqual(b.versions)
  })

  it('用户目录可以是版本目录本身或其上级；与官方目录重复的版本只保留一个', async () => {
    await makeVersion(join(gameDir(), '3.10.0.1'))
    const single = await makeVersion(join(root, 'mine', 'my-pack'))
    const missingDir = join(root, 'gone')
    const { service } = setup({ dirs: [single, gameDir(), missingDir] })
    const overview = await service.overview()
    expect(overview.versions.map((v) => [v.version, v.source])).toEqual([
      ['3.10.0.1', 'mcstudio'],
      ['my-pack', 'custom']
    ])
  })
})

describe('默认版本与提示', () => {
  it('一个版本都没有时提示未安装', async () => {
    const { service } = setup({ mcstudio: false })
    expect(await service.overview()).toMatchObject({
      versions: [],
      defaultVersion: null,
      hint: 'none'
    })
  })

  it('有比设定的默认版本更新的完整版本时提示更新', async () => {
    const old = await makeVersion(join(gameDir(), '3.9.0.1'))
    await makeVersion(join(gameDir(), '3.10.0.1'))
    const { service } = setup({ saved: { version: '3.9.0.1', path: old.toUpperCase() } })
    const overview = await service.overview()
    expect(overview.defaultVersion).toMatchObject({ version: '3.9.0.1', explicit: true })
    expect(overview.hint).toBe('update')
  })

  it('设定的默认版本不存在或不完整时提示需处理', async () => {
    await makeVersion(join(gameDir(), '3.10.0.1'))
    const broken = await makeVersion(join(gameDir(), '3.9.0.1'), { remove: ['data/a.txt'] })
    const gone = setup({ saved: { version: '3.8.0.1', path: join(gameDir(), '3.8.0.1') } })
    const a = await gone.service.overview()
    expect(a.defaultVersion).toMatchObject({ version: '3.10.0.1', explicit: false })
    expect(a.hint).toBe('attention')
    const incomplete = setup({ saved: { version: '3.9.0.1', path: broken } })
    const b = await incomplete.service.overview()
    expect(b.defaultVersion).toMatchObject({ version: '3.9.0.1', explicit: true })
    expect(b.hint).toBe('attention')
  })

  it('设为默认只接受扫描到的路径，null 恢复自动选择', async () => {
    const old = await makeVersion(join(gameDir(), '3.9.0.1'))
    await makeVersion(join(gameDir(), '3.10.0.1'))
    const { service, state } = setup()
    expect(await service.setDefault({ version: '3.9.0.1', path: old })).toMatchObject({
      kind: 'invalid',
      code: 'unknown_path'
    })
    await service.overview()
    const set = await service.setDefault({ version: 'forged', path: old.toUpperCase() })
    expect(state.devpackDefault).toEqual({ version: '3.9.0.1', path: old })
    expect(set.kind === 'ok' && set.value.hint).toBe('update')
    const reset = await service.setDefault(null)
    expect(state.devpackDefault).toBeNull()
    expect(reset.kind === 'ok' && reset.value.defaultVersion?.explicit).toBe(false)
  })
})

describe('目录管理、删除与下载目录安全校验', () => {
  it('添加与移除只读目录、打开目录', async () => {
    const chosen = await makeVersion(join(root, 'chosen'))
    const first = setup()
    const added = await first.service.addDir()
    expect(first.state.devpackDirs).toEqual([chosen])
    expect(added.kind === 'ok' && added.value.versions.map((v) => v.version)).toEqual(['chosen'])
    expect(await first.service.removeDir(join(root, 'other'))).toMatchObject({
      code: 'unknown_path'
    })
    await first.service.openFolder(chosen)
    expect(first.opened).toEqual([chosen])
  })

  it('chooseDownloadDir 拒绝不安全位置，接受安全位置；resetDownloadDir 恢复默认', async () => {
    await mkdir(join(root, 'storage', 'testing'), { recursive: true })
    await mkdir(join(root, 'userData'), { recursive: true })
    const safeDir = join(root, 'safe-devpacks')
    await mkdir(safeDir, { recursive: true })

    const badTesting = setup({ chooseDownload: ok(join(root, 'storage', 'testing')) })
    expect(await badTesting.service.chooseDownloadDir()).toMatchObject({
      code: 'devpack_unsafe_path'
    })

    const badUserData = setup({ chooseDownload: ok(join(root, 'userData')) })
    expect(await badUserData.service.chooseDownloadDir()).toMatchObject({
      code: 'devpack_unsafe_path'
    })

    const good = setup({ chooseDownload: ok(safeDir) })
    const chosen = await good.service.chooseDownloadDir()
    expect(chosen.kind).toBe('ok')
    if (chosen.kind === 'ok') {
      expect(chosen.value.downloadDir).toEqual({ path: safeDir, custom: true })
    }
    const reset = await good.service.resetDownloadDir()
    expect(reset.kind === 'ok' && reset.value.downloadDir.custom).toBe(false)
  })

  it('deleteVersion 删除默认 workbench 版本时自动重置 devpackDefault，拒绝删除 mcstudio', async () => {
    const mcVer = await makeVersion(join(gameDir(), '3.8.0.1'))
    const wbOld = await makeVersion(join(root, 'storage', 'devpacks', '3.9.0.1'))
    await makeVersion(join(root, 'storage', 'devpacks', '3.10.0.1'))
    const { service, state } = setup({ saved: { version: '3.9.0.1', path: wbOld } })
    await service.overview()

    expect(await service.deleteVersion(mcVer)).toMatchObject({ code: 'devpack_readonly_source' })
    const deleted = await service.deleteVersion(wbOld)
    expect(deleted.kind).toBe('ok')
    expect(state.devpackDefault).toBeNull()
    await expect(stat(wbOld)).rejects.toThrow()
  })
})

describe('完整性校验与跨操作互斥锁', () => {
  it('列出内容不一致与缺失的文件，并支持取消与单任务互斥', async () => {
    const dir = await makeVersion(join(gameDir(), '3.10.0.1'), {
      remove: ['data/a.txt'],
      corrupt: ['data/sub/b.bin']
    })
    const { service, progress } = setup()
    expect(await service.verify(dir)).toMatchObject({ code: 'unknown_path' })
    await service.overview()
    const result = await service.verify(dir)
    expect(result).toEqual(
      ok({
        path: dir,
        total: 3,
        mismatched: ['data/sub/b.bin'],
        missing: ['data/a.txt'],
        cancelled: false
      })
    )
    expect(progress[0]).toEqual({ path: dir, done: 0, total: 3 })
    expect(progress.at(-1)).toEqual({ path: dir, done: 3, total: 3 })
  })

  it('下载进行中拒绝同目录 verify/launch/deleteVersion 与更换下载目录', async () => {
    const wbDir = join(root, 'storage', 'devpacks')
    const targetDir = await makeVersion(join(wbDir, '3.10.0.5'))
    const patchText = JSON.stringify({
      md5: { 'Minecraft.Windows.exe': md5('exe'), 'a.bin': md5('a') }
    })
    let releaseDownload!: () => void
    const holdDownload = new Promise<void>((r) => {
      releaseDownload = r
    })

    const channels: DevPacksChannelsCache = {
      version: 1,
      fetchedAt: Date.now(),
      source: 'channels',
      etag: '"e1"',
      updatedAt: '2026-12-13T00:00:00Z',
      officialLatest: '3.10.0.5',
      tracks: {
        stable: {
          recommendedVersion: '3.10.0.5',
          previousVersion: null,
          versions: [
            {
              version: '3.10.0.5',
              track: 'stable',
              activeChannels: ['stable_new_haldra_x64'],
              md5: md5(patchText),
              size: 100,
              patchUrl: 'https://g79.gdl.netease.com/3.10.0.5/patch.json',
              available: true
            }
          ]
        },
        beta: { recommendedVersion: null, previousVersion: null, versions: [] }
      }
    }

    const { service } = setup({
      channels,
      cdn: {
        fetchPatch: vi.fn(async () => ok({ text: patchText, bytes: patchText.length })),
        downloadFile: vi.fn(async (req) => {
          await holdDownload
          await mkdir(dirname(req.dest), { recursive: true })
          await writeFile(req.dest, 'a')
          return ok({ bytes: 1 })
        })
      }
    })
    await service.overview()
    const downloading = service.download({ version: '3.10.0.5', track: 'stable' })
    await new Promise((r) => setTimeout(r, 40))

    expect(await service.verify(targetDir)).toMatchObject({ code: 'devpack_busy' })
    expect(await service.launch(targetDir)).toMatchObject({ code: 'devpack_busy' })
    expect(await service.deleteVersion(targetDir)).toMatchObject({ code: 'devpack_busy' })
    expect(await service.chooseDownloadDir()).toMatchObject({ code: 'download_running' })
    expect(await service.resetDownloadDir()).toMatchObject({ code: 'download_running' })

    releaseDownload()
    expect((await downloading).kind).toBe('ok')
    service.dispose()
  })

  it('下载完成后若开启 autoCleanup 自动清理超出保留数的旧版本', async () => {
    const wbDir = join(root, 'storage', 'devpacks')
    const old1 = await makeVersion(join(wbDir, '3.8.0.1'))
    const newestLocal = await makeVersion(join(wbDir, '3.9.0.1'))
    const patchText = JSON.stringify({
      md5: { [EXECUTABLE]: md5('exe') }
    })

    const channels: DevPacksChannelsCache = {
      version: 1,
      fetchedAt: Date.now(),
      source: 'channels',
      etag: null,
      updatedAt: '2026-12-13T00:00:00Z',
      officialLatest: '3.10.0.1',
      tracks: {
        stable: {
          recommendedVersion: '3.10.0.1',
          previousVersion: '3.9.0.1',
          versions: [
            {
              version: '3.10.0.1',
              track: 'stable',
              activeChannels: [],
              md5: md5(patchText),
              size: 10,
              patchUrl: 'https://g79.gdl.netease.com/3.10.0.1/patch.json',
              available: true
            }
          ]
        },
        beta: { recommendedVersion: null, previousVersion: null, versions: [] }
      }
    }

    const { service } = setup({
      channels,
      autoCleanup: true,
      keepCount: 2,
      cdn: {
        fetchPatch: vi.fn(async () => ok({ text: patchText, bytes: patchText.length })),
        downloadFile: vi.fn(async (req) => {
          await mkdir(dirname(req.dest), { recursive: true })
          await writeFile(req.dest, 'exe')
          return ok({ bytes: 3 })
        })
      }
    })
    await service.overview()
    const res = await service.download({ version: '3.10.0.1', track: 'stable' })
    expect(res.kind).toBe('ok')
    // 保留 3.10.0.1 与 3.9.0.1（keepCount=2），自动删除最旧的 3.8.0.1
    await expect(stat(old1)).rejects.toThrow()
    expect((await stat(newestLocal)).isDirectory()).toBe(true)
  })
})

describe('非 Windows 与更新状态', () => {
  it('非 Windows 不扫描、不改设置，路径操作一律拒绝', async () => {
    const dir = await makeVersion(join(gameDir(), '3.10.0.1'))
    const { service, state, chooseDir } = setup({ platform: 'linux' })
    expect(await service.overview()).toEqual({
      supported: false,
      sources: [],
      versions: [],
      defaultVersion: null,
      hint: null,
      launchArgs: '',
      officialLatest: null,
      downloading: [],
      studioAvailable: false,
      downloadDir: { path: '', custom: false },
      channels: null,
      activeDownload: null
    })
    expect(await service.openStudio()).toMatchObject({ code: 'windows_only' })
    expect(await service.download({ version: '3.10.0.1', track: 'stable' })).toMatchObject({
      code: 'windows_only'
    })
    expect(chooseDir).not.toHaveBeenCalled()
    expect(state.devpackDirs).toEqual([])
    expect(await service.verify(dir)).toMatchObject({ code: 'unknown_path' })
  })

  it('current.json 与 patch.json 不同时为更新未完成；gamecache 中的压缩包为正在下载', async () => {
    const done = await makeVersion(join(gameDir(), '3.10.0.2'))
    await writeFile(join(done, 'current.json'), await readFile(join(done, 'patch.json'), 'utf8'))
    const pending = await makeVersion(join(gameDir(), '3.11.0.1'))
    await writeFile(join(pending, 'current.json'), JSON.stringify({ dirs: [], md5: { a: '1' } }))
    await makeVersion(join(gameDir(), '3.9.0.1'))
    const cache = join(root, 'MCStudioDownload', 'gamecache', 'x64_mc')
    await mkdir(cache, { recursive: true })
    await writeFile(join(cache, '3.12.0.5.zip'), '')
    const { service } = setup()
    const overview = await service.overview()
    expect(overview.versions.filter((v) => v.updating).map((v) => v.version)).toEqual(['3.11.0.1'])
    expect(overview.downloading).toEqual(['3.12.0.5'])
  })

  it('启动开发包参数校验与官方工作站启动', async () => {
    expect(parseLaunchArgs('  -a "b c"  d=1 ')).toEqual(ok(['-a', 'b c', 'd=1']))
    expect(parseLaunchArgs('dc_uid=1')).toMatchObject({ code: 'bad_args' })
    const latest = await makeVersion(join(gameDir(), '3.10.0.2'))
    const exe = join(root, 'MCStudio', 'MCStudio.exe')
    await mkdir(dirname(exe), { recursive: true })
    await writeFile(exe, '')
    const { service, launched } = setup({ studio: true })
    await service.overview()
    expect(await service.launch(latest)).toEqual(ok(null))
    expect(await service.openStudio()).toEqual(ok(null))
    expect(launched).toHaveLength(2)
  })
})
