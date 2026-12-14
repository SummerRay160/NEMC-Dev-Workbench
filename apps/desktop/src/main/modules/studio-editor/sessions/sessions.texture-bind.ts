/** 项目包贴图搜索、批量预览读取与双端快捷绑定（JSON UI image / 模型动作材质）。 */
import { stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative } from 'node:path'
import {
  applyNodeMutation,
  parseDocumentTree,
  parseJsonc,
  type EditableNode
} from '@etrnex-studio/jsonui-engine'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  AssetTexturePreviewItem,
  AssetTexturePreviewsResult,
  AssetTextureSearchItem,
  AssetTextureSearchResult,
  TextureBindResult
} from '../../../../shared/dto/studio-editor'
import {
  createAssetPackResolver,
  mapWithConcurrency,
  readImageDimensionsFromFile,
  type AssetPackResolver
} from '../assets'
import { emitSceneChanged } from './sessions.draft'
import { isSessionDirty, type EditorSession } from './sessions.registry'
import {
  broadcastAllWindows,
  getCachedDevPackPath,
  type EditorRuntimeContext
} from './sessions.state'

const MAX_SEARCH_LIMIT = 500
const SEARCH_CONCURRENCY = 16
const MAX_PREVIEW_BYTES = 8 * 1024 * 1024
const MAX_PREVIEW_PATHS = 32

/** 按项目包资源对象搜索可用的贴图文件（可选包含基座开发包与名称提示优先排序）。 */
export async function assetSearchTexturesOp(
  ctx: EditorRuntimeContext,
  input: {
    readonly projectId: string
    readonly query?: string
    readonly includeBasePacks?: boolean
    readonly limit?: number
    readonly nameHints?: readonly string[]
  }
): Promise<Result<AssetTextureSearchResult>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const resolver = createAssetPackResolver(proj, await getCachedDevPackPath(ctx), 'bedrock')
  const listed = await resolver.listPackTextures({
    query: input.query,
    includeBasePacks: input.includeBasePacks,
    limit: Math.min(MAX_SEARCH_LIMIT, input.limit ?? 100),
    nameHints: input.nameHints
  })
  const items = await mapWithConcurrency(
    listed,
    SEARCH_CONCURRENCY,
    async (entry): Promise<AssetTextureSearchItem> => {
      const ext = extname(entry.filePath).toLowerCase()
      const [st, dims, sidecar] = await Promise.all([
        stat(entry.filePath).catch(() => null),
        readImageDimensionsFromFile(entry.filePath, ext),
        resolver.resolveTextureSidecar(entry.filePath)
      ])
      return {
        textureRef: entry.textureRef,
        packName: entry.packName,
        packKind: entry.packKind,
        packRoot: entry.packRoot,
        relativePath: relative(proj.dir, entry.filePath).replaceAll('\\', '/'),
        filePath: entry.filePath,
        ext,
        byteLength: st?.size ?? 0,
        ...(dims ? { width: dims.width, height: dims.height } : {}),
        hasSidecar: sidecar !== null
      }
    }
  )
  return ok({ projectId: proj.id, items })
}

async function readSinglePreview(
  resolver: AssetPackResolver,
  filePath: string
): Promise<AssetTexturePreviewItem | null> {
  if (!isAbsolute(filePath)) return null
  const ext = extname(filePath).toLowerCase().slice(1)
  if (ext !== 'png' && ext !== 'tga' && ext !== 'jpg' && ext !== 'jpeg') return null
  const bytes = await resolver.readFileBytes(filePath, MAX_PREVIEW_BYTES)
  return bytes ? { filePath, ext, bytes } : null
}

/** 批量读取项目/资产包内贴图预览字节，严格执行真实路径边界校验并跳过缺失或超限文件。 */
export async function assetTexturePreviewsOp(
  ctx: EditorRuntimeContext,
  input: { readonly projectId: string; readonly filePaths: readonly string[] }
): Promise<Result<AssetTexturePreviewsResult>> {
  const projRes = await ctx.deps.projectOf(input.projectId)
  if (!isOk(projRes)) return projRes
  const resolver = createAssetPackResolver(
    projRes.value,
    await getCachedDevPackPath(ctx),
    'bedrock'
  )
  const uniquePaths: string[] = []
  const seen = new Set<string>()
  for (const fp of input.filePaths) {
    if (uniquePaths.length >= MAX_PREVIEW_PATHS) break
    if (!fp || fp.includes('\0') || seen.has(fp)) continue
    seen.add(fp)
    uniquePaths.push(fp)
  }
  const results = await mapWithConcurrency(uniquePaths, SEARCH_CONCURRENCY, (fp) =>
    readSinglePreview(resolver, fp)
  )
  const previews = results.filter((item): item is AssetTexturePreviewItem => item !== null)
  return ok({ previews })
}

