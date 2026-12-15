/** 开发包页用到的 IPC：完整性校验、目录打开、启动与启动参数；全局同步与下载经 devpacks store。 */
import type { DevPackVerifyProgress } from '../../../../shared/dto/devpacks'
import { subscribe } from '../../ipc/client'
import { invoke } from '../../ipc/invoke'

export const devpacksApi = {
  verify: (path: string) => invoke('devpacks:verify', { path }),
  cancelVerify: () => invoke('devpacks:cancel-verify', null),
  openFolder: (path: string) => invoke('devpacks:open-folder', { path }),
  launch: (path: string) => invoke('devpacks:launch', { path }),
  setLaunchArgs: (args: string) => invoke('devpacks:set-launch-args', { args }),
  onVerifyProgress: (listener: (progress: DevPackVerifyProgress) => void) =>
    subscribe('devpacks:verify-progress', listener)
}
