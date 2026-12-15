import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isOk, ok } from '@workbench/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Logger } from '../../../infra/logger'
import { createPluginsModule } from '../index'
import type { PluginNetPort, PluginWorkerHostPort } from '../plugins.ports'
import {
  buildMarketSourceUrls,
  createMarketCacheStore,
  fallbackIconSpec,
  loadMarketCatalog,
  parseGithubRepoRef,
  resolveAndCacheRemoteIcon,
  resolveGithubReleasePackage,
  resolveLocalPackageIcon,
  validateIconMagicBytes,
  verifyEntrySignature
} from './index'

const noopLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
}

let tempRoot: string

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'nw-plugin-market-'))
})

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true })
})

describe('零后端 GitHub 市场与签名徽章', () => {
  it('默认市场源禁止出现 jsDelivr 或第三方公共 CDN', () => {
    const urls = buildMarketSourceUrls()
    expect(urls.length).toBe(3)
    expect(urls.every((u) => u.startsWith('https://'))).toBe(true)
    expect(urls.some((u) => /jsdelivr|unpkg|cdnjs|cloudflare/i.test(u))).toBe(false)
    expect(urls[0]).toContain('raw.githubusercontent.com/etrnex-studio/NEMC-Dev-Workbench-Plugins')
    expect(urls[1]).toContain('etrnex-studio.github.io/NEMC-Dev-Workbench-Plugins')
    expect(urls[2]).toContain('api.github.com/repos/etrnex-studio/NEMC-Dev-Workbench-Plugins')

    const withMirror = buildMarketSourceUrls('https://mirror.example.com/plugins/')
    expect(withMirror[0]).toBe('https://mirror.example.com/plugins/dist/registry.v1.json')
  })

  it('Ed25519 验签区分信任徽章但永不硬阻断未签名或验签失败条目', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const sha = 'a'.repeat(64)
    const downloadUrl =
      'https://github.com/etrnex-studio/NEMC-Cinema/releases/download/v1.0.0/nemc-cinema.nwplugin'
    const payload = Buffer.from(`nemc-cinema@1.0.0:${sha}:${downloadUrl}`, 'utf8')
    const validSig = sign(null, payload, privateKey).toString('base64')

    expect(
      verifyEntrySignature(
        { id: 'nemc-cinema', version: '1.0.0', sha256: sha, downloadUrl, signature: validSig },
        [pubPem]
      )
    ).toBe(true)

    const registryJson = JSON.stringify({
      schemaVersion: 1,
      entries: [
        {
          id: 'nemc-cinema',
          name: 'NEMC Cinema',
          version: '1.0.0',
          repository: 'etrnex-studio/NEMC-Cinema',
          releaseTag: 'v1.0.0',
          downloadUrl,
          sha256: sha,
          trustLevel: 'official',
          signature: validSig,
          tier: 'worker',
          permissions: ['testing:packs']
        },
        {
          id: 'community-bad-sig',
          name: 'Community Plugin',
          version: '0.1.0',
          repository: 'someone/repo',
          releaseTag: 'v0.1.0',
          downloadUrl: 'https://github.com/someone/repo/releases/download/v0.1.0/p.nwplugin',
          sha256: 'b'.repeat(64),
          trustLevel: 'official',
          signature: Buffer.from('tampered').toString('base64'),
          tier: 'declarative',
          permissions: []
        }
      ]
    })

    const net: PluginNetPort = {
      fetchText: async () => ({
        status: 200,
        notModified: false,
        text: registryJson,
        etag: '"v1"',
        finalUrl: 'https://raw.githubusercontent.com/x'
      }),
      downloadFile: async () => ({ size: 0, sha256: '', finalUrl: '' })
    }
    const cacheStore = createMarketCacheStore(join(tempRoot, 'cache.json'), noopLogger)
    const res = await loadMarketCatalog({
      forceRefresh: true,
      net,
      cacheStore,
      publicKeys: [pubPem],
      installedVersions: new Map(),
      logger: noopLogger,
      now: () => 10_000
    })

    expect(isOk(res)).toBe(true)
    if (!isOk(res)) return
    expect(res.value.entries).toHaveLength(2)
    expect(res.value.entries[0]?.trustLevel).toBe('official')
    expect(res.value.entries[0]?.signatureVerified).toBe(true)
    expect(res.value.entries[1]?.trustLevel).toBe('community')
    expect(res.value.entries[1]?.signatureVerified).toBe(false)
  })
})

