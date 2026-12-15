/** devpacks 模块的 IPC 路由适配：入参校验与转发到 DevPacksService。 */
import { ok } from '@workbench/shared'
import { z } from 'zod'
import { defineRoute, type AnyRoute } from '../../ipc/router'
import type { DevPacksService } from './devpacks.service'

const path = z.string().min(1).max(1024)
const byPath = z.object({ path }).strict()
const launchArgs = z.object({ args: z.string().max(2000) }).strict()
const downloadReq = z
  .object({
    version: z.string().min(1).max(64),
    track: z.enum(['stable', 'beta'])
  })
  .strict()

function plainRoutes(service: DevPacksService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'devpacks:overview',
      schema: z.null(),
      handle: async () => ok(await service.overview())
    }),
    defineRoute({
      channel: 'devpacks:cancel-verify',
      schema: z.null(),
      handle: () => {
        service.cancelVerify()
        return ok(null)
      }
    }),
    defineRoute({
      channel: 'devpacks:open-studio',
      schema: z.null(),
      handle: () => service.openStudio()
    }),
    defineRoute({
      channel: 'devpacks:sizes',
      schema: z.null(),
      handle: async () => ok(await service.sizes())
    })
  ]
}

function downloadAndCleanupRoutes(service: DevPacksService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'devpacks:check-updates',
      schema: z.null(),
      handle: () => service.checkUpdates()
    }),
    defineRoute({
      channel: 'devpacks:download',
      schema: downloadReq,
      handle: (req) => service.download(req)
    }),
    defineRoute({
      channel: 'devpacks:cancel-download',
      schema: z.null(),
      handle: () => {
        service.cancelDownload()
        return ok(null)
      }
    }),
    defineRoute({
      channel: 'devpacks:preview-cleanup',
      schema: z.null(),
      handle: () => service.previewCleanup()
    }),
    defineRoute({
      channel: 'devpacks:cleanup',
      schema: z.null(),
      handle: () => service.cleanup()
    }),
    defineRoute({
      channel: 'devpacks:delete-version',
      schema: byPath,
      handle: ({ path: p }) => service.deleteVersion(p)
    })
  ]
}

function dirAndActionRoutes(service: DevPacksService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'devpacks:choose-download-dir',
      schema: z.null(),
      handle: () => service.chooseDownloadDir()
    }),
    defineRoute({
      channel: 'devpacks:reset-download-dir',
      schema: z.null(),
      handle: () => service.resetDownloadDir()
    }),
    defineRoute({
      channel: 'devpacks:open-download-dir',
      schema: z.null(),
      handle: () => service.openDownloadDir()
    }),
    defineRoute({
      channel: 'devpacks:add-dir',
      schema: z.null(),
      handle: () => service.addDir()
    }),
    defineRoute({
      channel: 'devpacks:remove-dir',
      schema: byPath,
      handle: ({ path: p }) => service.removeDir(p)
    }),
    defineRoute({
      channel: 'devpacks:set-default',
      schema: z
        .object({ version: z.string().min(1).max(256), path })
        .strict()
        .nullable(),
      handle: (target) => service.setDefault(target)
    }),
    defineRoute({
      channel: 'devpacks:verify',
      schema: byPath,
      handle: ({ path: p }) => service.verify(p)
    }),
    defineRoute({
      channel: 'devpacks:open-folder',
      schema: byPath,
      handle: ({ path: p }) => service.openFolder(p)
    }),
    defineRoute({
      channel: 'devpacks:launch',
      schema: byPath,
      handle: ({ path: p }) => service.launch(p)
    }),
    defineRoute({
      channel: 'devpacks:set-launch-args',
      schema: launchArgs,
      handle: ({ args }) => service.setLaunchArgs(args)
    })
  ]
}

export function devPacksRoutes(service: DevPacksService): AnyRoute[] {
  return [
    ...plainRoutes(service),
    ...downloadAndCleanupRoutes(service),
    ...dirAndActionRoutes(service)
  ]
}
