/** 模型与动作导出兼容性校验、待写入文件清点、宿主挂载/Sidecar 写盘与 confirmSave 原子落盘用例。 */
import { stat } from 'node:fs/promises'
import {
  decodeBedrockAnimation,
  diagnoseClipBoneMatch,
  diagnoseClipExportCompatibility,
  validateCombatFrames,
  validateRigSidecarDocument,
  type AnimationClip,
  type RigSidecarDocument,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AnimExportTargetPlatform,
  AnimValidateSaveInput,
  AnimValidateSaveResult,
  AnimValidationIssue
} from '../../../../shared/dto/studio-editor'
import { writeAtomically } from '../../../infra/json-store'
import { resolveRigSidecarPath, resolveSessionSourceKey, saveRigMetaOp } from '../rig-meta'
import {
  broadcastAllWindows,
  emitSceneChanged,
  isVirtualBuiltinPath,
  saveAnimationFileOp,
  type EditorRuntimeContext,
  type EditorSession,
  type ModelAnimHostSaveHooks
} from '../sessions'
import { resolveModelAnimContext, type ResolvedModelAnimContext } from './model-anim.context'
import { animDraftApplyOp } from './model-anim.draft'
import { ensureModelAnimRuntime, guardBuiltinGeometrySave } from './model-anim.virtual'

function collectClipValidationIssues(
  clip: AnimationClip,
  opts: {
    readonly doc: SceneDocument
    readonly sidecar: RigSidecarDocument
    readonly targets: readonly ('bedrock_6' | 'geckolib4' | 'pal')[]
  },
  issues: AnimValidationIssue[]
): void {
  for (const t of opts.targets) {
    for (const d of diagnoseClipExportCompatibility(clip, t, opts.doc)) {
      issues.push({
        severity: d.severity,
        code: d.code,
        message: d.message,
        clipName: clip.name,
        ...(d.path ? { boneName: d.path } : {})
      })
    }
  }
  if (diagnoseClipBoneMatch(opts.doc, clip).missingCount > 0) {
    issues.push({
      severity: 'warning',
      code: 'anim_missing_rig_bones',
      message: `剪辑 ${clip.name} 存在未匹配到模型骨骼的轨道`,
      clipName: clip.name
    })
  }
  for (const cfIssue of validateCombatFrames(opts.sidecar.combatFramesByClip?.[clip.name] ?? [])) {
    issues.push({
      severity: 'error',
      code: 'editor_combat_frame_invalid',
      message: cfIssue.message,
      clipName: clip.name
    })
  }
}

export function buildValidationIssues(opts: {
  readonly doc: SceneDocument
  readonly animText: string
  readonly sidecar: RigSidecarDocument
  readonly targetPlatform: AnimExportTargetPlatform
}): AnimValidationIssue[] {
  const issues: AnimValidationIssue[] = []
  const dec = opts.animText.trim()
    ? decodeBedrockAnimation(opts.animText)
    : { animations: [], diagnostics: [] }
  for (const d of dec.diagnostics) {
    issues.push({ severity: d.severity, code: d.code, message: d.message })
  }
  const sideValid = validateRigSidecarDocument(opts.sidecar)
  if (!sideValid.valid) {
    for (const msg of sideValid.errors) {
      issues.push({ severity: 'error', code: 'invalid_rig_sidecar', message: msg })
    }
  }
  const platformMap: Record<
    Exclude<AnimExportTargetPlatform, 'all'>,
    'bedrock_6' | 'geckolib4' | 'pal'
  > = {
    bedrock: 'bedrock_6',
    geckolib4: 'geckolib4',
    player_animator: 'pal'
  }
  const targets =
    opts.targetPlatform === 'all'
      ? (['bedrock_6', 'geckolib4', 'pal'] as const)
      : [platformMap[opts.targetPlatform]]
  for (const clip of dec.animations) {
    collectClipValidationIssues(clip, { doc: opts.doc, sidecar: opts.sidecar, targets }, issues)
  }
  return issues
}

async function resolveSidecarWritePath(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly v: ResolvedModelAnimContext
    readonly includeDraft: boolean
  }
): Promise<string | null> {
  const { session, v, includeDraft } = opts
  const projRes = await ctx.deps.projectOf(session.projectId)
  if (!isOk(projRes)) return null
  const sidePath = resolveRigSidecarPath(projRes.value.dir, v.sourceKey)
  if (!isOk(sidePath)) return null
  const draftSidecar = includeDraft
    ? ensureModelAnimRuntime(session).draft?.draftSidecarJson
    : undefined
  const effectiveSidecar = draftSidecar ?? session.sidecarCurrentText
  const changed = effectiveSidecar !== undefined && effectiveSidecar !== session.sidecarSavedText
  if (changed) return sidePath.value.filePath
  const existing = await stat(sidePath.value.filePath).catch(() => null)
  return existing ? sidePath.value.filePath : null
}