describe('GitHub 直连与图标魔数校验', () => {
  it('解析 owner/repo[@tag] 并从 Release 资产与 .sha256 提取校验信息', async () => {
    const parsed = parseGithubRepoRef('etrnex-studio/NEMC-Cinema@v1.2.0')
    expect(isOk(parsed) && parsed.value).toEqual({
      owner: 'etrnex-studio',
      repo: 'NEMC-Cinema',
      tag: 'v1.2.0'
    })
    expect(isOk(parseGithubRepoRef('bad-repo'))).toBe(false)

    const digest = createHash('sha256').update('archive').digest('hex')
    const net: PluginNetPort = {
      fetchText: async (url) => {
        if (url.endsWith('.sha256')) {
          return {
            status: 200,
            notModified: false,
            text: `${digest}  cinema.nwplugin`,
            etag: null,
            finalUrl: url
          }
        }
        return {
          status: 200,
          notModified: false,
          text: JSON.stringify({
            tag_name: 'v1.2.0',
            assets: [
              {
                name: 'cinema.nwplugin',
                size: 1024,
                browser_download_url:
                  'https://github.com/etrnex-studio/NEMC-Cinema/releases/download/v1.2.0/cinema.nwplugin'
              },
              {
                name: 'cinema.nwplugin.sha256',
                size: 80,
                browser_download_url:
                  'https://github.com/etrnex-studio/NEMC-Cinema/releases/download/v1.2.0/cinema.nwplugin.sha256'
              }
            ]
          }),
          etag: null,
          finalUrl: url
        }
      },
      downloadFile: async () => ({ size: 0, sha256: '', finalUrl: '' })
    }
    const rel = await resolveGithubReleasePackage({ net, repo: 'etrnex-studio/NEMC-Cinema' })
    expect(isOk(rel) && rel.value.sha256).toBe(digest)
  })

  it('校验光栅图标魔数并拒绝 SVG 与超限文件，失败时降级为渐变首字母图标', async () => {
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')
    expect(validateIconMagicBytes(pngBytes)).toBe('png')
    expect(validateIconMagicBytes(svgBytes)).toBeNull()
    expect(validateIconMagicBytes(new Uint8Array(65 * 1024))).toBeNull()

    const pkgDir = join(tempRoot, 'pkg')
    await mkdir(join(pkgDir, 'assets'), { recursive: true })
    await writeFile(join(pkgDir, 'assets', 'icon.png'), pngBytes)
    await writeFile(join(pkgDir, 'assets', 'bad.png'), svgBytes)

    const validLocal = await resolveLocalPackageIcon({
      manifest: {
        schemaVersion: 1,
        id: 'demo-plugin',
        name: 'Cinema',
        version: '1.0.0',
        tier: 'declarative',
        icon: { path: 'assets/icon.png' },
        engines: { pluginApi: '^1.0.0' },
        activationEvents: [],
        permissions: []
      },
      rootDir: pkgDir
    })
    expect(validLocal).toEqual({
      kind: 'file',
      url: 'nw-plugin-icon://pkg/demo-plugin/assets/icon.png'
    })

    const svgRejected = await resolveLocalPackageIcon({
      manifest: {
        schemaVersion: 1,
        id: 'demo-plugin',
        name: 'Cinema',
        version: '1.0.0',
        tier: 'declarative',
        icon: { path: 'assets/bad.png' },
        engines: { pluginApi: '^1.0.0' },
        activationEvents: [],
        permissions: []
      },
      rootDir: pkgDir
    })
    expect(svgRejected.kind).toBe('fallback')
    const fb = fallbackIconSpec({ id: 'demo-plugin', name: 'Cinema' })
    expect(fb.kind === 'fallback' && fb.label).toBe('C')

    const net: PluginNetPort = {
      fetchText: async () => ({
        status: 200,
        notModified: false,
        text: '',
        etag: null,
        finalUrl: ''
      }),
      downloadFile: async (_url, dest) => {
        await writeFile(dest, pngBytes)
        return { size: pngBytes.length, sha256: '0'.repeat(64), finalUrl: '' }
      }
    }
    const remote = await resolveAndCacheRemoteIcon({
      id: 'demo-plugin',
      name: 'Cinema',
      version: '1.0.0',
      iconUrl: 'https://raw.githubusercontent.com/x/y/icon.png',
      net,
      iconsCacheDir: join(tempRoot, 'icons-cache'),
      tmpRoot: join(tempRoot, 'tmp')
    })
    expect(remote.kind).toBe('file')
    if (remote.kind === 'file')
      expect(remote.url).toMatch(/^nw-plugin-icon:\/\/cache\/demo-plugin-.*\.png$/)
  })

  it('marketList 将有效远程 iconUrl 缓存为 nw-plugin-icon://cache/...，失败条目清空为 undefined', async () => {
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    const registryJson = JSON.stringify({
      schemaVersion: 1,
      entries: [
        {
          id: 'good-icon',
          name: 'Good Icon',
          version: '1.0.0',
          repository: 'org/good',
          releaseTag: 'v1.0.0',
          downloadUrl: 'https://github.com/org/good/releases/download/v1.0.0/good.nwplugin',
          sha256: 'a'.repeat(64),
          iconUrl: 'https://raw.githubusercontent.com/org/good/main/icon.png',
          tier: 'declarative',
          permissions: []
        },
        {
          id: 'bad-icon',
          name: 'Bad Icon',
          version: '1.0.0',
          repository: 'org/bad',
          releaseTag: 'v1.0.0',
          downloadUrl: 'https://github.com/org/bad/releases/download/v1.0.0/bad.nwplugin',
          sha256: 'b'.repeat(64),
          iconUrl: 'https://raw.githubusercontent.com/org/bad/main/icon.svg',
          tier: 'declarative',
          permissions: []
        }
      ]
    })

    let cacheDirSet = ''
    const workerHost: PluginWorkerHostPort = {
      startWorker: async () => ({ pid: 1 }),
      stopWorker: async () => undefined,
      callPlugin: async <T = unknown>() => undefined as T,
      notifyPlugin: () => undefined,
      touchActivity: () => undefined,
      isRunning: () => false,
      workerPid: () => null,
      activePluginIds: () => [],
      activeCount: () => 0,
      resetFault: () => undefined,
      killAll: async () => undefined,
      dispose: () => undefined
    }
    const mod = createPluginsModule({
      createWorkerHost: () => workerHost,
      net: {
        fetchText: async () => ({
          status: 200,
          notModified: false,
          text: registryJson,
          etag: '"v1"',
          finalUrl: 'https://raw.githubusercontent.com/x'
        }),
        downloadFile: async (url, dest) => {
          if (url.endsWith('icon.svg')) {
            await writeFile(dest, '<svg></svg>', 'utf8')
            return { size: 11, sha256: '0'.repeat(64), finalUrl: url }
          }
          await writeFile(dest, pngBytes)
          return { size: pngBytes.length, sha256: '0'.repeat(64), finalUrl: url }
        }
      },
      sidecar: {
        spawn: async () => ({ handleId: 'h', pid: 1 }),
        kill: async () => undefined,
        killForPlugin: async () => undefined,
        killAll: async () => undefined,
        activeCount: () => 0,
        activeHandles: () => []
      },
      protocols: {
        setPluginRoots: () => undefined,
        setIconRoots: () => undefined,
        setPreviewIconRoot: () => undefined,
        setIconCacheDir: (dir) => void (cacheDirSet = dir),
        registerMediaArtifact: async () => 'nw-media://artifact/t',
        revokeMediaArtifacts: () => undefined
      },
      testing: {
        listInstances: async () => [],
        callMcdkTool: async () => null,
        executeMcdkCode: async () => null,
        isDllInUse: async () => false
      },
      projects: { getSnapshot: async () => null },
      dialogs: { chooseArchive: async () => ok(''), chooseDevDir: async () => ok('') },
      openToolWindow: async () => 'win',
      publish: () => undefined,
      storageRoot: async () => ok(join(tempRoot, 'storage')),
      userDataDir: join(tempRoot, 'user-data'),
      logger: noopLogger,
      appVersion: '1.0.0'
    })

    const res = await mod.service.marketList(true)
    expect(isOk(res)).toBe(true)
    if (!isOk(res)) return
    expect(cacheDirSet).toContain('plugins-icons')
    expect(res.value.entries[0]?.iconUrl).toMatch(/^nw-plugin-icon:\/\/cache\/good-icon-.*\.png$/)
    expect(res.value.entries[1]?.iconUrl).toBeUndefined()
  })
})
