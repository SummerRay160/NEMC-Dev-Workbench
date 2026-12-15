/** studio-editor 共享上下文、窗口快照组装、脏文档收集与场景渲染编排。 */
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type {
  EditorWindowPeer,
  EditorWindowState,
  JsonUiControlKind,
  JsonUiEditableNode,
  JsonUiRenderQuery,
  JsonUiSceneView,
  ProjectAssetEntry,
  ProjectUiAsset
} from '../../../../shared/dto/studio-editor'
import { parseDocumentTree, type DocumentTreeResult } from '@etrnex-studio/jsonui-engine'
import { defaultResourcePackRoot, scanProjectFiles, scanProjectUiAssets } from '../assets'
import type { StudioEditorDeps, WindowRecord, WindowRegistry } from '../studio-editor.ports'
import {
  isSessionDirty,
  type CachedControlRender,
  type EditorSession,
  type SessionRegistry
} from './sessions.registry'

export type RenderQuery = JsonUiRenderQuery

interface CachedProjectAssets {
  readonly assets: ProjectUiAsset[]
  readonly projectFiles: ProjectAssetEntry[]
  readonly defaultPackRoot: string
  readonly projectPackRoots: readonly string[]
}

export interface EditorRuntimeContext {
  readonly deps: StudioEditorDeps
  readonly windows: WindowRegistry
  readonly sessions: SessionRegistry
  readonly unwatchByProject: Map<string, () => void>
  readonly assetsCache: Map<string, CachedProjectAssets>
  readonly controlRenderCache: Map<string, CachedControlRender>
  devPackPathCache?: { readonly value: string | null; readonly at: number }
  devPackPathPending?: Promise<string | null>
}

const DEVPACK_CACHE_TTL_MS = 30_000

function resolveDevPackPathPending(ctx: EditorRuntimeContext): Promise<string | null> {
  if (!ctx.devPackPathPending) {
    ctx.devPackPathPending = ctx.deps
      .currentDevPackPath()
      .then((value) => {
        ctx.devPackPathCache = { value, at: Date.now() }
        return value
      })
      .catch(() => {
        ctx.devPackPathCache = { value: null, at: Date.now() }
        return null
      })
      .finally(() => {
        ctx.devPackPathPending = undefined
      })
  }
  return ctx.devPackPathPending
}

export async function getCachedDevPackPath(
  ctx: EditorRuntimeContext,
  maxWaitMs?: number
): Promise<string | null> {
  const now = Date.now()
  if (ctx.devPackPathCache && now - ctx.devPackPathCache.at < DEVPACK_CACHE_TTL_MS) {
    return ctx.devPackPathCache.value
  }
  const pending = resolveDevPackPathPending(ctx)
  if (maxWaitMs === undefined || maxWaitMs <= 0) return pending
  return new Promise<string | null>((resolveWait) => {
    const timer = setTimeout(() => resolveWait(null), maxWaitMs)
    void pending.then((val) => {
      clearTimeout(timer)
      resolveWait(val)
    })
  })
}

export async function getCachedProjectAssets(
  ctx: EditorRuntimeContext,
  projectId: string,
  refresh = false
): Promise<CachedProjectAssets | null> {
  if (!refresh) {
    const hit = ctx.assetsCache.get(projectId)
    if (hit) return hit
  }
  const proj = await ctx.deps.projectOf(projectId)
  if (!isOk(proj)) return null
  const [assets, projectFiles] = await Promise.all([
    scanProjectUiAssets(proj.value),
    scanProjectFiles(proj.value)
  ])
  const entry: CachedProjectAssets = {
    assets,
    projectFiles,
    defaultPackRoot: defaultResourcePackRoot(proj.value),
    projectPackRoots: proj.value.packs.filter((p) => p.kind === 'resource').map((p) => p.path)
  }
  ctx.assetsCache.set(projectId, entry)
  return entry
}

export async function invalidatePackRuntime(
  ctx: EditorRuntimeContext,
  packRoot?: string
): Promise<void> {
  ctx.controlRenderCache.clear()
  await ctx.deps.worker.invalidatePack(packRoot)
}

