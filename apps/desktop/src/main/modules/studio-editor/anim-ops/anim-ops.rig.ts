/** 骨架 sidecar 配置、DQS 弯曲、站姿基态、预览人偶挂件及姿态库读写用例。 */
import { randomBytes } from 'node:crypto'
import {
  applyPoseLibraryEntry,
  captureClipPoseSnapshot,
  computeStancePoseFromDepth,
  encodeBedrockAnimation,
  evaluateClipPose,
  getFormatProfile,
  inferRigPhysicsMeta,
  type EvaluatedBonePose,
  type PoseLibraryEntry,
  type RigSidecarDocument,
  type SingleSegmentBendConfig,
  type StanceBasePoseConfig,
  type StancePoseBoneOffset,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { AnimRigConfigInput, AnimRigConfigResult } from '../../../../shared/dto/studio-editor'
import {
  ensureModelAnimRuntime,
  resolveModelAnimContext,
  stripExternalPreviewRawText,
  writeAnimEditResult,
  type ResolvedModelAnimContext
} from '../model-anim'
import { saveRigMetaOp } from '../rig-meta'
import { emitSceneChanged, type EditorRuntimeContext, type EditorSession } from '../sessions'
import { collectResetBones } from './anim-ops.inspect'
import { handleRigPreviewOrProp } from './anim-ops.rig-props'

const POSE_LIB_ACTIONS = new Set<AnimRigConfigInput['action']>([
  'list_poses',
  'save_pose',
  'apply_pose',
  'delete_pose'
])
const PREVIEW_PROP_ACTIONS = new Set<AnimRigConfigInput['action']>([
  'switch_preview_model',
  'attach_prop',
  'remove_prop'
])

function buildBendPatch(
  prev: SingleSegmentBendConfig | undefined,
  patch: NonNullable<AnimRigConfigInput['bendPatch']>
): SingleSegmentBendConfig {
  const base = prev ?? { enabled: true }
  const ring = patch.dqsRingCount
  const validRing: 6 | 7 | 8 | undefined =
    ring === 6 || ring === 7 || ring === 8 ? ring : base.dqsRingCount
  return {
    ...base,
    ...patch,
    ...(validRing ? { dqsRingCount: validRing } : { dqsRingCount: undefined })
  }
}

function captureStanceFromClip(
  v: ResolvedModelAnimContext,
  timeSec: number
): Record<string, StancePoseBoneOffset> {
  const order = getFormatProfile(v.doc.formatId).eulerOrder
  const captured = v.activeClip
    ? evaluateClipPose(v.activeClip, timeSec, { doc: v.doc, eulerOrder: order })
    : new Map<string, EvaluatedBonePose>()
  const out: Record<string, StancePoseBoneOffset> = {}
  for (const [bName, pose] of captured.entries()) {
    const hasPos = Boolean(pose.position?.some((n: number) => Math.abs(n) > 1e-4))
    const hasRot = Boolean(pose.rotationDeg?.some((n: number) => Math.abs(n) > 1e-4))
    if (hasPos || hasRot) {
      out[bName] = {
        ...(hasPos && pose.position ? { position: [...pose.position] as Vec3 } : {}),
        ...(hasRot && pose.rotationDeg ? { rotation: [...pose.rotationDeg] as Vec3 } : {})
      }
    }
  }
  return out
}

function buildUpdatedSidecar(
  v: ResolvedModelAnimContext,
  input: AnimRigConfigInput
): RigSidecarDocument {
  if (input.action === 'auto_rig') return { ...v.rawSidecar, rigMeta: inferRigPhysicsMeta(v.doc) }
  if (input.action === 'set_dqs_bend' && input.bendPatch) {
    return {
      ...v.rawSidecar,
      bendConfig: buildBendPatch(v.rawSidecar.bendConfig, input.bendPatch)
    }
  }
  if (input.action === 'set_stance_pose' && input.stancePatch) {
    const prev = v.rawSidecar.stanceBasePose ?? { enabled: true, squatDepth: 0.25, boneOffsets: {} }
    const squatDepth = input.stancePatch.squatDepth ?? prev.squatDepth
    const armBend = input.stancePatch.armBend ?? prev.armBend
    const boneOffsets =
      input.stancePatch.captureFromClipTimeSec !== undefined
        ? captureStanceFromClip(v, input.stancePatch.captureFromClipTimeSec)
        : computeStancePoseFromDepth(v.doc, v.sidecar.rigMeta, { squatDepth, armBend })
    const stanceBasePose: StanceBasePoseConfig = {
      enabled: input.stancePatch.enabled ?? prev.enabled,
      squatDepth,
      armBend,
      boneOffsets
    }
    return { ...v.rawSidecar, stanceBasePose }
  }
  return v.rawSidecar
}

async function persistRigSidecarUpdate(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly v: ResolvedModelAnimContext
    readonly nextSidecar: RigSidecarDocument
    readonly target: 'draft' | 'live'
    readonly persistLive: boolean
  }
): Promise<Result<void>> {
  const nextJson = `${JSON.stringify(opts.nextSidecar, null, 2)}\n`
  if (opts.target === 'draft') {
    const source = opts.v.targetSource ?? 'sidecar_only'
    writeAnimEditResult(ctx, opts.session, {
      target: 'draft',
      label: 'RigConfig',
      targetSource: source,
      mountedFilePath: opts.v.mountedFilePath,
      liveAnimText: source === 'sidecar_only' ? null : opts.v.liveAnimText,
      nextAnimText: source === 'sidecar_only' ? null : opts.v.effectiveAnimText,
      nextSidecarJson: nextJson
    })
    return ok(undefined)
  }
  if (opts.persistLive) {
    const saveRes = await saveRigMetaOp(ctx, {
      projectId: opts.session.projectId,
      sourceKey: opts.v.sourceKey,
      sidecar: opts.nextSidecar
    })
    if (!isOk(saveRes)) return saveRes
  }
  opts.session.sidecarCurrentText = nextJson
  emitSceneChanged(ctx, {
    tabId: opts.session.tabId,
    selectedPath: opts.session.selectedPath,
    highlightPaths: [],
    reason: 'mutate',
    scope: 'sidecar',
    hasDraft: Boolean(opts.session.modelAnimRuntime?.draft)
  })
  return ok(undefined)
}

