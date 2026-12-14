/** studio-editor IPC 路由注册：只做 zod 校验与服务调用。 */
import { ok } from '@workbench/shared'
import { defineRoute, type AnyRoute } from '../../ipc/router'
import { modelAnimModuleRoutes } from './studio-editor.model-anim.ipc'
import {
  checkpointCreateSchema,
  checkpointListSchema,
  checkpointRestoreSchema,
  createProjectFileSchema,
  createUiFileSchema,
  designAssetsSchema,
  draftApplySchema,
  draftDiscardSchema,
  draftPreviewSchema,
  glyphSheetsSchema,
  historyStepSchema,
  inspectSourceNodeSchema,
  jsonUiBatchSchema,
  jsonUiMutateSchema,
  jsonUiNodePreviewSchema,
  jsonUiRenderSchema,
  jsonUiScreenshotSchema,
  listSessionsSchema,
  mockupIdSchema,
  mockupListSchema,
  mockupUpsertSchema,
  openFileSchema,
  openProjectSchema,
  projectFileActionSchema,
  projectFontsSchema,
  projectTexturesSchema,
  saveSourceFileSchema,
  sessionReloadSchema,
  sessionSaveSchema,
  tabActivateSchema,
  tabCloseSchema,
  tabDetachSchema,
  tabMergeSchema,
  windowCloseConfirmSchema,
  windowStateSchema
} from './studio-editor.schema'
import type { StudioEditorService } from './studio-editor.service'

function windowTabRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:open-project',
      schema: openProjectSchema,
      handle: (input) => service.openProject(input)
    }),
    defineRoute({
      channel: 'studio-editor:window-state',
      schema: windowStateSchema,
      handle: ({ windowId }) => service.windowState(windowId)
    }),
    defineRoute({
      channel: 'studio-editor:open-file',
      schema: openFileSchema,
      handle: (input) => service.openFile(input)
    }),
    defineRoute({
      channel: 'studio-editor:create-ui-file',
      schema: createUiFileSchema,
      handle: (input) => service.createUiFile(input)
    }),
    defineRoute({
      channel: 'studio-editor:create-project-file',
      schema: createProjectFileSchema,
      handle: (input) => service.createProjectFile(input)
    }),
    defineRoute({
      channel: 'studio-editor:tab-activate',
      schema: tabActivateSchema,
      handle: ({ windowId, tabId }) => service.activateTab(windowId, tabId)
    }),
    defineRoute({
      channel: 'studio-editor:tab-close',
      schema: tabCloseSchema,
      handle: (input) => service.closeTab(input)
    }),
    defineRoute({
      channel: 'studio-editor:tab-detach',
      schema: tabDetachSchema,
      handle: ({ windowId, tabId }) => service.detachTab(windowId, tabId)
    }),
    defineRoute({
      channel: 'studio-editor:tab-merge',
      schema: tabMergeSchema,
      handle: (input) => service.mergeTab(input)
    })
  ]
}

function sessionJsonUiRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:jsonui-render',
      schema: jsonUiRenderSchema,
      handle: (input) => service.renderJsonUi(input)
    }),
    defineRoute({
      channel: 'studio-editor:jsonui-node-preview',
      schema: jsonUiNodePreviewSchema,
      handle: (input) => service.previewJsonUiNode(input)
    }),
    defineRoute({
      channel: 'studio-editor:jsonui-mutate',
      schema: jsonUiMutateSchema,
      handle: (input) => service.mutateJsonUi(input)
    }),
    defineRoute({
      channel: 'studio-editor:inspect-source-node',
      schema: inspectSourceNodeSchema,
      handle: (input) => service.inspectSourceNode(input)
    }),
    defineRoute({
      channel: 'studio-editor:save-source-file',
      schema: saveSourceFileSchema,
      handle: (input) => service.saveSourceFile(input)
    }),
    defineRoute({
      channel: 'studio-editor:history-undo',
      schema: historyStepSchema,
      handle: (input) => service.undo(input)
    }),
    defineRoute({
      channel: 'studio-editor:history-redo',
      schema: historyStepSchema,
      handle: (input) => service.redo(input)
    }),
    defineRoute({
      channel: 'studio-editor:session-save',
      schema: sessionSaveSchema,
      handle: ({ tabId }) => service.saveSession(tabId)
    }),
    defineRoute({
      channel: 'studio-editor:session-reload',
      schema: sessionReloadSchema,
      handle: (input) => service.reloadSession(input)
    })
  ]
}

function agentCollabRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:jsonui-batch',
      schema: jsonUiBatchSchema,
      handle: (input) => service.batchMutateJsonUi(input)
    }),
    defineRoute({
      channel: 'studio-editor:jsonui-screenshot',
      schema: jsonUiScreenshotSchema,
      handle: (input) => service.screenshotJsonUi(input)
    }),
    defineRoute({
      channel: 'studio-editor:draft-preview',
      schema: draftPreviewSchema,
      handle: (input) => service.draftPreview(input)
    }),
    defineRoute({
      channel: 'studio-editor:draft-apply',
      schema: draftApplySchema,
      handle: (input) => service.draftApply(input)
    }),
    defineRoute({
      channel: 'studio-editor:draft-discard',
      schema: draftDiscardSchema,
      handle: (input) => service.draftDiscard(input)
    }),
    defineRoute({
      channel: 'studio-editor:list-sessions',
      schema: listSessionsSchema,
      handle: () => ok(service.listSessions())
    }),
    defineRoute({
      channel: 'studio-editor:checkpoint-create',
      schema: checkpointCreateSchema,
      handle: (input) => service.createCheckpoint(input)
    }),
    defineRoute({
      channel: 'studio-editor:checkpoint-list',
      schema: checkpointListSchema,
      handle: ({ tabId }) => service.listCheckpoints(tabId)
    }),
    defineRoute({
      channel: 'studio-editor:checkpoint-restore',
      schema: checkpointRestoreSchema,
      handle: (input) => service.restoreCheckpoint(input)
    })
  ]
}

function mockupRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:mockup-upsert',
      schema: mockupUpsertSchema,
      handle: (input) => service.mockupUpsert(input)
    }),
    defineRoute({
      channel: 'studio-editor:mockup-list',
      schema: mockupListSchema,
      handle: ({ tabId }) => service.mockupList(tabId)
    }),
    defineRoute({
      channel: 'studio-editor:mockup-get',
      schema: mockupIdSchema,
      handle: (input) => service.mockupGet(input)
    }),
    defineRoute({
      channel: 'studio-editor:mockup-delete',
      schema: mockupIdSchema,
      handle: (input) => service.mockupDelete(input)
    }),
    defineRoute({
      channel: 'studio-editor:design-assets',
      schema: designAssetsSchema,
      handle: (input) => service.designAssets(input)
    })
  ]
}

function projectAssetRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:project-fonts',
      schema: projectFontsSchema,
      handle: (input) => service.projectFonts(input)
    }),
    defineRoute({
      channel: 'studio-editor:glyph-sheets',
      schema: glyphSheetsSchema,
      handle: (input) => service.glyphSheets(input)
    }),
    defineRoute({
      channel: 'studio-editor:textures',
      schema: projectTexturesSchema,
      handle: (input) => service.projectTextures(input)
    }),
    defineRoute({
      channel: 'studio-editor:reveal-file',
      schema: projectFileActionSchema,
      handle: (input) => service.revealFile(input)
    }),
    defineRoute({
      channel: 'studio-editor:open-external',
      schema: projectFileActionSchema,
      handle: (input) => service.openExternal(input)
    }),
    defineRoute({
      channel: 'studio-editor:open-in-blockbench',
      schema: projectFileActionSchema,
      handle: (input) => service.openInBlockbench(input)
    }),
    defineRoute({
      channel: 'studio-editor:window-close-confirm',
      schema: windowCloseConfirmSchema,
      handle: (input) => service.confirmCloseWindow(input)
    })
  ]
}

export function studioEditorRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    ...windowTabRoutes(service),
    ...sessionJsonUiRoutes(service),
    ...agentCollabRoutes(service),
    ...mockupRoutes(service),
    ...projectAssetRoutes(service),
    ...modelAnimModuleRoutes(service)
  ]
}
