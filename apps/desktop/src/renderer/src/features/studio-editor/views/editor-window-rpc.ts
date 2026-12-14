/** 窗口级渲染器 RPC 分发器：接管激活态、后台标签、刚打开窗口与纹理子模式下的离屏 Contact Sheet 与物理模拟。 */
import {
  buildProceduralPlayerRigDocument,
  decodeBbmodel,
  decodeBedrockAnimation,
  decodeBedrockGeo,
  decodeGeckoLib4Geo,
  decodeJavaBlock,
  expandSingleSegmentBendRig,
  getFormatProfile,
  hasRenderableSceneNodes,
  inferRigPhysicsMeta,
  type AnimationClip,
  type ModelFormatProfile,
  type RigPhysicsMeta,
  type RigSidecarDocument,
  type SceneDocument,
  type SingleSegmentBendConfig,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import {
  inject,
  onBeforeUnmount,
  provide,
  shallowRef,
  watchEffect,
  type InjectionKey,
  type Ref
} from 'vue'
import type {
  EditorRendererRpcRequest,
  ModelAssetTextureBinding,
  RenderContactSheetRpcParams,
  SessionAttachmentState,
  SessionPreviewModelState,
  SimulatePhysicsRpcParams
} from '../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../studio-editor-api'
import type { AttachmentEntry } from '../editors/model-anim/composables/display-scene-builder'
import { runSimulatePhysicsRpc } from '../editors/model-anim/composables/physics-space-ops'
import {
  extOfTexturePath,
  extractRasterRgba
} from '../editors/model-anim/composables/session-texture-helpers'
import type { ExtendedWebGLRendererHost } from '../editors/model-anim/rendering'
import { renderContactSheetPng } from '../editors/model-anim/rendering/contact-sheet'

export interface WindowActiveRpcContext {
  readonly tabId: string
  readonly doc: SceneDocument | null
  readonly sourceDoc: SceneDocument | null
  readonly profile: ModelFormatProfile | null
  readonly threeTextures: ReadonlyMap<string, THREE.Texture>
  readonly pixelDataMap: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >
  readonly rigMeta: RigPhysicsMeta | null
  readonly bendConfig?: SingleSegmentBendConfig
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly attachments: readonly AttachmentEntry[]
}

const STUDIO_WINDOW_RPC_CTX_KEY: InjectionKey<{
  register: (ctx: WindowActiveRpcContext) => void
  unregister: (tabId: string) => void
}> = Symbol('studio-window-rpc-ctx')

interface ResolvedRpcTabScene {
  readonly doc: SceneDocument
  readonly sourceDoc: SceneDocument
  readonly profile: ModelFormatProfile
  readonly threeTextures: ReadonlyMap<string, THREE.Texture>
  readonly pixelDataMap: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >
  readonly rigMeta: RigPhysicsMeta | null
  readonly bendConfig?: SingleSegmentBendConfig
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly attachments: readonly AttachmentEntry[]
}

function parseSidecarJson(raw: string | null): RigSidecarDocument | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as RigSidecarDocument) : null
  } catch {
    return null
  }
}

function findClipByName(clips: readonly AnimationClip[], name: string): AnimationClip | null {
  if (!name) return clips[0] ?? null
  const lower = name.toLowerCase()
  return clips.find((c) => c.name.toLowerCase() === lower || c.id === name) ?? clips[0] ?? null
}

function resolveClipFromText(text: string | null, name: string): AnimationClip | null {
  if (!text) return null
  return findClipByName(decodeBedrockAnimation(text).animations, name)
}

function decodeModelDoc(filePath: string, text: string): SceneDocument {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.bbmodel')) return decodeBbmodel(text).document
  if (lower.endsWith('.geo.json')) {
    const geo = decodeBedrockGeo(text)
    return Object.keys(geo.document.nodes).length > 0
      ? geo.document
      : decodeGeckoLib4Geo(text).document
  }
  return decodeJavaBlock(text).document
}

async function ingestTextureBindings(
  webglHost: ExtendedWebGLRendererHost,
  projectId: string | null,
  bindings: readonly ModelAssetTextureBinding[]
) {
  const threeTextures = new Map<string, THREE.Texture>()
  const pixelDataMap = new Map<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >()
  const pid = projectId ?? 'default'
  for (const b of bindings) {
    const ext = extOfTexturePath(b.filePath)
    const key = `rpc:${pid}:${b.textureRef}:${b.bytes.byteLength}`
    const tex = await webglHost.textureCache.loadFromBytes({
      key,
      projectId: pid,
      bytes: b.bytes,
      ext
    })
    if (tex) {
      threeTextures.set(b.textureRef, tex)
      threeTextures.set(b.filePath, tex)
    }
    const decoded = await extractRasterRgba(b.bytes, ext).catch(() => null)
    if (decoded) {
      pixelDataMap.set(b.textureRef, decoded)
      pixelDataMap.set(b.filePath, decoded)
    }
  }
  return { threeTextures, pixelDataMap }
}