async function savePoseLibraryItem(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly v: ResolvedModelAnimContext
    readonly input: AnimRigConfigInput
  }
): Promise<Result<AnimRigConfigResult>> {
  const { session, v, input } = opts
  if (!input.poseName || !v.activeClip) {
    return fail('invalid', 'save_pose 需要 poseName 与有效剪辑', { code: 'invalid_request' })
  }
  const liveRes = await resolveModelAnimContext(ctx, session, {
    target: 'live',
    clipName: input.clipName,
    requireClip: false
  })
  if (!isOk(liveRes)) return liveRes
  const live = liveRes.value
  const scopedNames =
    input.poseScope && input.poseScope !== 'all'
      ? [...collectResetBones(v.doc, v.sidecar.rigMeta, input.poseScope)]
      : undefined
  const snap = captureClipPoseSnapshot(v.activeClip, input.timeSec ?? 0, {
    doc: v.doc,
    name: input.poseName,
    ...(scopedNames ? { boneNames: scopedNames } : {})
  })
  const entry: PoseLibraryEntry = {
    ...snap,
    id: `pose_${randomBytes(4).toString('hex')}`,
    name: input.poseName,
    category: input.poseScope ?? 'all'
  }
  const liveList = [...(live.sidecar.poseLibrary ?? [])]
  const nextList = [...liveList.filter((p) => p.name !== input.poseName), entry]
  const saved = await persistRigSidecarUpdate(ctx, {
    session,
    v: live,
    nextSidecar: { ...live.rawSidecar, poseLibrary: nextList },
    target: 'live',
    persistLive: true
  })
  if (!isOk(saved)) return saved
  return ok({ tabId: session.tabId, saved: entry, poses: nextList })
}

async function deleteRigPoseItem(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly input: AnimRigConfigInput
  }
): Promise<Result<AnimRigConfigResult>> {
  const { session, input } = opts
  if (!input.poseName) return fail('invalid', '缺少 poseName', { code: 'invalid_request' })
  const liveRes = await resolveModelAnimContext(ctx, session, {
    target: 'live',
    clipName: input.clipName,
    requireClip: false
  })
  if (!isOk(liveRes)) return liveRes
  const live = liveRes.value
  const liveList = [...(live.sidecar.poseLibrary ?? [])]
  const filtered = liveList.filter((p) => p.name !== input.poseName && p.id !== input.poseName)
  const saved = await persistRigSidecarUpdate(ctx, {
    session,
    v: live,
    nextSidecar: { ...live.rawSidecar, poseLibrary: filtered },
    target: 'live',
    persistLive: true
  })
  if (!isOk(saved)) return saved
  return ok({ tabId: session.tabId, deleted: filtered.length < liveList.length, poses: filtered })
}

function scopePosePresetBones(
  v: ResolvedModelAnimContext,
  entry: PoseLibraryEntry,
  poseScope?: AnimRigConfigInput['poseScope']
): PoseLibraryEntry {
  if (!poseScope || poseScope === 'all') return entry
  const allowed = new Set(
    [...collectResetBones(v.doc, v.sidecar.rigMeta, poseScope)].map((n) => n.toLowerCase())
  )
  return {
    ...entry,
    bones: Object.fromEntries(
      Object.entries(entry.bones).filter(([k]) => allowed.has(k.toLowerCase()))
    )
  }
}

