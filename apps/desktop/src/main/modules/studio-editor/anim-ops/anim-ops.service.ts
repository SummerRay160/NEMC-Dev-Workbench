/** 模型、动作与纹理编辑器用例分支：封装会话守卫、Agent 高语义协同操作与渲染器 RPC 桥接。 */
import { encodeBedrockAnimation, getFormatProfile } from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimEditTimelineInput,
  AnimPoseIkInput,
  JsonUiSceneView,
  RigMetaSaveInput,
  RigMetaSaveResult,
  StudioEditorKind
} from '../../../../shared/dto/studio-editor'
import { importProjectAudioOp, listProjectAudioOp, readProjectAudioOp } from '../audio'
import {
  animDraftApplyOp,
  animDraftDiscardOp,
  animDraftPreviewOp,
  animRenderSheetOp,
  animValidateSaveOp,
  listPreviewRigCandidatesOp,
  loadPreviewRigOp,
  modelCommitOp,
  modelHistoryOp,
  modelLoadOp,
  pickExternalPreviewModelOp,
  resolveModelAnimContext,
  syncAnimMetaOp,
  writeAnimEditResult
} from '../model-anim'
import {
  combatFramesExportOp,
  exportBendGeoOp,
  loadRigMetaOp,
  matchesSidecarSession,
  saveRigMetaOp
} from '../rig-meta'
import {
  broadcastAllWindows,
  createAnimationFileOp,
  createEditorRendererRpc,
  emitSceneChanged,
  isSessionDirty,
  readProjectTextOp,
  saveAnimationFileOp,
  syncMountedAnimOp,
  vanillaPlayerAssetsOp,
  type EditorRuntimeContext,
  type EditorSession
} from '../sessions'
import type { EditorRendererRpcPort } from '../studio-editor.ports'
import type { StudioEditorModelAnimAgentOps, StudioEditorService } from '../studio-editor.types'
import {
  assetSearchTexturesOp,
  assetTexturePreviewsOp,
  textureBindToTabOp,
  textureCommitOp,
  textureHistoryOp,
  textureInspectOp,
  textureSavePngOp
} from '../textures'
import { animInspectOp, buildModelAnimSceneView } from './anim-ops.inspect'
import { animSimulatePhysicsOp } from './anim-ops.physics'
import { solvePoseIkAndCommit } from './anim-ops.pose'
import { animRigConfigOp } from './anim-ops.rig'
import { animOpenOp, animSessionsOp } from './anim-ops.sessions'
import { executeTimelineBatch } from './anim-ops.timeline'

type ModelAnimServiceKeys =
  | 'modelLoad'
  | 'modelCommit'
  | 'modelHistory'
  | 'assetSearchTextures'
  | 'assetTexturePreviews'
  | 'textureInspect'
  | 'textureCommit'
  | 'textureHistory'
  | 'textureSavePng'
  | 'textureBindToTab'
  | 'vanillaPlayerAssets'
  | 'readProjectText'
  | 'combatFramesExport'
  | 'readProjectAudio'
  | 'listProjectAudio'
  | 'importProjectAudio'
  | 'listPreviewRigCandidates'
  | 'loadPreviewRig'
  | 'pickExternalPreviewModel'
  | 'createAnimationFile'
  | 'saveAnimationFile'
  | 'syncMountedAnim'
  | 'rigMetaLoad'
  | 'rigMetaSave'
  | 'exportBendGeo'

export interface KindSessionGuards {
  readonly runWithKind: <T>(
    ctx: EditorRuntimeContext,
    target: { readonly tabId: string; readonly expectedKind: StudioEditorKind },
    fn: (session: EditorSession) => Promise<Result<T>>
  ) => Promise<Result<T>>
  readonly readWithKind: <T>(
    ctx: EditorRuntimeContext,
    target: { readonly tabId: string; readonly expectedKind: StudioEditorKind },
    fn: (session: EditorSession) => Promise<Result<T>> | Result<T>
  ) => Promise<Result<T>>
}

async function finishModelAnimSessionMutation(
  ctx: EditorRuntimeContext,
  s: EditorSession,
  opts: {
    readonly wasDirty: boolean
    readonly reason: 'checkpoint' | 'undo' | 'redo'
    readonly notify?: boolean
  }
): Promise<Result<JsonUiSceneView>> {
  if (opts.notify !== false) {
    emitSceneChanged(ctx, {
      tabId: s.tabId,
      selectedPath: s.selectedPath,
      highlightPaths: [],
      reason: opts.reason,
      scope: 'scene',
      hasDraft: Boolean(s.modelAnimRuntime?.draft)
    })
  }
  if (opts.wasDirty !== isSessionDirty(s)) void broadcastAllWindows(ctx)
  return ok(buildModelAnimSceneView(ctx.sessions.summaryOf(s), s.selectedPath))
}

