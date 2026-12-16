/** 模型会话场景文档解析与按会话缓存（支持 builtin / external / project / animation 回退）。 */
import { readFile, stat } from 'node:fs/promises'
import {
  buildProceduralPlayerRigDocument,
  decodeBedrockAnimation,
  decodeSceneByFormat,
  diagnoseClipBoneMatch,
  diagnoseClipExportCompatibility,
  inspectBedrockRuntimeCompat,
  validateCombatFrames,
  validateRigSidecarDocument,
  type AnimationClip,
  type ModelFormatId,
  type RigSidecarDocument,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import { isOk } from '@workbench/shared'
import type {
  AnimExportTargetPlatform,
  AnimValidationIssue
} from '../../../../shared/dto/studio-editor'
import { isRealPathInsideDir } from '../assets'
import {
  parseVirtualBuiltinVariant,
  type EditorRuntimeContext,
  type EditorSession
} from '../sessions'
import { modelLoadOp } from './model-anim.load'
import { getExternalPreviewData } from './model-anim.virtual'

interface CachedSessionDoc {
  readonly key: string
  readonly resolvedPath: string | null
  readonly mtimeMs: number | null
  readonly doc: SceneDocument
}

const sessionDocCache = new WeakMap<EditorSession, CachedSessionDoc>()

export function isAnimFilePath(filePath: string): boolean {
  const lower = filePath.trim().toLowerCase().replaceAll('\\', '/')
  return (
    lower.endsWith('.animation.json') ||
    lower.endsWith('.animation_controllers.json') ||
    ((lower.startsWith('animations/') || lower.includes('/animations/')) && lower.endsWith('.json'))
  )
}

function inferFormatByPath(filePath: string): ModelFormatId {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.bbmodel')) return 'generic_mesh'
  if (lower.endsWith('.geo.json')) return 'bedrock_entity'
  return 'java_block'
}

function decodeModelTextByPath(filePath: string, text: string): SceneDocument {
  const formatId = inferFormatByPath(filePath)
  const primary = decodeSceneByFormat(formatId, text)
  if (formatId === 'bedrock_entity' && Object.keys(primary.document.nodes).length === 0) {
    return decodeSceneByFormat('geckolib4', text).document
  }
  return primary.document
}

function buildPreviewModelSig(session: EditorSession): string {
  const pm = session.modelAnimRuntime?.previewModel
  if (!pm) return ''
  return `${pm.kind}:${pm.variant ?? ''}:${pm.filePath ?? ''}:${pm.relativePath ?? ''}:${pm.contentHash ?? ''}`
}

async function resolveProjectPreviewDoc(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  filePath: string
): Promise<SceneDocument | null> {
  const projRes = await ctx.deps.projectOf(session.projectId)
  if (!isOk(projRes)) return null
  if (!(await isRealPathInsideDir(projRes.value.dir, filePath))) return null
  const st = await stat(filePath).catch(() => null)
  const key = `pm:${filePath}:${st?.mtimeMs ?? 0}:${st?.size ?? 0}`
  const hit = sessionDocCache.get(session)
  if (hit && hit.key === key) return hit.doc
  const txt = await readFile(filePath, 'utf8').catch(() => null)
  if (!txt) return null
  const doc = decodeModelTextByPath(filePath, txt)
  sessionDocCache.set(session, { key, resolvedPath: filePath, mtimeMs: st?.mtimeMs ?? null, doc })
  return doc
}

function resolveExternalPreviewDoc(
  session: EditorSession,
  fallbackName?: string | null
): SceneDocument | null {
  const ext = getExternalPreviewData(session)
  if (!ext?.rawText) return null
  const pathHint = ext.fileExt ?? fallbackName ?? 'external.geo.json'
  const key = `ext:${ext.contentHash}:${pathHint}`
  const hit = sessionDocCache.get(session)
  if (hit && hit.key === key) return hit.doc
  const doc = decodeModelTextByPath(pathHint, ext.rawText)
  sessionDocCache.set(session, { key, resolvedPath: null, mtimeMs: null, doc })
  return doc
}

async function resolvePreviewModelDoc(
  ctx: EditorRuntimeContext,
  session: EditorSession
): Promise<SceneDocument | null> {
  const preview = session.modelAnimRuntime?.previewModel
  if (!preview) return null
  if (preview.kind === 'builtin') {
    return buildProceduralPlayerRigDocument(preview.variant ?? 'steve')
  }
  if (preview.kind === 'external') {
    return resolveExternalPreviewDoc(session, preview.name)
  }
  if (preview.kind !== 'project' || !preview.filePath) return null
  return resolveProjectPreviewDoc(ctx, session, preview.filePath)
}

async function tryCachedAnimDoc(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  animKey: string
): Promise<SceneDocument | null> {
  const hit = sessionDocCache.get(session)
  if (!hit || hit.key !== animKey || !ctx.assetsCache.has(session.projectId)) return null
  if (!hit.resolvedPath) return hit.mtimeMs === null ? hit.doc : null
  const st = await stat(hit.resolvedPath).catch(() => null)
  return (st?.mtimeMs ?? null) === hit.mtimeMs ? hit.doc : null
}

async function resolveAnimSessionFallbackDoc(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  pmSig: string
): Promise<SceneDocument> {
  const animKey = `anim:${session.projectId}:${session.filePath}:${pmSig}`
  const cached = await tryCachedAnimDoc(ctx, session, animKey)
  if (cached) return cached
  const loaded = await modelLoadOp(ctx, session, { skipTextures: true })
  if (!isOk(loaded) || !loaded.value.context.resolvedModelText) {
    return buildProceduralPlayerRigDocument('steve')
  }
  const modelText = loaded.value.context.resolvedModelText
  const rPath = loaded.value.context.resolvedModelPath ?? null
  const doc = decodeModelTextByPath(rPath ?? 'model.geo.json', modelText)
  const mtimeMs = rPath ? ((await stat(rPath).catch(() => null))?.mtimeMs ?? null) : null
  sessionDocCache.set(session, { key: animKey, resolvedPath: rPath, mtimeMs, doc })
  return doc
}

export async function resolveSessionSceneDoc(
  ctx: EditorRuntimeContext,
  session: EditorSession
): Promise<SceneDocument> {
  const vVariant = parseVirtualBuiltinVariant(session.filePath)
  if (vVariant) return buildProceduralPlayerRigDocument(vVariant)
  const previewDoc = await resolvePreviewModelDoc(ctx, session)
  if (previewDoc) return previewDoc
  const pmSig = buildPreviewModelSig(session)
  if (!isAnimFilePath(session.filePath) && session.currentText.trim()) {
    const key = `self:${session.filePath}:${pmSig}:${session.currentText}`
    const hit = sessionDocCache.get(session)
    if (hit && hit.key === key) return hit.doc
    const doc = decodeModelTextByPath(session.filePath, session.currentText)
    sessionDocCache.set(session, { key, resolvedPath: session.filePath, mtimeMs: null, doc })
    return doc
  }
  return resolveAnimSessionFallbackDoc(ctx, session, pmSig)
}

const PLATFORM_MAP: Record<
  Exclude<AnimExportTargetPlatform, 'all'>,
  'bedrock' | 'geckolib4' | 'pal'
> = {
  bedrock: 'bedrock',
  geckolib4: 'geckolib4',
  player_animator: 'pal'
}

function appendBedrockCompatIssues(clip: AnimationClip, issues: AnimValidationIssue[]): void {
  const compat = inspectBedrockRuntimeCompat([clip])
  if (compat.hasBezier) {
    issues.push({
      severity: 'info',
      code: 'bedrock_bezier_will_bake_on_save',
      message: `剪辑 ${clip.name} 包含 bezier 关键帧，落盘 Bedrock 1.8.0 时将自动按误差阈值重采样为标准 linear 关键帧`,
      clipName: clip.name
    })
  }
  if (compat.hasIsolatedCatmullrom) {
    issues.push({
      severity: 'info',
      code: 'bedrock_isolated_catmullrom_linearized',
      message: `剪辑 ${clip.name} 包含孤立单帧 catmullrom，落盘 Bedrock 1.8.0 时将自动降级为 linear`,
      clipName: clip.name
    })
  }
}

function collectClipValidationIssues(
  clip: AnimationClip,
  opts: {
    readonly doc: SceneDocument
    readonly rawDoc: SceneDocument
    readonly sidecar: RigSidecarDocument
    readonly targets: readonly ('bedrock' | 'geckolib4' | 'pal')[]
  },
  issues: AnimValidationIssue[]
): void {
  for (const t of opts.targets) {
    const checkDoc = t === 'bedrock' ? opts.rawDoc : opts.doc
    for (const d of diagnoseClipExportCompatibility(clip, t, checkDoc)) {
      issues.push({
        severity: d.severity,
        code: d.code,
        message: d.message,
        clipName: clip.name,
        ...(d.path ? { boneName: d.path } : {})
      })
    }
  }
  if (opts.targets.includes('bedrock')) appendBedrockCompatIssues(clip, issues)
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

/** 汇总动画与骨架的跨平台导出兼容性、骨骼匹配与战斗帧校验诊断列表。 */
export function buildValidationIssues(opts: {
  readonly doc: SceneDocument
  readonly rawDoc?: SceneDocument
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
  const targets =
    opts.targetPlatform === 'all'
      ? (['bedrock', 'geckolib4', 'pal'] as const)
      : [PLATFORM_MAP[opts.targetPlatform]]
  const rawDoc = opts.rawDoc ?? opts.doc
  for (const clip of dec.animations) {
    collectClipValidationIssues(
      clip,
      { doc: opts.doc, rawDoc, sidecar: opts.sidecar, targets },
      issues
    )
  }
  return issues
}
