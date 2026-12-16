/** 窗口级渲染器 RPC 分发器：接管激活态、后台标签、刚打开窗口与纹理子模式下的离屏 Contact Sheet 与物理模拟。 */
import { inferRigPhysicsMeta, type RigSidecarDocument } from '@workbench/mc-model-anim-engine'
import type { Ref } from 'vue'
import type {
  EditorRendererRpcRequest,
  RenderContactSheetRpcParams,
  SimulatePhysicsRpcParams
} from '../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../studio-editor-api'
import {
  applyRpcBendExpansion,
  parseRpcSidecarJson,
  provideWindowRpcRegistry,
  resolveRpcClipFromText,
  resolveRpcTabScene,
  type ResolvedRpcTabScene,
  type WindowActiveRpcContext
} from '../editors/model-anim/composables'
import { runSimulatePhysicsRpc } from '../editors/model-anim/physics/physics-space-ops'
import type { ExtendedWebGLRendererHost } from '../editors/model-anim/rendering'
import { renderContactSheetPng } from '../editors/model-anim/rendering/contact-sheet'

export { provideWindowRpcRegistry, type WindowActiveRpcContext }

function resolveDraftContactSheetOverrides(
  scene: ResolvedRpcTabScene,
  targetMode: RenderContactSheetRpcParams['targetMode'],
  draftSidecar: RigSidecarDocument | null
) {
  if (targetMode !== 'draft' || !draftSidecar?.bendConfig) {
    return { doc: scene.doc, rigMeta: scene.rigMeta, bendConfig: scene.bendConfig }
  }
  const expanded = applyRpcBendExpansion(scene.sourceDoc, {
    ...draftSidecar,
    rigMeta: draftSidecar.rigMeta ?? scene.rigMeta ?? inferRigPhysicsMeta(scene.sourceDoc)
  })
  return { doc: expanded.doc, rigMeta: expanded.rigMeta, bendConfig: draftSidecar.bendConfig }
}

async function runContactSheetRpc(
  scene: ResolvedRpcTabScene,
  webglHost: ExtendedWebGLRendererHost,
  params: RenderContactSheetRpcParams
) {
  const renderer = webglHost.ensureRenderer()
  if (!renderer) throw new Error('WebGL renderer unavailable')
  const draftSidecar = parseRpcSidecarJson(params.draftSidecarJson)
  const overrides = resolveDraftContactSheetOverrides(scene, params.targetMode, draftSidecar)
  return renderContactSheetPng({
    renderer,
    doc: overrides.doc,
    profile: scene.profile,
    threeTextures: scene.threeTextures,
    pixelDataMap: scene.pixelDataMap,
    liveClip: resolveRpcClipFromText(params.animText, params.clipName),
    draftClip: resolveRpcClipFromText(params.draftAnimText, params.clipName),
    targetMode: params.targetMode,
    timestamps: params.timestamps,
    views: params.views,
    cellWidth: params.cellWidth,
    cellHeight: params.cellHeight,
    showGuides: params.showGuides,
    stanceBasePose: scene.stanceBasePose,
    draftStanceBasePose: draftSidecar?.stanceBasePose,
    rigMeta: overrides.rigMeta,
    bendConfig: overrides.bendConfig,
    sourceDoc: scene.sourceDoc,
    attachments: scene.attachments
  })
}

async function runPhysicsRpc(scene: ResolvedRpcTabScene, params: SimulatePhysicsRpcParams) {
  return runSimulatePhysicsRpc(scene.doc, params)
}

/** 绑定窗口级渲染器 RPC 监听器（接管未挂载/后台/纹理子模式标签并串行化 FBO 队列）。 */
export function bindWindowRendererRpc(opts: {
  readonly windowId: Ref<string>
  readonly projectId: Ref<string | null>
  readonly webglHost: ExtendedWebGLRendererHost
  readonly activeContext: Ref<WindowActiveRpcContext | null>
}): () => void {
  let queue: Promise<void> = Promise.resolve()
  const handle = async (req: EditorRendererRpcRequest): Promise<void> => {
    if (req.windowId && req.windowId !== opts.windowId.value) return
    try {
      const attachmentSpecs =
        req.method === 'model-anim:render-contact-sheet' ? req.params.attachments : []
      const scene = await resolveRpcTabScene({
        tabId: req.tabId,
        projectId: opts.projectId.value,
        webglHost: opts.webglHost,
        activeContext: opts.activeContext.value,
        sidecarJson: req.params.sidecarJson,
        previewModel: req.params.previewModel,
        attachmentSpecs
      })
      const result =
        req.method === 'model-anim:render-contact-sheet'
          ? await runContactSheetRpc(scene, opts.webglHost, req.params)
          : await runPhysicsRpc(scene, req.params)
      await studioEditorApi.replyRendererRpc({ requestId: req.requestId, ok: true, result })
    } catch (err) {
      await studioEditorApi.replyRendererRpc({
        requestId: req.requestId,
        ok: false,
        errorCode: 'editor_renderer_unavailable',
        errorMessage: err instanceof Error ? err.message : String(err)
      })
    }
  }
  return studioEditorApi.onRendererRpcRequest((req) => {
    queue = queue.then(() => handle(req)).catch(() => {})
  })
}
