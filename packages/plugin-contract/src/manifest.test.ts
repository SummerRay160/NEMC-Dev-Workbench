import { describe, expect, it } from 'vitest'
import { PLUGIN_CONTRACT_VERSION, PLUGIN_SCHEMA_VERSION, validatePluginManifest } from './index'

const VALID_SHA256 = 'a'.repeat(64)

function baseManifest(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: 'nemc-cinema',
    name: 'NEMC Cinema',
    version: '1.0.0',
    tier: 'worker',
    engines: { pluginApi: '^1.0.0' },
    main: './dist/index.js',
    activationEvents: ['onView:cinema-panel', 'onBeforeTestLaunch'],
    permissions: ['testing:packs', 'testing:mcdk-dll', 'fs:data'],
    resources: { memoryMb: 128 }
  }
}

describe('validatePluginManifest', () => {
  it('导出版本常量并接受合法的 worker 清单', () => {
    expect(PLUGIN_CONTRACT_VERSION).toBe('1.0.0')
    expect(PLUGIN_SCHEMA_VERSION).toBe(1)
    const res = validatePluginManifest(baseManifest())
    expect(res.ok).toBe(true)
  })

  it('允许无 main 的声明式插件，但拒绝缺少 main 的 worker/sidecar 插件', () => {
    const declarative = {
      ...baseManifest(),
      tier: 'declarative',
      main: undefined,
      contributes: {
        views: [
          {
            id: 'overview',
            title: '预设概览',
            slot: 'plugins-hub',
            renderer: 'declarative',
            schema: { type: 'empty', title: '就绪' }
          }
        ]
      }
    }
    expect(validatePluginManifest(declarative).ok).toBe(true)

    const workerNoMain = { ...baseManifest(), main: undefined }
    const invalidWorker = validatePluginManifest(workerNoMain)
    expect(invalidWorker.ok).toBe(false)

    const sidecarNoMain = { ...baseManifest(), tier: 'sidecar', main: undefined }
    expect(validatePluginManifest(sidecarNoMain).ok).toBe(false)
  })

  it('拒绝目录穿越、绝对路径、盘符、反斜杠与空路径', () => {
    const badPaths = [
      '../escape.js',
      'dist/../../escape.js',
      '/abs/index.js',
      'C:\\plugin\\index.js',
      'dist\\index.js',
      './',
      '.',
      ''
    ]
    for (const bad of badPaths) {
      const m = { ...baseManifest(), main: bad }
      const res = validatePluginManifest(m)
      expect(res.ok).toBe(false)
    }
  })

  it('校验 id、name、version 与内存上限范围', () => {
    expect(validatePluginManifest({ ...baseManifest(), id: 'A_Bad' }).ok).toBe(false)
    expect(validatePluginManifest({ ...baseManifest(), name: 'x'.repeat(65) }).ok).toBe(false)
    expect(validatePluginManifest({ ...baseManifest(), version: '1.0' }).ok).toBe(false)
    expect(validatePluginManifest({ ...baseManifest(), resources: { memoryMb: 63 } }).ok).toBe(
      false
    )
    expect(validatePluginManifest({ ...baseManifest(), resources: { memoryMb: 257 } }).ok).toBe(
      false
    )
    expect(validatePluginManifest({ ...baseManifest(), resources: { memoryMb: 64 } }).ok).toBe(true)
    expect(validatePluginManifest({ ...baseManifest(), resources: { memoryMb: 256 } }).ok).toBe(
      true
    )
  })

  it('拒绝通配符 * 激活事件、空后缀事件及未知权限', () => {
    expect(validatePluginManifest({ ...baseManifest(), activationEvents: ['*'] }).ok).toBe(false)
    expect(validatePluginManifest({ ...baseManifest(), activationEvents: ['onCommand:'] }).ok).toBe(
      false
    )
    expect(validatePluginManifest({ ...baseManifest(), permissions: ['platform:admin'] }).ok).toBe(
      false
    )
  })

  it('校验图标格式、MCDK 注入模式与窗口样式白名单', () => {
    expect(
      validatePluginManifest({ ...baseManifest(), icon: { path: 'assets/icon.svg' } }).ok
    ).toBe(false)
    expect(
      validatePluginManifest({ ...baseManifest(), icon: { path: 'assets/icon.png' } }).ok
    ).toBe(true)

    const badMode = {
      ...baseManifest(),
      contributes: {
        mcdk: { dllPath: 'native/cinema.dll', injectionMode: 'both', sha256: VALID_SHA256 }
      }
    }
    expect(validatePluginManifest(badMode).ok).toBe(false)

    const badWindowStyle = {
      ...baseManifest(),
      contributes: {
        mcdk: { windowStyle: { mcdkSets: ['--evil'] } }
      }
    }
    expect(validatePluginManifest(badWindowStyle).ok).toBe(false)

    const validMcdk = {
      ...baseManifest(),
      contributes: {
        mcdk: {
          dllPath: 'native/cinema.dll',
          injectionMode: 'env',
          sha256: VALID_SHA256,
          variants: [{ arch: 'x64', dllPath: 'native/cinema-x64.dll', sha256: VALID_SHA256 }],
          windowStyle: { alwaysOnTop: true, size: { width: 1280, height: 720 } },
          optionsTxt: { gfx_vsync: 0 }
        }
      }
    }
    expect(validatePluginManifest(validMcdk).ok).toBe(true)
  })

  it('拒绝 MCP platform 风险、缺失 entry 的 iframe 视图及非法 sharedTools 摘要', () => {
    const badMcp = {
      ...baseManifest(),
      contributes: {
        mcpTools: [
          {
            name: 'danger',
            title: '危险工具',
            description: '禁止声明 platform 风险',
            risk: 'platform',
            inputSchema: { type: 'object' }
          }
        ]
      }
    }
    expect(validatePluginManifest(badMcp).ok).toBe(false)

    const badIframe = {
      ...baseManifest(),
      contributes: {
        views: [{ id: 'v1', title: '沙箱', slot: 'plugins-hub', renderer: 'iframe' }]
      }
    }
    expect(validatePluginManifest(badIframe).ok).toBe(false)

    const badShared = {
      ...baseManifest(),
      contributes: {
        sharedTools: [{ id: 'ffmpeg', version: '7.0', sha256: 'not-hex' }]
      }
    }
    expect(validatePluginManifest(badShared).ok).toBe(false)
  })

  it('支持 sidebar-page 视图槽位并校验 view.order 与 view.icon', () => {
    const validSidebar = {
      ...baseManifest(),
      activationEvents: ['onView:asset-browser'],
      contributes: {
        views: [
          {
            id: 'asset-browser',
            title: '资产浏览器',
            slot: 'sidebar-page',
            renderer: 'declarative',
            order: 10,
            icon: 'assets/tab-icon.png',
            schema: { type: 'empty', title: '就绪' }
          }
        ]
      }
    }
    expect(validatePluginManifest(validSidebar).ok).toBe(true)

    const badOrder = {
      ...baseManifest(),
      contributes: {
        views: [
          {
            id: 'v1',
            title: 'T',
            slot: 'sidebar-page',
            renderer: 'declarative',
            order: 'ten'
          }
        ]
      }
    }
    expect(validatePluginManifest(badOrder).ok).toBe(false)

    const badIconPath = {
      ...baseManifest(),
      contributes: {
        views: [
          {
            id: 'v1',
            title: 'T',
            slot: 'sidebar-page',
            renderer: 'declarative',
            icon: '../escape.png'
          }
        ]
      }
    }
    expect(validatePluginManifest(badIconPath).ok).toBe(false)
  })
})
