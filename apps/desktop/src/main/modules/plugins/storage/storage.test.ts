import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Logger } from '../../../infra/logger'
import {
  commitSharedToolArchive,
  commitVersionDir,
  createPluginKvStore,
  createPluginsStateStore,
  pruneOldVersions,
  resolvePluginRootDir,
  resolvePluginStoragePaths,
  safeDeleteOrDefer,
  sweepPluginTmp
} from './index'

function makeZip(entries: Readonly<Record<string, string | Uint8Array>>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content)
    const crc = crc32(data)
    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    nameBuf.copy(local, 30)
    localParts.push(local, data)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centralParts.push(central)
    offset += local.length + data.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(entries).length, 8)
  eocd.writeUInt16LE(Object.keys(entries).length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

const noopLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
}

let tempRoot: string

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'nw-plugin-storage-'))
})

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true })
})

describe('插件存储布局与版本控制', () => {
  it('plugins-state.json 仅保存相对版本指针并在 storageRoot 迁移后自动解析新位置', async () => {
    const userDataDir = join(tempRoot, 'user-data')
    let storageRootDir = join(tempRoot, 'storage-a')
    const stateStore = createPluginsStateStore(join(userDataDir, 'plugins-state.json'), noopLogger)

    await stateStore.write({
      schemaVersion: 1,
      plugins: {
        'demo-plugin': {
          id: 'demo-plugin',
          name: 'Demo',
          activeVersion: '1.1.0',
          previousVersion: '1.0.0',
          state: 'enabled_dormant',
          enabled: true,
          grantedPermissions: ['fs:data'],
          sourceKind: 'archive',
          sourceRef: 'demo.nwplugin',
          devLinkPath: null,
          trustLevel: 'local',
          signatureVerified: false,
          sha256: 'a'.repeat(64),
          faultReason: null,
          crashTimestamps: [],
          installedAt: 1000,
          updatedAt: 2000
        }
      }
    })

    const rawText = await readFile(join(userDataDir, 'plugins-state.json'), 'utf8')
    expect(rawText).not.toContain('storage-a')

    const pathsA = await resolvePluginStoragePaths({
      storageRoot: async () => ok(storageRootDir),
      userDataDir
    })
    const loaded = (await stateStore.read()).plugins['demo-plugin']
    expect(loaded).toBeDefined()
    expect(resolvePluginRootDir(pathsA.baseRoot, loaded!)).toBe(
      join(storageRootDir, 'plugins', 'packages', 'demo-plugin', 'versions', '1.1.0')
    )

    storageRootDir = join(tempRoot, 'storage-b')
    const pathsB = await resolvePluginStoragePaths({
      storageRoot: async () => ok(storageRootDir),
      userDataDir
    })
    expect(resolvePluginRootDir(pathsB.baseRoot, loaded!)).toBe(
      join(storageRootDir, 'plugins', 'packages', 'demo-plugin', 'versions', '1.1.0')
    )
  })

  it('不可变版本目录最多保留 active 与 previous 两份并清扫临时与待删除目录', async () => {
    const baseRoot = join(tempRoot, 'plugins')
    const tmpRoot = join(baseRoot, 'tmp')
    const pendingDeleteRoot = join(tmpRoot, '.pending-delete')

    for (const ver of ['1.0.0', '1.1.0', '1.2.0']) {
      const src = join(tempRoot, `src-${ver}`)
      await mkdir(src, { recursive: true })
      await writeFile(join(src, 'plugin.json'), JSON.stringify({ version: ver }))
      await commitVersionDir({
        baseRoot,
        pluginId: 'demo-plugin',
        version: ver,
        stagedDir: src,
        tmpRoot,
        pendingDeleteRoot
      })
    }

    await pruneOldVersions({
      baseRoot,
      pluginId: 'demo-plugin',
      activeVersion: '1.2.0',
      previousVersion: '1.1.0',
      pendingDeleteRoot
    })
    const dirs = (await readdir(join(baseRoot, 'packages', 'demo-plugin', 'versions'))).sort()
    expect(dirs).toEqual(['1.1.0', '1.2.0'])

    const leftover = join(tmpRoot, '.stage-stale')
    const pendingTrash = join(pendingDeleteRoot, 'old-uuid')
    await mkdir(leftover, { recursive: true })
    await mkdir(pendingTrash, { recursive: true })
    await writeFile(join(pendingTrash, 'locked.dll'), 'x')
    await sweepPluginTmp(tmpRoot, pendingDeleteRoot)

    expect(await readdir(tmpRoot)).toEqual(['.pending-delete'])
    expect(await readdir(pendingDeleteRoot)).toEqual([])
  })

  it('shared 工具池经 tmp 暂存与 SHA256 校验后原子落盘，且拒绝覆写已有目录', async () => {
    const baseRoot = join(tempRoot, 'plugins')
    const tmpRoot = join(baseRoot, 'tmp')
    const zipBuf = makeZip({ 'bin/ffmpeg.exe': 'binary-payload' })
    const zipPath = join(tempRoot, 'ffmpeg.zip')
    await writeFile(zipPath, zipBuf)
    const digest = createHash('sha256').update(zipBuf).digest('hex')

    const bad = await commitSharedToolArchive({
      baseRoot,
      tmpRoot,
      toolId: 'ffmpeg',
      version: '7.0.0',
      expectedSha256: '0'.repeat(64),
      archivePath: zipPath
    })
    expect(!isOk(bad) && bad.code).toBe('digest_mismatch')

    const first = await commitSharedToolArchive({
      baseRoot,
      tmpRoot,
      toolId: 'ffmpeg',
      version: '7.0.0',
      expectedSha256: digest,
      archivePath: zipPath
    })
    expect(isOk(first) && first.value.reused).toBe(false)

    const overwriteAttempt = await commitSharedToolArchive({
      baseRoot,
      tmpRoot,
      toolId: 'ffmpeg',
      version: '7.0.0',
      expectedSha256: digest,
      archivePath: zipPath,
      reuseIfVerified: false
    })
    expect(!isOk(overwriteAttempt) && overwriteAttempt.code).toBe('shared_tool_exists')

    const reused = await commitSharedToolArchive({
      baseRoot,
      tmpRoot,
      toolId: 'ffmpeg',
      version: '7.0.0',
      expectedSha256: digest,
      archivePath: zipPath,
      reuseIfVerified: true
    })
    expect(isOk(reused) && reused.value.reused).toBe(true)
  })

  it('插件私有 kv.json 并发写入不互相覆盖且支持 safeDeleteOrDefer', async () => {
    const baseRoot = join(tempRoot, 'plugins')
    const kv = createPluginKvStore(() => baseRoot)
    await Promise.all([kv.setState('demo-plugin', 'a', 1), kv.setState('demo-plugin', 'b', 'two')])
    expect(await kv.getState('demo-plugin', 'a')).toBe(1)
    expect(await kv.getState('demo-plugin', 'b')).toBe('two')

    const target = join(tempRoot, 'to-delete')
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'a.txt'), 'hello')
    const del = await safeDeleteOrDefer(target, join(baseRoot, 'tmp', '.pending-delete'))
    expect(del.deferred).toBe(false)
  })
})
