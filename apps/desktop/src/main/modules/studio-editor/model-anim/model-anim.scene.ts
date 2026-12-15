/** 模型会话场景文档解析与按会话缓存（支持 builtin / external / project / animation 回退）。 */
import { readFile, stat } from 'node:fs/promises'
import {
  buildProceduralPlayerRigDocument,
  decodeSceneByFormat,
  type ModelFormatId,
  type SceneDocument
} from '@workbench/mc-model-anim-engine'
import { isOk } from '@workbench/shared'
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
