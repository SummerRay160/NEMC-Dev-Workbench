import { defineRoute, type AnyRoute } from '../../../ipc/router'
import {
  copySchema,
  launchSchema,
  overviewSchema,
  reloadSchema,
  restoreSchema,
  saveIdSchema,
  writeBackSchema
} from './saves.schema'
import type { SavesService } from './saves.service'

export function savesRoutes(s: SavesService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'testing:overview',
      schema: overviewSchema,
      handle: ({ projectId }) => s.overview(projectId)
    }),
    defineRoute({ channel: 'testing:save', schema: launchSchema, handle: (i) => s.save(i) }),
    defineRoute({ channel: 'testing:launch', schema: launchSchema, handle: (i) => s.launch(i) }),
    defineRoute({ channel: 'testing:stop', schema: saveIdSchema, handle: (i) => s.stop(i.saveId) }),
    defineRoute({
      channel: 'testing:reload',
      schema: reloadSchema,
      handle: (i) => s.reload(i.saveId, i.kind)
    }),
    defineRoute({
      channel: 'testing:remove',
      schema: saveIdSchema,
      handle: (i) => s.remove(i.saveId)
    }),
    defineRoute({
      channel: 'testing:open-world',
      schema: saveIdSchema,
      handle: (i) => s.openWorld(i.saveId)
    }),
    defineRoute({
      channel: 'testing:snapshot',
      schema: saveIdSchema,
      handle: (i) => s.snapshot(i.saveId)
    }),
    defineRoute({
      channel: 'testing:write-back',
      schema: writeBackSchema,
      handle: (i) => s.writeBack(i.saveId, i.confirmMutating)
    }),
    defineRoute({
      channel: 'testing:restore',
      schema: restoreSchema,
      handle: (i) => s.restore(i.saveId, i.snapshotId)
    }),
    defineRoute({
      channel: 'testing:copy',
      schema: copySchema,
      handle: (i) => s.copy(i.saveId, i.suffix)
    })
  ]
}
