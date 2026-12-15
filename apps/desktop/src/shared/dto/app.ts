/** 应用与运行时版本信息，用于“关于”页与问题反馈。 */
export interface AppInfo {
  name: string
  version: string
  /** 与 Node 的 process.platform 取值一致；用 string 以免渲染进程依赖 Node 类型。 */
  platform: string
  versions: {
    electron: string
    chrome: string
    node: string
  }
}

/** 随应用分发的第三方依赖许可，由构建时的许可收集插件生成。 */
export interface LicenseEntry {
  name: string
  version: string
  /** SPDX 许可表达式，例如 MIT、(MIT OR Apache-2.0)。 */
  license: string
  repository?: string
  /** 许可正文；包内没有许可文件时为空。 */
  text?: string
}

export interface LicenseReport {
  entries: LicenseEntry[]
  /** 是否包含主进程与渲染进程两份清单；开发模式下渲染进程清单可能缺失。 */
  complete: boolean
}

/** 退出应用确认的选项：cancel 取消；quit 直接退出；stop-and-quit 停止运行中的开发测试后退出。 */
export type QuitAction = 'cancel' | 'quit' | 'stop-and-quit'

/** 主进程在仍有开发测试或插件长任务运行时推送给主窗口的退出确认载荷。 */
export interface QuitConfirmPrompt {
  readonly runningCount: number
  readonly pluginTaskCount?: number
}