export async function restoreModelAnimCheckpointOp(
  ctx: EditorRuntimeContext,
  s: EditorSession,
  input: { readonly checkpointId: string; readonly notifyRenderer?: boolean }
): Promise<Result<JsonUiSceneView>> {
  if (!s.checkpoints.some((c) => c.id === input.checkpointId)) {
    return fail('invalid', `检查点不存在：${input.checkpointId}`, {
      code: 'editor_checkpoint_not_found'
    })
  }
  const wasDirty = isSessionDirty(s)
  ctx.sessions.restoreCheckpoint(s.tabId, input.checkpointId)
  return finishModelAnimSessionMutation(ctx, s, {
    wasDirty,
    reason: 'checkpoint',
    notify: input.notifyRenderer
  })
}

export async function stepModelAnimHistoryOp(
  ctx: EditorRuntimeContext,
  s: EditorSession,
  opts: { readonly dir: 'undo' | 'redo'; readonly notifyRenderer?: boolean }
): Promise<Result<JsonUiSceneView>> {
  const wasDirty = isSessionDirty(s)
  if (opts.dir === 'undo') ctx.sessions.undo(s.tabId)
  else ctx.sessions.redo(s.tabId)
  return finishModelAnimSessionMutation(ctx, s, {
    wasDirty,
    reason: opts.dir,
    notify: opts.notifyRenderer
  })
}

async function animPoseIkOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: AnimPoseIkInput
) {
  const target = input.target ?? 'draft'
  const resolved = await resolveModelAnimContext(ctx, session, {
    target,
    clipName: input.clipName,
    requireClip: true
  })
  if (!isOk(resolved)) return resolved
  const v = resolved.value
  if (!v.activeClip || !v.targetSource) {
    return fail('invalid', '未找到可用的动画剪辑', { code: 'studio_anim_clip_not_found' })
  }
  const solved = solvePoseIkAndCommit({
    doc: v.doc,
    clip: v.activeClip,
    rigMeta: v.sidecar.rigMeta,
    stanceBasePose: v.sidecar.stanceBasePose,
    input
  })
  const encoded = encodeBedrockAnimation(
    v.clips.map((c) => (c.name === solved.clip.name ? solved.clip : c)),
    { rawText: v.effectiveAnimText, preserveJsonc: true }
  )
  const summary = writeAnimEditResult(ctx, session, {
    target,
    label: 'PoseIK',
    targetSource: v.targetSource,
    mountedFilePath: v.mountedFilePath,
    liveAnimText: v.liveAnimText,
    nextAnimText: encoded.text
  })
  return ok({
    tabId: session.tabId,
    target,
    clipName: solved.clip.name,
    timeSec: input.timeSec ?? 0,
    solvedBones: solved.solvedBones,
    clampingWarnings: solved.clampingWarnings,
    pelvisDeltaY: solved.pelvisDeltaY,
    summary
  })
}

async function animEditTimelineOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: AnimEditTimelineInput
) {
  const target = input.target ?? 'draft'
  const resolved = await resolveModelAnimContext(ctx, session, {
    target,
    clipName: input.clipName,
    requireClip: true
  })
  if (!isOk(resolved)) return resolved
  const v = resolved.value
  if (!v.activeClip || !v.targetSource) {
    return fail('invalid', '未找到可用的动画剪辑', { code: 'studio_anim_clip_not_found' })
  }
  const order = getFormatProfile(v.doc.formatId).eulerOrder
  const batchRes = executeTimelineBatch(
    { clip: v.activeClip, sidecar: v.sidecar },
    input.steps,
    order
  )
  if (!isOk(batchRes)) return batchRes
  const encoded = encodeBedrockAnimation(
    v.clips.map((c) => (c.name === batchRes.value.clip.name ? batchRes.value.clip : c)),
    { rawText: v.effectiveAnimText, preserveJsonc: true }
  )
  const nextSidecarJson =
    JSON.stringify(batchRes.value.sidecar) !== JSON.stringify(v.sidecar)
      ? `${JSON.stringify(batchRes.value.sidecar, null, 2)}\n`
      : undefined
  const summary = writeAnimEditResult(ctx, session, {
    target,
    label: input.label ?? `Timeline(${input.steps.length})`,
    targetSource: v.targetSource,
    mountedFilePath: v.mountedFilePath,
    liveAnimText: v.liveAnimText,
    nextAnimText: encoded.text,
    ...(nextSidecarJson !== undefined ? { nextSidecarJson } : {})
  })
  return ok({
    tabId: session.tabId,
    target,
    clipName: batchRes.value.clip.name,
    appliedSteps: input.steps.length,
    summary
  })
}

async function saveRigMetaSerializedOp(
  ctx: EditorRuntimeContext,
  input: RigMetaSaveInput
): Promise<Result<RigMetaSaveResult>> {
  const matchingIds = ctx.sessions
    .all()
    .filter((s) =>
      matchesSidecarSession(s, { projectId: input.projectId, sourceKey: input.sourceKey })
    )
    .map((s) => s.tabId)
    .sort()
  let run = (): Promise<Result<RigMetaSaveResult>> => saveRigMetaOp(ctx, input)
  for (const tabId of matchingIds) {
    const prev = run
    run = () => ctx.sessions.serial(tabId, prev)
  }
  return run()
}