export async function buildWindowState(
  ctx: EditorRuntimeContext,
  rec: WindowRecord
): Promise<EditorWindowState> {
  const tabs = rec.tabs
    .map((id) => ctx.sessions.get(id))
    .filter((s): s is EditorSession => Boolean(s))
    .map((s) => ctx.sessions.summaryOf(s))
  const cached = rec.projectId ? await getCachedProjectAssets(ctx, rec.projectId) : null
  const peers: EditorWindowPeer[] = ctx.windows
    .all()
    .filter((w) => w.windowId !== rec.windowId && w.projectId === rec.projectId)
    .map((w) => ({
      windowId: w.windowId,
      tabCount: w.tabs.length,
      activeTitle: w.activeTabId ? (ctx.sessions.get(w.activeTabId)?.title ?? null) : null
    }))
  const slots = ctx.deps.pluginSlots?.()
  return {
    windowId: rec.windowId,
    projectId: rec.projectId,
    projectName: rec.projectName,
    defaultPackRoot: cached?.defaultPackRoot ?? null,
    tabs,
    activeTabId: rec.activeTabId,
    assets: cached?.assets ?? [],
    projectFiles: cached?.projectFiles ?? [],
    peers,
    ...(slots ? { pluginDomains: slots.domains, pluginDockPanels: slots.dockPanels } : {})
  }
}

export async function broadcastAllWindows(ctx: EditorRuntimeContext): Promise<void> {
  for (const rec of ctx.windows.all()) {
    const state = await buildWindowState(ctx, rec)
    ctx.deps.windows.send(rec.windowId, 'studio-editor:window-changed', {
      windowId: rec.windowId,
      state
    })
  }
}

export function cleanupOrphanSessions(
  ctx: EditorRuntimeContext,
  closedTabIds: readonly string[]
): void {
  for (const tabId of closedTabIds) {
    if (!ctx.windows.windowOfTab(tabId)) ctx.sessions.remove(tabId)
  }
  const activeProjects = new Set(
    ctx.windows
      .all()
      .map((w) => w.projectId)
      .filter((id): id is string => Boolean(id))
  )
  for (const s of ctx.sessions.all()) {
    if (!activeProjects.has(s.projectId) && !ctx.windows.windowOfTab(s.tabId)) {
      ctx.sessions.remove(s.tabId)
    }
  }
  for (const projectId of [...ctx.assetsCache.keys()]) {
    if (!activeProjects.has(projectId)) ctx.assetsCache.delete(projectId)
  }
  for (const [projectId, stop] of ctx.unwatchByProject) {
    if (!activeProjects.has(projectId)) {
      stop()
      ctx.unwatchByProject.delete(projectId)
    }
  }
  if (ctx.windows.all().length === 0) {
    ctx.assetsCache.clear()
    ctx.controlRenderCache.clear()
    ctx.deps.worker.scheduleIdleTerminate?.()
  }
}

const parsedTreeCache = new WeakMap<
  EditorSession,
  { readonly text: string; readonly result: DocumentTreeResult }
>()

function getSessionTree(session: EditorSession): DocumentTreeResult {
  const hit = parsedTreeCache.get(session)
  if (hit && hit.text === session.currentText) return hit.result
  const result = parseDocumentTree(session.currentText)
  parsedTreeCache.set(session, { text: session.currentText, result })
  return result
}

export function collectDirtyDocs(ctx: EditorRuntimeContext, session: EditorSession) {
  return ctx.sessions
    .all()
    .filter(
      (s) =>
        s.projectId === session.projectId &&
        s.tabId !== session.tabId &&
        s.kind === 'jsonui' &&
        s.payloadKind === 'text' &&
        isSessionDirty(s)
    )
    .map((s) => ({ filePath: s.filePath, text: s.currentText }))
}