async function collectFilesToWrite(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly v: ResolvedModelAnimContext
    readonly includeDraft: boolean
  }
): Promise<string[]> {
  const { session, v } = opts
  const files: string[] = []
  if (v.targetSource === 'mounted_anim' && session.mountedAnim) {
    files.push(session.mountedAnim.filePath)
  } else if (v.targetSource === 'session_text' && !isVirtualBuiltinPath(session.filePath)) {
    files.push(session.filePath)
  }
  const sidecarFile = await resolveSidecarWritePath(ctx, opts)
  if (sidecarFile) files.push(sidecarFile)
  return files
}

async function writePrimaryAnimationOrHost(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  isMountedAnim: boolean
): Promise<Result<void>> {
  if (isMountedAnim && session.mountedAnim) {
    const savedAnim = await saveAnimationFileOp(ctx, {
      projectId: session.projectId,
      filePath: session.mountedAnim.filePath,
      text: session.mountedAnim.currentText,
      hostTabId: session.tabId
    })
    return isOk(savedAnim) ? ok(undefined) : savedAnim
  }
  ctx.deps.watcher.markSelfWrite(session.filePath)
  await writeAtomically(session.filePath, session.currentText)
  ctx.sessions.markSaved(session.tabId, session.currentText)
  return ok(undefined)
}

function resolveCanonicalSidecarToSave(
  session: EditorSession,
  fallback: RigSidecarDocument
): RigSidecarDocument {
  if (!session.sidecarCurrentText) return fallback
  try {
    const parsed = validateRigSidecarDocument(JSON.parse(session.sidecarCurrentText))
    if (parsed.valid) return parsed.value
  } catch {
    // 损坏的缓存侧车文本回退为解析上下文中的未展开侧车快照
  }
  return fallback
}

async function persistSidecarOnSave(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  v: ResolvedModelAnimContext
): Promise<Result<void>> {
  if (!session.sidecarCurrentText) return ok(undefined)
  const canonicalSidecar = resolveCanonicalSidecarToSave(session, v.rawSidecar)
  const savedSide = await saveRigMetaOp(ctx, {
    projectId: session.projectId,
    sourceKey: v.sourceKey,
    sidecar: canonicalSidecar
  })
  if (!isOk(savedSide)) return savedSide
  if (savedSide.value.saved) session.sidecarSavedText = session.sidecarCurrentText
  return ok(undefined)
}

async function commitValidatedSave(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly v: ResolvedModelAnimContext
    readonly includeDraft: boolean
    readonly overwrite: boolean
  }
): Promise<Result<void>> {
  const { session, v, includeDraft, overwrite } = opts
  const isMountedAnim = v.targetSource === 'mounted_anim' && Boolean(session.mountedAnim)
  if (!isMountedAnim) {
    const roGuard = guardBuiltinGeometrySave(session)
    if (!isOk(roGuard)) return roGuard
  }
  if (v.hasDraft && includeDraft) {
    const applied = await animDraftApplyOp(ctx, session, {
      tabId: session.tabId,
      overwrite,
      notifyRenderer: true
    })
    if (!isOk(applied)) return applied
  }
  if (
    v.targetSource !== 'sidecar_only' &&
    (isMountedAnim || !isVirtualBuiltinPath(session.filePath))
  ) {
    const writeRes = await writePrimaryAnimationOrHost(ctx, session, isMountedAnim)
    if (!isOk(writeRes)) return writeRes
  }
  return persistSidecarOnSave(ctx, session, v)
}

async function performSaveAndBroadcast(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly v: ResolvedModelAnimContext
    readonly input: AnimValidateSaveInput
    readonly filesToWrite: string[]
    readonly issues: AnimValidationIssue[]
  }
): Promise<Result<AnimValidateSaveResult>> {
  const saved = await commitValidatedSave(ctx, {
    session: opts.session,
    v: opts.v,
    includeDraft: Boolean(opts.input.includeDraft),
    overwrite: Boolean(opts.input.overwrite)
  })
  if (!isOk(saved)) return saved
  emitSceneChanged(ctx, {
    tabId: opts.session.tabId,
    selectedPath: opts.session.selectedPath,
    highlightPaths: [],
    reason: 'reload',
    scope: 'scene',
    hasDraft: false
  })
  await broadcastAllWindows(ctx)
  return ok({
    tabId: opts.session.tabId,
    validated: true,
    readyToSave: true,
    saved: true,
    pendingDraft: false,
    filesToWrite: opts.filesToWrite,
    issues: opts.issues,
    mcdkReloadTriggered: false
  })
}