function buildAgentOps(
  ctx: EditorRuntimeContext,
  guards: KindSessionGuards,
  rpc: EditorRendererRpcPort
): StudioEditorModelAnimAgentOps {
  const { runWithKind, readWithKind } = guards
  return {
    animDraftPreview: (tabId) =>
      readWithKind(ctx, { tabId, expectedKind: 'model_anim' }, (s) => animDraftPreviewOp(s)),
    animDraftApply: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animDraftApplyOp(ctx, s, input)
      ),
    animDraftDiscard: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animDraftDiscardOp(ctx, s, input.notifyRenderer)
      ),
    animValidateSave: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animValidateSaveOp(ctx, s, input)
      ),
    syncAnimMeta: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        syncAnimMetaOp(ctx, s, input)
      ),
    replyRendererRpc: (reply) => ok({ accepted: rpc.reply(reply) }),
    animSessions: (input) => Promise.resolve(animSessionsOp(ctx, input)),
    animOpen: (input) => animOpenOp(ctx, input),
    animInspect: (input) =>
      readWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animInspectOp(ctx, s, input)
      ),
    animRenderSheet: (input) =>
      readWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animRenderSheetOp(ctx, { session: s, rpc, input })
      ),
    animPoseIk: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animPoseIkOp(ctx, s, input)
      ),
    animSimulatePhysics: (input) =>
      readWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animSimulatePhysicsOp(ctx, { session: s, rpc, input })
      ),
    animEditTimeline: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animEditTimelineOp(ctx, s, input)
      ),
    animRigConfig: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        animRigConfigOp(ctx, s, input)
      )
  }
}

function buildCoreModelAnimOps(
  ctx: EditorRuntimeContext,
  guards: KindSessionGuards
): Pick<StudioEditorService, ModelAnimServiceKeys> {
  const { runWithKind, readWithKind } = guards
  return {
    modelLoad: (tabId) =>
      readWithKind(ctx, { tabId, expectedKind: 'model_anim' }, (s) => modelLoadOp(ctx, s)),
    modelCommit: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        modelCommitOp(ctx, s, input)
      ),
    modelHistory: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        modelHistoryOp(ctx, s, input)
      ),
    assetSearchTextures: (input) => assetSearchTexturesOp(ctx, input),
    assetTexturePreviews: (input) => assetTexturePreviewsOp(ctx, input),
    textureInspect: (tabId) =>
      readWithKind(ctx, { tabId, expectedKind: 'model_anim' }, (s) => textureInspectOp(ctx, s)),
    textureCommit: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        textureCommitOp(ctx, s, input)
      ),
    textureHistory: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        textureHistoryOp(ctx, s, input)
      ),
    textureSavePng: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        textureSavePngOp(ctx, s, input)
      ),
    textureBindToTab: (input) => textureBindToTabOp(ctx, input),
    vanillaPlayerAssets: (projectId) => vanillaPlayerAssetsOp(ctx, projectId),
    readProjectText: (input) => readProjectTextOp(ctx, input),
    combatFramesExport: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        combatFramesExportOp(ctx, s, input)
      ),
    readProjectAudio: (input) => readProjectAudioOp(ctx, input),
    listProjectAudio: (projectId) => listProjectAudioOp(ctx, projectId),
    importProjectAudio: (input) => importProjectAudioOp(ctx, input),
    listPreviewRigCandidates: (projectId) => listPreviewRigCandidatesOp(ctx, projectId),
    loadPreviewRig: (input) => loadPreviewRigOp(ctx, input),
    pickExternalPreviewModel: (windowId) => pickExternalPreviewModelOp(ctx, windowId),
    createAnimationFile: (input) => createAnimationFileOp(ctx, input),
    saveAnimationFile: (input) => saveAnimationFileOp(ctx, input),
    syncMountedAnim: (input) =>
      runWithKind(ctx, { tabId: input.tabId, expectedKind: 'model_anim' }, (s) =>
        syncMountedAnimOp(ctx, s, input)
      ),
    rigMetaLoad: (input) => loadRigMetaOp(ctx, input),
    rigMetaSave: (input) => saveRigMetaSerializedOp(ctx, input),
    exportBendGeo: (input) => exportBendGeoOp(ctx, input)
  }
}

/** 构造模型/动作/纹理编辑器与 Agent 协同相关的全部服务操作。 */
export function createModelAnimOps(ctx: EditorRuntimeContext, guards: KindSessionGuards) {
  const rpc = ctx.deps.rendererRpc ?? createEditorRendererRpc(ctx.deps.windows)
  const agentOps = buildAgentOps(ctx, guards, rpc)
  return {
    ...buildCoreModelAnimOps(ctx, guards),
    modelAnimAgentOps: agentOps,
    disposeModelAnimRpc: () => {
      if (!ctx.deps.rendererRpc) rpc.dispose?.()
    }
  }
}
