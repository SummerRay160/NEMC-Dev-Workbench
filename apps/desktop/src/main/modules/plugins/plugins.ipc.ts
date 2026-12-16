/** plugins 模块的 IPC 路由注册与 Zod 请求校验。 */
import { z } from 'zod'
import { PLUGIN_PERMISSIONS, PLUGIN_PROJECT_ASSET_CATEGORIES } from '@workbench/plugin-contract'
import { defineRoute, type AnyRoute } from '../../ipc/router'
import type { PluginsService } from './plugins.service'

const pluginIdSchema = z.object({ pluginId: z.string().min(1) }).strict()

const inspectSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('market'), pluginId: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal('github'),
      repo: z.string().min(1),
      tag: z.string().min(1).optional()
    })
    .strict(),
  z.object({ kind: z.literal('archive'), filePath: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('dev-dir'), dirPath: z.string().min(1) }).strict()
])

const installConfirmSchema = z
  .object({
    previewId: z.string().min(1),
    enableNow: z.boolean(),
    grantedPermissions: z.array(z.enum(PLUGIN_PERMISSIONS))
  })
  .strict()

const sharedToolsSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }).strict(),
  z
    .object({
      action: z.literal('install'),
      toolId: z.string().min(1),
      version: z.string().min(1),
      sha256: z.string().min(1),
      archivePath: z.string().min(1).optional()
    })
    .strict()
])

function marketAndInstallRoutes(plugins: PluginsService): AnyRoute[] {
  return [
    defineRoute({ channel: 'plugins:list', schema: z.null(), handle: () => plugins.list() }),
    defineRoute({
      channel: 'plugins:get',
      schema: pluginIdSchema,
      handle: (i) => plugins.get(i.pluginId)
    }),
    defineRoute({
      channel: 'plugins:market-list',
      schema: z.object({ forceRefresh: z.boolean().optional() }).strict(),
      handle: (i) => plugins.marketList(i.forceRefresh)
    }),
    defineRoute({
      channel: 'plugins:inspect-source',
      schema: inspectSourceSchema,
      handle: (i) => plugins.inspectSource(i)
    }),
    defineRoute({
      channel: 'plugins:pick-archive',
      schema: z.null(),
      handle: () => plugins.pickArchive()
    }),
    defineRoute({
      channel: 'plugins:pick-dev-dir',
      schema: z.null(),
      handle: () => plugins.pickDevDir()
    }),
    defineRoute({
      channel: 'plugins:install-confirm',
      schema: installConfirmSchema,
      handle: (i) => plugins.installConfirm(i)
    })
  ]
}

function lifecycleAndToolRoutes(plugins: PluginsService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'plugins:set-enabled',
      schema: z.object({ pluginId: z.string().min(1), enabled: z.boolean() }).strict(),
      handle: (i) => plugins.setEnabled(i.pluginId, i.enabled)
    }),
    defineRoute({
      channel: 'plugins:rollback',
      schema: pluginIdSchema,
      handle: (i) => plugins.rollback(i.pluginId)
    }),
    defineRoute({
      channel: 'plugins:uninstall',
      schema: z
        .object({ pluginId: z.string().min(1), removeData: z.boolean().optional() })
        .strict(),
      handle: (i) => plugins.uninstall(i.pluginId, i.removeData)
    }),
    defineRoute({
      channel: 'plugins:cancel-task',
      schema: z.object({ taskId: z.string().min(1) }).strict(),
      handle: (i) => plugins.cancelTask(i.taskId)
    }),
    defineRoute({
      channel: 'plugins:dismiss-task',
      schema: z.object({ taskId: z.string().min(1) }).strict(),
      handle: (i) => plugins.dismissTask(i.taskId)
    }),
    defineRoute({
      channel: 'plugins:clear-failed-tasks',
      schema: z.null(),
      handle: () => plugins.clearFailedTasks()
    }),
    defineRoute({
      channel: 'plugins:shared-tools',
      schema: sharedToolsSchema,
      handle: (i) => plugins.sharedTools(i)
    })
  ]
}

function panelAndCommandRoutes(plugins: PluginsService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'plugins:run-command',
      schema: z
        .object({
          pluginId: z.string().min(1),
          commandId: z.string().min(1),
          projectId: z.string().nullable().optional()
        })
        .strict(),
      handle: (i) => plugins.runCommand(i)
    }),
    defineRoute({
      channel: 'plugins:open-view',
      schema: z
        .object({
          pluginId: z.string().min(1),
          viewId: z.string().min(1),
          mode: z.enum(['inline', 'window']),
          projectId: z.string().nullable().optional()
        })
        .strict(),
      handle: (i) => plugins.openView(i)
    }),
    defineRoute({
      channel: 'plugins:panel-state',
      schema: z
        .object({
          pluginId: z.string().min(1),
          viewId: z.string().min(1),
          projectId: z.string().nullable().optional()
        })
        .strict(),
      handle: (i) => plugins.panelState(i)
    }),
    defineRoute({
      channel: 'plugins:panel-rpc',
      schema: z
        .object({
          pluginId: z.string().min(1),
          viewId: z.string().min(1),
          action: z.string().min(1),
          payload: z.unknown().optional(),
          projectId: z.string().nullable().optional()
        })
        .strict(),
      handle: (i) => plugins.panelRpc(i)
    }),
    defineRoute({
      channel: 'plugins:panel-close',
      schema: z.object({ pluginId: z.string().min(1), viewId: z.string().min(1) }).strict(),
      handle: (i) => plugins.panelClose(i)
    })
  ]
}

const projectAssetFilterSchema = z
  .object({
    categories: z.array(z.enum(PLUGIN_PROJECT_ASSET_CATEGORIES)).optional(),
    packKinds: z.array(z.enum(['behavior', 'resource', 'project'])).optional(),
    query: z.string().optional(),
    limit: z.number().finite().optional(),
    offset: z.number().finite().optional()
  })
  .strict()

function projectBridgeRoutes(plugins: PluginsService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'plugins:project-list',
      schema: pluginIdSchema,
      handle: (i) => plugins.projectList(i.pluginId)
    }),
    defineRoute({
      channel: 'plugins:project-snapshot',
      schema: z.object({ pluginId: z.string().min(1), projectId: z.string().min(1) }).strict(),
      handle: (i) => plugins.projectSnapshot(i)
    }),
    defineRoute({
      channel: 'plugins:project-assets',
      schema: z
        .object({
          pluginId: z.string().min(1),
          projectId: z.string().min(1),
          filter: projectAssetFilterSchema.optional()
        })
        .strict(),
      handle: (i) => plugins.projectAssets(i)
    }),
    defineRoute({
      channel: 'plugins:project-asset-media',
      schema: z
        .object({
          pluginId: z.string().min(1),
          projectId: z.string().min(1),
          relativePath: z.string(),
          viewId: z.string().min(1).optional()
        })
        .strict(),
      handle: (i) => plugins.projectAssetMedia(i)
    })
  ]
}

export function pluginsRoutes(plugins: PluginsService): AnyRoute[] {
  return [
    ...marketAndInstallRoutes(plugins),
    ...lifecycleAndToolRoutes(plugins),
    ...panelAndCommandRoutes(plugins),
    ...projectBridgeRoutes(plugins)
  ]
}
