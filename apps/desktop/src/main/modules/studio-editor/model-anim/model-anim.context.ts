/** 模型与动作 Agent 核心用例：会话上下文解析与离屏 Contact Sheet 渲染。 */
import {
  decodeBedrockAnimation,
  diagnosePoseKinematics,
  expandSingleSegmentBendRig,
  inferRigPhysicsMeta,
  normalizeRigMeta,
  validateRigSidecarDocument,
  type AnimationClip,
  type RigSidecarDocument,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimRenderSheetInput,
  AnimRenderSheetResult,
  ContactSheetViewAngle,
  RigSidecarSourceKey
} from '../../../../shared/dto/studio-editor'
import { formatRigModelKey, loadRigMetaOp, resolveSessionSourceKey } from '../rig-meta'
import { normalizePathKey, type EditorRuntimeContext, type EditorSession } from '../sessions'
import type { EditorRendererRpcPort } from '../studio-editor.ports'
import { isAnimFilePath, resolveSessionSceneDoc } from './model-anim.scene'
import {
  attachExternalPreviewForRpc,
  ensureModelAnimRuntime,
  getSessionActiveClip
} from './model-anim.virtual'

export { isAnimFilePath }

function resolveAnimTargetSource(session: EditorSession): Result<{
  readonly targetSource: 'session_text' | 'mounted_anim'
  readonly mountedFilePath: string | null
  readonly animText: string
}> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前编辑器会话类型不支持该操作', {
      code: 'editor_session_kind_mismatch'
    })
  }
  if (isAnimFilePath(session.filePath)) {
    return ok({
      targetSource: 'session_text',
      mountedFilePath: null,
      animText: session.currentText
    })
  }
  if (session.mountedAnim) {
    return ok({
      targetSource: 'mounted_anim',
      mountedFilePath: session.mountedAnim.filePath,
      animText: session.mountedAnim.currentText
    })
  }
  return fail('invalid', '当前模型会话尚未挂载动画文件，请先打开或挂载 .animation.json', {
    code: 'studio_anim_no_mounted_clip'
  })
}

function parseSidecarOrDefault(
  sidecarJson: string | null | undefined,
  doc: SceneDocument,
  sourceKey: RigSidecarSourceKey
): RigSidecarDocument {
  if (sidecarJson) {
    try {
      const parsed = validateRigSidecarDocument(JSON.parse(sidecarJson))
      if (parsed.valid) {
        const normalized = normalizeRigMeta(doc, parsed.value.rigMeta)
        return { ...parsed.value, rigMeta: normalized.meta }
      }
    } catch {
      // 损坏的缓存侧车文本回退为重新推断默认骨骼配置
    }
  }
  return {
    version: 1,
    sourceKind: sourceKey.kind,
    modelKey: formatRigModelKey(sourceKey),
    rigMeta: inferRigPhysicsMeta(doc)
  }
}

export interface ResolvedModelAnimContext {
  readonly doc: SceneDocument
  readonly rawDoc: SceneDocument
  readonly sidecar: RigSidecarDocument
  readonly rawSidecar: RigSidecarDocument
  readonly sourceKey: RigSidecarSourceKey
  readonly targetSource: 'session_text' | 'mounted_anim' | 'sidecar_only' | null
  readonly mountedFilePath: string | null
  readonly liveAnimText: string | null
  readonly effectiveAnimText: string
  readonly clips: readonly AnimationClip[]
  readonly activeClip: AnimationClip | null
  readonly hasDraft: boolean
  readonly baseChanged: boolean
}

async function ensureCachedSidecar(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  sourceKey: RigSidecarSourceKey
) {
  if (session.sidecarCurrentText !== undefined) return
  const loadedSide = await loadRigMetaOp(ctx, { projectId: session.projectId, sourceKey })
  if (isOk(loadedSide) && loadedSide.value.found && loadedSide.value.sidecar) {
    const serialized = `${JSON.stringify(loadedSide.value.sidecar, null, 2)}\n`
    session.sidecarSavedText = serialized
    session.sidecarCurrentText = serialized
  }
}

