/** 模型与动作草稿提案、Live/Draft 差异比对与原子应用/丢弃操作。 */
import { randomBytes } from 'node:crypto'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  ModelAnimDraftApplyInput,
  ModelAnimDraftApplyResult,
  ModelAnimDraftComparison,
  ModelAnimDraftDiscardResult,
  ModelAnimDraftPayload,
  ModelAnimDraftSummary
} from '../../../../shared/dto/studio-editor'
import {
  broadcastAllWindows,
  emitSceneChanged,
  isSessionDirty,
  normalizePathKey,
  type EditorRuntimeContext,
  type EditorSession
} from '../sessions'
import { computeModelAnimDraftDiff } from './model-anim.diff'
import { ensureModelAnimRuntime } from './model-anim.virtual'

function applyAnimLiveText(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts: {
    readonly targetSource: 'session_text' | 'mounted_anim' | 'sidecar_only'
    readonly nextAnimText: string | null
    readonly nextSidecarJson?: string | null
  }
): void {
  const nextText =
    opts.targetSource === 'session_text' && opts.nextAnimText !== null
      ? opts.nextAnimText
      : session.currentText
  const extras = {
    ...(opts.nextSidecarJson !== undefined ? { sidecarText: opts.nextSidecarJson } : {}),
    ...(opts.targetSource === 'mounted_anim' && opts.nextAnimText !== null && session.mountedAnim
      ? { mountedAnimText: opts.nextAnimText }
      : {})
  }
  ctx.sessions.pushModelAnimSnapshot(session.tabId, {
    text: nextText,
    selectedPath: session.selectedPath,
    extras
  })
}

interface AnimWriteOpts {
  readonly target: 'draft' | 'live'
  readonly label: string
  readonly targetSource: 'session_text' | 'mounted_anim' | 'sidecar_only'
  readonly mountedFilePath: string | null
  readonly liveAnimText: string | null
  readonly nextAnimText: string | null
  readonly nextSidecarJson?: string | null
  readonly notes?: string
}

function isSameMountedPath(a: string | null, b: string | null): boolean {
  if (!a || !b) return a === b
  return normalizePathKey(a) === normalizePathKey(b)
}

function isSameDraftTarget(existing: ModelAnimDraftPayload, opts: AnimWriteOpts): boolean {
  if (existing.targetSource !== opts.targetSource) return false
  if (opts.targetSource !== 'mounted_anim') return true
  return isSameMountedPath(existing.mountedFilePath, opts.mountedFilePath)
}

function hasMountedTargetMismatch(draft: ModelAnimDraftPayload, session: EditorSession): boolean {
  if (draft.targetSource !== 'mounted_anim') return false
  return (
    !session.mountedAnim || !isSameMountedPath(draft.mountedFilePath, session.mountedAnim.filePath)
  )
}

function resolveDraftBase(
  existing: ModelAnimDraftPayload | null,
  session: EditorSession,
  opts: AnimWriteOpts
) {
  const reusable = existing && isSameDraftTarget(existing, opts) ? existing : null
  const baseAnimText = reusable ? reusable.baseAnimText : opts.liveAnimText
  const baseSidecarJson = reusable ? reusable.baseSidecarJson : (session.sidecarCurrentText ?? null)
  const fallbackSidecar = reusable ? reusable.draftSidecarJson : baseSidecarJson
  const draftSidecarJson =
    opts.nextSidecarJson !== undefined ? opts.nextSidecarJson : fallbackSidecar
  return { reusable, baseAnimText, baseSidecarJson, draftSidecarJson }
}

function upsertDraftEdit(ctx: EditorRuntimeContext, session: EditorSession, opts: AnimWriteOpts) {
  const rt = ensureModelAnimRuntime(session)
  const existing = rt.draft
  const { reusable, baseAnimText, baseSidecarJson, draftSidecarJson } = resolveDraftBase(
    existing,
    session,
    opts
  )
  const draftAnimText =
    opts.targetSource === 'sidecar_only'
      ? null
      : (opts.nextAnimText ?? reusable?.draftAnimText ?? null)
  const { summary } = computeModelAnimDraftDiff({
    baseAnimText,
    draftAnimText,
    baseSidecarJson,
    draftSidecarJson,
    notes: opts.notes
  })
  const payload: ModelAnimDraftPayload = {
    draftId: reusable?.draftId ?? `anim_dr_${randomBytes(4).toString('hex')}`,
    createdAt: reusable?.createdAt ?? Date.now(),
    label: reusable?.label ?? opts.label,
    targetSource: opts.targetSource,
    mountedFilePath: opts.mountedFilePath,
    baseAnimText,
    draftAnimText,
    baseSidecarJson,
    draftSidecarJson,
    summary
  }
  rt.draft = payload
  emitSceneChanged(ctx, {
    tabId: session.tabId,
    selectedPath: session.selectedPath,
    highlightPaths: [],
    reason: 'draft',
    scope: 'draft',
    hasDraft: true
  })
  if (!existing) void broadcastAllWindows(ctx)
  return summary
}

export function writeAnimEditResult(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts: AnimWriteOpts
): ModelAnimDraftSummary | null {
  if (opts.target === 'draft') return upsertDraftEdit(ctx, session, opts)
  const rt = ensureModelAnimRuntime(session)
  const wasDirty = isSessionDirty(session)
  applyAnimLiveText(ctx, session, opts)
  emitSceneChanged(ctx, {
    tabId: session.tabId,
    selectedPath: session.selectedPath,
    highlightPaths: [],
    reason: 'mutate',
    scope: 'scene',
    hasDraft: rt.draft !== null
  })
  if (wasDirty !== isSessionDirty(session)) void broadcastAllWindows(ctx)
  return null
}

