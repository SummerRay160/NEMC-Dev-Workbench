import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProcessResult, ProcessRunner } from '../../infra/process-runner'
import { createMcdkCli, runMcdkCli, toolResult } from './mcdk.cli'
import { acceptInput, configOf, windowStyleOf } from './mcdk.options.mapper'
import { defaultMcdkOptions, mcdkOptionsSchema } from './mcdk.options.schema'
import { probeMcdk } from './mcdk.probe'
import { pickAsset } from './mcdk.release'
import { parseMcdkVersion } from './mcdk.version'

const result = (patch: Partial<ProcessResult>): ProcessResult => ({
  code: 0,
  stdout: '',
  stderr: '',
  error: null,
  ...patch
})

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nw-mcdk-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('MCDK 版本', () => {
  it('解析 -v 的输出', () => {
    expect(parseMcdkVersion('1.6.5\n')).toBe('1.6.5')
    expect(parseMcdkVersion('v1.7.0')).toBe('1.7.0')
    expect(parseMcdkVersion('MCDK 游戏自动化命令行')).toBeNull()
  })

  it('有 -v 时按版本判断；没有时按 help run 是否支持 --session 判断', async () => {
    const exe = join(dir, 'mcdk.exe')
    await writeFile(exe, '')
    await writeFile(join(dir, 'mcdev-lane-shim.dll'), '')
    const versioned: ProcessRunner = async () => result({ stdout: '1.6.4' })
    expect(await probeMcdk(versioned, exe)).toMatchObject({ state: 'outdated', lane: true })
    const old: ProcessRunner = async (_f, args) =>
      args[0] === '-v' ? result({ code: 109 }) : result({ stdout: 'mcdk run --session' })
    expect(await probeMcdk(old, exe)).toMatchObject({ state: 'unknown', version: null })
    expect((await probeMcdk(versioned, join(dir, 'none.exe'))).state).toBe('invalid')
  })

  it('同目录没有多开组件时视为旧版本，不运行它', async () => {
    const exe = join(dir, 'mcdk.exe')
    await writeFile(exe, '')
    let ran = false
    const runner: ProcessRunner = async () => {
      ran = true
      return result({ stdout: '1.6.5' })
    }
    expect(await probeMcdk(runner, exe)).toMatchObject({ state: 'outdated', lane: false })
    expect(ran).toBe(false)
  })
})

describe('MCDK 发布页', () => {
  const asset = {
    name: 'mcdk_win32_x64.zip',
    size: 10,
    digest: `sha256:${'a'.repeat(64)}`,
    browser_download_url:
      'https://github.com/GitHub-Zero123/MCDevTool/releases/download/v1.6.5/mcdk_win32_x64.zip'
  }

  it('取官方仓库的压缩包与摘要', () => {
    const picked = pickAsset({ tag_name: 'v1.6.5', assets: [asset] })
    expect(picked).toMatchObject({ kind: 'ok', value: { tag: 'v1.6.5', sha256: 'a'.repeat(64) } })
  })

  it('没有摘要或地址不在官方仓库时拒绝', () => {
    const noDigest = pickAsset({ tag_name: 'v1.6.5', assets: [{ ...asset, digest: null }] })
    expect(noDigest.kind === 'ok' ? '' : noDigest.code).toBe('release_digest')
    const elsewhere = { ...asset, browser_download_url: 'https://example.com/mcdk.zip' }
    const other = pickAsset({ tag_name: 'v1.6.5', assets: [elsewhere] })
    expect(other.kind === 'ok' ? '' : other.code).toBe('release_asset')
    // 标签会用作安装目录名，后面带别的内容的不接受
    const suffixed = pickAsset({ tag_name: 'v1.6.5-x/y', assets: [asset] })
    expect(suffixed.kind === 'ok' ? '' : suffixed.code).toBe('release_asset')
  })
})

describe('MCDK 命令行', () => {
  it('--project 跟在完整的子命令之后；会话信息按 JSON 解析', async () => {
    const calls: string[][] = []
    const run: ProcessRunner = async (_f, args) => {
      calls.push([...args])
      return result({ stdout: JSON.stringify({ name: 's1', state: 'process_started' }) })
    }
    const cli = createMcdkCli('mcdk.exe', run)
    const target = { project: 'P', session: 's1' }
    const started = await cli.run({
      project: 'P',
      config: 'c.json',
      lane: { session: 's1', level: 'full', root: 'L' },
      sets: ['a=1'],
      hotReload: true,
      background: true
    })
    expect(started).toMatchObject({ kind: 'ok', value: { name: 's1', readyCount: 0 } })
    await cli.laneRemove(target, 'L')
    expect(calls[0]?.slice(0, 3)).toEqual(['run', '--project', 'P'])
    expect(calls[0]).toContain('--detach')
    expect(calls[0]).toContain('--hot-reload')
    expect(calls[0]).toContain('--background')
    expect(calls[0]?.join(' ')).toContain('--session s1 --lane full --lane-root L')
    expect(calls[1]?.slice(0, 4)).toEqual(['lane', 'remove', '--project', 'P'])
  })

  it('退出码给出原因；工具失败时保留输出', async () => {
    const failing: ProcessRunner = async () => result({ code: 4, stderr: '[ERROR] 端口被占用' })
    const cli = createMcdkCli('mcdk.exe', failing)
    const stopped = await cli.stop({ project: 'P', session: 's' })
    expect(stopped.kind === 'ok' ? '' : stopped.message).toContain('端口被占用')
    const tool: ProcessRunner = async () => result({ code: 7, stdout: '{"failed":["a"]}' })
    const called = await createMcdkCli('mcdk.exe', tool).call(
      { project: 'P', session: 's' },
      'reload_scripts',
      {}
    )
    expect(called).toMatchObject({ kind: 'ok', value: { ok: false, output: '{"failed":["a"]}' } })
  })

  it('run 透传 env.MCDEV_PLUGINS 并保留原有进程环境变量与去重合并', async () => {
    const prev = process.env['MCDEV_PLUGINS']
    process.env['MCDEV_PLUGINS'] = 'D:\\existing.dll;D:\\pluginA.dll'
    try {
      let seenEnv: Readonly<Record<string, string>> | undefined
      const run: ProcessRunner = async (_f, _a, opts) => {
        seenEnv = opts?.env
        return result({ stdout: JSON.stringify({ name: 's1', state: 'process_started' }) })
      }
      const cli = createMcdkCli('mcdk.exe', run)
      const started = await cli.run({
        project: 'P',
        config: 'c.json',
        lane: null,
        sets: [],
        hotReload: false,
        background: false,
        env: { MCDEV_PLUGINS: 'D:\\pluginA.dll;D:\\pluginB.dll', EXTRA_FLAG: '1' }
      })
      expect(started.kind).toBe('ok')
      expect(seenEnv?.['MCDEV_PLUGINS']).toBe('D:\\existing.dll;D:\\pluginA.dll;D:\\pluginB.dll')
      expect(seenEnv?.['EXTRA_FLAG']).toBe('1')
    } finally {
      if (prev === undefined) delete process.env['MCDEV_PLUGINS']
      else process.env['MCDEV_PLUGINS'] = prev
    }
  })
})

