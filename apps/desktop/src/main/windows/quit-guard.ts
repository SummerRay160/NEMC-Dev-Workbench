/**
 * 退出应用前检查运行中的开发测试与插件任务：主窗口可用时推送事件由应用内弹窗确认；
 * 主窗口已销毁或页面不可用时退回系统对话框兜底，确保不会无法退出。
 */
import { app, dialog, type BrowserWindow, type Event } from 'electron'
import type { QuitAction } from '../../shared/dto/app'
import type { Logger } from '../infra/logger'
import type { Publish } from '../ipc/events'

export interface QuitGuardDeps {
  readonly runningCount: () => number
  readonly stopAll: () => Promise<unknown>
  readonly pluginTaskCount?: () => number
  readonly stopPlugins?: () => Promise<unknown>
  readonly locale: () => Promise<string>
  readonly mainWindow: () => BrowserWindow | null
  readonly focusMain: () => void
  readonly publish: Publish
  readonly logger: Logger
}

interface QuitTexts {
  readonly title: string
  readonly message: string
  readonly detail: string
  readonly buttons: [string, string, string]
}

function quitTextsEn(testCount: number, pluginCount: number): QuitTexts {
  if (testCount > 0 && pluginCount > 0) {
    return {
      title: 'Dev tests and plugin tasks are still running',
      message: `${testCount} dev test(s) and ${pluginCount} plugin task(s) are currently running.`,
      detail: 'You can stop all running tests and plugin tasks before quitting, or quit anyway.',
      buttons: ['Stop all and quit', 'Quit anyway', 'Cancel']
    }
  }
  if (pluginCount > 0) {
    return {
      title: 'Plugin tasks are still running',
      message: `${pluginCount} plugin task(s) are currently running.`,
      detail: 'You can stop all running plugin tasks before quitting, or quit anyway.',
      buttons: ['Stop tasks and quit', 'Quit anyway', 'Cancel']
    }
  }
  return {
    title: 'Dev tests are still running',
    message: `${testCount} dev test(s) are currently running.`,
    detail:
      'You can stop all running tests before quitting, or quit directly and leave the game running (the workbench will re-attach next time).',
    buttons: ['Stop tests and quit', 'Quit anyway', 'Cancel']
  }
}

function quitTextsZh(testCount: number, pluginCount: number): QuitTexts {
  if (testCount > 0 && pluginCount > 0) {
    return {
      title: '仍有开发测试与插件任务在运行',
      message: `当前有 ${testCount} 个开发测试与 ${pluginCount} 个插件任务正在运行。`,
      detail:
        '可以先停止全部测试和插件任务再退出，也可以直接退出 (游戏进程会继续运行，插件任务将被中断)。',
      buttons: ['停止全部并退出', '直接退出', '取消']
    }
  }
  if (pluginCount > 0) {
    return {
      title: '仍有插件任务在运行',
      message: `当前有 ${pluginCount} 个插件任务正在运行。`,
      detail: '可以先停止插件任务再退出，也可以直接退出 (正在执行的插件任务与附属进程将被中断)。',
      buttons: ['停止任务并退出', '直接退出', '取消']
    }
  }
  return {
    title: '仍有开发测试在运行',
    message: `当前有 ${testCount} 个开发测试正在运行。`,
    detail:
      '可以先停止测试再退出，也可以直接退出 (游戏进程会继续运行，下次打开工作台时会自动接回)。',
    buttons: ['停止测试并退出', '直接退出', '取消']
  }
}

export function quitTexts(locale: string, testCount: number, pluginCount = 0): QuitTexts {
  return locale === 'en-US'
    ? quitTextsEn(testCount, pluginCount)
    : quitTextsZh(testCount, pluginCount)
}

function canRenderInWindow(win: BrowserWindow | null): boolean {
  if (!win || win.isDestroyed()) return false
  const wc = win.webContents
  return !wc.isDestroyed() && !wc.isLoading() && !wc.isCrashed()
}