async function resolveRpcAttachments(
  projectId: string | null,
  webglHost: ExtendedWebGLRendererHost,
  specs: readonly SessionAttachmentState[]
): Promise<AttachmentEntry[]> {
  if (!projectId || specs.length === 0) return []
  const out: AttachmentEntry[] = []
  for (const spec of specs) {
    const res = await studioEditorApi.loadPreviewRig(projectId, spec.filePath)
    if (res.kind !== 'ok' || !res.value.modelText) continue
    const doc = decodeModelDoc(res.value.modelPath ?? spec.filePath, res.value.modelText)
    if (!hasRenderableSceneNodes(doc)) continue
    const tex = await ingestTextureBindings(webglHost, projectId, res.value.textures)
    out.push({
      id: spec.id,
      name: spec.filePath.split(/[/\\]/).at(-1) ?? spec.id,
      sourceKind: 'project',
      filePath: spec.filePath,
      relativePath: spec.filePath,
      targetBone: spec.targetBone,
      offset: [...spec.offset],
      rotationDeg: [...spec.rotationDeg],
      scale: [...spec.scale],
      visible: true,
      doc,
      texturesById: tex.threeTextures
    })
  }
  return out
}

async function tryLoadPreviewRigModel(
  projectId: string | null,
  previewModel: SessionPreviewModelState | null
): Promise<{
  readonly doc: SceneDocument
  readonly textures: readonly ModelAssetTextureBinding[]
} | null> {
  if (!previewModel) return null
  if (previewModel.kind === 'builtin') {
    return { doc: buildProceduralPlayerRigDocument(previewModel.variant ?? 'steve'), textures: [] }
  }
  if (previewModel.kind !== 'project' || !previewModel.filePath || !projectId) return null
  const rigRes = await studioEditorApi.loadPreviewRig(projectId, previewModel.filePath)
  if (rigRes.kind !== 'ok' || !rigRes.value.modelText) return null
  const doc = decodeModelDoc(
    rigRes.value.modelPath ?? previewModel.filePath,
    rigRes.value.modelText
  )
  return hasRenderableSceneNodes(doc) ? { doc, textures: rigRes.value.textures } : null
}

async function resolveRawModelForTab(opts: {
  readonly tabId: string
  readonly projectId: string | null
  readonly previewModel: SessionPreviewModelState | null
}): Promise<{
  readonly doc: SceneDocument
  readonly textures: readonly ModelAssetTextureBinding[]
}> {
  const previewHit = await tryLoadPreviewRigModel(opts.projectId, opts.previewModel)
  if (previewHit) return previewHit
  const loaded = await studioEditorApi.modelLoad(opts.tabId)
  if (loaded.kind !== 'ok') {
    throw new Error(loaded.message || 'Model session unavailable')
  }
  const { assetKind, context, text, filePath } = loaded.value
  const isModelText = assetKind === 'model' || assetKind === 'bbmodel'
  const modelText = context.resolvedModelText ?? (isModelText ? text : null)
  if (!modelText) throw new Error('Model document unavailable for tab')
  const doc = decodeModelDoc(context.resolvedModelPath ?? filePath, modelText)
  if (!hasRenderableSceneNodes(doc)) throw new Error('Decoded model has no renderable nodes')
  return { doc, textures: context.textures }
}

function resolveActiveTabRpcScene(
  act: WindowActiveRpcContext,
  liveSidecar: RigSidecarDocument | null
): ResolvedRpcTabScene | null {
  if (!act.doc || !act.sourceDoc) return null
  return {
    doc: act.doc,
    sourceDoc: act.sourceDoc,
    profile: act.profile ?? getFormatProfile(act.doc.formatId),
    threeTextures: act.threeTextures,
    pixelDataMap: act.pixelDataMap,
    rigMeta: liveSidecar?.rigMeta ?? act.rigMeta,
    bendConfig: liveSidecar?.bendConfig ?? act.bendConfig,
    stanceBasePose: liveSidecar?.stanceBasePose ?? act.stanceBasePose,
    attachments: act.attachments
  }
}

function applyRpcBendExpansion(sourceDoc: SceneDocument, liveSidecar: RigSidecarDocument | null) {
  const baseMeta = liveSidecar?.rigMeta ?? inferRigPhysicsMeta(sourceDoc)
  const bendCfg = liveSidecar?.bendConfig
  const expanded = bendCfg?.enabled
    ? expandSingleSegmentBendRig(sourceDoc, baseMeta, bendCfg)
    : null
  return {
    doc: expanded?.applied ? expanded.doc : sourceDoc,
    rigMeta: expanded?.applied ? expanded.rigMeta : baseMeta
  }
}