function pickActiveClip(
  clips: readonly AnimationClip[],
  clipName: string | undefined,
  requireClip: boolean
) {
  if (!clipName) return ok(clips[0] ?? null)
  const hit = clips.find((c) => c.name === clipName) ?? null
  if (!hit && requireClip) {
    return fail('invalid', `找不到动画剪辑：${clipName}`, { code: 'studio_anim_clip_not_found' })
  }
  return ok(hit)
}

function isMountedDraftMismatch(
  draft: NonNullable<ReturnType<typeof ensureModelAnimRuntime>['draft']>,
  mountedFilePath: string | null
): boolean {
  if (draft.targetSource !== 'mounted_anim') return false
  if (!draft.mountedFilePath || !mountedFilePath) return true
  return normalizePathKey(draft.mountedFilePath) !== normalizePathKey(mountedFilePath)
}

function readDraftTexts(
  session: EditorSession,
  opts: {
    readonly liveAnimText: string | null
    readonly mountedFilePath: string | null
    readonly target: 'live' | 'draft' | 'auto'
  }
) {
  const draft = ensureModelAnimRuntime(session).draft
  const live = opts.liveAnimText ?? ''
  if (!draft) {
    return {
      effectiveAnimText: live,
      sidecarRaw: session.sidecarCurrentText,
      hasDraft: false,
      baseChanged: false
    }
  }
  const mountedMismatch = isMountedDraftMismatch(draft, opts.mountedFilePath)
  const useDraft = opts.target !== 'live' && !mountedMismatch
  const effectiveAnimText = useDraft ? (draft.draftAnimText ?? live) : live
  const sidecarRaw =
    useDraft && draft.draftSidecarJson ? draft.draftSidecarJson : session.sidecarCurrentText
  const curSide = session.sidecarCurrentText ?? null
  const baseChanged =
    mountedMismatch ||
    draft.baseAnimText !== opts.liveAnimText ||
    (draft.baseSidecarJson ?? null) !== curSide
  return { effectiveAnimText, sidecarRaw, hasDraft: true, baseChanged }
}

function resolveClipSelection(
  clips: readonly AnimationClip[],
  session: EditorSession,
  opts: { readonly explicitName?: string; readonly requireClip: boolean }
) {
  const savedClip = getSessionActiveClip(session)
  const effectiveClipName =
    opts.explicitName ??
    (savedClip && clips.some((c) => c.name === savedClip) ? savedClip : undefined)
  return pickActiveClip(clips, effectiveClipName, opts.requireClip)
}

function applyOptionalBendRig(
  rawDoc: SceneDocument,
  rawSidecar: RigSidecarDocument,
  expandBend: boolean
): { readonly doc: SceneDocument; readonly sidecar: RigSidecarDocument } {
  if (!expandBend || !rawSidecar.bendConfig?.enabled) {
    return { doc: rawDoc, sidecar: rawSidecar }
  }
  const expanded = expandSingleSegmentBendRig(rawDoc, rawSidecar.rigMeta, rawSidecar.bendConfig)
  if (!expanded.applied) return { doc: rawDoc, sidecar: rawSidecar }
  return { doc: expanded.doc, sidecar: { ...rawSidecar, rigMeta: expanded.rigMeta } }
}

