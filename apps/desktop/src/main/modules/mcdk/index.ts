/** mcdk 模块：发现、检查与下载 MCDK，提供它的命令行封装与 MCDK 设置（ADR-0019）。 */
import { mcdkRoutes } from './mcdk.ipc'
import { createMcdkOptions, type McdkOptionsDeps } from './mcdk.options.service'
import { createMcdkService, type McdkDeps } from './mcdk.service'

export type { McdkDeps } from './mcdk.service'
export type { McdkOptionsDeps } from './mcdk.options.service'
export { windowStyleOf } from './mcdk.options.mapper'
export { defaultMcdkOptions, mcdkOptionsSchema } from './mcdk.options.schema'

export function createMcdkModule(deps: McdkDeps, optionDeps: McdkOptionsDeps) {
  const service = createMcdkService(deps)
  const options = createMcdkOptions(optionDeps)
  return { service, options, routes: mcdkRoutes(service, options) }
}