function enrichNodeTree(
  nodes: readonly JsonUiEditableNode[],
  resolved?: Readonly<Record<string, JsonUiControlKind>>,
  baseSet?: ReadonlySet<string> | null
): readonly JsonUiEditableNode[] {
  return nodes.map((n) => {
    const inferred = n.props['type'] === undefined ? resolved?.[n.path] : undefined
    const nextType = inferred ?? n.type
    const isBase = Boolean(baseSet?.has(n.path))
    const children =
      n.children.length > 0 ? enrichNodeTree(n.children, resolved, baseSet) : n.children
    if (nextType === n.type && !isBase && children === n.children) return n
    return { ...n, type: nextType, ...(isBase ? { inheritsBaseScreen: true } : {}), children }
  })
}

function enrichTreeTypes(
  nodes: readonly JsonUiEditableNode[],
  resolved?: Readonly<Record<string, JsonUiControlKind>>,
  baseScreenPaths?: readonly string[]
): readonly JsonUiEditableNode[] {
  const baseSet = baseScreenPaths?.length ? new Set(baseScreenPaths) : null
  if (!resolved && !baseSet) return nodes
  return enrichNodeTree(nodes, resolved, baseSet)
}

function resolveRenderSource(session: EditorSession, query: RenderQuery) {
  const draft = query.target === 'draft' ? session.draft : null
  if (draft) {
    return {
      target: 'draft' as const,
      sourceText: draft.text,
      selectedPath: draft.selectedPath,
      tree: parseDocumentTree(draft.text)
    }
  }
  return {
    target: 'live' as const,
    sourceText: session.currentText,
    selectedPath: session.selectedPath,
    tree: getSessionTree(session)
  }
}

function toSceneViewPayload(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  opts: {
    readonly src: ReturnType<typeof resolveRenderSource>
    readonly rendered: Awaited<ReturnType<EditorRuntimeContext['deps']['worker']['renderScene']>>
  }
): JsonUiSceneView {
  const { src, rendered } = opts
  const summary = ctx.sessions.summaryOf(session)
  return {
    tabId: session.tabId,
    rgba: rendered.rgba,
    width: rendered.width,
    height: rendered.height,
    scale: rendered.scale,
    namespace: rendered.namespace,
    ref: rendered.ref,
    refs: rendered.refs,
    scenarios: rendered.scenarios,
    tree: enrichTreeTypes(src.tree.nodes, rendered.resolvedTypes, rendered.baseScreenPaths),
    nodes: rendered.nodes,
    labels: rendered.labels,
    drawOps: rendered.drawOps,
    diagnostics: rendered.diagnostics,
    renderMs: rendered.renderMs,
    selectedPath: src.selectedPath,
    dirty: summary.dirty,
    externalChanged: summary.externalChanged,
    canUndo: summary.canUndo,
    canRedo: summary.canRedo,
    undoCount: summary.undoCount,
    hasDraft: summary.hasDraft,
    draftLabel: summary.draftLabel,
    target: src.target
  }
}

export async function renderSessionView(
  ctx: EditorRuntimeContext,
  session: EditorSession,
  query: RenderQuery & { readonly includeHeadlessLabels?: boolean }
): Promise<Result<JsonUiSceneView>> {
  try {
    const src = resolveRenderSource(session, query)
    const [devPackPath, cachedAssets] = await Promise.all([
      getCachedDevPackPath(ctx),
      getCachedProjectAssets(ctx, session.projectId)
    ])
    const dirtyDocs = collectDirtyDocs(ctx, session)
    const rendered = await ctx.deps.worker.renderScene({
      sourceText: src.sourceText,
      filePath: session.filePath,
      packRoot: session.packRoot,
      projectPackRoots: cachedAssets?.projectPackRoots ?? [],
      devPackPath,
      ref: query.ref,
      width: query.width ?? 640,
      height: query.height ?? 360,
      preset: query.preset ?? 'desktop',
      safezoneInsets: query.safezoneInsets,
      scenario: query.scenario,
      includeHeadlessLabels: query.includeHeadlessLabels,
      ...(query.skipRaster ? { skipRaster: true } : {}),
      ...(dirtyDocs.length > 0 ? { dirtyDocs } : {})
    })
    session.lastViewport = { width: rendered.width, height: rendered.height }
    return ok(toSceneViewPayload(ctx, session, { src, rendered }))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return fail('invalid', message, { code: 'editor_render_failed' })
  }
}
