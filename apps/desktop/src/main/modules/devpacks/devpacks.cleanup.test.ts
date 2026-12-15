import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DevPackVersion } from '../../../shared/dto/devpacks'
import { createMemoryStore } from '../../infra/json-store'
import {
  deleteWorkbenchVersion,
  previewWorkbenchCleanup,
  runWorkbenchCleanup,
  validateDownloadDirChoice,
  type CleanupDeps
} from './devpacks.cleanup'
import { emptyScanCache, normalizePath, type DevPacksScanCacheFile } from './devpacks.scan'

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nw-cleanup-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function makeVersionObj(
  path: string,
  version: string,
  overrides: Partial<DevPackVersion> = {}
): DevPackVersion {
  return {
    version,
    path,
    source: 'workbench',
    status: 'ok',
    fileCount: 2,
    missing: 0,
    isDefault: false,
    isLatest: false,
    updating: false,
    sizeBytes: 100,
    ...overrides
  }
}

async function createRealDir(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'a.txt'), 'payload')
  return dir
}

describe('devpacks.cleanup 五重护栏与自定义下载目录校验', () => {
  it('按 keepCount 保留最新完整版本，并严格跳过默认、运行中、忙碌与只读目录', async () => {
    const dlDir = join(root, 'devpacks')
    const mcDir = join(root, 'mcstudio', '3.1.0.1')
    const v5 = await createRealDir(join(dlDir, '3.5.0.1'))
    const v4 = await createRealDir(join(dlDir, '3.4.0.1'))
    const v3 = await createRealDir(join(dlDir, '3.3.0.1'))
    const v2 = await createRealDir(join(dlDir, '3.2.0.1'))
    const v1Default = await createRealDir(join(dlDir, '3.1.0.1'))
    const v0InUse = await createRealDir(join(dlDir, '3.0.0.1'))
    const vOldBusy = await createRealDir(join(dlDir, '2.9.0.1'))
    const vOldBroken = await createRealDir(join(dlDir, '3.6.0.1'))
    await createRealDir(mcDir)

    const norm = (p: string) => normalizePath(p, process.platform)
    const scanStore = createMemoryStore<DevPacksScanCacheFile>(emptyScanCache())
    const deps: CleanupDeps = {
      norm,
      same: (a, b) => norm(a) === norm(b),
      scanStore,
      runningDevpacks: () => [{ path: v0InUse, version: '3.0.0.1' }],
      isBusy: (p) => norm(p) === norm(vOldBusy),
      logger
    }

    const versions: DevPackVersion[] = [
      makeVersionObj(vOldBroken, '3.6.0.1', { status: 'incomplete', missing: 1 }),
      makeVersionObj(v5, '3.5.0.1'),
      makeVersionObj(v4, '3.4.0.1'),
      makeVersionObj(v3, '3.3.0.1'),
      makeVersionObj(v2, '3.2.0.1'),
      makeVersionObj(v1Default, '3.1.0.1', { isDefault: true }),
      makeVersionObj(v0InUse, '3.0.0.1'),
      makeVersionObj(vOldBusy, '2.9.0.1'),
      makeVersionObj(mcDir, '3.1.0.1', { source: 'mcstudio' })
    ]

    const preview = await previewWorkbenchCleanup(deps, {
      versions,
      downloadDir: dlDir,
      savedDefault: { version: '3.1.0.1', path: v1Default },
      keepCount: 2
    })
    // keepCount=2 保护 3.5.0.1 与 3.4.0.1；3.1.0.1(默认)、3.0.0.1(运行中)、2.9.0.1(忙碌)均受保护
    expect(preview.candidates.map((c) => c.version)).toEqual(['3.6.0.1', '3.3.0.1', '3.2.0.1'])

    const result = await runWorkbenchCleanup(deps, {
      versions,
      downloadDir: dlDir,
      savedDefault: { version: '3.1.0.1', path: v1Default },
      keepCount: 2
    })
    expect(result.deleted.map((d) => d.version)).toEqual(['3.6.0.1', '3.3.0.1', '3.2.0.1'])
    expect(result.freedBytes).toBe(300)
    await expect(stat(vOldBroken)).rejects.toThrow()
    await expect(stat(v3)).rejects.toThrow()
    await expect(stat(v2)).rejects.toThrow()
    expect((await stat(v5)).isDirectory()).toBe(true)
    expect((await stat(v4)).isDirectory()).toBe(true)
    expect((await stat(v1Default)).isDirectory()).toBe(true)
    expect((await stat(v0InUse)).isDirectory()).toBe(true)
    expect((await stat(vOldBusy)).isDirectory()).toBe(true)
    expect((await stat(mcDir)).isDirectory()).toBe(true)
  })

  it('拒绝删除符号链接子目录、越界目录、只读来源、运行中与忙碌版本', async () => {
    const dlDir = join(root, 'devpacks')
    const outside = await createRealDir(join(root, 'outside'))
    const linkDir = join(dlDir, '3.9.0.1')
    await mkdir(dlDir, { recursive: true })
    let hasLink = true
    try {
      await symlink(outside, linkDir, 'junction')
    } catch {
      hasLink = false
    }

    const norm = (p: string) => normalizePath(p, process.platform)
    const scanStore = createMemoryStore<DevPacksScanCacheFile>(emptyScanCache())
    const deps: CleanupDeps = {
      norm,
      same: (a, b) => norm(a) === norm(b),
      scanStore,
      runningDevpacks: () => [{ path: null, version: '3.8.0.1' }],
      isBusy: (p) => norm(p) === norm(join(dlDir, '3.7.0.1')),
      logger
    }

    const mcRes = await deleteWorkbenchVersion(deps, {
      target: makeVersionObj(outside, '3.1.0.1', { source: 'mcstudio' }),
      downloadDir: dlDir
    })
    expect(mcRes).toMatchObject({ kind: 'invalid', code: 'devpack_readonly_source' })

    const inUseRes = await deleteWorkbenchVersion(deps, {
      target: makeVersionObj(join(dlDir, '3.8.0.1'), '3.8.0.1'),
      downloadDir: dlDir
    })
    expect(inUseRes).toMatchObject({ kind: 'invalid', code: 'devpack_in_use' })

    const busyRes = await deleteWorkbenchVersion(deps, {
      target: makeVersionObj(join(dlDir, '3.7.0.1'), '3.7.0.1'),
      downloadDir: dlDir
    })
    expect(busyRes).toMatchObject({ kind: 'invalid', code: 'devpack_busy' })

    const outsideRes = await deleteWorkbenchVersion(deps, {
      target: makeVersionObj(outside, '3.6.0.1'),
      downloadDir: dlDir
    })
    expect(outsideRes).toMatchObject({ kind: 'invalid', code: 'devpack_unsafe_path' })

    if (hasLink) {
      const linkRes = await deleteWorkbenchVersion(deps, {
        target: makeVersionObj(linkDir, '3.9.0.1'),
        downloadDir: dlDir
      })
      expect(linkRes).toMatchObject({ kind: 'invalid', code: 'devpack_unsafe_path' })
      expect((await stat(outside)).isDirectory()).toBe(true)
    }
  })

  it('validateDownloadDirChoice 拒绝 MC Studio、storage 子目录、userData、只读自定义目录与符号链接', async () => {
    const mcDownload = await createRealDir(join(root, 'MCStudioDownload'))
    const mcGame = await createRealDir(join(mcDownload, 'game', 'MinecraftPE_Netease'))
    const storageRoot = await createRealDir(join(root, 'storage'))
    const testingDir = await createRealDir(join(storageRoot, 'testing'))
    const userDataDir = await createRealDir(join(root, 'userData'))
    const customDir = await createRealDir(join(root, 'customPacks'))
    const safeDir = await createRealDir(join(root, 'safeDevpacks'))
    const norm = (p: string) => normalizePath(p, process.platform)

    const base = {
      mcstudio: { downloadPath: mcDownload, source: 'registry' as const, installPath: null },
      storageRoot,
      userDataDir,
      customDirs: [customDir],
      norm
    }

    expect(await validateDownloadDirChoice({ ...base, chosen: mcGame })).toMatchObject({
      code: 'devpack_unsafe_path'
    })
    expect(await validateDownloadDirChoice({ ...base, chosen: testingDir })).toMatchObject({
      code: 'devpack_unsafe_path'
    })
    expect(await validateDownloadDirChoice({ ...base, chosen: userDataDir })).toMatchObject({
      code: 'devpack_unsafe_path'
    })
    expect(await validateDownloadDirChoice({ ...base, chosen: customDir })).toMatchObject({
      code: 'devpack_unsafe_path'
    })
    expect(await validateDownloadDirChoice({ ...base, chosen: safeDir })).toEqual({
      kind: 'ok',
      value: null
    })
  })
})