function findFirstImageNodePath(nodes: readonly EditableNode[]): string | null {
  for (const node of nodes) {
    if (node.type === 'image') return node.path
    const nested = findFirstImageNodePath(node.children)
    if (nested) return nested
  }
  return null
}

function bindTextureToJsonUiText(
  session: EditorSession,
  cleanRef: string,
  targetNodePath?: string
): Result<{ readonly nextText: string; readonly updatedPath: string }> {
  const tree = parseDocumentTree(session.currentText)
  const resolvedPath = targetNodePath ?? session.selectedPath ?? findFirstImageNodePath(tree.nodes)
  if (!resolvedPath) {
    return fail('invalid', '目标 UI 中未找到可绑定贴图的 image 控件', {
      code: 'editor_mutation_failed'
    })
  }
  try {
    const mutated = applyNodeMutation(session.currentText, {
      kind: 'setProps',
      targetPath: resolvedPath,
      patch: { texture: cleanRef }
    })
    return ok({ nextText: mutated.text, updatedPath: resolvedPath })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return fail('invalid', msg, { code: 'editor_mutation_failed' })
  }
}

function applyTextureIndexToElement(
  el: Record<string, unknown>,
  texIdx: number,
  targetFace?: string
): void {
  const faces = el['faces']
  if (!faces || typeof faces !== 'object') return
  const faceKeys = targetFace ? [targetFace] : Object.keys(faces)
  for (const fk of faceKeys) {
    const f = (faces as Record<string, unknown>)[fk]
    if (f && typeof f === 'object') (f as Record<string, unknown>)['texture'] = texIdx
  }
}

function updateBbmodelDocTexture(
  doc: Record<string, unknown>,
  cleanRef: string,
  opts: { readonly targetNodePath?: string; readonly targetFace?: string }
): readonly string[] {
  const textures = Array.isArray(doc['textures'])
    ? ([...doc['textures']] as Record<string, unknown>[])
    : []
  let texIdx = textures.findIndex(
    (t) =>
      t &&
      (t['relative_path'] === cleanRef ||
        t['path'] === cleanRef ||
        t['name'] === basename(cleanRef))
  )
  if (texIdx < 0) {
    texIdx = textures.length
    textures.push({
      id: String(texIdx),
      name: basename(cleanRef),
      path: cleanRef,
      relative_path: cleanRef
    })
  }
  doc['textures'] = textures
  if (opts.targetNodePath && Array.isArray(doc['elements'])) {
    for (const el of doc['elements'] as Record<string, unknown>[]) {
      if (el && (el['uuid'] === opts.targetNodePath || el['name'] === opts.targetNodePath)) {
        applyTextureIndexToElement(el, texIdx, opts.targetFace)
      }
    }
  }
  return [opts.targetNodePath ?? `textures[${texIdx}]`]
}

function updateTextureSlotMap(opts: {
  readonly rawMap: unknown
  readonly cleanRef: string
  readonly fallbackKey: string
  readonly targetFace?: string
}): { readonly nextMap: Record<string, unknown>; readonly slot: string } {
  const texMap =
    opts.rawMap && typeof opts.rawMap === 'object' && !Array.isArray(opts.rawMap)
      ? { ...(opts.rawMap as Record<string, unknown>) }
      : {}
  const slot = opts.targetFace || Object.keys(texMap)[0] || opts.fallbackKey
  texMap[slot] = opts.cleanRef
  return { nextMap: texMap, slot }
}

function bindTextureToParsedJson(
  parsed: Record<string, unknown>,
  cleanRef: string,
  targetFace?: string
): { readonly nextText: string; readonly updatedPaths: readonly string[] } | null {
  const entRoot = (parsed['minecraft:client_entity'] ?? parsed['minecraft:attachable']) as
    Record<string, unknown> | undefined
  const desc = entRoot?.['description']
  if (desc && typeof desc === 'object') {
    const descRec = desc as Record<string, unknown>
    const { nextMap, slot } = updateTextureSlotMap({
      rawMap: descRec['textures'],
      cleanRef,
      fallbackKey: 'default',
      targetFace
    })
    descRec['textures'] = nextMap
    return { nextText: `${JSON.stringify(parsed, null, 2)}\n`, updatedPaths: [`textures.${slot}`] }
  }
  const rawTex = parsed['textures']
  if (rawTex && typeof rawTex === 'object' && !Array.isArray(rawTex)) {
    const { nextMap, slot } = updateTextureSlotMap({
      rawMap: rawTex,
      cleanRef,
      fallbackKey: 'layer0',
      targetFace
    })
    parsed['textures'] = nextMap
    return { nextText: `${JSON.stringify(parsed, null, 2)}\n`, updatedPaths: [`textures.${slot}`] }
  }
  return null
}

type ModelBindDocOutcome =
  | {
      readonly kind: 'updated_doc'
      readonly nextText: string
      readonly updatedPaths: readonly string[]
    }
  | { readonly kind: 'session_binding'; readonly updatedPaths: readonly string[] }

