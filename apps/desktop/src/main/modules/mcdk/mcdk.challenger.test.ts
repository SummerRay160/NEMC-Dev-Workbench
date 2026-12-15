/** MCDK 环境变量回退与 windowStyleOf 白名单过滤探针。 */
import type { PluginWindowStyleOverride } from '@workbench/plugin-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProcessRunner } from '../../infra/process-runner'
import { createMcdkCli } from './mcdk.cli'
import { windowStyleOf } from './mcdk.options.mapper'

describe('MCDK 插件注入环境变量与窗口样式白名单探针', () => {
  afterEach(() => {
    delete process.env['MCDEV_PLUGINS']
  })

  it('MCDEV_PLUGINS 合并宿主已有环境变量并去重，同时过滤多余分隔符', async () => {
    process.env['MCDEV_PLUGINS'] = 'D:/existing/a.dll;;d:/plugin/env.dll;'
    const runner: ProcessRunner = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify({ name: 's', state: 'process_started', readyCount: 0 }),
      stderr: '',
      error: null
    }))
    const cli = createMcdkCli('mcdk.exe', runner)
    await cli.run({
      project: 'P',
      config: 'C',
      lane: null,
      sets: [],
      hotReload: false,
      background: false,
      env: { MCDEV_PLUGINS: 'D:/plugin/Env.dll; ;D:/plugin/b.dll' }
    })

    const expected =
      process.platform === 'win32'
        ? 'D:/existing/a.dll;d:/plugin/env.dll;D:/plugin/b.dll'
        : 'D:/existing/a.dll;d:/plugin/env.dll;D:/plugin/Env.dll;D:/plugin/b.dll'
    expect(runner).toHaveBeenCalledWith(
      'mcdk.exe',
      expect.any(Array),
      expect.objectContaining({ env: { MCDEV_PLUGINS: expected } })
    )
  })

  it('windowStyleOf 仅透传白名单键并忽略任意原始 mcdkSets 或未知属性', () => {
    const mapped = windowStyleOf({
      alwaysOnTop: true,
      hideTitleBar: false,
      mcdkSets: ['--evil'],
      unknownRaw: 'hack'
    } as unknown as PluginWindowStyleOverride)
    expect(mapped).toEqual({ always_on_top: true, hide_title_bar: false })
  })
})