async function handleRigPoseLibrary(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly v: ResolvedModelAnimContext
    readonly input: AnimRigConfigInput
  }
): Promise<Result<AnimRigConfigResult>> {
  const { session, v, input } = opts
  const list = [...(v.sidecar.poseLibrary ?? [])]
  if (input.action === 'list_poses') return ok({ tabId: session.tabId, poses: list })
  if (input.action === 'save_pose') return savePoseLibraryItem(ctx, { session, v, input })
  if (input.action === 'delete_pose') return deleteRigPoseItem(ctx, { session, input })
  const hit = list.find((p) => p.name === input.poseName || p.id === input.poseName)
  if (!hit || !v.activeClip || !v.targetSource || v.targetSource === 'sidecar_only') {
    return fail('invalid', '未找到目标姿态或动画剪辑', { code: 'studio_anim_clip_not_found' })
  }
  const scopedEntry = scopePosePresetBones(v, hit, input.poseScope)
  const nextClip = applyPoseLibraryEntry(v.activeClip, scopedEntry, {
    timeSec: input.timeSec ?? 0
  })
  const encoded = encodeBedrockAnimation(
    v.clips.map((c) => (c.name === nextClip.name ? nextClip : c)),
    { rawText: v.effectiveAnimText, preserveJsonc: true }
  )
  const summary = writeAnimEditResult(ctx, session, {
    target: input.target ?? 'draft',
    label: `ApplyPose:${hit.name}`,
    targetSource: v.targetSource,
    mountedFilePath: v.mountedFilePath,
    liveAnimText: v.liveAnimText,
    nextAnimText: encoded.text
  })
  return ok({ tabId: session.tabId, applied: hit.name, timeSec: input.timeSec ?? 0, summary })
}

function readRigConfigSnapshot(
  session: EditorSession,
  v: ResolvedModelAnimContext
): AnimRigConfigResult {
  const rt = ensureModelAnimRuntime(session)
  return {
    tabId: session.tabId,
    rigMeta: v.sidecar.rigMeta,
    bendConfig: v.sidecar.bendConfig ?? null,
    stanceBasePose: v.sidecar.stanceBasePose ?? null,
    previewModel: stripExternalPreviewRawText(rt.previewModel),
    attachments: rt.attachments,
    poseLibrary: v.sidecar.poseLibrary ?? []
  }
}

async function dispatchRigConfigUpdate(
  ctx: EditorRuntimeContext,
  opts: {
    readonly session: EditorSession
    readonly v: ResolvedModelAnimContext
    readonly input: AnimRigConfigInput
    readonly target: 'draft' | 'live'
  }
): Promise<Result<AnimRigConfigResult>> {
  const { session, v, input, target } = opts
  if (input.action === 'get') return ok(readRigConfigSnapshot(session, v))
  if (PREVIEW_PROP_ACTIONS.has(input.action)) return handleRigPreviewOrProp(ctx, session, input)
  if (POSE_LIB_ACTIONS.has(input.action)) return handleRigPoseLibrary(ctx, { session, v, input })
  const nextSidecar = buildUpdatedSidecar(v, input)
  const saved = await persistRigSidecarUpdate(ctx, {
    session,
    v,
    nextSidecar,
    target,
    persistLive: target === 'live'
  })
  if (!isOk(saved)) return saved
  return ok({
    tabId: session.tabId,
    target,
    rigMeta: nextSidecar.rigMeta,
    bendConfig: nextSidecar.bendConfig ?? null,
    stanceBasePose: nextSidecar.stanceBasePose ?? null
  })
}

/** 管理骨架 Sidecar（自动绑定、DQS 弯曲、站姿基态、预览人偶、挂件与姿态预设库）。 */
export async function animRigConfigOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: AnimRigConfigInput
): Promise<Result<AnimRigConfigResult>> {
  const target = input.target ?? 'draft'
  const resolved = await resolveModelAnimContext(ctx, session, {
    target,
    clipName: input.clipName,
    requireClip: false,
    expandBend: input.action !== 'auto_rig'
  })
  if (!isOk(resolved)) return resolved
  const v = resolved.value
  const needsClip =
    input.action === 'set_stance_pose' && input.stancePatch?.captureFromClipTimeSec !== undefined
  if (needsClip && !v.activeClip) {
    return fail('invalid', 'captureFromClipTimeSec 需要有效的动画剪辑', {
      code: 'studio_anim_clip_not_found'
    })
  }
  return dispatchRigConfigUpdate(ctx, { session, v, input, target })
}
