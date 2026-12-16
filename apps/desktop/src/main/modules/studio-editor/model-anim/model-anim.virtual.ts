/** 内置虚拟人偶会话加载、只读写盘守卫、外部预览缓存与运行时元数据同步。 */
import {
  buildProceduralPlayerRigDocument,
  encodeSceneByFormat
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, sha256Hex, type Result } from '@workbench/shared'
import type {
  ModelAssetTextureBinding,
  ModelContextRelatedAsset,
  ModelLoadResult,
  ProjectAssetEntry,
  SessionAttachmentState,
  SessionPreviewModelState,
  SyncAnimMetaInput,
  SyncAnimMetaResult
} from '../../../../shared/dto/studio-editor'
import {
  broadcastAllWindows,
  emitSceneChanged,
  ensureProjectWatch,
  getCachedProjectAssets,
  isSessionDirty,
  isVirtualBuiltinPath,
  parseVirtualBuiltinVariant,
  vanillaPlayerAssetsOp,
  virtualBuiltinPath,
  type EditorRuntimeContext,
  type EditorSession
} from '../sessions'

export type MutableModelAnimRuntime = {
  -readonly [K in keyof NonNullable<EditorSession['modelAnimRuntime']>]: NonNullable<
    EditorSession['modelAnimRuntime']
  >[K]
}

export interface ExternalPreviewCache {
  readonly contentHash: string
  readonly rawText: string
  readonly fileExt: '.geo.json' | '.bbmodel' | null
}

const activeClipBySession = new WeakMap<EditorSession, string>()
const externalPreviewCache = new WeakMap<EditorSession, ExternalPreviewCache>()

export function getSessionActiveClip(session: EditorSession): string | undefined {
  return activeClipBySession.get(session)
}

export function setSessionActiveClip(session: EditorSession, clipName: string | null): void {
  if (clipName === null) activeClipBySession.delete(session)
  else activeClipBySession.set(session, clipName)
}

export function getExternalPreviewData(session: EditorSession): ExternalPreviewCache | null {
  return externalPreviewCache.get(session) ?? null
}

export function attachExternalPreviewForRpc(
  session: EditorSession,
  pm: SessionPreviewModelState | null
): SessionPreviewModelState | null {
  if (!pm || pm.kind !== 'external') return pm
  const ext = externalPreviewCache.get(session)
  if (!ext) return pm
  return {
    ...pm,
    contentHash: pm.contentHash ?? ext.contentHash,
    rawText: ext.rawText,
    ...(ext.fileExt ? { fileExt: ext.fileExt } : {})
  }
}

export function stripExternalPreviewRawText(
  pm: SessionPreviewModelState | null
): SessionPreviewModelState | null {
  if (!pm || pm.rawText === undefined) return pm
  const { rawText: _dropped, ...rest } = pm
  return rest
}

export function ensureModelAnimRuntime(session: EditorSession): MutableModelAnimRuntime {
  if (!session.modelAnimRuntime) {
    session.modelAnimRuntime = {
      draft: null,
      virtualSource: null,
      previewModel: null,
      attachments: []
    }
  }
  return session.modelAnimRuntime as MutableModelAnimRuntime
}

export function guardBuiltinGeometrySave<T = void>(session: EditorSession): Result<T> {
  if (!isVirtualBuiltinPath(session.filePath)) return ok(undefined as unknown as T)
  return fail('invalid', '内置人偶几何体为只读，无法直接保存覆盖', {
    code: 'studio_anim_builtin_readonly'
  })
}

async function resolveBuiltinSkinBindings(
  ctx: EditorRuntimeContext,
  projectId: string,
  variant: 'steve' | 'alex'
): Promise<ModelAssetTextureBinding[]> {
  const vanilla = await vanillaPlayerAssetsOp(ctx, projectId)
  if (!isOk(vanilla) || !vanilla.value.available) return []
  const bytes =
    variant === 'alex' ? vanilla.value.alexTextureBytes : vanilla.value.steveTextureBytes
  if (!bytes) return []
  return [
    {
      textureRef: `textures/entity/${variant}`,
      filePath: `builtin://textures/${variant}.png`,
      bytes,
      sidecarText: null,
      packKind: 'devpack',
      packName: 'vanilla'
    }
  ]
}

function collectRelatedByKind(
  entries: readonly ProjectAssetEntry[],
  assetKind: 'animation' | 'animation_controller' | 'entity' | 'attachable'
): ModelContextRelatedAsset[] {
  return entries
    .filter((e) => e.assetKind === assetKind)
    .slice(0, 16)
    .map((e) => ({
      kind: assetKind,
      filePath: e.filePath,
      relativePath: e.relativePath,
      name: e.name
    }))
}

