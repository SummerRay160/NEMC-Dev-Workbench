/** 模型与动作会话编排：加载模型/动作/实体上下文包、提交变更与撤销重做。 */
import { basename, relative } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  ModelCommitResult,
  ModelContextBundle,
  ModelContextRelatedAsset,
  ModelLoadResult
} from '../../../../shared/dto/studio-editor'
import {
  classifyPackAsset,
  createAssetPackResolver,
  parseEntityAnimationShortNames,
  parseEntityLinkDescription,
  type AssetPackResolver
} from '../assets'
import {
  broadcastAllWindows,
  emitSceneChanged,
  getCachedDevPackPath,
  isSessionDirty,
  isVirtualBuiltinPath,
  type EditorRuntimeContext,
  type EditorSession
} from '../sessions'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import { collectBbmodelTextures, parseJsoncObj, resolveTextureBindings } from '../textures'
import { guardBuiltinGeometrySave, loadVirtualBuiltinModelOp } from './model-anim.virtual'

const MAX_ENTITY_LINKS = 8
const MAX_RELATED_ITEMS = 16

function toRelatedAsset(
  project: ProjectEditorTarget,
  filePath: string,
  meta: { readonly kind: ModelContextRelatedAsset['kind']; readonly text?: string }
): ModelContextRelatedAsset {
  const relativePath = relative(project.dir, filePath).replaceAll('\\', '/')
  return {
    kind: meta.kind,
    filePath,
    relativePath,
    name: basename(filePath),
    ...(meta.text !== undefined ? { text: meta.text } : {})
  }
}

async function collectAnimRefs(
  opts: {
    readonly project: ProjectEditorTarget
    readonly resolver: AssetPackResolver
    readonly animIds: readonly string[]
    readonly seenFiles: Set<string>
  },
  acc: {
    readonly animations: ModelContextRelatedAsset[]
    readonly controllers: ModelContextRelatedAsset[]
  }
): Promise<void> {
  for (const id of opts.animIds) {
    if (acc.animations.length + acc.controllers.length >= MAX_RELATED_ITEMS) return
    const ctrl = await opts.resolver.resolveController(id)
    const file = ctrl ?? (await opts.resolver.resolveAnimation(id))
    if (!file || opts.seenFiles.has(file)) continue
    opts.seenFiles.add(file)
    const text = await opts.resolver.readTextFile(file)
    if (text === null) continue
    const list = ctrl ? acc.controllers : acc.animations
    list.push(
      toRelatedAsset(opts.project, file, {
        kind: ctrl ? 'animation_controller' : 'animation',
        text
      })
    )
  }
}

function mergeEntityDocMeta(
  raw: string,
  acc: { readonly texRefs: Set<string>; readonly animationShortNames: Record<string, string> }
): { readonly firstGeoId: string | null; readonly animationIds: readonly string[] } {
  const parsed = parseJsoncObj(raw)
  if (!parsed) return { firstGeoId: null, animationIds: [] }
  const desc = parseEntityLinkDescription(parsed)
  for (const [k, v] of Object.entries(parseEntityAnimationShortNames(parsed))) {
    if (!(k in acc.animationShortNames)) acc.animationShortNames[k] = v
  }
  for (const tex of desc.textureRefs) acc.texRefs.add(tex)
  return { firstGeoId: desc.geometryIds[0] ?? null, animationIds: desc.animationIds }
}

async function collectEntityRelations(
  opts: {
    readonly project: ProjectEditorTarget
    readonly resolver: AssetPackResolver
    readonly entityFiles: readonly string[]
  },
  acc: {
    readonly texRefs: Set<string>
    readonly animations: ModelContextRelatedAsset[]
    readonly controllers: ModelContextRelatedAsset[]
    readonly entities: ModelContextRelatedAsset[]
    readonly animationShortNames: Record<string, string>
  }
): Promise<{ readonly firstGeoId: string | null }> {
  let firstGeoId: string | null = null
  const seenFiles = new Set<string>()
  for (const entityFile of opts.entityFiles.slice(0, MAX_ENTITY_LINKS)) {
    const raw = await opts.resolver.readTextFile(entityFile)
    if (!raw) continue
    const cls = classifyPackAsset(opts.project, entityFile)
    const entKind = cls.assetKind === 'attachable' ? 'attachable' : 'entity'
    acc.entities.push(toRelatedAsset(opts.project, entityFile, { kind: entKind, text: raw }))
    const meta = mergeEntityDocMeta(raw, acc)
    if (!firstGeoId && meta.firstGeoId) firstGeoId = meta.firstGeoId
    await collectAnimRefs({ ...opts, animIds: meta.animationIds, seenFiles }, acc)
  }
  return { firstGeoId }
}

