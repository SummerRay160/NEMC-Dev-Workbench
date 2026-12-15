/** quit-guard 单元测试：测试与插件长任务联合退出拦截、确认载荷与全量停止。 */
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { appQuit, showMessageBox } = vi.hoisted(() => ({
  appQuit: vi.fn(),
  showMessageBox: vi.fn()
}))

vi.mock('electron', () => ({
  app: { quit: appQuit, on: vi.fn() },
  dialog: { showMessageBox }
}))

import { createQuitGuard, quitTexts } from './quit-guard'

class FakeWindow extends EventEmitter {
  destroyed = false
  webContents = {
    isDestroyed: () => false,
    isLoading: () => false,
    isCrashed: () => false
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
}

const silentLogger = { debug() {}, info() {}, warn: vi.fn(), error() {} }

describe('createQuitGuard', () => {
  beforeEach(() => {
    appQuit.mockClear()
    showMessageBox.mockReset()
  })

  it('存在运行中插件任务时拦截关闭并向主窗口推送 pluginTaskCount', () => {
    const win = new FakeWindow()
    const publish = vi.fn()
    const guard = createQuitGuard({
      runningCount: () => 1,
      pluginTaskCount: () => 2,
      stopAll: vi.fn(async () => undefined),
      stopPlugins: vi.fn(async () => undefined),
      locale: async () => 'zh-CN',
      mainWindow: () => win as never,
      focusMain: vi.fn(),
      publish,
      logger: silentLogger
    })

    guard.attachWindow(win as never)
    let prevented = false
    win.emit('close', { preventDefault: () => (prevented = true) })

    expect(prevented).toBe(true)
    expect(publish).toHaveBeenCalledWith('app:quit-confirm', {
      runningCount: 1,
      pluginTaskCount: 2
    })
  })

  it('stop-and-quit 同时停止开发测试与插件任务并退出应用', async () => {
    const stopAll = vi.fn(async () => undefined)
    const stopPlugins = vi.fn(async () => undefined)
    const guard = createQuitGuard({
      runningCount: () => 0,
      pluginTaskCount: () => 1,
      stopAll,
      stopPlugins,
      locale: async () => 'en-US',
      mainWindow: () => null,
      focusMain: vi.fn(),
      publish: vi.fn(),
      logger: silentLogger
    })

    await guard.decide('stop-and-quit')
    expect(stopAll).toHaveBeenCalledTimes(1)
    expect(stopPlugins).toHaveBeenCalledTimes(1)
    expect(appQuit).toHaveBeenCalledTimes(1)
  })

  it('根据开发测试与插件任务组合生成双语系统提示文本', () => {
    expect(quitTexts('zh-CN', 0, 2).title).toBe('仍有插件任务在运行')
    expect(quitTexts('zh-CN', 1, 2).title).toBe('仍有开发测试与插件任务在运行')
    expect(quitTexts('en-US', 0, 2).title).toBe('Plugin tasks are still running')
    expect(quitTexts('en-US', 1, 2).title).toBe('Dev tests and plugin tasks are still running')
  })
})