function collectValidationReport(
  session: EditorSession,
  v: ResolvedModelAnimContext,
  input: AnimValidateSaveInput
) {
  const isReadonlyTarget =
    v.targetSource !== 'mounted_anim' && isVirtualBuiltinPath(session.filePath)
  const issues = buildValidationIssues({
    doc: v.doc,
    animText: v.effectiveAnimText,
    sidecar: v.sidecar,
    targetPlatform: input.targetPlatform ?? 'bedrock'
  })
  if (isReadonlyTarget) {
    issues.push({
      severity: 'error',
      code: 'studio_anim_builtin_readonly',
      message: '内置人偶几何体为只读且未挂载外部动画文件，无法保存到磁盘'
    })
  }
  return { isReadonlyTarget, issues, hasErrors: issues.some((i) => i.severity === 'error') }
}

/** 执行 Bedrock/Java 兼容性校验；仅当 confirmSave=true 且无阻塞错误时原子写盘。 */
export async function animValidateSaveOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: AnimValidateSaveInput
): Promise<Result<AnimValidateSaveResult>> {
  const resolved = await resolveModelAnimContext(ctx, session, {
    target: input.includeDraft ? 'auto' : 'live',
    requireClip: false
  })
  if (!isOk(resolved)) return resolved
  const v = resolved.value
  if (input.confirmSave && v.hasDraft && !input.includeDraft) {
    return fail('invalid', '存在未应用的草稿提案，请先应用或传 includeDraft=true 再保存', {
      code: 'studio_anim_pending_draft_unapplied'
    })
  }
  const { isReadonlyTarget, issues, hasErrors } = collectValidationReport(session, v, input)
  const filesToWrite = await collectFilesToWrite(ctx, {
    session,
    v,
    includeDraft: Boolean(input.includeDraft)
  })
  if (!input.confirmSave) {
    return ok({
      tabId: session.tabId,
      validated: true,
      readyToSave: !hasErrors,
      saved: false,
      pendingDraft: v.hasDraft,
      filesToWrite,
      issues,
      mcdkReloadTriggered: false
    })
  }
  if (isReadonlyTarget) return guardBuiltinGeometrySave(session)
  if (hasErrors) {
    return fail('invalid', issues.find((i) => i.severity === 'error')?.message ?? '校验失败', {
      code: 'studio_anim_validation_failed'
    })
  }
  return performSaveAndBroadcast(ctx, { session, v, input, filesToWrite, issues })
}

async function saveMountedAnimIfDirty(
  ctx: EditorRuntimeContext,
  session: EditorSession
): Promise<Result<boolean>> {
  const m = session.mountedAnim
  if (!m || m.currentText === m.savedText) return ok(false)
  const res = await saveAnimationFileOp(ctx, {
    projectId: session.projectId,
    filePath: m.filePath,
    text: m.currentText,
    hostTabId: session.tabId
  })
  return isOk(res) ? ok(true) : res
}

async function saveModelAnimSidecarIfDirty(
  ctx: EditorRuntimeContext,
  session: EditorSession
): Promise<Result<boolean>> {
  if (
    session.kind !== 'model_anim' ||
    session.sidecarCurrentText === undefined ||
    session.sidecarCurrentText === null ||
    session.sidecarCurrentText === session.sidecarSavedText
  ) {
    return ok(false)
  }
  const parsed = validateRigSidecarDocument(JSON.parse(session.sidecarCurrentText))
  if (!parsed.valid) {
    return fail('invalid', parsed.errors[0] ?? '骨骼 Sidecar 校验失败', {
      code: 'invalid_rig_sidecar'
    })
  }
  const saved = await saveRigMetaOp(ctx, {
    projectId: session.projectId,
    sourceKey: resolveSessionSourceKey(session),
    sidecar: parsed.value
  })
  if (!isOk(saved)) return saved
  if (saved.value.saved) session.sidecarSavedText = session.sidecarCurrentText
  return ok(saved.value.saved)
}

export const modelAnimHostSaveHooks: ModelAnimHostSaveHooks = {
  guardBuiltin: guardBuiltinGeometrySave,
  async saveMountedAndSidecar(ctx, session) {
    const mRes = await saveMountedAnimIfDirty(ctx, session)
    if (!isOk(mRes)) return mRes
    try {
      const sRes = await saveModelAnimSidecarIfDirty(ctx, session)
      if (!isOk(sRes)) return sRes
      return ok({ mountedDirty: mRes.value, sidecarSaved: sRes.value })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return fail('invalid', `骨骼 Sidecar JSON 解析失败：${msg}`, { code: 'invalid_rig_sidecar' })
    }
  }
}
