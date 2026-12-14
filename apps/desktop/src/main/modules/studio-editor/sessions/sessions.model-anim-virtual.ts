/** 内置虚拟人偶（builtin://steve|alex）会话加载、只读写盘守卫与运行时元数据同步。 */
import { buildProceduralPlayerRigDocument, encodeBedrockGeo } from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  ModelAssetTextureBinding,
  ModelLoadResult,
  SessionAttachmentState,
  SessionPreviewModelState,
  SyncAnimMetaInput,
  SyncAnimMetaResult
} from '../../../../shared/dto/studio-editor'
import { emitSceneChanged } from './sessions.draft'
import {
  isVirtualBuiltinPath,
  parseVirtualBuiltinVariant,
  virtualBuiltinPath
} from './sessions.model-anim-path'
import { vanillaPlayerAssetsOp } from './sessions.open'
import { isSessionDirty, type EditorSession } from './sessions.registry'
import { broadcastAllWindows, type EditorRuntimeContext } from './sessions.state'

export { isVirtualBuiltinPath, parseVirtualBuiltinVariant }

export type MutableModelAnimRuntime = {
  -readonly [K in keyof NonNullable<EditorSession['modelAnimRuntime']>]: NonNullable<
    EditorSession['modelAnimRuntime']
  >[K]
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

/** 为内置虚拟人偶会话构建程序化模型载荷，不触碰磁盘。 */
export async function loadVirtualBuiltinModelOp(
  ctx: EditorRuntimeContext,
  session: EditorSession
): Promise<Result<ModelLoadResult>> {
  const variant =
    parseVirtualBuiltinVariant(session.filePath) ??
    session.modelAnimRuntime?.virtualSource?.variant ??
    'steve'
  const doc = buildProceduralPlayerRigDocument(variant)
  const encoded = encodeBedrockGeo(doc)
  const textures = await resolveBuiltinSkinBindings(ctx, session.projectId, variant)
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
    context: {
      formatFlavor: 'bedrock',
      resolvedModelPath: session.filePath,
      resolvedModelText: encoded.text,
      textures,
      animations: [],
      controllers: [],
      entities: []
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
  if (input.focus !== false) ctx.deps.windows.open(input.windowId)
  await broadcastAllWindows(ctx)
  return ok(session)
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
    rt.previewModel = input.previewModel as SessionPreviewModelState | null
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
    previewModel: rt.previewModel,
    attachments: rt.attachments
  })
}

interface ModelAnimExtraSnapshot {
  readonly mountedAnimText: string | null
  readonly rigSidecarJson: string | null | undefined
}

const checkpointExtras = new WeakMap<EditorSession, Map<string, ModelAnimExtraSnapshot>>()
const undoExtras = new WeakMap<EditorSession, ModelAnimExtraSnapshot[]>()
const redoExtras = new WeakMap<EditorSession, ModelAnimExtraSnapshot[]>()
const activeClipBySession = new WeakMap<EditorSession, string>()

export function getSessionActiveClip(session: EditorSession): string | undefined {
  return activeClipBySession.get(session)
}

export function setSessionActiveClip(session: EditorSession, clipName: string): void {
  activeClipBySession.set(session, clipName)
}

function captureExtra(session: EditorSession): ModelAnimExtraSnapshot {
  return {
    mountedAnimText: session.mountedAnim?.currentText ?? null,
    rigSidecarJson: session.sidecarCurrentText
  }
}

function applyExtra(session: EditorSession, snap: ModelAnimExtraSnapshot): void {
  if (session.mountedAnim && snap.mountedAnimText !== null) {
    session.mountedAnim.currentText = snap.mountedAnimText
  }
  session.sidecarCurrentText = snap.rigSidecarJson
}

const MAX_EXTRA_HISTORY = 50
const MAX_EXTRA_CHARS = 4_000_000
const MIN_EXTRA_KEEP = 5

export function pushModelAnimUndoSnapshot(session: EditorSession): void {
  const stack = undoExtras.get(session) ?? []
  stack.push(captureExtra(session))
  while (stack.length > MAX_EXTRA_HISTORY) stack.shift()
  let totalChars = stack.reduce(
    (sum, e) => sum + (e.mountedAnimText?.length ?? 0) + (e.rigSidecarJson?.length ?? 0),
    0
  )
  while (stack.length > MIN_EXTRA_KEEP && totalChars > MAX_EXTRA_CHARS) {
    const popped = stack.shift()
    totalChars -= (popped?.mountedAnimText?.length ?? 0) + (popped?.rigSidecarJson?.length ?? 0)
  }
  undoExtras.set(session, stack)
  redoExtras.set(session, [])
}

export function recordModelAnimCheckpointExtra(session: EditorSession, checkpointId: string): void {
  if (session.kind !== 'model_anim') return
  const map = checkpointExtras.get(session) ?? new Map<string, ModelAnimExtraSnapshot>()
  map.set(checkpointId, captureExtra(session))
  const aliveIds = new Set(session.checkpoints.map((c) => c.id))
  for (const id of [...map.keys()]) {
    if (!aliveIds.has(id)) map.delete(id)
  }
  checkpointExtras.set(session, map)
}

export function restoreModelAnimCheckpointExtra(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  checkpointId: string
): boolean {
  const extra = checkpointExtras.get(session)?.get(checkpointId)
  if (!extra) return false
  pushModelAnimUndoSnapshot(session)
  ctx.sessions.restoreCheckpoint(session.tabId, checkpointId)
  applyExtra(session, extra)
  return true
}

export function stepModelAnimHistoryExtra(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  dir: 'undo' | 'redo'
): void {
  const isUndo = dir === 'undo'
  const from = (isUndo ? undoExtras.get(session) : redoExtras.get(session)) ?? []
  const to = (isUndo ? redoExtras.get(session) : undoExtras.get(session)) ?? []
  const snap = from.pop()
  if (snap) {
    to.push(captureExtra(session))
    undoExtras.set(session, isUndo ? from : to)
    redoExtras.set(session, isUndo ? to : from)
  }
  if (isUndo) ctx.sessions.undo(session.tabId)
  else ctx.sessions.redo(session.tabId)
  if (snap) applyExtra(session, snap)
}