function bindTextureToModelDoc(
  session: EditorSession,
  cleanRef: string,
  opts: { readonly targetNodePath?: string; readonly targetFace?: string }
): ModelBindDocOutcome {
  let parsed: Record<string, unknown> | null = null
  try {
    const raw = parseJsonc(session.currentText)
    if (raw && typeof raw === 'object') parsed = raw as Record<string, unknown>
  } catch {
    return { kind: 'session_binding', updatedPaths: [cleanRef] }
  }
  if (!parsed) return { kind: 'session_binding', updatedPaths: [cleanRef] }
  if (extname(session.filePath).toLowerCase() === '.bbmodel') {
    const updatedPaths = updateBbmodelDocTexture(parsed, cleanRef, opts)
    return { kind: 'updated_doc', nextText: `${JSON.stringify(parsed, null, 2)}\n`, updatedPaths }
  }
  const boundJson = bindTextureToParsedJson(parsed, cleanRef, opts.targetFace)
  return boundJson
    ? { kind: 'updated_doc', nextText: boundJson.nextText, updatedPaths: boundJson.updatedPaths }
    : { kind: 'session_binding', updatedPaths: [cleanRef] }
}

function applyModelTextureBind(
  ctx: EditorRuntimeContext,
  target: EditorSession,
  input: {
    readonly cleanRef: string
    readonly targetNodePath?: string
    readonly targetFace?: string
  }
): readonly string[] {
  const bound = bindTextureToModelDoc(target, input.cleanRef, {
    targetNodePath: input.targetNodePath,
    targetFace: input.targetFace
  })
  if (bound.kind === 'updated_doc') {
    if (bound.nextText !== target.currentText) {
      ctx.sessions.pushSnapshot(
        target.tabId,
        bound.nextText,
        bound.updatedPaths[0] ?? input.cleanRef
      )
    }
    return bound.updatedPaths
  }
  const prev = target.boundTextureRefs ?? []
  target.boundTextureRefs = [input.cleanRef, ...prev.filter((r) => r !== input.cleanRef)]
  target.selectedPath = input.cleanRef
  return bound.updatedPaths
}

async function applyBindOnSession(
  ctx: EditorRuntimeContext,
  target: EditorSession,
  input: {
    readonly sourceTabId?: string
    readonly cleanRef: string
    readonly targetNodePath?: string
    readonly targetFace?: string
  }
): Promise<Result<TextureBindResult>> {
  const wasDirty = isSessionDirty(target)
  let updatedPaths: readonly string[]
  if (target.kind === 'jsonui') {
    const bound = bindTextureToJsonUiText(target, input.cleanRef, input.targetNodePath)
    if (!isOk(bound)) return bound
    if (bound.value.nextText !== target.currentText) {
      ctx.sessions.pushSnapshot(target.tabId, bound.value.nextText, bound.value.updatedPath)
    }
    updatedPaths = [bound.value.updatedPath]
  } else if (target.kind === 'model_anim' && target.payloadKind === 'text') {
    updatedPaths = applyModelTextureBind(ctx, target, input)
  } else {
    return fail('invalid', '目标会话类型不支持纹理绑定', { code: 'editor_session_kind_mismatch' })
  }
  emitSceneChanged(ctx, {
    tabId: target.tabId,
    selectedPath: updatedPaths[0] ?? input.cleanRef,
    highlightPaths: updatedPaths,
    reason: 'mutate'
  })
  if (wasDirty !== isSessionDirty(target)) await broadcastAllWindows(ctx)
  return ok({
    sourceTabId: input.sourceTabId ?? target.tabId,
    targetTabId: target.tabId,
    targetKind: target.kind,
    textureRef: input.cleanRef,
    applied: true,
    updatedPaths
  })
}

export async function textureBindToTabOp(
  ctx: EditorRuntimeContext,
  input: {
    readonly sourceTabId?: string
    readonly targetTabId: string
    readonly textureRef: string
    readonly targetNodePath?: string
    readonly targetFace?: string
  }
): Promise<Result<TextureBindResult>> {
  if (input.sourceTabId && !ctx.sessions.get(input.sourceTabId)) {
    return fail('invalid', '源纹理编辑会话不存在', { code: 'editor_tab_not_found' })
  }
  const target = ctx.sessions.get(input.targetTabId)
  if (!target) return fail('invalid', '目标编辑会话不存在', { code: 'editor_tab_not_found' })
  const cleanRef = input.textureRef
    .trim()
    .replace(/^pack:\/\//i, '')
    .replace(/\.[^/.]+$/, '')
  if (!cleanRef || cleanRef.includes('..')) {
    return fail('invalid', '纹理引用路径不合法', { code: 'editor_texture_invalid' })
  }
  return ctx.sessions.serial(target.tabId, () =>
    applyBindOnSession(ctx, target, {
      sourceTabId: input.sourceTabId,
      cleanRef,
      targetNodePath: input.targetNodePath,
      targetFace: input.targetFace
    })
  )
}