async function resolveRpcTabScene(opts: {
  readonly tabId: string
  readonly projectId: string | null
  readonly webglHost: ExtendedWebGLRendererHost
  readonly activeContext: WindowActiveRpcContext | null
  readonly sidecarJson: string | null
  readonly previewModel: SessionPreviewModelState | null
  readonly attachmentSpecs: readonly SessionAttachmentState[]
}): Promise<ResolvedRpcTabScene> {
  const liveSidecar = parseSidecarJson(opts.sidecarJson)
  const act = opts.activeContext
  if (act && act.tabId === opts.tabId) {
    const activeScene = resolveActiveTabRpcScene(act, liveSidecar)
    if (activeScene) return activeScene
  }
  const { doc: sourceDoc, textures } = await resolveRawModelForTab({
    tabId: opts.tabId,
    projectId: opts.projectId,
    previewModel: opts.previewModel
  })
  const texMaps = await ingestTextureBindings(opts.webglHost, opts.projectId, textures)
  const { doc, rigMeta } = applyRpcBendExpansion(sourceDoc, liveSidecar)
  const attachments = await resolveRpcAttachments(
    opts.projectId,
    opts.webglHost,
    opts.attachmentSpecs
  )
  return {
    doc,
    sourceDoc,
    profile: getFormatProfile(doc.formatId),
    ...texMaps,
    rigMeta,
    bendConfig: liveSidecar?.bendConfig,
    stanceBasePose: liveSidecar?.stanceBasePose,
    attachments
  }
}

async function runContactSheetRpc(
  scene: ResolvedRpcTabScene,
  webglHost: ExtendedWebGLRendererHost,
  params: RenderContactSheetRpcParams
) {
  const renderer = webglHost.getRenderer()
  if (!renderer) throw new Error('WebGL renderer unavailable')
  const draftSidecar = parseSidecarJson(params.draftSidecarJson)
  return renderContactSheetPng({
    renderer,
    doc: scene.doc,
    profile: scene.profile,
    threeTextures: scene.threeTextures,
    pixelDataMap: scene.pixelDataMap,
    liveClip: resolveClipFromText(params.animText, params.clipName),
    draftClip: resolveClipFromText(params.draftAnimText, params.clipName),
    targetMode: params.targetMode,
    timestamps: params.timestamps,
    views: params.views,
    cellWidth: params.cellWidth,
    cellHeight: params.cellHeight,
    showGuides: params.showGuides,
    stanceBasePose: scene.stanceBasePose,
    draftStanceBasePose: draftSidecar?.stanceBasePose,
    rigMeta: scene.rigMeta,
    bendConfig: scene.bendConfig,
    sourceDoc: scene.sourceDoc,
    attachments: scene.attachments
  })
}

async function runPhysicsRpc(scene: ResolvedRpcTabScene, params: SimulatePhysicsRpcParams) {
  return runSimulatePhysicsRpc(scene.doc, params)
}

/** 提供窗口级激活渲染器上下文注册表。 */
export function provideWindowRpcRegistry(): Ref<WindowActiveRpcContext | null> {
  const activeRpcContext = shallowRef<WindowActiveRpcContext | null>(null)
  provide(STUDIO_WINDOW_RPC_CTX_KEY, {
    register: (ctx) => (activeRpcContext.value = ctx),
    unregister: (tabId) => {
      if (activeRpcContext.value?.tabId === tabId) activeRpcContext.value = null
    }
  })
  return activeRpcContext
}

/** 将激活标签页的模型与动作渲染上下文同步注册到窗口级 RPC 分发器。 */
export function bindModelAnimTabRpcContext(
  tabId: Ref<string>,
  readCtx: () => WindowActiveRpcContext | null
): void {
  const rpcCtx = inject(STUDIO_WINDOW_RPC_CTX_KEY, null)
  if (!rpcCtx) return
  watchEffect(() => {
    const next = readCtx()
    if (!next) rpcCtx.unregister(tabId.value)
    else rpcCtx.register(next)
  })
  onBeforeUnmount(() => rpcCtx.unregister(tabId.value))
}

/** 绑定窗口级渲染器 RPC 监听器（接管未挂载/后台/纹理子模式标签）。 */
export function bindWindowRendererRpc(opts: {
  readonly windowId: Ref<string>
  readonly projectId: Ref<string | null>
  readonly webglHost: ExtendedWebGLRendererHost
  readonly activeContext: Ref<WindowActiveRpcContext | null>
}): () => void {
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
  return studioEditorApi.onRendererRpcRequest((req) => void handle(req))
}
