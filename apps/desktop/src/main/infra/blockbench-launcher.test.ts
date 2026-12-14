import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isOk } from '@workbench/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBlockbenchLauncher } from './blockbench-launcher'
import { createBlockbenchLocator } from './blockbench-locator'
import type { ExecutableFinder, HostInfo } from './executables'
import type { DetachedLauncher, ProcessRunner } from './process-runner'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeExe(root: string, ...segments: string[]): string {
  const full = join(root, ...segments)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, 'stub')
  return full
}

const emptyFind: ExecutableFinder = async () => []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('createBlockbenchLocator', () => {
  it('discovers Blockbench.exe in standard Windows install directories', async () => {
    const root = makeTempDir('nw-bb-std-')
    const exe = makeFakeExe(root, 'local', 'Programs', 'Blockbench', 'Blockbench.exe')
    const host: HostInfo = {
      platform: 'win32',
      env: { LOCALAPPDATA: join(root, 'local') }
    }
    const locate = createBlockbenchLocator(emptyFind, host)
    expect(await locate()).toBe(exe)
  })

  it('falls back to PATH via ExecutableFinder when standard dirs are absent', async () => {
    const root = makeTempDir('nw-bb-path-')
    const exe = makeFakeExe(root, 'path-bin', 'Blockbench.exe')
    const host: HostInfo = { platform: 'win32', env: {} }
    const find: ExecutableFinder = async (name) => (name === 'Blockbench' ? [exe] : [])
    const locate = createBlockbenchLocator(find, host)
    expect(await locate()).toBe(exe)
  })

  it('rejects directory candidates named Blockbench.exe via isFile', async () => {
    const root = makeTempDir('nw-bb-dir-')
    const fakeDir = join(root, 'local', 'Programs', 'Blockbench', 'Blockbench.exe')
    mkdirSync(fakeDir, { recursive: true })
    const host: HostInfo = {
      platform: 'win32',
      env: { LOCALAPPDATA: join(root, 'local') }
    }
    const locate = createBlockbenchLocator(emptyFind, host)
    expect(await locate()).toBeNull()
  })

  it('parses Windows registry values with quotes and ,0 icon-index suffix', async () => {
    const root = makeTempDir('nw-bb-reg-')
    const exe = makeFakeExe(root, 'CustomInstall', 'Blockbench.exe')
    const host: HostInfo = {
      platform: 'win32',
      env: { SystemRoot: 'D:\\WinTest' }
    }
    const calls: string[][] = []
    const run: ProcessRunner = async (file, args) => {
      calls.push([file, ...args])
      if (args[1]?.includes('Uninstall\\blockbench') && args[1]?.startsWith('HKCU')) {
        return {
          code: 0,
          stdout: [
            args[1],
            `    DisplayIcon    REG_SZ    "${exe}",0`,
            '    DisplayName    REG_SZ    Blockbench'
          ].join('\r\n'),
          stderr: '',
          error: null
        }
      }
      return { code: 1, stdout: '', stderr: 'not found', error: null }
    }
    const locate = createBlockbenchLocator(emptyFind, host, run)
    expect(await locate()).toBe(exe)
    expect(calls[0]?.[0]).toBe(join('D:\\WinTest', 'System32', 'reg.exe'))
  })

  it('parses quoted shell\\open\\command registry fallback and ignores non-Blockbench executables', async () => {
    const root = makeTempDir('nw-bb-cmd-')
    const wrongExe = makeFakeExe(root, 'Wrong', 'OtherApp.exe')
    const realExe = makeFakeExe(root, 'Apps', 'Blockbench.exe')
    const host: HostInfo = {
      platform: 'win32',
      env: { WINDIR: 'C:\\WinCustom' }
    }
    const run: ProcessRunner = async (_file, args) => {
      const key = args[1] ?? ''
      if (key.includes('App Paths')) {
        return {
          code: 0,
          stdout: `    (默认)    REG_SZ    "${wrongExe}"`,
          stderr: '',
          error: null
        }
      }
      if (key.includes('shell\\open\\command')) {
        return {
          code: 0,
          stdout: `    (Default)    REG_SZ    "${realExe}" "%1"`,
          stderr: '',
          error: null
        }
      }
      return { code: 1, stdout: '', stderr: '', error: null }
    }
    const locate = createBlockbenchLocator(emptyFind, host, run)
    expect(await locate()).toBe(realExe)
  })

  it('invalidates cached path when the binary is deleted from disk', async () => {
    const root = makeTempDir('nw-bb-cache-')
    const exe1 = makeFakeExe(root, 'local', 'Programs', 'Blockbench', 'Blockbench.exe')
    const exe2 = makeFakeExe(root, 'pf', 'Blockbench', 'Blockbench.exe')
    const host: HostInfo = {
      platform: 'win32',
      env: {
        LOCALAPPDATA: join(root, 'local'),
        ProgramFiles: join(root, 'pf')
      }
    }
    const find = vi.fn(emptyFind)
    const locate = createBlockbenchLocator(find, host)
    expect(await locate()).toBe(exe1)
    expect(await locate()).toBe(exe1)

    rmSync(exe1, { force: true })
    expect(await locate()).toBe(exe2)
  })

  it('discovers Blockbench on macOS and Linux via expected paths', async () => {
    const root = makeTempDir('nw-bb-unix-')
    const macExe = makeFakeExe(
      root,
      'home',
      'Applications',
      'Blockbench.app',
      'Contents',
      'MacOS',
      'Blockbench'
    )
    const macLocate = createBlockbenchLocator(emptyFind, {
      platform: 'darwin',
      env: { HOME: join(root, 'home') }
    })
    expect(await macLocate()).toBe(macExe)

    const linuxExe = makeFakeExe(root, 'usr-local', 'blockbench')
    const linuxLocate = createBlockbenchLocator(
      async (name, extraDirs) =>
        name === 'blockbench' && extraDirs.includes('/usr/bin') ? [linuxExe] : [],
      { platform: 'linux', env: {} }
    )
    expect(await linuxLocate()).toBe(linuxExe)
  })

  it('resolves Blockbench.exe from Uninstall InstallLocation directory when DisplayIcon is absent', async () => {
    const root = makeTempDir('nw-bb-install-loc-')
    const installDir = join(root, 'Program Files', 'Blockbench')
    const exe = makeFakeExe(root, 'Program Files', 'Blockbench', 'Blockbench.exe')
    const host: HostInfo = { platform: 'win32', env: {} }
    const run: ProcessRunner = async (_file, args) => {
      if (args[1]?.startsWith('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall')) {
        return {
          code: 0,
          stdout: `    InstallLocation    REG_SZ    "${installDir}"`,
          stderr: '',
          error: null
        }
      }
      return { code: 1, stdout: '', stderr: '', error: null }
    }
    const locate = createBlockbenchLocator(emptyFind, host, run)
    expect(await locate()).toBe(exe)
  })
})