async function resolveJavaContext(
  resolver: AssetPackResolver,
  session: EditorSession,
  skipTextures = false
): Promise<ModelContextBundle> {
  const chain = await resolver.resolveJavaModelChain(session.filePath)
  const refs = [
    ...new Set(Object.values(chain?.textures ?? {}).filter((r) => Boolean(r) && !r.startsWith('#')))
  ]
  return {
    formatFlavor: 'java',
    resolvedModelPath: session.filePath,
    resolvedModelText: session.currentText,
    ...(chain ? { parentChain: chain.parentChain } : {}),
    textures: skipTextures ? [] : await resolveTextureBindings(resolver, refs),
    animations: [],
    controllers: [],
    entities: []
  }
}

export async function resolveBedrockRigContext(opts: {
  readonly project: ProjectEditorTarget
  readonly resolver: AssetPackResolver
  readonly entityFiles: readonly string[]
  readonly initialModelPath?: string | null
  readonly initialModelText?: string | null
  readonly skipTextures?: boolean
}): Promise<ModelContextBundle> {
  const texRefs = new Set<string>()
  const animations: ModelContextRelatedAsset[] = []
  const controllers: ModelContextRelatedAsset[] = []
  const entities: ModelContextRelatedAsset[] = []
  const animationShortNames: Record<string, string> = {}
  const { firstGeoId } = await collectEntityRelations(opts, {
    texRefs,
    animations,
    controllers,
    entities,
    animationShortNames
  })
  let resolvedModelPath: string | null = opts.initialModelPath ?? null
  let resolvedModelText: string | null = opts.initialModelText ?? null
  if (!resolvedModelPath && firstGeoId) {
    const found = await opts.resolver.resolveModel(firstGeoId)
    if (found) {
      resolvedModelPath = found
      resolvedModelText = await opts.resolver.readTextFile(found)
    }
  }
  return {
    formatFlavor: 'bedrock',
    resolvedModelPath,
    resolvedModelText,
    textures: opts.skipTextures ? [] : await resolveTextureBindings(opts.resolver, [...texRefs]),
    animations,
    controllers,
    entities,
    animationShortNames
  }
}

async function mergeSessionBoundTextures(
  resolver: AssetPackResolver,
  session: EditorSession,
  bundle: ModelContextBundle
): Promise<ModelContextBundle> {
  const refs = session.boundTextureRefs
  if (!refs?.length) return bundle
  const prepended = await resolveTextureBindings(resolver, refs)
  if (!prepended.length) return bundle
  const seen = new Set(prepended.map((b) => b.filePath))
  return {
    ...bundle,
    textures: [...prepended, ...bundle.textures.filter((t) => !seen.has(t.filePath))]
  }
}

async function buildModelContext(opts: {
  readonly project: ProjectEditorTarget
  readonly resolver: AssetPackResolver
  readonly session: EditorSession
  readonly assetKind: ModelLoadResult['assetKind']
  readonly skipTextures?: boolean
}): Promise<ModelContextBundle> {
  const { project, resolver, session, assetKind, skipTextures } = opts
  let bundle: ModelContextBundle
  if (resolver.packFlavor === 'java') {
    bundle = await resolveJavaContext(resolver, session, skipTextures)
  } else if (assetKind === 'bbmodel') {
    bundle = {
      formatFlavor: 'bedrock',
      resolvedModelPath: session.filePath,
      resolvedModelText: session.currentText,
      textures: skipTextures
        ? []
        : await collectBbmodelTextures(resolver, session.filePath, session.currentText),
      animations: [],
      controllers: [],
      entities: []
    }
  } else {
    const entityFiles =
      assetKind === 'entity' || assetKind === 'attachable'
        ? [session.filePath]
        : await resolver.findEntitiesForModelOrAnim(session.filePath)
    bundle = await resolveBedrockRigContext({
      project,
      resolver,
      entityFiles,
      initialModelPath: assetKind === 'model' ? session.filePath : null,
      initialModelText: assetKind === 'model' ? session.currentText : null,
      skipTextures
    })
  }
  return skipTextures ? bundle : mergeSessionBoundTextures(resolver, session, bundle)
}