describe('MCDK 设置', () => {
  it('缺少的字段按 MCDK 默认值补上，写进配置时换成 README 的字段', () => {
    const o = mcdkOptionsSchema.parse({
      keys: { reloadWorld: 116 },
      window: { corner: 'bottomRight' }
    })
    expect(o.keys).toEqual({
      reload: 82,
      reloadWorld: 116,
      reloadAddon: null,
      reloadShaders: null,
      global: false
    })
    const config = configOf({
      ...o,
      window: { ...o.window, titleBarColor: '#1e2024', opacity: 230 },
      plugins: [
        { key: 'a1b2c3d4', path: 'D:/p', enable: true, id: '', priority: 0, config: '{"x":1}' }
      ]
    })
    expect(config).toMatchObject({
      auto_join_game: true,
      log_protocol: 0,
      auto_hot_reload_mods: false,
      debug_options: { reload_key: '82', reload_world_key: '116', reload_addon_key: '' },
      window_style: { title_bar_color: [30, 32, 36], opacity: 230, lock_corner: 4 },
      plugins: [{ enable: true, path: 'D:/p', config: { x: 1 }, priority: 0 }]
    })
    expect(config).not.toHaveProperty('skin_info')
    const bad = { key: 'a1b2c3d4', path: 'D:/p', enable: true, id: '', priority: 0, config: '[1]' }
    expect(mcdkOptionsSchema.safeParse({ plugins: [bad] }).success).toBe(false)
  })

  it('界面提交的路径不生效：皮肤只能清除，插件只保留已有条目', () => {
    const plugin = {
      key: 'a1b2c3d4',
      path: 'D:/p',
      enable: true,
      id: '',
      priority: 0,
      config: '{}'
    }
    const stored = {
      ...defaultMcdkOptions(),
      player: { name: 'dev', skin: 'D:/s.png', slim: false }
    }
    const next = acceptInput(
      { ...stored, plugins: [plugin] },
      {
        ...stored,
        player: { name: 'dev', skin: 'C:/evil.png', slim: true },
        plugins: [
          { ...plugin, path: 'C:/evil.dll', priority: 3 },
          { ...plugin, key: 'ffffffff', path: 'C:/new.dll' }
        ]
      }
    )
    expect(next.player).toEqual({ name: 'dev', skin: 'D:/s.png', slim: true })
    expect(next.plugins).toEqual([{ ...plugin, priority: 3 }])
    const cleared = acceptInput(stored, { ...stored, player: { ...stored.player, skin: null } })
    expect(cleared.player.skin).toBeNull()
  })

  it('windowStyleOf 仅映射插件声明的白名单字段，未声明字段保持 undefined', () => {
    expect(
      windowStyleOf({
        alwaysOnTop: true,
        titleBarColor: '#112233',
        size: { width: 1280, height: 720 },
        corner: 'topRight'
      })
    ).toEqual({
      always_on_top: true,
      title_bar_color: [17, 34, 51],
      fixed_size: [1280, 720],
      lock_corner: 2
    })
  })
})

describe('工具结果', () => {
  it('取出工具结果里的文本与图片块；不是这种格式时原样返回', () => {
    const out = JSON.stringify({
      content: [
        { type: 'text', text: '42' },
        { type: 'image', data: 'AQID', mimeType: 'image/png' }
      ],
      structuredContent: { ok: true },
      isError: false
    })
    expect(toolResult(out)).toEqual({
      text: '42',
      structured: { ok: true },
      images: [{ data: 'AQID', mimeType: 'image/png' }]
    })
    expect(toolResult('  plain  ')).toEqual({ text: 'plain', structured: null, images: [] })
  })

  it('离箱 CLI 透传拒绝 dc_* 参数，正常命令返回输出与退出码', async () => {
    const run: ProcessRunner = async () => result({ code: 0, stdout: 'ok', stderr: '' })
    const blocked = await runMcdkCli('mcdk.exe', run, { args: ['run', '--set', 'dc_token=1'] })
    expect(blocked).toMatchObject({ kind: 'invalid', code: 'bad_args' })
    const okRes = await runMcdkCli('mcdk.exe', run, { args: ['ps', '--all'], cwd: dir })
    expect(okRes).toMatchObject({ kind: 'ok', value: { code: 0, stdout: 'ok', truncated: false } })
  })
})
