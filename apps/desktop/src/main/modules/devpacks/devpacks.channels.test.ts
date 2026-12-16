import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fail, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createJsonStore, createMemoryStore } from '../../infra/json-store'
import {
  createChannelsManager,
  devPacksChannelsCacheSchema,
  isAllowedDevpackCdnUrl,
  type DevPacksChannelsCache
} from './devpacks.channels'

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const MD5_A = 'a'.repeat(32)
const MD5_B = 'b'.repeat(32)
const MD5_C = 'c'.repeat(32)

function sampleChannelsJson() {
  return JSON.stringify({
    schema_version: 1,
    source: 'modpc-channels',
    product_line: 'haldra_x64',
    updated_at: '2026-12-13T09:30:33Z',
    active_channels: {
      stable_new: '3.10.0.467018',
      launcher_x64: 'PCLauncher_x64'
    },
    tracks: {
      stable: {
        recommended_version: '3.10.0.467018',
        previous_version: '3.9.0.100',
        versions: [
          {
            version: '3.10.0.467018',
            entity_key: '3.10.0.467018',
            track: 'stable',
            active_channels: ['stable_new_haldra_x64'],
            md5: MD5_A,
            size: 5597994029,
            patch_url: 'https://g79.gdl.netease.com/3.10.0.467018/patch.json',
            available: true
          },
          {
            version: '3.9.0.100',
            entity_key: '3.9.0.100',
            track: 'stable',
            md5: MD5_B,
            size: 5000000000,
            patch_url: 'https://x19.gdl.netease.com/3.9.0.100/patch.json',
            available: true
          },
          {
            version: 'PCLauncher_x64',
            entity_key: 'PCLauncher_x64',
            track: 'stable',
            md5: MD5_A,
            size: 100,
            patch_url: 'https://g79.gdl.netease.com/launcher/patch.json',
            available: true
          },
          {
            version: '3.8.0.1',
            entity_key: '3.8.0.1',
            track: 'stable',
            md5: MD5_A,
            size: 100,
            patch_url: 'https://evil.example.com/patch.json',
            available: true
          }
        ]
      },
      beta: {
        recommended_version: '3.11.0.1',
        versions: [
          {
            version: '3.11.0.1',
            entity_key: '3.11.0.1',
            track: 'beta',
            md5: MD5_C,
            size: 5600000000,
            patch_url: 'https://x19.gdl.netease.com/3.11.0.1/patch.json',
            available: true
          }
        ]
      },
      launcher_x64: {
        recommended_version: 'PCLauncher_x64',
        versions: [
          {
            version: 'PCLauncher_x64',
            entity_key: 'PCLauncher_x64',
            track: 'launcher_x64',
            md5: MD5_A,
            size: 100,
            patch_url: 'https://g79.gdl.netease.com/launcher/patch.json',
            available: true
          }
        ]
      }
    }
  })
}

let tempDir = ''
beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'nw-channels-'))
})
afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true })
})