function toCommitResult(session: EditorSession): ModelCommitResult {
  return {
    tabId: session.tabId,
    text: session.currentText,
    selectedPath: session.selectedPath,
    dirty: isSessionDirty(session),
    externalChanged: session.externalChanged,
    canUndo: session.undoStack.length > 0,
    canRedo: session.redoStack.length > 0,
    undoCount: session.undoStack.length
  }
}

const kindErr = <T>(msg: string): Result<T> =>
  fail('invalid', msg, { code: 'editor_session_kind_mismatch' })

export async function modelLoadOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts?: { readonly skipTextures?: boolean }
): Promise<Result<ModelLoadResult>> {
  if (session.kind !== 'model_anim') return kindErr('当前会话不是模型或动作编辑会话')
  if (isVirtualBuiltinPath(session.filePath)) return loadVirtualBuiltinModelOp(ctx, session)
  const projRes = await ctx.deps.projectOf(session.projectId)
  if (!isOk(projRes)) return projRes
  const proj = projRes.value
  const cls = classifyPackAsset(proj, session.filePath)
  const isJava = session.relativePath.toLowerCase().includes('assets/')
  const devPack = await getCachedDevPackPath(ctx, 200)
  const resolver = createAssetPackResolver(proj, devPack, isJava ? 'java' : 'bedrock')
  const context = await buildModelContext({
    project: proj,
    resolver,
    session,
    assetKind: cls.assetKind,
    skipTextures: opts?.skipTextures
  })
  return ok({
    ...toCommitResult(session),
    filePath: session.filePath,
    relativePath: session.relativePath,
    assetKind: cls.assetKind,
    submode: session.editorSubmode ?? 'model',
    mountedAnim: session.mountedAnim ? { ...session.mountedAnim } : null,
    context
  })
}

async function finishModelMutation(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts: {
    readonly wasDirty: boolean
    readonly notify: boolean
    readonly reason: 'mutate' | 'undo' | 'redo'
  }
): Promise<Result<ModelCommitResult>> {
  if (opts.notify) {
    emitSceneChanged(ctx, {
      tabId: session.tabId,
      selectedPath: session.selectedPath,
      highlightPaths: [],
      reason: opts.reason
    })
  }
  if (opts.wasDirty !== isSessionDirty(session)) await broadcastAllWindows(ctx)
  return ok(toCommitResult(session))
}

export async function modelCommitOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: {
    readonly nextText: string
    readonly selectedPath?: string | null
    readonly notifyRenderer?: boolean
  }
): Promise<Result<ModelCommitResult>> {
  if (session.kind !== 'model_anim' || session.payloadKind !== 'text')
    return kindErr('当前会话不支持文本模型提交')
  const roGuard = guardBuiltinGeometrySave(session)
  if (!isOk(roGuard)) return roGuard
  const wasDirty = isSessionDirty(session)
  const nextSelected = input.selectedPath !== undefined ? input.selectedPath : session.selectedPath
  ctx.sessions.pushSnapshot(session.tabId, input.nextText, nextSelected)
  return finishModelMutation(ctx, session, {
    wasDirty,
    notify: input.notifyRenderer !== false,
    reason: 'mutate'
  })
}

export async function modelHistoryOp(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  input: { readonly dir: 'undo' | 'redo'; readonly notifyRenderer?: boolean }
): Promise<Result<ModelCommitResult>> {
  if (session.kind !== 'model_anim' || session.payloadKind !== 'text')
    return kindErr('当前会话不支持文本模型撤销重做')
  const wasDirty = isSessionDirty(session)
  if (input.dir === 'undo') ctx.sessions.undo(session.tabId)
  else ctx.sessions.redo(session.tabId)
  return finishModelMutation(ctx, session, {
    wasDirty,
    notify: input.notifyRenderer !== false,
    reason: input.dir
  })
}
