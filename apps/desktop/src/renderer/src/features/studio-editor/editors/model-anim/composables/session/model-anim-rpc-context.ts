/** 窗口级模型与动作渲染器 RPC 上下文绑定与离屏场景解析，消除 views 与 model-anim 间的循环依赖。 */
import {
  expandSingleSegmentBendRig,
  getFormatProfile,
  hasRenderableSceneNodes,
  inferRigPhysicsMeta,
  type ModelFormatProfile,
  type RigPhysicsMeta,
  type RigSidecarDocument,
  type SceneDocument,
  type SingleSegmentBendConfig,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import {
  getCurrentScope,
  inject,
  onScopeDispose,
  provide,
  shallowRef,
  watchEffect,
  type InjectionKey,
  type Ref
} from 'vue'
import type {
  ModelAssetTextureBinding,
  SessionAttachmentState,
  SessionPreviewModelState
} from '../../../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../../../studio-editor-api'
import type { ExtendedWebGLRendererHost } from '../../rendering'
import type { AttachmentEntry } from '../rig/display-scene-builder'
import {
  createProceduralPlayerSkinTexture,
  resolveBuiltinPlayerGeoDoc
} from '../rig/preview-rig-skins'
import {
  decodeDataImageUri,
  extOfTexturePath,
  extractRasterRgba,
  resolveEmbeddedTextureSource
} from './session-texture-ingest'
import { decodeRpcModelDoc, parseRpcSidecarJson } from './scene-codec-bridge'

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

export interface ResolvedRpcTabScene {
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

const MODEL_ANIM_RPC_CONTEXT_KEY: InjectionKey<{
  register: (ctx: WindowActiveRpcContext) => void
  unregister: (tabId: string) => void
}> = Symbol('studio-window-rpc-ctx')

/** 提供窗口级激活渲染器上下文注册表。 */
export function provideWindowRpcRegistry(): Ref<WindowActiveRpcContext | null> {
  const activeRpcContext = shallowRef<WindowActiveRpcContext | null>(null)
  provide(MODEL_ANIM_RPC_CONTEXT_KEY, {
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
  const rpcCtx = inject(MODEL_ANIM_RPC_CONTEXT_KEY, null)
  if (!rpcCtx) return
  watchEffect(() => {
    const next = readCtx()
    if (!next) rpcCtx.unregister(tabId.value)
    else rpcCtx.register(next)
  })
  if (getCurrentScope()) onScopeDispose(() => rpcCtx.unregister(tabId.value))
}

interface TextureStoreCtx {
  readonly webglHost: ExtendedWebGLRendererHost
  readonly pid: string
  readonly threeTextures: Map<string, THREE.Texture>
  readonly pixelDataMap: Map<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >
}

async function storeDecodedBinding(
  ctx: TextureStoreCtx,
  item: {
    readonly keys: readonly string[]
    readonly bytes: Uint8Array
    readonly ext: 'png' | 'jpg' | 'jpeg' | 'tga'
    readonly keyPrefix: string
  }
): Promise<void> {
  const key = `${item.keyPrefix}:${ctx.pid}:${item.keys[0] ?? 'tex'}:${item.bytes.byteLength}`
  const tex = await ctx.webglHost.textureCache.getOrLoadFromBytes({
    key,
    projectId: ctx.pid,
    bytes: item.bytes,
    ext: item.ext
  })
  if (tex) item.keys.forEach((k) => ctx.threeTextures.set(k, tex))
  const decoded = await extractRasterRgba(item.bytes, item.ext).catch(() => null)
  if (decoded) item.keys.forEach((k) => ctx.pixelDataMap.set(k, decoded))
}

async function ingestTextureBindings(opts: {
  readonly webglHost: ExtendedWebGLRendererHost
  readonly projectId: string | null
  readonly bindings: readonly ModelAssetTextureBinding[]
  readonly doc?: SceneDocument | null
}) {
  const threeTextures = new Map<string, THREE.Texture>()
  const pixelDataMap = new Map<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >()
  const ctx: TextureStoreCtx = {
    webglHost: opts.webglHost,
    pid: opts.projectId ?? 'default',
    threeTextures,
    pixelDataMap
  }
  for (const b of opts.bindings) {
    await storeDecodedBinding(ctx, {
      keys: [b.textureRef, b.filePath],
      bytes: b.bytes,
      ext: extOfTexturePath(b.filePath),
      keyPrefix: 'rpc'
    })
  }
  for (const tex of opts.doc?.textures ?? []) {
    if (threeTextures.has(tex.id)) continue
    const emb = resolveEmbeddedTextureSource(tex)
    const dec = emb ? decodeDataImageUri(emb.uri) : null
    if (emb && dec) {
      await storeDecodedBinding(ctx, {
        keys: [tex.id, ...emb.aliases],
        bytes: dec.bytes,
        ext: dec.ext,
        keyPrefix: 'rpc_emb'
      })
    }
  }
  return { threeTextures, pixelDataMap }
}

async function loadAttachmentTextAndTextures(projectId: string, filePath: string) {
  const res = await studioEditorApi.loadPreviewRig(projectId, filePath)
  if (res.kind === 'ok' && res.value.modelText) {
    return {
      modelText: res.value.modelText,
      modelPath: res.value.modelPath ?? filePath,
      bindings: res.value.textures
    }
  }
  const txtRes = await studioEditorApi.readProjectText(projectId, filePath)
  if (txtRes.kind !== 'ok') return null
  return {
    modelText: txtRes.value.text,
    modelPath: txtRes.value.filePath,
    bindings: [] as readonly ModelAssetTextureBinding[]
  }
}

async function resolveRpcAttachments(
  projectId: string | null,
  webglHost: ExtendedWebGLRendererHost,
  specs: readonly SessionAttachmentState[]
): Promise<AttachmentEntry[]> {
  if (!projectId || specs.length === 0) return []
  const out: AttachmentEntry[] = []
  for (const spec of specs) {
    if (!spec.filePath) continue
    const loaded = await loadAttachmentTextAndTextures(projectId, spec.filePath)
    if (!loaded) continue
    const doc = decodeRpcModelDoc(loaded.modelPath, loaded.modelText)
    if (!hasRenderableSceneNodes(doc)) continue
    const tex = await ingestTextureBindings({
      webglHost,
      projectId,
      bindings: loaded.bindings,
      doc
    })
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

async function fetchVanillaAssets(projectId: string | null) {
  if (!projectId || typeof studioEditorApi.vanillaPlayerAssets !== 'function') return undefined
  const res = await studioEditorApi.vanillaPlayerAssets(projectId)
  return res.kind === 'ok' ? res.value : undefined
}

function pickBuiltinSkinBytes(
  vanilla: Awaited<ReturnType<typeof fetchVanillaAssets>>,
  variant: 'steve' | 'alex'
): Uint8Array | undefined {
  if (!vanilla) return undefined
  return variant === 'alex'
    ? (vanilla.alexTextureBytes ?? vanilla.steveTextureBytes)
    : (vanilla.steveTextureBytes ?? vanilla.alexTextureBytes)
}

async function loadBuiltinPreviewRig(projectId: string | null, variant: 'steve' | 'alex') {
  const vanilla = await fetchVanillaAssets(projectId)
  const { doc } = resolveBuiltinPlayerGeoDoc(vanilla, variant)
  const skinBytes = pickBuiltinSkinBytes(vanilla, variant)
  const textures: ModelAssetTextureBinding[] = skinBytes
    ? [
        {
          textureRef: 'vanilla_player_skin',
          filePath: `${variant}.png`,
          bytes: skinBytes,
          packKind: 'project',
          packName: 'vanilla'
        }
      ]
    : []
  return { doc, textures, fallbackBuiltinVariant: skinBytes ? undefined : variant }
}

async function loadProjectPreviewRig(projectId: string, filePath: string) {
  const rigRes = await studioEditorApi.loadPreviewRig(projectId, filePath)
  if (rigRes.kind !== 'ok' || !rigRes.value.modelText) return null
  const doc = decodeRpcModelDoc(rigRes.value.modelPath ?? filePath, rigRes.value.modelText)
  return hasRenderableSceneNodes(doc) ? { doc, textures: rigRes.value.textures } : null
}

async function tryLoadPreviewRigModel(
  projectId: string | null,
  previewModel: SessionPreviewModelState | null
) {
  if (!previewModel) return null
  if (previewModel.kind === 'builtin') {
    return loadBuiltinPreviewRig(projectId, previewModel.variant === 'alex' ? 'alex' : 'steve')
  }
  if (previewModel.kind === 'external' && previewModel.rawText) {
    const doc = decodeRpcModelDoc(previewModel.fileExt ?? '.geo.json', previewModel.rawText)
    return hasRenderableSceneNodes(doc) ? { doc, textures: [] as const } : null
  }
  if (previewModel.kind === 'project' && previewModel.filePath && projectId) {
    return loadProjectPreviewRig(projectId, previewModel.filePath)
  }
  return null
}

async function resolveRawModelForTab(opts: {
  readonly tabId: string
  readonly projectId: string | null
  readonly previewModel: SessionPreviewModelState | null
}): Promise<{
  readonly doc: SceneDocument
  readonly textures: readonly ModelAssetTextureBinding[]
  readonly fallbackBuiltinVariant?: 'steve' | 'alex'
}> {
  const previewHit = await tryLoadPreviewRigModel(opts.projectId, opts.previewModel)
  if (previewHit) return previewHit
  const loaded = await studioEditorApi.modelLoad(opts.tabId)
  if (loaded.kind !== 'ok') throw new Error(loaded.message || 'Model session unavailable')
  const { assetKind, context, text, filePath } = loaded.value
  const isModelText = assetKind === 'model' || assetKind === 'bbmodel'
  const modelText = context.resolvedModelText ?? (isModelText ? text : null)
  if (!modelText) throw new Error('Model document unavailable for tab')
  const doc = decodeRpcModelDoc(context.resolvedModelPath ?? filePath, modelText)
  if (!hasRenderableSceneNodes(doc)) throw new Error('Decoded model has no renderable nodes')
  return { doc, textures: context.textures }
}

/** 按侧车单段弯曲配置展开 RPC 源场景与物理元信息。 */
export function applyRpcBendExpansion(
  sourceDoc: SceneDocument,
  sidecar: RigSidecarDocument | null
) {
  const baseMeta = sidecar?.rigMeta ?? inferRigPhysicsMeta(sourceDoc)
  const bendCfg = sidecar?.bendConfig
  const expanded = bendCfg?.enabled
    ? expandSingleSegmentBendRig(sourceDoc, baseMeta, bendCfg)
    : null
  return {
    doc: expanded?.applied ? expanded.doc : sourceDoc,
    rigMeta: expanded?.applied ? expanded.rigMeta : baseMeta
  }
}

function resolveChangedBend(act: WindowActiveRpcContext, liveSidecar: RigSidecarDocument | null) {
  const nextBend = liveSidecar?.bendConfig
  const changed =
    liveSidecar !== null &&
    nextBend !== undefined &&
    JSON.stringify(nextBend) !== JSON.stringify(act.bendConfig)
  if (!changed || !liveSidecar || !act.sourceDoc) return null
  return applyRpcBendExpansion(act.sourceDoc, {
    ...liveSidecar,
    rigMeta: liveSidecar.rigMeta ?? act.rigMeta ?? inferRigPhysicsMeta(act.sourceDoc)
  })
}

function pickDefined<T>(primary: T | undefined, fallback: T): T {
  return primary ?? fallback
}

function resolveActiveTabRpcScene(
  act: WindowActiveRpcContext,
  liveSidecar: RigSidecarDocument | null
): ResolvedRpcTabScene | null {
  if (!act.doc || !act.sourceDoc) return null
  const expanded = resolveChangedBend(act, liveSidecar)
  const doc = expanded ? expanded.doc : act.doc
  return {
    doc,
    sourceDoc: act.sourceDoc,
    profile: act.profile ?? getFormatProfile(doc.formatId),
    threeTextures: act.threeTextures,
    pixelDataMap: act.pixelDataMap,
    rigMeta: pickDefined(expanded?.rigMeta ?? liveSidecar?.rigMeta, act.rigMeta),
    bendConfig: pickDefined(liveSidecar?.bendConfig, act.bendConfig),
    stanceBasePose: pickDefined(liveSidecar?.stanceBasePose, act.stanceBasePose),
    attachments: act.attachments
  }
}

/** 为窗口级渲染器 RPC 解析指定标签的完整 3D 场景、贴图、弯曲形态与挂件。 */
export async function resolveRpcTabScene(opts: {
  readonly tabId: string
  readonly projectId: string | null
  readonly webglHost: ExtendedWebGLRendererHost
  readonly activeContext: WindowActiveRpcContext | null
  readonly sidecarJson: string | null
  readonly previewModel: SessionPreviewModelState | null
  readonly attachmentSpecs: readonly SessionAttachmentState[]
}): Promise<ResolvedRpcTabScene> {
  const liveSidecar = parseRpcSidecarJson(opts.sidecarJson)
  const act = opts.activeContext
  if (act && act.tabId === opts.tabId) {
    const activeScene = resolveActiveTabRpcScene(act, liveSidecar)
    if (activeScene) return activeScene
  }
  const { doc: sourceDoc, textures, fallbackBuiltinVariant } = await resolveRawModelForTab(opts)
  const texMaps = await ingestTextureBindings({
    webglHost: opts.webglHost,
    projectId: opts.projectId,
    bindings: textures,
    doc: sourceDoc
  })
  if (fallbackBuiltinVariant) {
    const skin = createProceduralPlayerSkinTexture(
      opts.webglHost.textureCache,
      opts.projectId,
      fallbackBuiltinVariant
    )
    texMaps.threeTextures.set('vanilla_player_skin', skin.tex)
    texMaps.pixelDataMap.set('vanilla_player_skin', skin.pixelData)
  }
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
