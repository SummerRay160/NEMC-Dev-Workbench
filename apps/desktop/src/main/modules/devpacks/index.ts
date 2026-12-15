/** devpacks 模块：检测、在线下载、后台扫描校验与安全清理本机的开发版游戏客户端。 */
import { devPacksRoutes } from './devpacks.ipc'
import { createDevPacksService } from './devpacks.service'
import type { DevPacksDeps } from './devpacks.types'

export { devPacksChannelsCacheSchema } from './devpacks.channels'
export { devPacksScanCacheSchema, emptyScanCache } from './devpacks.scan'
export type { DevPacksDeps } from './devpacks.types'

export function createDevPacksModule(deps: DevPacksDeps) {
  const service = createDevPacksService(deps)
  return { service, routes: devPacksRoutes(service) }
}
