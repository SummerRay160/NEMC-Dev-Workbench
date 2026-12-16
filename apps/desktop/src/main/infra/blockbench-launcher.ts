/** 用本机 Blockbench 打开指定模型/动画/纹理文件：不经 shell，直接以参数数组在工作线程独立拉起。 */
import { dirname } from 'node:path'
import { fail, ok, type Result } from '@workbench/shared'
import { createBlockbenchLocator } from './blockbench-locator'
import { findExecutable, hostInfo, type ExecutableFinder, type HostInfo } from './executables'
import { launchDetached } from './launch-detached'
import { runProcess, type DetachedLauncher, type ProcessRunner } from './process-runner'

export interface BlockbenchLauncher {
  find(): Promise<string | null>
  openFile(filePath: string): Promise<Result<null>>
}

export interface BlockbenchLauncherDeps {
  readonly findExecutable?: ExecutableFinder
  readonly host?: HostInfo
  readonly runProcess?: ProcessRunner
  readonly launchDetached?: DetachedLauncher
}

export function createBlockbenchLauncher(deps?: BlockbenchLauncherDeps): BlockbenchLauncher {
  const find = createBlockbenchLocator(
    deps?.findExecutable ?? findExecutable,
    deps?.host ?? hostInfo(),
    deps?.runProcess ?? runProcess
  )
  const launch = deps?.launchDetached ?? launchDetached
  const openFile = async (filePath: string): Promise<Result<null>> => {
    const exe = await find()
    if (!exe) return fail('invalid', '没有找到 Blockbench', { code: 'blockbench_missing' })
    const started = await launch(exe, [filePath], { cwd: dirname(filePath) })
    return started.pid === null
      ? fail('internal', '无法启动 Blockbench', { code: 'blockbench_launch_failed' })
      : ok(null)
  }
  return { find, openFile }
}
