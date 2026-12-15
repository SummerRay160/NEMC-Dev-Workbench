import { describe, expect, it, vi } from 'vitest'
import type { ProcessRunner } from './process-runner'
import { createMcStudioLocator } from './mcstudio-locator'

function regOutput(downloadPath: string, installPath?: string): string {
  const lines = [`    DownloadPath    REG_SZ    ${downloadPath}`]
  if (installPath) lines.push(`    InstallLocation    REG_SZ    ${installPath}`)
  return lines.join('\r\n')
}

describe('createMcStudioLocator', () => {
  it('命中注册表目录后缓存会话结果，不再重复调用 reg.exe', async () => {
    const dirs = new Set(['D:\\MCStudioDownload', 'D:\\MCStudio'])
    const run = vi.fn<ProcessRunner>(async () => ({
      code: 0,
      stdout: regOutput('D:\\MCStudioDownload', 'D:\\MCStudio'),
      stderr: '',
      error: null
    }))
    const locate = createMcStudioLocator(run, {
      platform: 'win32',
      checkDir: async (p) => dirs.has(p),
      checkDrive: async () => false
    })

    const first = await locate()
    const second = await locate()
    expect(first).toEqual({
      downloadPath: 'D:\\MCStudioDownload',
      source: 'registry',
      installPath: 'D:\\MCStudio'
    })
    expect(second).toEqual(first)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('并发调用去重，合并为单次探测', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const run = vi.fn<ProcessRunner>(async () => {
      await gate
      return {
        code: 0,
        stdout: regOutput('E:\\MCStudioDownload'),
        stderr: '',
        error: null
      }
    })
    const locate = createMcStudioLocator(run, {
      platform: 'win32',
      checkDir: async (p) => p === 'E:\\MCStudioDownload',
      checkDrive: async () => false
    })

    const p1 = locate()
    const p2 = locate()
    release()
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toEqual(r2)
    expect(r1?.downloadPath).toBe('E:\\MCStudioDownload')
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('缓存目录失效或传入 forceRefresh 时重新探测', async () => {
    const dirs = new Set(['D:\\MCStudioDownload'])
    let currentPath = 'D:\\MCStudioDownload'
    const run = vi.fn<ProcessRunner>(async () => ({
      code: 0,
      stdout: regOutput(currentPath),
      stderr: '',
      error: null
    }))
    const locate = createMcStudioLocator(run, {
      platform: 'win32',
      checkDir: async (p) => dirs.has(p),
      checkDrive: async () => false
    })

    expect((await locate())?.downloadPath).toBe('D:\\MCStudioDownload')
    expect(run).toHaveBeenCalledTimes(1)

    // 目录被移除导致缓存失效
    dirs.delete('D:\\MCStudioDownload')
    dirs.add('F:\\MCStudioDownload')
    currentPath = 'F:\\MCStudioDownload'
    expect((await locate())?.downloadPath).toBe('F:\\MCStudioDownload')
    expect(run).toHaveBeenCalledTimes(2)

    // 显式强制刷新
    dirs.add('G:\\MCStudioDownload')
    currentPath = 'G:\\MCStudioDownload'
    expect((await locate({ forceRefresh: true }))?.downloadPath).toBe('G:\\MCStudioDownload')
    expect(run).toHaveBeenCalledTimes(3)
  })

  it('注册表未命中时按盘符探测，非 Windows 直接返回 null', async () => {
    const run = vi.fn<ProcessRunner>(async () => ({
      code: 1,
      stdout: '',
      stderr: 'missing',
      error: null
    }))
    const winLocate = createMcStudioLocator(run, {
      platform: 'win32',
      checkDir: async (p) => p === 'E:\\MCStudioDownload',
      checkDrive: async (d) => d === 'E:\\'
    })
    expect(await winLocate()).toEqual({
      downloadPath: 'E:\\MCStudioDownload',
      source: 'drive',
      installPath: null
    })

    const macLocate = createMcStudioLocator(run, { platform: 'darwin' })
    expect(await macLocate()).toBeNull()
  })
})