async function askNative(
  deps: QuitGuardDeps,
  counts: { readonly testCount: number; readonly pluginCount: number }
): Promise<QuitAction> {
  const texts = quitTexts(await deps.locale(), counts.testCount, counts.pluginCount)
  const parent = deps.mainWindow()
  const options = {
    type: 'warning' as const,
    title: texts.title,
    message: texts.message,
    detail: texts.detail,
    buttons: texts.buttons,
    defaultId: 2,
    cancelId: 2,
    noLink: true
  }
  const { response } =
    parent && !parent.isDestroyed()
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options)
  if (response === 0) return 'stop-and-quit'
  if (response === 1) return 'quit'
  return 'cancel'
}

interface GuardState {
  readonly deps: QuitGuardDeps
  bypassing: boolean
  deciding: boolean
  nativePrompting: boolean
}

function readActiveCounts(deps: QuitGuardDeps) {
  return {
    testCount: deps.runningCount(),
    pluginCount: deps.pluginTaskCount?.() ?? 0
  }
}

async function performDecide(state: GuardState, action: QuitAction): Promise<void> {
  if (action === 'cancel' || state.deciding) return
  state.deciding = true
  try {
    if (action === 'stop-and-quit') {
      await Promise.all([
        state.deps.stopAll().catch((error: unknown) => {
          state.deps.logger.warn('testing', `退出前停止测试失败：${String(error)}`)
        }),
        state.deps.stopPlugins?.().catch((error: unknown) => {
          state.deps.logger.warn('plugins', `退出前停止插件任务失败：${String(error)}`)
        })
      ])
    }
    state.bypassing = true
    app.quit()
  } finally {
    state.deciding = false
  }
}

async function runFallbackNative(state: GuardState): Promise<void> {
  state.nativePrompting = true
  try {
    const counts = readActiveCounts(state.deps)
    if (counts.testCount + counts.pluginCount <= 0) {
      state.bypassing = true
      app.quit()
      return
    }
    const action = await askNative(state.deps, counts)
    await performDecide(state, action)
  } finally {
    state.nativePrompting = false
  }
}

const WILL_QUIT_TIMEOUT_MS = 3_000

function attachWillQuitGuard(
  state: GuardState,
  stop: () => Promise<void>,
  afterStop: () => void
): void {
  let cleaned = false
  app.on('will-quit', (event) => {
    if (cleaned) return
    event.preventDefault()
    cleaned = true
    state.bypassing = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const bounded = Promise.race([
      stop().catch((error: unknown) => {
        state.deps.logger.warn('app', `退出清理失败：${String(error)}`)
      }),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, WILL_QUIT_TIMEOUT_MS)
      })
    ])
    void bounded.finally(() => {
      if (timer) clearTimeout(timer)
      afterStop()
      app.quit()
    })
  })
}

/** 拦截主窗口关闭与退出事件；用户确认后放行，避免重复弹窗。 */
export function createQuitGuard(deps: QuitGuardDeps) {
  const state: GuardState = { deps, bypassing: false, deciding: false, nativePrompting: false }

  function guard(event: Event): void {
    const { testCount, pluginCount } = readActiveCounts(deps)
    if (state.bypassing || testCount + pluginCount <= 0) return
    event.preventDefault()
    if (state.deciding || state.nativePrompting) return
    if (canRenderInWindow(deps.mainWindow())) {
      deps.focusMain()
      deps.publish('app:quit-confirm', { runningCount: testCount, pluginTaskCount: pluginCount })
      return
    }
    void runFallbackNative(state)
  }

  return {
    attachWindow: (window: BrowserWindow) => window.on('close', guard),
    attachApp: () => app.on('before-quit', guard),
    attachWillQuit: (stop: () => Promise<void>, afterStop: () => void) =>
      attachWillQuitGuard(state, stop, afterStop),
    decide: (action: QuitAction) => performDecide(state, action)
  }
}