const EMPTY_COMPARISON = {
  hasDraft: false,
  draftId: null,
  draftLabel: null,
  createdAt: null,
  baseChanged: false,
  targetSource: null,
  mountedFilePath: null,
  baseAnimText: null,
  draftAnimText: null,
  baseSidecarJson: null,
  draftSidecarJson: null,
  summary: null,
  diffs: []
} as const

function resolveLiveAnimForDraft(
  draft: ModelAnimDraftPayload,
  session: EditorSession
): string | null {
  if (draft.targetSource === 'sidecar_only') return null
  if (draft.targetSource === 'mounted_anim') return session.mountedAnim?.currentText ?? ''
  return session.currentText
}

/** 查询当前 model_anim 会话草稿与实时画布的逐骨骼差异对照。 */
export function animDraftPreviewOp(session: EditorSession): Result<ModelAnimDraftComparison> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前编辑器会话类型不支持该操作', {
      code: 'editor_session_kind_mismatch'
    })
  }
  const draft = session.modelAnimRuntime?.draft ?? null
  if (!draft) return ok({ tabId: session.tabId, ...EMPTY_COMPARISON })
  const liveAnim = resolveLiveAnimForDraft(draft, session)
  const baseChanged =
    hasMountedTargetMismatch(draft, session) ||
    draft.baseAnimText !== liveAnim ||
    (draft.baseSidecarJson ?? null) !== (session.sidecarCurrentText ?? null)
  const { summary, diffs } = computeModelAnimDraftDiff({
    baseAnimText: draft.baseAnimText,
    draftAnimText: draft.draftAnimText,
    baseSidecarJson: draft.baseSidecarJson,
    draftSidecarJson: draft.draftSidecarJson
  })
  return ok({
    tabId: session.tabId,
    hasDraft: true,
    draftId: draft.draftId,
    draftLabel: draft.label,
    createdAt: draft.createdAt,
    baseChanged,
    targetSource: draft.targetSource,
    mountedFilePath: draft.mountedFilePath,
    baseAnimText: draft.baseAnimText,
    draftAnimText: draft.draftAnimText,
    baseSidecarJson: draft.baseSidecarJson,
    draftSidecarJson: draft.draftSidecarJson,
    summary,
    diffs
  })
}

/** 将 model_anim 草稿原子应用到实时会话并压入撤销栈。 */
export async function animDraftApplyOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: ModelAnimDraftApplyInput
): Promise<Result<ModelAnimDraftApplyResult>> {
  const preview = animDraftPreviewOp(session)
  if (!isOk(preview)) return preview
  const rt = ensureModelAnimRuntime(session)
  const draft = rt.draft
  if (!draft) {
    return fail('invalid', '当前会话没有待应用的草稿提案', { code: 'editor_draft_not_found' })
  }
  if (hasMountedTargetMismatch(draft, session)) {
    return fail('invalid', '草稿绑定的挂载动画路径已切换，禁止应用到不同目标文件，请先丢弃草稿', {
      code: 'studio_anim_draft_target_mismatch'
    })
  }
  if (preview.value.baseChanged && !input.overwrite) {
    return fail('invalid', '草稿创建后实时动画已变更，请确认 overwrite=true 覆盖或先丢弃草稿', {
      code: 'studio_anim_draft_base_changed'
    })
  }
  applyAnimLiveText(ctx, session, {
    targetSource: draft.targetSource,
    nextAnimText: draft.draftAnimText,
    ...(draft.draftSidecarJson !== null ? { nextSidecarJson: draft.draftSidecarJson } : {})
  })
  const sidecarApplied =
    draft.draftSidecarJson !== null && draft.draftSidecarJson !== draft.baseSidecarJson
  rt.draft = null
  if (input.notifyRenderer !== false) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: session.selectedPath,
      highlightPaths: [],
      reason: 'draft_applied',
      scope: draft.targetSource === 'sidecar_only' ? 'sidecar' : 'scene',
      hasDraft: false
    })
  }
  await broadcastAllWindows(ctx)
  return ok({
    tabId: session.tabId,
    applied: true,
    targetSource: draft.targetSource,
    filePath: draft.mountedFilePath ?? session.filePath,
    text: draft.draftAnimText,
    sidecarApplied,
    dirty: isSessionDirty(session),
    canUndo: session.undoStack.length > 0,
    canRedo: session.redoStack.length > 0,
    undoCount: session.undoStack.length
  })
}

/** 丢弃当前 model_anim 草稿提案并通知视口清理叠影。 */
export async function animDraftDiscardOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  notifyRenderer = true
): Promise<Result<ModelAnimDraftDiscardResult>> {
  if (session.kind !== 'model_anim') {
    return fail('invalid', '当前编辑器会话类型不支持该操作', {
      code: 'editor_session_kind_mismatch'
    })
  }
  const rt = ensureModelAnimRuntime(session)
  if (!rt.draft) return ok({ tabId: session.tabId, discarded: false })
  rt.draft = null
  if (notifyRenderer) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: session.selectedPath,
      highlightPaths: [],
      reason: 'draft_discarded',
      scope: 'draft',
      hasDraft: false
    })
  }
  await broadcastAllWindows(ctx)
  return ok({ tabId: session.tabId, discarded: true })
}
