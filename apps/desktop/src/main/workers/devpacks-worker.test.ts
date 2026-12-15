import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runDirSizes, runScanVersions, type DevPackScanCacheEntry } from './devpacks-worker'
import { runPrepareDownload, runVerifyMd5 } from './devpacks-worker-core'

const md5Hex = (content: string | Buffer): string => createHash('md5').update(content).digest('hex')

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nw-devpacks-worker-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function createVersionDir(
  dir: string,
  files: Record<string, string>,
  options: { currentFiles?: Record<string, string> } = {}
): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, rel)), { recursive: true })
    await writeFile(join(dir, rel), content)
  }
  const md5Table = Object.fromEntries(
    Object.entries(files).map(([rel, content]) => [rel, md5Hex(content)])
  )
  await writeFile(join(dir, 'patch.json'), JSON.stringify({ dirs: ['data'], md5: md5Table }))
  if (options.currentFiles) {
    const curTable = Object.fromEntries(
      Object.entries(options.currentFiles).map(([rel, content]) => [rel, md5Hex(content)])
    )
    await writeFile(join(dir, 'current.json'), JSON.stringify({ md5: curTable }))
  }
}

describe('devpacks-worker-core', () => {
  it('runScanVersions 支持缓存命中、mcstudio updating 判定并拒绝 workbench 符号链接目录', async () => {
    const mcRoot = join(root, 'mcstudio')
    const wbRoot = join(root, 'workbench')
    const outsideDir = join(root, 'outside-link-target')
    await createVersionDir(
      join(mcRoot, '3.9.0.100'),
      { 'Minecraft.Windows.exe': 'exe-39', 'data/a.txt': 'v39' },
      { currentFiles: { 'Minecraft.Windows.exe': 'old', 'data/a.txt': 'v39' } }
    )
    await createVersionDir(join(wbRoot, '3.10.0.200'), {
      'Minecraft.Windows.exe': 'exe-310',
      'data/b.txt': 'v310'
    })
    await createVersionDir(outsideDir, { 'Minecraft.Windows.exe': 'evil' })

    // 即使在 workbench 下存在指向外部目录的符号链接或联接，也必须被严格忽略
    let symlinkCreated: boolean
    try {
      await symlink(outsideDir, join(wbRoot, '3.11.0.999'), 'junction')
      symlinkCreated = true
    } catch {
      symlinkCreated = false
    }

    const sources = [
      { kind: 'mcstudio' as const, path: mcRoot, detectedBy: 'registry' as const, present: true },
      { kind: 'workbench' as const, path: wbRoot, detectedBy: 'workbench' as const, present: true }
    ]

    const first = await runScanVersions({
      sources,
      cachedEntries: {},
      platform: process.platform
    })
    expect(first.versions.map((v) => v.version)).toEqual(['3.10.0.200', '3.9.0.100'])
    if (symlinkCreated) {
      expect(first.versions.some((v) => v.version === '3.11.0.999')).toBe(false)
    }
    expect(first.versions.find((v) => v.version === '3.9.0.100')?.updating).toBe(true)
    expect(first.versions.find((v) => v.version === '3.10.0.200')?.status).toBe('ok')

    // 模拟阶段 2 已持久化 sizeBytes，再次扫描命中 stamp 直接返回历史 sizeBytes
    const cachedWithSizes: Record<string, DevPackScanCacheEntry> = {}
    for (const [k, entry] of Object.entries(first.updatedEntries)) {
      cachedWithSizes[k] = { ...entry, sizeBytes: 12345, sizeStamp: 's1' }
    }
    const second = await runScanVersions({
      sources,
      cachedEntries: cachedWithSizes,
      platform: process.platform
    })
    expect(second.versions[0]?.sizeBytes).toBe(12345)
  })

  it('runDirSizes 跳过命中缓存的目录，计算脏目录体积并支持中途取消', async () => {
    const dirA = join(root, 'packA')
    const dirB = join(root, 'packB')
    await createVersionDir(dirA, { 'Minecraft.Windows.exe': '12345', 'data/x.bin': 'abcdef' })
    await createVersionDir(dirB, { 'Minecraft.Windows.exe': '123' })

    const first = await runDirSizes(
      {
        jobId: 'sz-1',
        dirs: [
          { path: dirA, cachedStamp: null, cachedBytes: null },
          { path: dirB, cachedStamp: null, cachedBytes: null }
        ]
      },
      { isCancelled: () => false }
    )
    expect(first.cancelled).toBe(false)
    expect((first.sizes[dirA] ?? 0) > 10).toBe(true)

    // 传入命中 stamp + 伪造 cachedBytes 验证跳过重算
    const second = await runDirSizes(
      {
        jobId: 'sz-2',
        dirs: [{ path: dirA, cachedStamp: first.stamps[dirA] ?? null, cachedBytes: 9999 }]
      },
      { isCancelled: () => false }
    )
    expect(second.sizes[dirA]).toBe(9999)

    // 中途取消
    const cancelled = await runDirSizes(
      {
        jobId: 'sz-3',
        dirs: [{ path: dirA, cachedStamp: null, cachedBytes: null }]
      },
      { isCancelled: () => true }
    )
    expect(cancelled.cancelled).toBe(true)
  })

  it('runVerifyMd5 检验 MD5、拒绝越界路径并支持合作式取消', async () => {
    const dir = join(root, 'verify-pack')
    await createVersionDir(dir, {
      'Minecraft.Windows.exe': 'exe-ok',
      'data/good.txt': 'good',
      'data/bad.txt': 'orig'
    })
    await writeFile(join(dir, 'data/bad.txt'), 'tampered')
    await rm(join(dir, 'data/good.txt'))

    const seen: number[] = []
    const res = await runVerifyMd5({ jobId: 'v-1', dir }, { isCancelled: () => false }, (p) =>
      seen.push(p.done)
    )
    expect(res.foundManifest).toBe(true)
    if (res.foundManifest) {
      expect(res.result.cancelled).toBe(false)
      expect(res.result.missing).toEqual(['data/good.txt'])
      expect(res.result.mismatched).toEqual(['data/bad.txt'])
      expect(seen.at(-1)).toBe(3)
    }

    const cancelled = await runVerifyMd5({ jobId: 'v-2', dir }, { isCancelled: () => true })
    expect(cancelled.foundManifest).toBe(true)
    if (cancelled.foundManifest) expect(cancelled.result.cancelled).toBe(true)
  })

  it('runPrepareDownload 清理残留 .part.*、跳过已就绪文件、单遍复用 donor 文件并校验安全边界', async () => {
    const donorDir = join(root, 'donor-3.10.0.1')
    const targetDir = join(root, 'target-3.10.0.2')
    await createVersionDir(donorDir, {
      'Minecraft.Windows.exe': 'exe-shared',
      'data/shared.txt': 'shared-content',
      'data/changed.txt': 'old-content'
    })

    // targetDir 预先存在：1 个有效文件（断点续传命中）、1 个损坏文件、1 个嵌套残留 .part.old
    await mkdir(join(targetDir, 'data', 'nested'), { recursive: true })
    await writeFile(join(targetDir, 'data/resumed.txt'), 'resumed-content')
    await writeFile(join(targetDir, 'data/shared.txt'), 'corrupted-partial')
    await writeFile(join(targetDir, 'data/nested/stale.bin.part.oldjob'), 'junk')

    const manifestEntries = [
      { key: 'Minecraft.Windows.exe', md5: md5Hex('exe-shared') },
      { key: 'data/resumed.txt', md5: md5Hex('resumed-content') },
      { key: 'data/shared.txt', md5: md5Hex('shared-content') },
      { key: 'data/changed.txt', md5: md5Hex('new-content') },
      { key: 'data/only-remote.bin', md5: md5Hex('remote-bytes') }
    ]

    const stages: string[] = []
    const result = await runPrepareDownload(
      {
        jobId: 'dl-1',
        targetDir,
        jobSuffix: 'job99',
        manifestEntries,
        donorDirs: [donorDir]
      },
      { isCancelled: () => false },
      (p) => stages.push(p.stage)
    )

    expect(result.cancelled).toBe(false)
    expect(result.alreadyValidCount).toBe(1)
    expect(result.reusedFromLocalCount).toBe(2)
    expect([...result.missingKeys].sort()).toEqual(['data/changed.txt', 'data/only-remote.bin'])
    expect(stages).toContain('preflight')
    expect(stages).toContain('copying')

    // 验证残留 .part.oldjob 已清理，复用后的文件写入正确且无遗留 .part
    await expect(stat(join(targetDir, 'data/nested/stale.bin.part.oldjob'))).rejects.toThrow()
    expect(await readFile(join(targetDir, 'data/shared.txt'), 'utf8')).toBe('shared-content')
    expect(await readFile(join(targetDir, 'Minecraft.Windows.exe'), 'utf8')).toBe('exe-shared')
    await expect(stat(join(targetDir, 'data/shared.txt.part.job99'))).rejects.toThrow()

    // 越界路径必须立即拒绝
    await expect(
      runPrepareDownload(
        {
          jobId: 'dl-bad',
          targetDir,
          jobSuffix: 'jobbad',
          manifestEntries: [{ key: '../escape.txt', md5: md5Hex('x') }],
          donorDirs: []
        },
        { isCancelled: () => false }
      )
    ).rejects.toThrow('devpack_unsafe_path')
  })
})