describe('createBlockbenchLauncher', () => {
  it('returns blockbench_missing when Blockbench is not found', async () => {
    const launchDetached = vi.fn<DetachedLauncher>()
    const launcher = createBlockbenchLauncher({
      findExecutable: emptyFind,
      host: { platform: 'win32', env: {} },
      runProcess: async () => ({ code: 1, stdout: '', stderr: '', error: null }),
      launchDetached
    })
    const res = await launcher.openFile('D:\\proj\\models\\hero.geo.json')
    expect(isOk(res)).toBe(false)
    if (!isOk(res)) expect(res.code).toBe('blockbench_missing')
    expect(launchDetached).not.toHaveBeenCalled()
  })

  it('launches detached with explicit exe, file argument, and file dirname cwd', async () => {
    const root = makeTempDir('nw-bb-launch-')
    const exe = makeFakeExe(root, 'pf', 'Blockbench', 'Blockbench.exe')
    const targetFile = join(root, 'pack', 'models', 'hero.geo.json')
    const launchDetached = vi.fn<DetachedLauncher>(async () => ({
      pid: 4321,
      exited: Promise.resolve(0)
    }))
    const launcher = createBlockbenchLauncher({
      findExecutable: emptyFind,
      host: { platform: 'win32', env: { ProgramFiles: join(root, 'pf') } },
      launchDetached
    })
    const res = await launcher.openFile(targetFile)
    expect(isOk(res)).toBe(true)
    expect(launchDetached).toHaveBeenCalledWith(exe, [targetFile], {
      cwd: dirname(targetFile)
    })
  })

  it('returns blockbench_launch_failed when launchDetached reports pid === null', async () => {
    const root = makeTempDir('nw-bb-fail-')
    makeFakeExe(root, 'pf', 'Blockbench', 'Blockbench.exe')
    const launcher = createBlockbenchLauncher({
      findExecutable: emptyFind,
      host: { platform: 'win32', env: { ProgramFiles: join(root, 'pf') } },
      launchDetached: async () => ({ pid: null, exited: Promise.resolve(null) })
    })
    const res = await launcher.openFile(join(root, 'hero.geo.json'))
    expect(isOk(res)).toBe(false)
    if (!isOk(res)) expect(res.code).toBe('blockbench_launch_failed')
  })
})