/** 为内置虚拟人偶会话构建程序化模型载荷，并回填当前挂载动画快照。 */
export async function loadVirtualBuiltinModelOp(
  ctx: EditorRuntimeContext,
  session: EditorSession
): Promise<Result<ModelLoadResult>> {
  const variant =
    parseVirtualBuiltinVariant(session.filePath) ??
    session.modelAnimRuntime?.virtualSource?.variant ??
    'steve'
  const doc = buildProceduralPlayerRigDocument(variant)
  const encoded = encodeSceneByFormat(doc)
  const [textures, cached] = await Promise.all([
    resolveBuiltinSkinBindings(ctx, session.projectId, variant),
    getCachedProjectAssets(ctx, session.projectId)
  ])
  const files = cached?.projectFiles ?? []
  return ok({
    tabId: session.tabId,
    text: session.currentText,
    selectedPath: session.selectedPath,
    dirty: isSessionDirty(session),
    externalChanged: false,
    canUndo: session.undoStack.length > 0,
    canRedo: session.redoStack.length > 0,
    undoCount: session.undoStack.length,
    filePath: session.filePath,
    relativePath: session.relativePath,
    assetKind: 'model',
    submode: session.editorSubmode ?? 'animation',
    mountedAnim: session.mountedAnim ? { ...session.mountedAnim } : null,
    context: {
      formatFlavor: 'bedrock',
      resolvedModelPath: session.filePath,
      resolvedModelText: encoded.text,
      textures,
      animations: collectRelatedByKind(files, 'animation'),
      controllers: collectRelatedByKind(files, 'animation_controller'),
      entities: [
        ...collectRelatedByKind(files, 'entity'),
        ...collectRelatedByKind(files, 'attachable')
      ]
    }
  })
}

/** 创建或复用内置标准人偶（Steve/Alex）虚拟会话并挂载到目标窗口。 */
export async function openVirtualBuiltinSessionOp(
  ctx: EditorRuntimeContext,
  input: {
    readonly windowId: string
    readonly projectId: string
    readonly variant: 'steve' | 'alex'
    readonly focus?: boolean
  }
): Promise<Result<EditorSession>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const vPath = virtualBuiltinPath(input.variant)
  const session = ctx.sessions.openOrGet({
    kind: 'model_anim',
    editorSubmode: 'animation',
    payloadKind: 'text',
    projectId: proj.id,
    projectName: proj.name,
    packRoot: '',
    filePath: vPath,
    relativePath: vPath,
    text: ''
  })
  const rt = ensureModelAnimRuntime(session)
  rt.virtualSource = { kind: 'builtin', variant: input.variant }
  if (!rt.previewModel) {
    rt.previewModel = {
      kind: 'builtin',
      variant: input.variant,
      filePath: vPath,
      relativePath: vPath,
      name: input.variant
    }
  }
  ctx.windows.attachTab(input.windowId, session.tabId, input.focus !== false)
  ensureProjectWatch(ctx, proj.id, proj.dir)
  if (input.focus !== false) ctx.deps.windows.open(input.windowId)
  await broadcastAllWindows(ctx)
  return ok(session)
}

function inferExternalFileExt(
  pm: SessionPreviewModelState,
  fallback?: '.geo.json' | '.bbmodel' | null
): '.geo.json' | '.bbmodel' | null {
  if (pm.fileExt) return pm.fileExt
  const lower = (pm.name ?? '').toLowerCase()
  if (lower.endsWith('.bbmodel')) return '.bbmodel'
  return lower.endsWith('.geo.json') ? '.geo.json' : (fallback ?? null)
}

function buildExternalPreviewState(
  session: EditorSession,
  incoming: SessionPreviewModelState
): SessionPreviewModelState {
  const prev = externalPreviewCache.get(session)
  const rawText = incoming.rawText ?? prev?.rawText
  const contentHash = incoming.contentHash ?? (rawText ? sha256Hex(rawText) : prev?.contentHash)
  const fileExt = inferExternalFileExt(incoming, prev?.fileExt)
  if (rawText && contentHash) {
    externalPreviewCache.set(session, { contentHash, rawText, fileExt })
  }
  const { rawText: _omit, ...rest } = incoming
  return {
    ...rest,
    ...(contentHash ? { contentHash } : {}),
    ...(fileExt ? { fileExt } : {})
  }
}

function normalizePreviewModelUpdate(
  session: EditorSession,
  incoming: SessionPreviewModelState | null
): SessionPreviewModelState | null {
  if (!incoming || incoming.kind !== 'external') {
    externalPreviewCache.delete(session)
    return incoming
  }
  return buildExternalPreviewState(session, incoming)
}

/** 双向同步渲染进程中的预览人偶与挂接道具清单到主进程运行时状态。 */
export async function syncAnimMetaOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: SyncAnimMetaInput
): Promise<Result<SyncAnimMetaResult>> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前编辑器会话类型不支持同步动作元数据', {
      code: 'editor_session_kind_mismatch'
    })
  }
  const rt = ensureModelAnimRuntime(session)
  if (input.previewModel !== undefined) {
    rt.previewModel = normalizePreviewModelUpdate(
      session,
      input.previewModel as SessionPreviewModelState | null
    )
  }
  if (input.attachments !== undefined) {
    rt.attachments = [...(input.attachments as readonly SessionAttachmentState[])]
  }
  if (input.notifyRenderer !== false) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: session.selectedPath,
      highlightPaths: [],
      reason: 'mutate',
      scope: 'sidecar',
      hasDraft: rt.draft !== null
    })
  }
  return ok({
    tabId: session.tabId,
    previewModel: stripExternalPreviewRawText(rt.previewModel),
    attachments: rt.attachments
  })
}