export async function resolveModelAnimContext(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts?: {
    readonly target?: 'live' | 'draft' | 'auto'
    readonly clipName?: string
    readonly requireClip?: boolean
    readonly expandBend?: boolean
  }
): Promise<Result<ResolvedModelAnimContext>> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前编辑器会话类型不支持该操作', {
      code: 'editor_session_kind_mismatch'
    })
  }
  const srcRes = resolveAnimTargetSource(session)
  const requireClip = opts?.requireClip !== false
  if (!isOk(srcRes) && requireClip) return srcRes
  const src = isOk(srcRes)
    ? srcRes.value
    : { targetSource: 'sidecar_only' as const, mountedFilePath: null, animText: null }
  const sourceKey = resolveSessionSourceKey(session)
  await ensureCachedSidecar(ctx, session, sourceKey)
  const rawDoc = await resolveSessionSceneDoc(ctx, session)
  const texts = readDraftTexts(session, {
    liveAnimText: src.animText,
    mountedFilePath: src.mountedFilePath,
    target: opts?.target ?? 'auto'
  })
  const rawSidecar = parseSidecarOrDefault(texts.sidecarRaw, rawDoc, sourceKey)
  const { doc, sidecar } = applyOptionalBendRig(rawDoc, rawSidecar, opts?.expandBend !== false)
  const clips = texts.effectiveAnimText.trim()
    ? decodeBedrockAnimation(texts.effectiveAnimText).animations
    : []
  const clipRes = resolveClipSelection(clips, session, {
    explicitName: opts?.clipName,
    requireClip
  })
  if (!isOk(clipRes)) return clipRes
  return ok({
    doc,
    rawDoc,
    sidecar,
    rawSidecar,
    sourceKey,
    targetSource: src.targetSource,
    mountedFilePath: src.mountedFilePath,
    liveAnimText: src.animText,
    effectiveAnimText: texts.effectiveAnimText,
    clips,
    activeClip: clipRes.value,
    hasDraft: texts.hasDraft,
    baseChanged: texts.baseChanged
  })
}

function defaultTimestampsForClip(clip: AnimationClip): number[] {
  const len = Math.max(0.1, clip.length)
  return [0, 0.33, 0.67, 1].map((r) => Number((len * r).toFixed(3)))
}

function resolveSheetTimestamps(input: AnimRenderSheetInput, clip: AnimationClip | null): number[] {
  if (input.timestamps?.length) return [...input.timestamps]
  return clip ? defaultTimestampsForClip(clip) : [0]
}

function buildSheetSnapshotValue(
  current: EditorSession,
  resolved: ResolvedModelAnimContext,
  input: AnimRenderSheetInput
) {
  const clip = resolved.activeClip
  const timestamps = resolveSheetTimestamps(input, clip)
  const views: ContactSheetViewAngle[] = input.views?.length
    ? [...input.views]
    : ['three_quarter', 'front', 'side']
  const diagnosticsByTime = timestamps.map((timeSec) =>
    diagnosePoseKinematics({
      doc: resolved.doc,
      ...(clip ? { clip } : { poses: new Map() }),
      timeSec,
      rigMeta: resolved.sidecar.rigMeta,
      stanceBasePose: resolved.sidecar.stanceBasePose
    })
  )
  const rt = ensureModelAnimRuntime(current)
  return {
    resolved,
    clipName: clip?.name ?? '',
    timestamps,
    views,
    diagnosticsByTime,
    rt,
    targetMode: input.target ?? (rt.draft ? ('overlay' as const) : ('live' as const))
  }
}

async function prepareRenderSheetSnapshot(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: AnimRenderSheetInput
) {
  return ctx.sessions.serial(session.tabId, async () => {
    const current = ctx.sessions.get(session.tabId)
    if (!current) return fail('invalid', '会话已关闭', { code: 'editor_tab_not_found' })
    const mode = input.target === 'draft' ? 'draft' : input.target === 'live' ? 'live' : 'auto'
    const resolved = await resolveModelAnimContext(ctx, current, {
      target: mode,
      clipName: input.clipName,
      requireClip: Boolean(input.clipName)
    })
    if (!isOk(resolved)) return resolved
    if (!resolved.value.activeClip && resolved.value.targetSource !== 'sidecar_only') {
      return fail('invalid', '未找到可用的动画剪辑', { code: 'studio_anim_clip_not_found' })
    }
    return ok(buildSheetSnapshotValue(current, resolved.value, input))
  })
}

