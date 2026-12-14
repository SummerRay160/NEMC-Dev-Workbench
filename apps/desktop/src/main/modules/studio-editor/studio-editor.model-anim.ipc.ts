/** 模型、动作与纹理编辑器 IPC 路由注册：只做 zod 校验与服务调用。 */
import { fail, type Result } from '@workbench/shared'
import { defineRoute, type AnyRoute } from '../../ipc/router'
import {
  animDraftApplySchema,
  animDraftDiscardSchema,
  animDraftPreviewSchema,
  animEditTimelineSchema,
  animInspectSchema,
  animOpenSchema,
  animPoseIkSchema,
  animRenderSheetSchema,
  animRigConfigSchema,
  animSessionsSchema,
  animSimulatePhysicsSchema,
  animValidateSaveSchema,
  rendererRpcReplySchema,
  syncAnimMetaSchema
} from './studio-editor.model-anim-agent.schema'
import {
  assetSearchTexturesSchema,
  assetTexturePreviewsSchema,
  combatFramesExportSchema,
  createAnimationFileSchema,
  exportBendGeoSchema,
  importProjectAudioSchema,
  listPreviewRigCandidatesSchema,
  listProjectAudioSchema,
  loadPreviewRigSchema,
  modelCommitSchema,
  modelHistorySchema,
  modelLoadSchema,
  pickExternalPreviewModelSchema,
  readProjectAudioSchema,
  readProjectTextSchema,
  rigMetaLoadSchema,
  rigMetaSaveSchema,
  saveAnimationFileSchema,
  syncMountedAnimSchema,
  textureBindToTabSchema,
  textureCommitSchema,
  textureHistorySchema,
  textureInspectSchema,
  textureSavePngSchema,
  vanillaPlayerAssetsSchema
} from './studio-editor.model-anim.schema'
import type { StudioEditorService } from './studio-editor.service'

function modelAnimRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:model-load',
      schema: modelLoadSchema,
      handle: ({ tabId }) => service.modelLoad(tabId)
    }),
    defineRoute({
      channel: 'studio-editor:model-commit',
      schema: modelCommitSchema,
      handle: (input) => service.modelCommit(input)
    }),
    defineRoute({
      channel: 'studio-editor:model-history',
      schema: modelHistorySchema,
      handle: (input) => service.modelHistory(input)
    }),
    defineRoute({
      channel: 'studio-editor:vanilla-player-assets',
      schema: vanillaPlayerAssetsSchema,
      handle: ({ projectId }) => service.vanillaPlayerAssets(projectId)
    }),
    defineRoute({
      channel: 'studio-editor:read-project-text',
      schema: readProjectTextSchema,
      handle: (input) => service.readProjectText(input)
    }),
    defineRoute({
      channel: 'studio-editor:combat-frames-export',
      schema: combatFramesExportSchema,
      handle: (input) => service.combatFramesExport(input)
    }),
    defineRoute({
      channel: 'studio-editor:read-project-audio',
      schema: readProjectAudioSchema,
      handle: (input) => service.readProjectAudio(input)
    }),
    defineRoute({
      channel: 'studio-editor:list-project-audio',
      schema: listProjectAudioSchema,
      handle: ({ projectId }) => service.listProjectAudio(projectId)
    }),
    defineRoute({
      channel: 'studio-editor:import-project-audio',
      schema: importProjectAudioSchema,
      handle: (input) => service.importProjectAudio(input)
    })
  ]
}

function previewRigRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:list-preview-rig-candidates',
      schema: listPreviewRigCandidatesSchema,
      handle: ({ projectId }) => service.listPreviewRigCandidates(projectId)
    }),
    defineRoute({
      channel: 'studio-editor:load-preview-rig',
      schema: loadPreviewRigSchema,
      handle: (input) => service.loadPreviewRig(input)
    }),
    defineRoute({
      channel: 'studio-editor:pick-external-preview-model',
      schema: pickExternalPreviewModelSchema,
      handle: ({ windowId }) => service.pickExternalPreviewModel(windowId)
    }),
    defineRoute({
      channel: 'studio-editor:create-animation-file',
      schema: createAnimationFileSchema,
      handle: (input) => service.createAnimationFile(input)
    }),
    defineRoute({
      channel: 'studio-editor:save-animation-file',
      schema: saveAnimationFileSchema,
      handle: (input) => service.saveAnimationFile(input)
    }),
    defineRoute({
      channel: 'studio-editor:sync-mounted-anim',
      schema: syncMountedAnimSchema,
      handle: (input) => service.syncMountedAnim(input)
    })
  ]
}

function textureRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:asset-search-textures',
      schema: assetSearchTexturesSchema,
      handle: (input) => service.assetSearchTextures(input)
    }),
    defineRoute({
      channel: 'studio-editor:asset-texture-previews',
      schema: assetTexturePreviewsSchema,
      handle: (input) => service.assetTexturePreviews(input)
    }),
    defineRoute({
      channel: 'studio-editor:texture-inspect',
      schema: textureInspectSchema,
      handle: ({ tabId }) => service.textureInspect(tabId)
    }),
    defineRoute({
      channel: 'studio-editor:texture-commit',
      schema: textureCommitSchema,
      handle: (input) => service.textureCommit(input)
    }),
    defineRoute({
      channel: 'studio-editor:texture-history',
      schema: textureHistorySchema,
      handle: (input) => service.textureHistory(input)
    }),
    defineRoute({
      channel: 'studio-editor:texture-save-png',
      schema: textureSavePngSchema,
      handle: (input) => service.textureSavePng(input)
    }),
    defineRoute({
      channel: 'studio-editor:texture-bind-to-tab',
      schema: textureBindToTabSchema,
      handle: (input) => service.textureBindToTab(input)
    })
  ]
}

function rigMetaRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    defineRoute({
      channel: 'studio-editor:rig-meta-load',
      schema: rigMetaLoadSchema,
      handle: (input) => service.rigMetaLoad(input)
    }),
    defineRoute({
      channel: 'studio-editor:rig-meta-save',
      schema: rigMetaSaveSchema,
      handle: (input) => service.rigMetaSave(input)
    }),
    defineRoute({
      channel: 'studio-editor:export-bend-geo',
      schema: exportBendGeoSchema,
      handle: (input) => service.exportBendGeo(input)
    })
  ]
}

const missingAgentOps = <T>(): Result<T> =>
  fail('invalid', '当前编辑器会话类型不支持该操作', { code: 'editor_session_kind_mismatch' })

function modelAnimDraftAndRpcRoutes(service: StudioEditorService): AnyRoute[] {
  const ops = () => service.modelAnimAgentOps
  return [
    defineRoute({
      channel: 'studio-editor:anim-draft-preview',
      schema: animDraftPreviewSchema,
      handle: ({ tabId }) =>
        ops()?.animDraftPreview(tabId) ??
        service.animDraftPreview?.(tabId) ??
        Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-draft-apply',
      schema: animDraftApplySchema,
      handle: (input) =>
        ops()?.animDraftApply(input) ??
        service.animDraftApply?.(input) ??
        Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-draft-discard',
      schema: animDraftDiscardSchema,
      handle: (input) =>
        ops()?.animDraftDiscard(input) ??
        service.animDraftDiscard?.(input) ??
        Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-validate-save',
      schema: animValidateSaveSchema,
      handle: (input) =>
        ops()?.animValidateSave(input) ??
        service.animValidateSave?.(input) ??
        Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:sync-anim-meta',
      schema: syncAnimMetaSchema,
      handle: (input) =>
        ops()?.syncAnimMeta(input) ??
        service.syncAnimMeta?.(input) ??
        Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:renderer-rpc-reply',
      schema: rendererRpcReplySchema,
      handle: (input) =>
        ops()?.replyRendererRpc(input) ?? service.replyRendererRpc?.(input) ?? missingAgentOps()
    })
  ]
}

function modelAnimOpsRoutes(service: StudioEditorService): AnyRoute[] {
  const ops = () => service.modelAnimAgentOps
  return [
    defineRoute({
      channel: 'studio-editor:anim-sessions',
      schema: animSessionsSchema,
      handle: (input) => ops()?.animSessions(input) ?? Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-open',
      schema: animOpenSchema,
      handle: (input) => ops()?.animOpen(input) ?? Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-inspect',
      schema: animInspectSchema,
      handle: (input) => ops()?.animInspect(input) ?? Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-render-sheet',
      schema: animRenderSheetSchema,
      handle: (input) => ops()?.animRenderSheet(input) ?? Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-pose-ik',
      schema: animPoseIkSchema,
      handle: (input) => ops()?.animPoseIk(input) ?? Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-simulate-physics',
      schema: animSimulatePhysicsSchema,
      handle: (input) => ops()?.animSimulatePhysics(input) ?? Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-edit-timeline',
      schema: animEditTimelineSchema,
      handle: (input) => ops()?.animEditTimeline(input) ?? Promise.resolve(missingAgentOps())
    }),
    defineRoute({
      channel: 'studio-editor:anim-rig-config',
      schema: animRigConfigSchema,
      handle: (input) => ops()?.animRigConfig(input) ?? Promise.resolve(missingAgentOps())
    })
  ]
}

export function modelAnimModuleRoutes(service: StudioEditorService): AnyRoute[] {
  return [
    ...modelAnimRoutes(service),
    ...previewRigRoutes(service),
    ...rigMetaRoutes(service),
    ...textureRoutes(service),
    ...modelAnimDraftAndRpcRoutes(service),
    ...modelAnimOpsRoutes(service)
  ]
}