describe('devpacks.channels', () => {
  it('解析 channels.json、过滤 launcher_x64 与非法 URL，并支持 ETag 304 不触发降级', async () => {
    let clock = 1000
    const cdn = {
      fetchChannels: vi
        .fn()
        .mockResolvedValueOnce(
          ok({ status: 200 as const, text: sampleChannelsJson(), etag: '"e1"' })
        )
        .mockResolvedValueOnce(ok({ status: 304 as const, etag: '"e1"' })),
      fetchLatest: vi.fn()
    }
    const store = createMemoryStore<DevPacksChannelsCache | null>(null)
    const manager = createChannelsManager({ cdn, store, logger, now: () => clock })

    const first = await manager.refresh()
    expect(first.kind).toBe('ok')
    if (first.kind !== 'ok') return
    expect(first.value.source).toBe('channels')
    expect(first.value.stale).toBe(false)
    expect(first.value.tracks.stable.recommendedVersion).toBe('3.10.0.467018')
    expect(first.value.tracks.stable.versions.map((v) => v.version)).toEqual([
      '3.10.0.467018',
      '3.9.0.100'
    ])
    expect(first.value.tracks.beta.versions.map((v) => v.version)).toEqual(['3.11.0.1'])
    expect(await manager.findVersion('3.10.0.467018', 'stable')).toMatchObject({
      patchUrl: 'https://g79.gdl.netease.com/3.10.0.467018/patch.json',
      md5: MD5_A
    })

    clock = 5000
    const second = await manager.refresh()
    expect(second.kind).toBe('ok')
    if (second.kind === 'ok') {
      expect(second.value.fetchedAt).toBe(5000)
      expect(second.value.stale).toBe(false)
    }
    expect(cdn.fetchChannels).toHaveBeenNthCalledWith(2, '"e1"')
    expect(cdn.fetchLatest).not.toHaveBeenCalled()
  })

  it('channels.json 失败或载荷无效时降级查询 latest.json，并合并并发刷新', async () => {
    const latestJson = JSON.stringify({
      stable_new_haldra_x64: '3.10.0.467018',
      stable_haldra_x64: '3.9.0.100',
      beta_haldra_x64: '3.11.0.2',
      PCLauncher_x64: 'PCLauncher_x64',
      entities: {
        '3.10.0.467018': {
          md5: MD5_A,
          size: 5000,
          url: 'https://g79.gdl.netease.com/release/Haldra/netease_mcs_3.10.0.467018/patch.json'
        },
        '3.9.0.100': {
          md5: MD5_B,
          size: 4000,
          url: 'https://g79.gdl.netease.com/release/Haldra/netease_mcs_3.9.0.100/patch.json'
        },
        '3.11.0.2': {
          md5: MD5_C,
          size: 5100,
          url: 'https://x19.gdl.netease.com/beta/Haldra/netease_release2_3.11.0.2/patch.json'
        },
        PCLauncher_x64: {
          md5: MD5_A,
          size: 100,
          url: 'https://g79.gdl.netease.com/launcher/patch.json'
        },
        '3.8.0.1': {
          md5: MD5_A,
          size: 100,
          url: 'https://untrusted.example.com/Haldra/netease_mcs_3.8/patch.json'
        }
      }
    })

    let resolveFetch!: (
      val: ReturnType<typeof ok<{ status: 200; text: string; etag: null }>>
    ) => void
    const pending = new Promise<ReturnType<typeof ok<{ status: 200; text: string; etag: null }>>>(
      (r) => {
        resolveFetch = r
      }
    )
    const cdn = {
      fetchChannels: vi.fn(() => pending),
      fetchLatest: vi.fn().mockResolvedValue(ok({ text: latestJson, etag: null }))
    }
    const store = createMemoryStore<DevPacksChannelsCache | null>(null)
    const manager = createChannelsManager({ cdn, store, logger, now: () => 2000 })

    const p1 = manager.refresh()
    const p2 = manager.refresh()
    resolveFetch(ok({ status: 200 as const, text: '{"schema_version":99}', etag: null }))
    const [r1, r2] = await Promise.all([p1, p2])

    expect(cdn.fetchChannels).toHaveBeenCalledTimes(1)
    expect(cdn.fetchLatest).toHaveBeenCalledTimes(1)
    expect(r1).toEqual(r2)
    expect(r1.kind).toBe('ok')
    if (r1.kind !== 'ok') return
    expect(r1.value.source).toBe('latest')
    expect(r1.value.tracks.stable.recommendedVersion).toBe('3.10.0.467018')
    expect(r1.value.tracks.stable.previousVersion).toBe('3.9.0.100')
    expect(r1.value.tracks.beta.recommendedVersion).toBe('3.11.0.2')
    expect(r1.value.tracks.stable.versions).toHaveLength(2)
  })

  it('双端点均不可达时：有缓存降级返回 stale=true，无缓存返回 devpack_channels_unavailable', async () => {
    const cdn = {
      fetchChannels: vi.fn().mockResolvedValue(fail('unknown', 'offline', { code: 'network' })),
      fetchLatest: vi.fn().mockResolvedValue(fail('unknown', 'offline', { code: 'network' }))
    }
    const emptyStore = createMemoryStore<DevPacksChannelsCache | null>(null)
    const emptyManager = createChannelsManager({ cdn, store: emptyStore, logger })
    const failed = await emptyManager.refresh()
    expect(failed.kind).toBe('unknown')
    if (failed.kind !== 'ok') expect(failed.code).toBe('devpack_channels_unavailable')

    const cacheFile = join(tempDir, 'devpacks-channels.json')
    await writeFile(
      cacheFile,
      JSON.stringify({
        version: 1,
        fetchedAt: 1000,
        source: 'channels',
        etag: '"e1"',
        updatedAt: '2026-12-13T00:00:00Z',
        officialLatest: '3.10.0.467018',
        tracks: {
          stable: {
            recommendedVersion: '3.10.0.467018',
            previousVersion: null,
            versions: [
              {
                version: '3.10.0.467018',
                track: 'stable',
                activeChannels: [],
                md5: MD5_A,
                size: 123,
                patchUrl: 'https://g79.gdl.netease.com/3.10.0.467018/patch.json',
                available: true
              },
              {
                version: '3.9.0.1',
                track: 'stable',
                activeChannels: [],
                md5: MD5_B,
                size: 123,
                patchUrl: 'https://evil.example.com/patch.json',
                available: true
              }
            ]
          },
          beta: { recommendedVersion: null, previousVersion: null, versions: [] }
        }
      })
    )
    const fileStore = createJsonStore({
      file: cacheFile,
      schema: devPacksChannelsCacheSchema.nullable(),
      defaults: () => null,
      logger
    })
    const cachedManager = createChannelsManager({ cdn, store: fileStore, logger })
    const fallback = await cachedManager.refresh()
    expect(fallback.kind).toBe('ok')
    if (fallback.kind === 'ok') {
      expect(fallback.value.stale).toBe(true)
      // 非法 CDN 条目已在 zod 读取阶段剔除
      expect(fallback.value.tracks.stable.versions.map((v) => v.version)).toEqual(['3.10.0.467018'])
    }
  })

  it('isAllowedDevpackCdnUrl 拒绝换行分段与编码路径穿越', () => {
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a/.\n./secret')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://g79.gdl.netease.com/a/..%2fsecret')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://x19.gdl.netease.com/a/%2e%2e/b')).toBe(false)
    expect(isAllowedDevpackCdnUrl('https://x19.gdl.netease.com/a/b%20c.bin')).toBe(true)
  })
})