function summarizeSheetIssues(
  diagnosticsByTime: readonly ReturnType<typeof diagnosePoseKinematics>[]
): string[] {
  const out: string[] = []
  for (const d of diagnosticsByTime) {
    if (!d.comDiagnostics.balanced) {
      out.push(`t=${d.timeSec}s 重心超出足部支撑多边形 (margin=${d.supportMarginPx})`)
    }
    if (d.jointLimitViolations.length > 0) {
      out.push(`t=${d.timeSec}s 存在 ${d.jointLimitViolations.length} 处关节限位越界`)
    }
  }
  return out
}

async function invokeRenderSheetRpc(
  ctx: EditorRuntimeContext,
  opts: {
    readonly tabId: string
    readonly rpc: EditorRendererRpcPort
    readonly input: AnimRenderSheetInput
    readonly snap: ReturnType<typeof buildSheetSnapshotValue>
  }
) {
  const { tabId, rpc, input, snap } = opts
  const currentSession = ctx.sessions.get(tabId)
  if (!currentSession) {
    return fail('invalid', '会话已关闭', { code: 'editor_tab_not_found' })
  }
  const currentWin = ctx.windows.windowOfTab(tabId)
  if (!currentWin) {
    return fail('invalid', '渲染器窗口或 RPC 不可用，无法生成 Contact Sheet', {
      code: 'editor_renderer_unavailable'
    })
  }
  const { resolved, clipName, timestamps, views, rt, targetMode } = snap
  return rpc.request({
    windowId: currentWin.windowId,
    tabId,
    method: 'model-anim:render-contact-sheet',
    params: {
      tabId,
      clipName,
      targetMode,
      animText: resolved.liveAnimText,
      draftAnimText: rt.draft?.draftAnimText ?? null,
      sidecarJson: currentSession.sidecarCurrentText ?? null,
      draftSidecarJson: rt.draft?.draftSidecarJson ?? null,
      timestamps,
      views,
      cellWidth: input.cellWidth ?? 256,
      cellHeight: input.cellHeight ?? 256,
      showGuides: input.showGuides !== false,
      previewModel: attachExternalPreviewForRpc(currentSession, rt.previewModel),
      attachments: rt.attachments
    }
  })
}

/** 调度渲染器离屏 FBO 生成多时刻×多视角 Contact Sheet PNG 并附数值运动学诊断。 */
export async function animRenderSheetOp(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly rpc?: EditorRendererRpcPort
    readonly input: AnimRenderSheetInput
  }
): Promise<Result<AnimRenderSheetResult>> {
  const { session, rpc, input } = opts
  const win = ctx.windows.windowOfTab(session.tabId)
  if (!win || !rpc) {
    return fail('invalid', '渲染器窗口或 RPC 不可用，无法生成 Contact Sheet', {
      code: 'editor_renderer_unavailable'
    })
  }
  const snap = await prepareRenderSheetSnapshot(ctx, session, input)
  if (!isOk(snap)) return snap
  const rpcRes = await invokeRenderSheetRpc(ctx, {
    tabId: session.tabId,
    rpc,
    input,
    snap: snap.value
  })
  if (!isOk(rpcRes)) return rpcRes
  const { clipName, timestamps, views, diagnosticsByTime, targetMode } = snap.value
  return ok({
    tabId: session.tabId,
    clipName,
    target: targetMode,
    timestamps,
    views,
    pngBase64: rpcRes.value.pngBase64,
    width: rpcRes.value.width,
    height: rpcRes.value.height,
    cellCount: rpcRes.value.cellCount,
    diagnosticsByTime: diagnosticsByTime as unknown as Record<string, unknown>[],
    summaryIssues: summarizeSheetIssues(diagnosticsByTime)
  })
}
